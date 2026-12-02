import type { DesktopAutoStartState } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Electron from "electron";

import * as DesktopAssets from "./DesktopAssets.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import {
  escapeDesktopEntryExecArgument,
  escapeDesktopEntryString,
} from "./DesktopLinuxUrlHandler.ts";

class DesktopAutoStartError extends Schema.TaggedError<DesktopAutoStartError>()(
  "DesktopAutoStartError",
  { operation: Schema.Literals(["read", "write"]), cause: Schema.Defect() },
) {
  override get message() {
    return `Could not ${this.operation} the desktop login startup setting.`;
  }
}

export class DesktopAutoStart extends Context.Service<
  DesktopAutoStart,
  {
    readonly getState: Effect.Effect<DesktopAutoStartState, DesktopAutoStartError>;
    readonly setEnabled: (
      enabled: boolean,
    ) => Effect.Effect<DesktopAutoStartState, DesktopAutoStartError>;
  }
>()("@t3tools/desktop/app/DesktopAutoStart") {}

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const assets = yield* DesktopAssets.DesktopAssets;
  const executable = yield* HostProcess.ExecutablePath;
  const env = yield* HostProcess.Environment;
  const fs = yield* FileSystem.FileSystem;
  const mutex = yield* Semaphore.make(1);
  const { path, platform, isPackaged, displayName, appUserModelId } = environment;
  const configHome = env.XDG_CONFIG_HOME;
  const autoStartDirectory = path.join(
    configHome && path.isAbsolute(configHome)
      ? configHome
      : path.join(environment.homeDirectory, ".config"),
    "autostart",
  );
  const desktopEntry = path.join(autoStartDirectory, environment.linuxDesktopEntryName);
  const linuxIconName = environment.linuxDesktopEntryName.replace(/\.desktop$/, "");
  const linuxExecutable = Option.getOrElse(
    Option.orElse(environment.desktopLauncherPath, () => environment.appImagePath),
    () => executable,
  );
  const loginItem = { path: executable, name: appUserModelId, args: [] };
  const reason =
    platform !== "win32" && platform !== "linux"
      ? "unsupported-platform"
      : !isPackaged
        ? "unpackaged"
        : undefined;

  const readError = (cause: unknown) => new DesktopAutoStartError({ operation: "read", cause });
  const writeError = (cause: unknown) => new DesktopAutoStartError({ operation: "write", cause });
  const readWindows = Effect.try({
    try: () => {
      const settings = Electron.app.getLoginItemSettings(loginItem);
      return (
        settings.openAtLogin &&
        settings.launchItems.some(
          (item) => item.name === loginItem.name && item.scope === "user" && item.enabled,
        )
      );
    },
    catch: readError,
  });
  const readLinux = fs.readFileString(desktopEntry).pipe(
    Effect.map((entry) => {
      const mainGroup = entry.split(/^\[Desktop Entry\][ \t]*\r?$/m)[1]?.split(/^\[/m, 1)[0];
      return (
        mainGroup !== undefined &&
        /^Exec[ \t]*=[ \t]*\S/m.test(mainGroup) &&
        !/^(?:Hidden[ \t]*=[ \t]*true|X-GNOME-Autostart-enabled[ \t]*=[ \t]*false)[ \t]*\r?$/m.test(
          mainGroup,
        )
      );
    }),
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeed(false) : Effect.fail(error),
    }),
    Effect.mapError(readError),
  );
  const getState = Effect.gen(function* (): Effect.fn.Return<
    DesktopAutoStartState,
    DesktopAutoStartError
  > {
    if (reason) return { supported: false, enabled: false, reason };
    const enabled = yield* platform === "win32" ? readWindows : readLinux;
    return { supported: true, enabled };
  });

  const enableLinux = Effect.scoped(
    Effect.gen(function* () {
      const { png } = yield* assets.iconPaths;
      // AppImage resource paths live in the temporary mount. Use the installed icon name there.
      const icon = Option.isSome(environment.appImagePath)
        ? linuxIconName
        : Option.getOrElse(png, () => linuxIconName);
      const entry = [
        "[Desktop Entry]",
        "Type=Application",
        `Name=${escapeDesktopEntryString(displayName)}`,
        `Exec=${escapeDesktopEntryExecArgument(linuxExecutable)}`,
        `Icon=${escapeDesktopEntryString(icon)}`,
        "Terminal=false",
        "X-GNOME-Autostart-enabled=true",
        "",
      ].join("\n");
      yield* fs.makeDirectory(autoStartDirectory, { recursive: true });
      const temporary = yield* fs.makeTempFileScoped({ directory: autoStartDirectory });
      yield* fs.writeFileString(temporary, entry);
      yield* fs.rename(temporary, desktopEntry);
    }),
  );

  return DesktopAutoStart.of({
    getState: getState.pipe(mutex.withPermits(1), Effect.withSpan("desktop.autoStart.getState")),
    setEnabled: Effect.fn("desktop.autoStart.setEnabled")(function* (enabled) {
      return yield* mutex.withPermits(1)(
        Effect.gen(function* () {
          if (reason) return yield* getState;
          const write =
            platform === "win32"
              ? Effect.try({
                  try: () =>
                    Electron.app.setLoginItemSettings({
                      ...loginItem,
                      openAtLogin: enabled,
                      enabled,
                    }),
                  catch: writeError,
                })
              : (enabled ? enableLinux : fs.remove(desktopEntry, { force: true })).pipe(
                  Effect.mapError(writeError),
                );
          yield* write;
          const state = yield* getState;
          if (state.enabled !== enabled) {
            return yield* new DesktopAutoStartError({
              operation: "write",
              cause: new Error("The system did not apply the requested login startup setting."),
            });
          }
          return state;
        }),
      );
    }),
  });
});

export const layer = Layer.effect(DesktopAutoStart, make);
