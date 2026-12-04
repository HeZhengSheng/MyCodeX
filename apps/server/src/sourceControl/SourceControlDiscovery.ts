import {
  type SourceControlDiscoveryResult,
  type VcsDiscoveryItem,
  type VcsDriverKind,
  VcsProcessExitError,
  VcsProcessSpawnError,
  VcsProcessTimeoutError,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import { refreshPathFromLoginShell } from "../os-jank.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";

interface VcsProbe {
  readonly kind: VcsDriverKind;
  readonly label: string;
  readonly executable: string;
  readonly versionArgs: ReadonlyArray<string>;
  readonly implemented: boolean;
  readonly installHint: string;
}

const VCS_PROBES: ReadonlyArray<VcsProbe> = [
  {
    kind: "git",
    label: "Git",
    executable: "git",
    versionArgs: ["--version"],
    implemented: true,
    installHint: "Install Git from https://git-scm.com/downloads or with your package manager.",
  },
  {
    kind: "jj",
    label: "Jujutsu",
    executable: "jj",
    versionArgs: ["--version"],
    implemented: false,
    installHint: "Install Jujutsu with `brew install jj` or from https://github.com/jj-vcs/jj.",
  },
];

function firstNonEmptyLine(output: string): Option.Option<string> {
  const line = output
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.length > 0);
  return line ? Option.some(line) : Option.none();
}

const isExecutableOnPath = Effect.fnUntraced(function* (executable: string) {
  const env = yield* HostProcess.Environment;
  const platform = yield* HostProcess.Platform;
  const resolveExecutable = yield* SpawnExecutableResolution;
  return (
    (yield* Effect.promise(async () => resolveExecutable(executable, platform, env))) !== undefined
  );
});

function hasErrno(cause: unknown, errno: number): boolean {
  if (typeof cause !== "object" || cause === null) return false;
  if ("errno" in cause && cause.errno === errno) return true;
  return "cause" in cause ? hasErrno(cause.cause, errno) : false;
}

const isVcsProcessTimeoutError = Schema.is(VcsProcessTimeoutError);
const isVcsProcessExitError = Schema.is(VcsProcessExitError);
const isVcsProcessSpawnError = Schema.is(VcsProcessSpawnError);

function detailFromCause(cause: unknown): Option.Option<string> {
  if (isVcsProcessTimeoutError(cause)) {
    return Option.some(`timed out after ${cause.timeoutMs}ms`);
  }
  if (isVcsProcessExitError(cause)) {
    const base = `exited with status ${cause.exitCode}`;
    return Option.some(cause.detail ? `${base}: ${cause.detail}` : base);
  }
  if (isVcsProcessSpawnError(cause)) {
    return Option.some(cause.message);
  }
  return cause instanceof Error ? Option.some(cause.message) : Option.none();
}

const failedProbeHint = Effect.fnUntraced(function* (input: VcsProbe, cause: unknown) {
  if (isVcsProcessTimeoutError(cause)) {
    return `\`${input.executable} ${input.versionArgs.join(" ")}\` timed out after ${cause.timeoutMs}ms.`;
  }
  if (isVcsProcessExitError(cause)) {
    return `\`${input.executable} ${input.versionArgs.join(" ")}\` exited with status ${cause.exitCode}${cause.detail ? ` (${cause.detail})` : ""}.`;
  }
  const platform = yield* HostProcess.Platform;
  const arch = yield* HostProcess.Architecture;
  if (platform === "darwin" && hasErrno(cause, -86)) {
    const env = yield* HostProcess.Environment;
    const resolveExecutable = yield* SpawnExecutableResolution;
    const resolved = yield* Effect.promise(async () =>
      resolveExecutable(input.executable, platform, env),
    );
    if (resolved) {
      return `\`${resolved}\` is built for another CPU architecture, so this ${arch} machine cannot run it. Remove or replace it.`;
    }
  }
  return input.installHint;
});

export class SourceControlDiscovery extends Context.Service<
  SourceControlDiscovery,
  {
    readonly discover: Effect.Effect<SourceControlDiscoveryResult>;
  }
>()("t3/sourceControl/SourceControlDiscovery") {}

/** @public */
export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const process = yield* VcsProcess.VcsProcess;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // Discovery re-reads the login shell so a tool installed since launch
  // resolves here and in every later spawn.
  const refreshPath = yield* refreshPathFromLoginShell().pipe(
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    Effect.cachedWithTTL(Duration.seconds(10)),
  );

  const probe = (input: VcsProbe): Effect.Effect<VcsDiscoveryItem> =>
    process
      .run({
        operation: "source-control.discovery.probe",
        command: input.executable,
        args: input.versionArgs,
        cwd: config.cwd,
        timeoutMs: 5_000,
        maxOutputBytes: 8_000,
        appendTruncationMarker: true,
      })
      .pipe(
        Effect.map(
          (result) =>
            ({
              kind: input.kind,
              label: input.label,
              executable: input.executable,
              implemented: input.implemented,
              status: "available" as const,
              version: Option.orElse(firstNonEmptyLine(result.stdout), () =>
                firstNonEmptyLine(result.stderr),
              ),
              installHint: input.installHint,
              detail: Option.none<string>(),
            }) satisfies VcsDiscoveryItem,
        ),
        Effect.catch((cause) =>
          Effect.gen(function* () {
            const installHint = yield* failedProbeHint(input, cause);
            return {
              kind: input.kind,
              label: input.label,
              executable: input.executable,
              implemented: input.implemented,
              status: "missing" as const,
              version: Option.none<string>(),
              installHint,
              detail: detailFromCause(cause),
            } satisfies VcsDiscoveryItem;
          }),
        ),
      );

  return SourceControlDiscovery.of({
    discover: Effect.andThen(
      refreshPath,
      Effect.map(
        Effect.all(
          VCS_PROBES.map((entry) =>
            Effect.flatMap(isExecutableOnPath(entry.executable), (found) =>
              found
                ? probe(entry)
                : Effect.succeed({
                    kind: entry.kind,
                    label: entry.label,
                    executable: entry.executable,
                    implemented: entry.implemented,
                    status: "missing" as const,
                    version: Option.none<string>(),
                    installHint: entry.installHint,
                    detail: Option.none<string>(),
                  }),
            ),
          ) as ReadonlyArray<Effect.Effect<VcsDiscoveryItem>>,
          { concurrency: "unbounded" },
        ),
        (versionControlSystems) => ({ versionControlSystems }),
      ),
    ),
  });
});

export const layer = Layer.effect(SourceControlDiscovery, make);
