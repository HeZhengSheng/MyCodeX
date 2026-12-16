import type {
  DesktopAgentAxElement,
  DesktopAgentDisplayInfo,
  DesktopAgentMode,
  DesktopAgentPointerTolerance,
  DesktopAgentTargetBinding,
  DesktopAgentWindowSummary,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Ndjson from "effect/encoding/Ndjson";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as ServerConfig from "../config.ts";
import * as DesktopAgentBinary from "./DesktopAgentBinary.ts";

const PROTOCOL_VERSION = 1;
const HANDSHAKE_TIMEOUT = Duration.seconds(5);
const REQUEST_TIMEOUT = Duration.seconds(15);

const encodeJsonPayload = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export interface NativeUserEvent {
  readonly kind: "escape_double" | "user_input" | "hooks_lost";
  readonly atMonoMs: number;
  readonly released: ReadonlyArray<string>;
}

export interface NativeCapturedFrame {
  readonly unchanged: boolean;
  readonly jpegBase64?: string;
  readonly width?: number;
  readonly height?: number;
  readonly region?: readonly [number, number, number, number];
  readonly frameHash?: string;
  readonly owner?: DesktopAgentTargetBinding | null;
  readonly capturedAtMonoMs: number;
}

export interface NativeLineExecutionResult {
  readonly line: string;
  readonly ok: boolean;
  readonly via: string;
  readonly error?: string;
  readonly planned?: ReadonlyArray<string>;
}

export class DesktopAgentSidecarError extends Schema.TaggedError<DesktopAgentSidecarError>()(
  "DesktopAgentSidecarError",
  {
    operation: Schema.String,
    reason: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `${this.operation}: ${this.reason}`;
  }
}

export class DesktopAgentClient extends Context.Service<
  DesktopAgentClient,
  {
    readonly userEvents: PubSub.PubSub<NativeUserEvent>;
    readonly isAvailable: Effect.Effect<boolean>;
    readonly getDisplays: Effect.Effect<
      {
        readonly displays: ReadonlyArray<DesktopAgentDisplayInfo>;
        readonly cursor: { readonly x: number; readonly y: number };
      },
      DesktopAgentSidecarError
    >;
    readonly listWindows: Effect.Effect<
      ReadonlyArray<DesktopAgentWindowSummary>,
      DesktopAgentSidecarError
    >;
    readonly findTarget: (
      targetApp: string,
    ) => Effect.Effect<
      { readonly binding: DesktopAgentTargetBinding; readonly processName: string },
      DesktopAgentSidecarError
    >;
    readonly captureFrame: (input: {
      readonly displayId?: number;
      readonly region?: readonly [number, number, number, number];
      readonly privateTarget?: DesktopAgentTargetBinding | null;
      readonly excludedProcesses?: ReadonlyArray<string>;
      readonly maxWidth?: number;
      readonly onlyIfChanged?: boolean;
      readonly lastFrameHash?: string | null;
    }) => Effect.Effect<NativeCapturedFrame, DesktopAgentSidecarError>;
    readonly axTree: (input: {
      readonly target?: DesktopAgentTargetBinding | null;
      readonly targetApp?: string | null;
      readonly region: readonly [number, number, number, number];
      readonly frameWidth: number;
      readonly frameHeight: number;
    }) => Effect.Effect<
      {
        readonly elements: ReadonlyArray<DesktopAgentAxElement>;
        readonly target: DesktopAgentTargetBinding | null;
      },
      DesktopAgentSidecarError
    >;
    readonly executeLines: (input: {
      readonly mode: DesktopAgentMode;
      readonly driveConsent: boolean;
      readonly target?: DesktopAgentTargetBinding | null;
      readonly targetApp?: string | null;
      readonly region: readonly [number, number, number, number];
      readonly frameWidth: number;
      readonly frameHeight: number;
      readonly lines: ReadonlyArray<string>;
    }) => Effect.Effect<
      {
        readonly results: ReadonlyArray<NativeLineExecutionResult>;
        readonly held: ReadonlyArray<string>;
        readonly cursor: { readonly x: number; readonly y: number };
      },
      DesktopAgentSidecarError
    >;
    readonly releaseAll: Effect.Effect<ReadonlyArray<string>, DesktopAgentSidecarError>;
    readonly letGo: Effect.Effect<ReadonlyArray<string>, DesktopAgentSidecarError>;
    readonly copyCrop: (input: {
      readonly mode: DesktopAgentMode;
      readonly displayId?: number;
      readonly privateTarget?: DesktopAgentTargetBinding | null;
      readonly excludedProcesses?: ReadonlyArray<string>;
      readonly region: readonly [number, number, number, number];
      readonly frameWidth: number;
      readonly frameHeight: number;
      readonly crop: readonly [number, number, number, number];
    }) => Effect.Effect<void, DesktopAgentSidecarError>;
    readonly openTarget: (input: {
      readonly mode: DesktopAgentMode;
      readonly target: string;
    }) => Effect.Effect<void, DesktopAgentSidecarError>;
    readonly setMonitorConfig: (input: {
      readonly enabled: boolean;
      readonly pointerTolerance: DesktopAgentPointerTolerance;
      readonly mode: DesktopAgentMode;
      readonly busy: boolean;
    }) => Effect.Effect<void, DesktopAgentSidecarError>;
  }
>()("t3/desktopAgent/DesktopAgentClient") {}

interface ActiveProcess {
  readonly handle: ChildProcessSpawner.ChildProcessHandle;
  readonly scope: Scope.Closeable;
  readonly readerFiber: Fiber.Fiber<void, unknown>;
}

export interface DesktopAgentClientOptions {
  readonly fake?: boolean;
}

const make = Effect.fn("desktopAgent.client.make")(function* (options?: DesktopAgentClientOptions) {
  const config = yield* ServerConfig.ServerConfig;
  const binary = yield* DesktopAgentBinary.DesktopAgentBinary;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const random = yield* SecureRandom.SecureRandom;

  const userEvents = yield* PubSub.unbounded<NativeUserEvent>();
  const activeRef = yield* Ref.make<Option.Option<ActiveProcess>>(Option.none());
  const pendingRef = yield* Ref.make(
    new Map<string, Deferred.Deferred<unknown, DesktopAgentSidecarError>>(),
  );
  const startMutex = yield* Semaphore.make(1);
  const writeMutex = yield* Semaphore.make(1);

  const failPending = Effect.fn("desktopAgent.client.failPending")(function* (reason: string) {
    const pending = yield* Ref.getAndSet(pendingRef, new Map());
    const err = new DesktopAgentSidecarError({ operation: "sidecar", reason });
    yield* Effect.forEach(pending.values(), (d) => Deferred.fail(d, err), { discard: true });
  });

  const cleanupActive = Effect.gen(function* () {
    const current = yield* Ref.getAndSet(activeRef, Option.none());
    if (Option.isSome(current)) {
      yield* Fiber.interrupt(current.value.readerFiber).pipe(Effect.ignore);
      yield* Scope.close(current.value.scope, undefined as never).pipe(Effect.ignore);
    }
    yield* failPending("Desktop agent process closed.");
  });

  yield* Effect.addFinalizer(() => cleanupActive);

  const ensureStarted = startMutex.withPermits(1)(
    Effect.gen(function* () {
      const current = yield* Ref.get(activeRef);
      if (Option.isSome(current)) return current.value.handle;

      const exePath = yield* binary.resolve.pipe(
        Effect.mapError(
          (cause) =>
            new DesktopAgentSidecarError({
              operation: "resolve",
              reason: cause.message,
              cause,
            }),
        ),
      );

      const scope = yield* Scope.make();
      const args = options?.fake ? ["--fake"] : [];
      const command = ChildProcess.make(exePath, args, {
        cwd: config.cwd,
        stdin: { stream: "pipe", endOnDone: false },
        stdout: "pipe",
        stderr: "pipe",
        killSignal: "SIGTERM",
        forceKillAfter: Duration.seconds(2),
      });
      const handle = yield* spawner.spawn(command).pipe(
        Scope.provide(scope),
        Effect.mapError(
          (cause) =>
            new DesktopAgentSidecarError({
              operation: "spawn",
              reason: `Failed to spawn ${exePath}`,
              cause,
            }),
        ),
      );

      const helloDeferred = yield* Deferred.make<void, DesktopAgentSidecarError>();

      const readerFiber = yield* handle.stdout.pipe(
        Stream.pipeThroughChannel(Ndjson.decode({ ignoreEmptyLines: true })),
        Stream.runForEach((raw) =>
          Effect.gen(function* () {
            if (typeof raw !== "object" || raw === null || !("type" in raw)) return;
            const msg = raw as Record<string, unknown>;
            if (msg.type === "hello") {
              yield* Deferred.succeed(helloDeferred, undefined).pipe(Effect.ignore);
              return;
            }
            if (msg.type === "userEvent") {
              const kind = msg.kind;
              if (kind === "escape_double" || kind === "user_input" || kind === "hooks_lost") {
                const nowMs = yield* Clock.currentTimeMillis;
                yield* PubSub.publish(userEvents, {
                  kind,
                  atMonoMs: typeof msg.atMonoMs === "number" ? msg.atMonoMs : nowMs,
                  released: Array.isArray(msg.released)
                    ? msg.released.filter((x): x is string => typeof x === "string")
                    : [],
                });
              }
              return;
            }
            if (msg.type === "response" && typeof msg.requestId === "string") {
              const reqId = msg.requestId;
              const deferred = yield* Ref.modify(pendingRef, (map) => {
                const next = new Map(map);
                const found = next.get(reqId);
                next.delete(reqId);
                return [Option.fromUndefinedOr(found), next] as const;
              });
              if (Option.isNone(deferred)) return;
              if (msg.ok === true) {
                yield* Deferred.succeed(deferred.value, msg.data);
              } else {
                yield* Deferred.fail(
                  deferred.value,
                  new DesktopAgentSidecarError({
                    operation: "command",
                    reason: typeof msg.error === "string" ? msg.error : "unknown native error",
                  }),
                );
              }
            }
          }),
        ),
        Effect.ensuring(
          Effect.gen(function* () {
            yield* Ref.set(activeRef, Option.none());
            yield* failPending("Desktop agent process exited.");
          }),
        ),
        Effect.ignore,
        Effect.forkDetach,
      );

      yield* handle.stderr.pipe(
        Stream.runDrain,
        Effect.ignore,
        Effect.forkScoped,
        Scope.provide(scope),
      );

      yield* Ref.set(activeRef, Option.some({ handle, scope, readerFiber }));

      yield* Deferred.await(helloDeferred).pipe(
        Effect.timeoutOption(HANDSHAKE_TIMEOUT),
        Effect.flatMap(
          Option.match({
            onNone: () =>
              cleanupActive.pipe(
                Effect.andThen(
                  Effect.fail(
                    new DesktopAgentSidecarError({
                      operation: "handshake",
                      reason: "Timed out waiting for desktop agent hello.",
                    }),
                  ),
                ),
              ),
            onSome: () => Effect.void,
          }),
        ),
      );

      return handle;
    }),
  );

  const request = Effect.fn("desktopAgent.client.request")(function* <T>(
    type: string,
    payload: Record<string, unknown>,
  ): Effect.fn.Return<T, DesktopAgentSidecarError> {
    const handle = yield* ensureStarted;
    const requestId = yield* random.uuidV4();
    const deferred = yield* Deferred.make<unknown, DesktopAgentSidecarError>();
    yield* Ref.update(pendingRef, (map) => {
      const next = new Map(map);
      next.set(requestId, deferred);
      return next;
    });
    const encoded = yield* encodeJsonPayload({
      version: PROTOCOL_VERSION,
      type,
      requestId,
      ...payload,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopAgentSidecarError({
            operation: type,
            reason: "Failed to encode desktop agent command.",
            cause,
          }),
      ),
    );
    yield* writeMutex.withPermits(1)(
      Stream.run(Stream.encodeText(Stream.make(`${encoded}\n`)), handle.stdin).pipe(
        Effect.mapError(
          (cause) =>
            new DesktopAgentSidecarError({
              operation: type,
              reason: "Failed to write to desktop agent stdin.",
              cause,
            }),
        ),
      ),
    );
    const resultOption = yield* Deferred.await(deferred).pipe(
      Effect.timeoutOption(REQUEST_TIMEOUT),
    );
    if (Option.isNone(resultOption)) {
      yield* Ref.update(pendingRef, (map) => {
        const next = new Map(map);
        next.delete(requestId);
        return next;
      });
      return yield* new DesktopAgentSidecarError({
        operation: type,
        reason: `Request '${type}' timed out.`,
      });
    }
    return resultOption.value as T;
  });

  const findTarget = Effect.fn("desktopAgent.client.findTarget")(function* (targetApp: string) {
    return yield* request<{
      readonly binding: DesktopAgentTargetBinding;
      readonly processName: string;
    }>("findTarget", { targetApp });
  });

  const captureFrame = Effect.fn("desktopAgent.client.captureFrame")(function* (input: {
    readonly displayId?: number;
    readonly region?: readonly [number, number, number, number];
    readonly privateTarget?: DesktopAgentTargetBinding | null;
    readonly excludedProcesses?: ReadonlyArray<string>;
    readonly maxWidth?: number;
    readonly onlyIfChanged?: boolean;
    readonly lastFrameHash?: string | null;
  }) {
    return yield* request<NativeCapturedFrame>("captureFrame", {
      displayId: input.displayId ?? 1,
      ...(input.region ? { region: input.region } : {}),
      ...(input.privateTarget ? { privateTarget: input.privateTarget } : {}),
      excludedProcesses: input.excludedProcesses ?? [],
      maxWidth: input.maxWidth ?? 1920,
      onlyIfChanged: input.onlyIfChanged ?? false,
      ...(input.lastFrameHash ? { lastFrameHash: input.lastFrameHash } : {}),
    });
  });

  const axTree = Effect.fn("desktopAgent.client.axTree")(function* (input: {
    readonly target?: DesktopAgentTargetBinding | null;
    readonly targetApp?: string | null;
    readonly region: readonly [number, number, number, number];
    readonly frameWidth: number;
    readonly frameHeight: number;
  }) {
    return yield* request<{
      readonly elements: ReadonlyArray<DesktopAgentAxElement>;
      readonly target: DesktopAgentTargetBinding | null;
    }>("axTree", {
      target: input.target ?? null,
      ...(input.targetApp ? { targetApp: input.targetApp } : {}),
      region: input.region,
      frameWidth: input.frameWidth,
      frameHeight: input.frameHeight,
    });
  });

  const executeLines = Effect.fn("desktopAgent.client.executeLines")(function* (input: {
    readonly mode: DesktopAgentMode;
    readonly driveConsent: boolean;
    readonly target?: DesktopAgentTargetBinding | null;
    readonly targetApp?: string | null;
    readonly region: readonly [number, number, number, number];
    readonly frameWidth: number;
    readonly frameHeight: number;
    readonly lines: ReadonlyArray<string>;
  }) {
    return yield* request<{
      readonly results: ReadonlyArray<NativeLineExecutionResult>;
      readonly held: ReadonlyArray<string>;
      readonly cursor: { readonly x: number; readonly y: number };
    }>("executeLines", {
      mode: input.mode,
      driveConsent: input.driveConsent,
      ...(input.target ? { target: input.target } : {}),
      ...(input.targetApp ? { targetApp: input.targetApp } : {}),
      region: input.region,
      frameWidth: input.frameWidth,
      frameHeight: input.frameHeight,
      lines: input.lines,
    });
  });

  const copyCrop = Effect.fn("desktopAgent.client.copyCrop")(function* (input: {
    readonly mode: DesktopAgentMode;
    readonly displayId?: number;
    readonly privateTarget?: DesktopAgentTargetBinding | null;
    readonly excludedProcesses?: ReadonlyArray<string>;
    readonly region: readonly [number, number, number, number];
    readonly frameWidth: number;
    readonly frameHeight: number;
    readonly crop: readonly [number, number, number, number];
  }) {
    yield* request("copyCrop", {
      mode: input.mode,
      displayId: input.displayId ?? 1,
      ...(input.privateTarget ? { privateTarget: input.privateTarget } : {}),
      excludedProcesses: input.excludedProcesses ?? [],
      region: input.region,
      frameWidth: input.frameWidth,
      frameHeight: input.frameHeight,
      crop: input.crop,
    });
  });

  const openTarget = Effect.fn("desktopAgent.client.openTarget")(function* (input: {
    readonly mode: DesktopAgentMode;
    readonly target: string;
  }) {
    yield* request("openTarget", input);
  });

  const setMonitorConfig = Effect.fn("desktopAgent.client.setMonitorConfig")(function* (input: {
    readonly enabled: boolean;
    readonly pointerTolerance: DesktopAgentPointerTolerance;
    readonly mode: DesktopAgentMode;
    readonly busy: boolean;
  }) {
    yield* request("setMonitorConfig", input);
  });

  return DesktopAgentClient.of({
    userEvents,
    isAvailable: binary.resolve.pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    ),
    getDisplays: request("getDisplays", {}),
    listWindows: request<{ readonly windows: ReadonlyArray<DesktopAgentWindowSummary> }>(
      "listWindows",
      {},
    ).pipe(Effect.map((r) => r.windows)),
    findTarget,
    captureFrame,
    axTree,
    executeLines,
    releaseAll: request<{ readonly released: ReadonlyArray<string> }>("releaseAll", {}).pipe(
      Effect.map((r) => r.released),
    ),
    letGo: request<{ readonly released: ReadonlyArray<string> }>("letGo", {}).pipe(
      Effect.map((r) => r.released),
    ),
    copyCrop,
    openTarget,
    setMonitorConfig,
  });
});

export const layer = Layer.effect(DesktopAgentClient, make());
export const layerFake = Layer.effect(DesktopAgentClient, make({ fake: true }));
