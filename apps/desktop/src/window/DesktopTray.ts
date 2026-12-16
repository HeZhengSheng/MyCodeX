import * as Electron from "electron";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import { msg } from "gt-i18n";

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopAgentManager from "../desktopAgent/DesktopAgentManager.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronTray from "../electron/ElectronTray.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { m, onLocaleChange } from "../i18n/messages.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import { handleCheckForUpdatesMenuClick } from "./DesktopApplicationMenu.ts";
import * as DesktopWindow from "./DesktopWindow.ts";

export class DesktopTray extends Context.Service<
  DesktopTray,
  { readonly configure: Effect.Effect<void, never, Scope.Scope> }
>()("@t3tools/desktop/window/DesktopTray") {}

const make = Effect.gen(function* () {
  const { platform, displayName } = yield* DesktopEnvironment.DesktopEnvironment;
  const assets = yield* DesktopAssets.DesktopAssets;
  const app = yield* ElectronApp.ElectronApp;
  const electronTray = yield* ElectronTray.ElectronTray;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const windows = yield* DesktopWindow.DesktopWindow;
  const desktopAgent = yield* DesktopAgentManager.DesktopAgentManager;
  const settings = yield* DesktopClientSettings.DesktopClientSettings;
  const context = yield* Effect.context<Effect.Services<typeof handleCheckForUpdatesMenuClick>>();
  const checkForUpdates = Effect.provideContext(handleCheckForUpdatesMenuClick, context);
  const hideMain = Effect.gen(function* () {
    const main = yield* electronWindow.main;
    if (Option.isSome(main) && !main.value.isDestroyed()) main.value.hide();
  });
  const runFork = Effect.runForkWith(context);
  const run = <E>(action: Effect.Effect<void, E>) =>
    runFork(
      action.pipe(Effect.catchCause((cause) => Effect.logWarning("Tray action failed.", cause))),
    );

  return DesktopTray.of({
    configure: Effect.gen(function* () {
      if (platform !== "win32" && platform !== "linux") return;
      yield* settings.get.pipe(Effect.ignore);
      const { ico, png } = yield* assets.iconPaths;
      const iconPaths = Option.isSome(png) ? [png.value] : [];
      if (platform === "win32" && Option.isSome(ico)) iconPaths.unshift(ico.value);
      const tray = yield* electronTray.create({ iconPaths, toolTip: displayName, platform });

      const open = () => run(windows.activate);
      tray.on("click", open);
      if (platform === "win32") tray.on("balloon-click", open);
      let visible = false;
      const rebuild = () => {
        try {
          tray.setContextMenu(
            Electron.Menu.buildFromTemplate([
              {
                label: visible
                  ? m(msg("Hide to system tray"))
                  : m(msg("Open {appName}"), { appName: displayName }),
                click: visible ? () => run(hideMain) : open,
              },
              {
                label: m(msg("Settings...")),
                click: () => run(windows.dispatchMenuAction("open-settings")),
              },
              ...(platform === "win32"
                ? [
                    { type: "separator" as const },
                    {
                      label: m(msg("Desktop Agent Bar")),
                      click: () => run(desktopAgent.toggleCommandBar().pipe(Effect.asVoid)),
                    },
                    {
                      label: m(msg("Stop Desktop Agent")),
                      click: () => run(desktopAgent.dispatchAction({ type: "stop" })),
                    },
                  ]
                : []),
              { label: m(msg("Check for Updates...")), click: () => run(checkForUpdates) },
              { type: "separator" },
              {
                label: m(msg("Quit {appName}"), { appName: displayName }),
                click: () => run(app.quit),
              },
            ]),
          );
        } catch (cause) {
          run(Effect.logWarning("Could not build the tray menu.", cause));
        }
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const removeVisibilityListener = electronTray.onWindowVisibilityChange((nextVisible) => {
            visible = nextVisible;
            rebuild();
          });
          const removeLocaleListener = onLocaleChange(rebuild);
          return () => {
            removeLocaleListener();
            removeVisibilityListener();
          };
        }),
        (removeListeners) => Effect.sync(removeListeners),
      );
    }).pipe(
      Effect.catch((cause) => Effect.logWarning("Could not create the system tray icon.", cause)),
      Effect.withSpan("desktop.tray.configure"),
    ),
  });
});

export const layer = Layer.effect(DesktopTray, make);
