import type { RepositoryIdentity } from "@t3tools/contracts";
import * as Cache from "effect/Cache";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";

import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";

const DEFAULT_CACHE_CAPACITY = 512;
const DEFAULT_MAX_PENDING = 512;
const DEFAULT_CONCURRENCY = 4;
const DEFAULT_SUCCESS_TTL = Duration.minutes(1);
const DEFAULT_FAILURE_TTL = Duration.seconds(5);

export interface ProjectEnrichment {
  readonly repositoryIdentity: RepositoryIdentity | null;
  readonly repositoryIdentityResolved: boolean;
}

export interface ProjectEnrichmentChange {
  readonly workspaceRoot: string;
  readonly enrichment: ProjectEnrichment;
  readonly repositoryIdentityResolved: boolean;
}

export interface ProjectEnrichmentServiceOptions {
  readonly cacheCapacity?: number;
  readonly maxPending?: number;
  readonly concurrency?: number;
}

export class ProjectEnrichmentService extends Context.Service<
  ProjectEnrichmentService,
  {
    readonly peek: (workspaceRoot: string) => Effect.Effect<ProjectEnrichment>;
    readonly request: (workspaceRoot: string) => Effect.Effect<void>;
    readonly getAvailable: (workspaceRoot: string) => Effect.Effect<ProjectEnrichment>;
    readonly readRepositoryIdentity: (
      workspaceRoot: string,
    ) => Effect.Effect<RepositoryIdentity | null>;
    readonly invalidate: (workspaceRoots: Iterable<string>) => Effect.Effect<void>;
    /** Re-resolves past both identity caches and publishes a found identity. */
    readonly refreshRepositoryIdentity: (workspaceRoot: string) => Effect.Effect<void>;
    readonly subscribeChanges: Effect.Effect<
      PubSub.Subscription<ProjectEnrichmentChange>,
      never,
      Scope.Scope
    >;
  }
>()("t3/project/ProjectEnrichmentService") {}

function availableValue<A, E>(cached: Option.Option<Exit.Exit<A, E>>): A | null {
  return Option.match(cached, {
    onNone: () => null,
    onSome: (exit) =>
      Exit.match(exit, {
        onFailure: () => null,
        onSuccess: (value) => value,
      }),
  });
}

function isSuccessfullyResolved<A, E>(cached: Option.Option<Exit.Exit<A, E>>): boolean {
  return Option.match(cached, {
    onNone: () => false,
    onSome: (exit) => Exit.isSuccess(exit),
  });
}

export const make = Effect.fn("ProjectEnrichmentService.make")(function* (
  options: ProjectEnrichmentServiceOptions = {},
) {
  const repositoryIdentityResolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
  const cacheCapacity = Math.max(1, options.cacheCapacity ?? DEFAULT_CACHE_CAPACITY);
  const maxPending = Math.max(1, options.maxPending ?? DEFAULT_MAX_PENDING);
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);

  // Outlives the cache entry so an expired or refreshing identity still reads as its last value.
  const lastRepositoryIdentities = new Map<string, RepositoryIdentity>();
  // `invalidate` drops a root's in-flight lookup so its late result cannot overwrite a newer one.
  const lookupsInFlight = new Map<string, object>();
  const rememberRepositoryIdentity = (
    workspaceRoot: string,
    repositoryIdentity: RepositoryIdentity | null,
  ) => {
    lastRepositoryIdentities.delete(workspaceRoot);
    if (repositoryIdentity === null) return;
    if (lastRepositoryIdentities.size >= cacheCapacity) {
      const oldestRoot = lastRepositoryIdentities.keys().next().value;
      if (oldestRoot !== undefined) lastRepositoryIdentities.delete(oldestRoot);
    }
    lastRepositoryIdentities.set(workspaceRoot, repositoryIdentity);
  };

  const repositoryIdentityCache = yield* Cache.makeWith(
    (workspaceRoot: string) =>
      Effect.suspend(() => {
        const lookup = {};
        lookupsInFlight.set(workspaceRoot, lookup);
        const isCurrent = () => lookupsInFlight.get(workspaceRoot) === lookup;
        return Effect.exit(repositoryIdentityResolver.resolve(workspaceRoot)).pipe(
          Effect.tap((result) =>
            Effect.sync(() => {
              if (Exit.isSuccess(result) && isCurrent()) {
                rememberRepositoryIdentity(workspaceRoot, result.value);
              }
            }),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              if (isCurrent()) lookupsInFlight.delete(workspaceRoot);
            }),
          ),
        );
      }),
    {
      capacity: cacheCapacity,
      timeToLive: Exit.match({
        onFailure: () => DEFAULT_FAILURE_TTL,
        onSuccess: (result) => (Exit.isSuccess(result) ? DEFAULT_SUCCESS_TTL : DEFAULT_FAILURE_TTL),
      }),
    },
  );
  const pendingRoots = yield* Ref.make<ReadonlySet<string>>(new Set());
  const queue = yield* Effect.acquireRelease(Queue.dropping<string>(maxPending), Queue.shutdown);
  const changes = yield* Effect.acquireRelease(
    PubSub.sliding<ProjectEnrichmentChange>(256),
    (pubsub) => PubSub.shutdown(pubsub),
  );

  const removePending = (workspaceRoot: string) =>
    Ref.update(pendingRoots, (current) => {
      if (!current.has(workspaceRoot)) return current;
      const next = new Set(current);
      next.delete(workspaceRoot);
      return next;
    });

  const reservePending = (workspaceRoot: string) =>
    Ref.modify(pendingRoots, (current) => {
      if (current.has(workspaceRoot) || current.size >= maxPending) {
        return [false, current] as const;
      }
      const next = new Set(current);
      next.add(workspaceRoot);
      return [true, next] as const;
    });

  const logFailure = <A, E>(workspaceRoot: string, result: Exit.Exit<A, E>) =>
    Exit.isFailure(result)
      ? Effect.logWarning("Failed to enrich optional project metadata", {
          workspaceRoot,
          cause: Cause.pretty(result.cause),
        })
      : Effect.void;

  const resolveRepositoryIdentity = Effect.fn("ProjectEnrichmentService.resolveRepositoryIdentity")(
    function* (workspaceRoot: string) {
      const repositoryIdentity = yield* Cache.get(repositoryIdentityCache, workspaceRoot);
      yield* logFailure(workspaceRoot, repositoryIdentity);
      const repositoryIdentityResolved = Exit.isSuccess(repositoryIdentity);
      yield* PubSub.publish(changes, {
        workspaceRoot,
        repositoryIdentityResolved,
        enrichment: {
          repositoryIdentity: availableValue(Option.some(repositoryIdentity)),
          repositoryIdentityResolved,
        },
      });
    },
  );

  const worker = Queue.take(queue).pipe(
    Effect.flatMap((workspaceRoot) =>
      resolveRepositoryIdentity(workspaceRoot).pipe(Effect.ensuring(removePending(workspaceRoot))),
    ),
    Effect.forever,
  );
  yield* Effect.forEach(Array.from({ length: concurrency }), () => Effect.forkScoped(worker), {
    discard: true,
  });

  // Every project read lands here; only an actual enqueue gets a span, the resolve workers trace the work.
  const enqueue = Effect.fnUntraced(function* (workspaceRoot: string) {
    if (!(yield* reservePending(workspaceRoot))) return;
    yield* Effect.gen(function* () {
      if (!(yield* Queue.offer(queue, workspaceRoot))) {
        yield* removePending(workspaceRoot);
        yield* Effect.logWarning("Project metadata enrichment queue is full", {
          workspaceRoot,
        });
      }
    }).pipe(Effect.withSpan("ProjectEnrichmentService.enqueue"));
  });

  // peek/request/getAvailable run per project on every shell read, inside the caller's span; own spans were ~0ms noise.
  const peek: ProjectEnrichmentService["Service"]["peek"] = Effect.fnUntraced(
    function* (workspaceRoot) {
      const repositoryIdentity = yield* Cache.getSuccess(repositoryIdentityCache, workspaceRoot);
      const repositoryIdentityResolved = isSuccessfullyResolved(repositoryIdentity);
      return {
        repositoryIdentity: repositoryIdentityResolved
          ? availableValue(repositoryIdentity)
          : (lastRepositoryIdentities.get(workspaceRoot) ?? null),
        repositoryIdentityResolved,
      };
    },
  );

  const request: ProjectEnrichmentService["Service"]["request"] = Effect.fnUntraced(
    function* (workspaceRoot) {
      if (!(yield* Cache.has(repositoryIdentityCache, workspaceRoot))) {
        yield* enqueue(workspaceRoot);
      }
    },
  );

  const getAvailable: ProjectEnrichmentService["Service"]["getAvailable"] = Effect.fnUntraced(
    function* (workspaceRoot) {
      const available = yield* peek(workspaceRoot);
      yield* request(workspaceRoot);
      return available;
    },
  );

  const readRepositoryIdentity: ProjectEnrichmentService["Service"]["readRepositoryIdentity"] =
    Effect.fn("ProjectEnrichmentService.readRepositoryIdentity")(function* (workspaceRoot) {
      const resolved = yield* Cache.get(repositoryIdentityCache, workspaceRoot);
      return Exit.isSuccess(resolved) ? resolved.value : null;
    });

  const invalidate: ProjectEnrichmentService["Service"]["invalidate"] = Effect.fn(
    "ProjectEnrichmentService.invalidate",
  )(function* (workspaceRoots) {
    yield* Effect.forEach(
      new Set(workspaceRoots),
      (workspaceRoot) =>
        Effect.all(
          [
            Cache.invalidate(repositoryIdentityCache, workspaceRoot),
            Effect.sync(() => {
              lookupsInFlight.delete(workspaceRoot);
              lastRepositoryIdentities.delete(workspaceRoot);
            }),
          ],
          { concurrency: "unbounded", discard: true },
        ),
      { discard: true },
    );
  });

  const refreshRepositoryIdentity: ProjectEnrichmentService["Service"]["refreshRepositoryIdentity"] =
    Effect.fn("ProjectEnrichmentService.refreshRepositoryIdentity")(function* (workspaceRoot) {
      // Remote-less folders hit this after every turn; publishing their unchanged null would
      // push a shell frame to every subscriber.
      if ((yield* repositoryIdentityResolver.resolve(workspaceRoot, { refresh: true })) === null) {
        return;
      }
      yield* Cache.invalidate(repositoryIdentityCache, workspaceRoot);
      yield* resolveRepositoryIdentity(workspaceRoot);
    });

  return ProjectEnrichmentService.of({
    peek,
    request,
    getAvailable,
    readRepositoryIdentity,
    invalidate,
    refreshRepositoryIdentity,
    subscribeChanges: PubSub.subscribe(changes),
  });
});

export const layer = Layer.effect(ProjectEnrichmentService, make());
