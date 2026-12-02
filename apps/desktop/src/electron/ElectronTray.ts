import * as Electron from "electron";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

export class ElectronTrayCreateError extends Schema.TaggedError<ElectronTrayCreateError>()(
  "ElectronTrayCreateError",
  { cause: Schema.Defect() },
) {}

export class ElectronTray extends Context.Service<
  ElectronTray,
  {
    readonly create: (input: {
      readonly iconPaths: readonly string[];
      readonly toolTip: string;
      readonly platform: "win32" | "linux";
    }) => Effect.Effect<Electron.Tray, ElectronTrayCreateError, Scope.Scope>;
    readonly isAvailable: () => boolean;
    readonly setWindowVisible: (visible: boolean) => void;
    readonly onWindowVisibilityChange: (listener: (visible: boolean) => void) => () => void;
    readonly showHint: (input: { title: string; body: string }) => Effect.Effect<void>;
  }
>()("@t3tools/desktop/electron/ElectronTray") {}

const make = Effect.sync(() => {
  let tray: Electron.Tray | undefined;
  let platform: "win32" | "linux";
  let windowVisible = false;
  const listeners = new Set<(visible: boolean) => void>();

  return ElectronTray.of({
    create: Effect.fn("desktop.electronTray.create")((input) =>
      Effect.acquireRelease(
        Effect.try({
          try: () => {
            const icon = input.iconPaths
              .map((path) => Electron.nativeImage.createFromPath(path))
              .find((image) => !image.isEmpty());
            if (!icon) throw new Error("No usable tray icon was found.");
            const next = new Electron.Tray(
              input.platform === "linux" ? icon.resize({ width: 22, height: 22 }) : icon,
            );
            try {
              next.setToolTip(input.toolTip);
            } catch (cause) {
              next.destroy();
              throw cause;
            }
            tray = next;
            platform = input.platform;
            return next;
          },
          catch: (cause) => new ElectronTrayCreateError({ cause }),
        }),
        (created) =>
          Effect.sync(() => {
            tray = undefined;
            created.destroy();
          }),
      ),
    ),
    isAvailable: () => tray !== undefined && !tray.isDestroyed(),
    setWindowVisible: (visible) => {
      if (windowVisible === visible) return;
      windowVisible = visible;
      for (const listener of listeners) listener(visible);
    },
    onWindowVisibilityChange: (listener) => {
      listeners.add(listener);
      listener(windowVisible);
      return () => listeners.delete(listener);
    },
    showHint: Effect.fn("desktop.electronTray.showHint")(({ title, body }) =>
      Effect.sync(() => {
        if (!tray || tray.isDestroyed()) return;
        if (platform === "win32") {
          tray.displayBalloon({ title, content: body, iconType: "info" });
        } else if (Electron.Notification.isSupported()) {
          new Electron.Notification({ title, body }).show();
        }
      }).pipe(
        Effect.catchCause((cause) => Effect.logWarning("Could not show the tray hint.", cause)),
      ),
    ),
  });
});

export const layer = Layer.effect(ElectronTray, make);
