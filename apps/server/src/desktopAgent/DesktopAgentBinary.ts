import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";

export class DesktopAgentBinaryUnsupported extends Schema.TaggedError<DesktopAgentBinaryUnsupported>()(
  "DesktopAgentBinaryUnsupported",
  {
    platform: Schema.String,
    architecture: Schema.String,
  },
) {
  override get message(): string {
    return `Windows desktop agent is unsupported on ${this.platform}/${this.architecture}.`;
  }
}

export class DesktopAgentBinaryNotFound extends Schema.TaggedError<DesktopAgentBinaryNotFound>()(
  "DesktopAgentBinaryNotFound",
  {
    platform: Schema.String,
    architecture: Schema.String,
    candidates: Schema.Array(Schema.String),
  },
) {
  override get message(): string {
    return `Windows desktop agent binary was not found for ${this.platform}/${this.architecture}.`;
  }
}

export type DesktopAgentBinaryError = DesktopAgentBinaryUnsupported | DesktopAgentBinaryNotFound;

export class DesktopAgentBinary extends Context.Service<
  DesktopAgentBinary,
  {
    readonly resolve: Effect.Effect<string, DesktopAgentBinaryError>;
  }
>()("t3/desktopAgent/DesktopAgentBinary") {}

function desktopAgentRustTarget(architecture: NodeJS.Architecture): string | undefined {
  return architecture === "arm64"
    ? "aarch64-pc-windows-msvc"
    : architecture === "x64"
      ? "x86_64-pc-windows-msvc"
      : undefined;
}

const make = Effect.fn("desktopAgent.binary.make")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const architecture = yield* HostProcess.Architecture;
  const environment = yield* HostProcess.Environment;

  const overrideCandidates = [
    environment.MXCODE_DESKTOP_AGENT_PATH,
    config.desktopAgentPath,
  ].filter((candidate): candidate is string => Boolean(candidate));

  if (platform !== "win32" && overrideCandidates.length === 0) {
    return DesktopAgentBinary.of({
      resolve: Effect.fail(
        new DesktopAgentBinaryUnsupported({
          platform,
          architecture,
        }),
      ),
    });
  }

  const executableName = platform === "win32" ? "t3-desktop-agent.exe" : "t3-desktop-agent";
  const rustTarget = desktopAgentRustTarget(architecture);
  const cargoDirs =
    rustTarget === undefined
      ? [path.join("target", "release"), path.join("target", "debug")]
      : [
          path.join("target", rustTarget, "release"),
          path.join("target", "release"),
          path.join("target", "debug"),
        ];
  const sourceCandidates = [
    path.resolve(import.meta.dirname, "../../../../native/desktop-agent"),
    path.resolve(import.meta.dirname, "../../../native/desktop-agent"),
  ].flatMap((crateDir) => cargoDirs.map((dir) => path.join(crateDir, dir, executableName)));

  const bundledCandidates = [
    path.resolve(import.meta.dirname, "desktop-agent", `win32-${architecture}`, executableName),
    path.resolve(import.meta.dirname, "desktop-agent", executableName),
    path.resolve(import.meta.dirname, "../desktop-agent", executableName),
    ...sourceCandidates,
  ];

  const candidates = [...overrideCandidates, ...bundledCandidates];

  const resolve = Effect.gen(function* () {
    for (const candidate of candidates) {
      const exists = yield* fileSystem.exists(candidate).pipe(Effect.orElseSucceed(() => false));
      if (!exists) continue;
      const stat = yield* fileSystem.stat(candidate).pipe(Effect.option);
      if (Option.isSome(stat) && stat.value.type === "Directory") continue;
      return candidate;
    }
    return yield* new DesktopAgentBinaryNotFound({
      platform,
      architecture,
      candidates,
    });
  });

  return DesktopAgentBinary.of({ resolve });
});

export const layer = Layer.effect(DesktopAgentBinary, make());
