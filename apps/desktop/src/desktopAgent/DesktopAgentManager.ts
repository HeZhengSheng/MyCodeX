import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as Electron from "electron";

import type { DesktopAgentStateSnapshot, DesktopAgentUiAction } from "@t3tools/contracts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import {
  DESKTOP_AGENT_OVERLAY_ACTION_CHANNEL,
  DESKTOP_AGENT_OVERLAY_INTERACTIVE_CHANNEL,
  DESKTOP_AGENT_OVERLAY_SNAPSHOT_CHANNEL,
  DESKTOP_AGENT_UI_ACTION_CHANNEL,
} from "../ipc/channels.ts";
import { buildCommandBarHtml, buildOverlayWindowHtml } from "./overlayHtml.ts";

export class DesktopAgentManager extends Context.Service<
  DesktopAgentManager,
  {
    readonly configure: Effect.Effect<void, never, Scope.Scope>;
    readonly syncSnapshot: (snapshot: DesktopAgentStateSnapshot) => Effect.Effect<void>;
    readonly setOverlayVisible: (visible: boolean) => Effect.Effect<void>;
    readonly toggleCommandBar: (open?: boolean) => Effect.Effect<boolean>;
    readonly setShortcuts: (input: {
      readonly toggleCommandBar?: string;
      readonly toggleTalk?: string;
    }) => Effect.Effect<{ readonly ok: boolean; readonly error?: string }>;
    readonly speak: (text: string) => Effect.Effect<void>;
    readonly stopSpeaking: Effect.Effect<void>;
    readonly dispatchAction: (action: DesktopAgentUiAction) => Effect.Effect<void>;
  }
>()("@t3tools/desktop/desktopAgent/DesktopAgentManager") {}

const make = Effect.gen(function* () {
  const { platform, dirname } = yield* DesktopEnvironment.DesktopEnvironment;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const path = yield* Path.Path;

  let latestSnapshot: DesktopAgentStateSnapshot | null = null;
  let overlayVisible = true;
  let overlayWindow: Electron.BrowserWindow | null = null;
  let commandBarWindow: Electron.BrowserWindow | null = null;
  let registeredShortcuts: string[] = [];
  let speechFiber: Fiber.Fiber<void, unknown> | null = null;

  const overlayPreloadPath = path.join(dirname, "desktop-agent-overlay-preload.cjs");

  const getOverlayWindow = (): Electron.BrowserWindow | null =>
    overlayWindow && !overlayWindow.isDestroyed() ? overlayWindow : null;

  const getCommandBarWindow = (): Electron.BrowserWindow | null =>
    commandBarWindow && !commandBarWindow.isDestroyed() ? commandBarWindow : null;

  const pushSnapshotToAuxiliary = (snapshot: DesktopAgentStateSnapshot) => {
    const overlay = getOverlayWindow();
    if (overlay) {
      try {
        overlay.webContents.send(DESKTOP_AGENT_OVERLAY_SNAPSHOT_CHANNEL, snapshot);
      } catch {}
    }
    const bar = getCommandBarWindow();
    if (bar) {
      try {
        bar.webContents.send(DESKTOP_AGENT_OVERLAY_SNAPSHOT_CHANNEL, snapshot);
      } catch {}
    }
  };

  const ensureOverlayWindow = Effect.gen(function* () {
    if (platform !== "win32") return null;
    const existing = getOverlayWindow();
    if (existing) return existing;

    const display = Electron.screen.getPrimaryDisplay();
    const bounds = display.bounds;
    const win = yield* electronWindow
      .create(
        {
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
          transparent: true,
          frame: false,
          hasShadow: false,
          alwaysOnTop: true,
          skipTaskbar: true,
          focusable: false,
          resizable: false,
          movable: false,
          fullscreenable: false,
          show: false,
          backgroundColor: "#00000000",
          webPreferences: {
            preload: overlayPreloadPath,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
        { auxiliary: true },
      )
      .pipe(Effect.orElseSucceed(() => null));

    if (!win) return null;

    win.setAlwaysOnTop(true, "screen-saver");
    win.setIgnoreMouseEvents(true, { forward: true });
    win.on("closed", () => {
      overlayWindow = null;
    });
    const html = buildOverlayWindowHtml(bounds);
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    win.webContents.once("did-finish-load", () => {
      if (latestSnapshot && !win.isDestroyed()) {
        win.webContents.send(DESKTOP_AGENT_OVERLAY_SNAPSHOT_CHANNEL, latestSnapshot);
      }
      if (overlayVisible && !win.isDestroyed()) {
        win.showInactive();
      }
    });

    overlayWindow = win;
    return win;
  });

  const shouldShowOverlay = (snap: DesktopAgentStateSnapshot) =>
    snap.status !== "idle" ||
    snap.drawings.length > 0 ||
    snap.lastReplyCard !== null ||
    snap.pendingConfirmation !== null;

  const syncSnapshotImpl = Effect.fn("desktopAgent.manager.syncSnapshot")(function* (
    snapshot: DesktopAgentStateSnapshot,
  ) {
    latestSnapshot = snapshot;
    if (overlayVisible && shouldShowOverlay(snapshot)) {
      const win = yield* ensureOverlayWindow;
      if (win && !win.isVisible()) {
        win.showInactive();
      }
    } else {
      const win = getOverlayWindow();
      if (win && win.isVisible()) {
        win.hide();
      }
    }
    pushSnapshotToAuxiliary(snapshot);
  });

  const setOverlayVisibleImpl = (visible: boolean) =>
    Effect.sync(() => {
      overlayVisible = visible;
      const win = getOverlayWindow();
      if (win) {
        if (visible && latestSnapshot && shouldShowOverlay(latestSnapshot)) {
          win.showInactive();
        } else if (!visible) {
          win.hide();
        }
      }
    }).pipe(Effect.withSpan("desktopAgent.manager.setOverlayVisible"));

  const toggleCommandBarImpl = Effect.fn("desktopAgent.manager.toggleCommandBar")(function* (
    open?: boolean,
  ) {
    if (platform !== "win32") return false;
    const existing = getCommandBarWindow();
    if (existing) {
      const wantOpen = open ?? !existing.isVisible();
      if (!wantOpen) {
        existing.hide();
        return false;
      }
      const display = Electron.screen.getDisplayNearestPoint(
        Electron.screen.getCursorScreenPoint(),
      );
      const x = Math.round(display.workArea.x + (display.workArea.width - 580) / 2);
      const y = Math.round(display.workArea.y + display.workArea.height - 186);
      existing.setPosition(x, y);
      existing.show();
      existing.focus();
      if (latestSnapshot) {
        existing.webContents.send(DESKTOP_AGENT_OVERLAY_SNAPSHOT_CHANNEL, latestSnapshot);
      }
      return true;
    }

    if (open === false) return false;

    const display = Electron.screen.getDisplayNearestPoint(Electron.screen.getCursorScreenPoint());
    const x = Math.round(display.workArea.x + (display.workArea.width - 580) / 2);
    const y = Math.round(display.workArea.y + display.workArea.height - 186);

    const win = yield* electronWindow
      .create(
        {
          x,
          y,
          width: 580,
          height: 158,
          transparent: true,
          frame: false,
          hasShadow: false,
          alwaysOnTop: true,
          skipTaskbar: true,
          resizable: false,
          fullscreenable: false,
          show: false,
          backgroundColor: "#00000000",
          webPreferences: {
            preload: overlayPreloadPath,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
        { auxiliary: true },
      )
      .pipe(Effect.orElseSucceed(() => null));

    if (!win) return false;

    win.setAlwaysOnTop(true, "screen-saver");
    win.on("closed", () => {
      commandBarWindow = null;
    });
    win.on("blur", () => {
      if (!win.isDestroyed()) {
        win.hide();
      }
    });

    const html = buildCommandBarHtml();
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    win.webContents.once("did-finish-load", () => {
      if (latestSnapshot && !win.isDestroyed()) {
        win.webContents.send(DESKTOP_AGENT_OVERLAY_SNAPSHOT_CHANNEL, latestSnapshot);
      }
      if (!win.isDestroyed()) {
        win.show();
        win.focus();
      }
    });

    commandBarWindow = win;
    return true;
  });

  const dispatchActionImpl = Effect.fn("desktopAgent.manager.dispatchAction")(function* (
    action: DesktopAgentUiAction,
  ) {
    const main = yield* electronWindow.main;
    if (Option.isSome(main) && !main.value.isDestroyed()) {
      if (action.type === "openMainPanel") {
        if (!main.value.isVisible()) main.value.show();
        if (main.value.isMinimized()) main.value.restore();
        main.value.focus();
      }
      yield* Effect.sync(() => {
        try {
          main.value.webContents.send(DESKTOP_AGENT_UI_ACTION_CHANNEL, action);
        } catch {}
      });
    }
  });

  const baseContext = yield* Effect.context<never>();
  const runFork = Effect.runForkWith(baseContext);

  const stopSpeakingImpl = Effect.gen(function* () {
    const existing = speechFiber;
    speechFiber = null;
    if (existing) {
      yield* Fiber.interrupt(existing).pipe(Effect.ignore);
    }
  });

  const speakImpl = Effect.fn("desktopAgent.manager.speak")(function* (text: string) {
    if (platform !== "win32") return;
    const trimmed = text.trim();
    if (!trimmed) return;
    yield* stopSpeakingImpl;

    const escaped = trimmed.replace(/\r?\n/g, " ").slice(0, 600);
    const b64 = Buffer.from(escaped, "utf8").toString("base64");
    const psScript = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $t = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}')); $s.Speak($t)`;

    speechFiber = runFork(
      Effect.scoped(
        Effect.gen(function* () {
          const cmd = ChildProcess.make("powershell.exe", ["-NoProfile", "-Command", psScript], {
            stdin: "ignore",
            stdout: "ignore",
            stderr: "ignore",
          });
          const handle = yield* spawner.spawn(cmd);
          yield* handle.exitCode.pipe(Effect.ignore);
        }),
      ).pipe(Effect.ignore),
    );
  });

  const registerShortcutsImpl = Effect.fn("desktopAgent.manager.setShortcuts")(function* (input: {
    readonly toggleCommandBar?: string;
    readonly toggleTalk?: string;
  }) {
    if (platform !== "win32") {
      return { ok: true };
    }
    return yield* Effect.sync(() => {
      for (const acc of registeredShortcuts) {
        try {
          Electron.globalShortcut.unregister(acc);
        } catch {}
      }
      const nextList: string[] = [];
      const errors: string[] = [];
      const barAcc = (input.toggleCommandBar ?? "Alt+Space").trim();
      if (barAcc) {
        try {
          const ok = Electron.globalShortcut.register(barAcc, () => {
            runFork(toggleCommandBarImpl().pipe(Effect.ignore));
          });
          if (ok) nextList.push(barAcc);
          else errors.push(`Could not register shortcut ${barAcc}`);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
      const talkAcc = (input.toggleTalk ?? "Control+Space").trim();
      if (talkAcc) {
        try {
          const ok = Electron.globalShortcut.register(talkAcc, () => {
            runFork(
              toggleCommandBarImpl(true).pipe(
                Effect.andThen(dispatchActionImpl({ type: "toggleTalk" })),
                Effect.ignore,
              ),
            );
          });
          if (ok) nextList.push(talkAcc);
          else errors.push(`Could not register shortcut ${talkAcc}`);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
      registeredShortcuts = nextList;
      return errors.length > 0 ? { ok: false, error: errors.join("; ") } : { ok: true };
    });
  });

  const configureImpl = Effect.gen(function* () {
    if (platform !== "win32") return;

    const onInteractive = (event: Electron.IpcMainEvent, raw: unknown) => {
      const overlay = getOverlayWindow();
      if (!overlay) return;
      if (event.sender.id !== overlay.webContents.id) return;
      const interactive = raw === true;
      overlay.setIgnoreMouseEvents(!interactive, { forward: true });
    };

    const onOverlayAction = (event: Electron.IpcMainEvent, raw: unknown) => {
      const overlay = getOverlayWindow();
      const bar = getCommandBarWindow();
      const fromOverlay = overlay !== null && event.sender.id === overlay.webContents.id;
      const fromBar = bar !== null && event.sender.id === bar.webContents.id;
      if (!fromOverlay && !fromBar) return;
      if (typeof raw !== "object" || raw === null || !("type" in raw)) return;
      runFork(dispatchActionImpl(raw as DesktopAgentUiAction).pipe(Effect.ignore));
    };

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        Electron.ipcMain.on(DESKTOP_AGENT_OVERLAY_INTERACTIVE_CHANNEL, onInteractive);
        Electron.ipcMain.on(DESKTOP_AGENT_OVERLAY_ACTION_CHANNEL, onOverlayAction);
      }),
      () =>
        Effect.sync(() => {
          Electron.ipcMain.removeListener(DESKTOP_AGENT_OVERLAY_INTERACTIVE_CHANNEL, onInteractive);
          Electron.ipcMain.removeListener(DESKTOP_AGENT_OVERLAY_ACTION_CHANNEL, onOverlayAction);
          for (const acc of registeredShortcuts) {
            try {
              Electron.globalShortcut.unregister(acc);
            } catch {}
          }
          registeredShortcuts = [];
          const overlay = getOverlayWindow();
          if (overlay) overlay.destroy();
          const bar = getCommandBarWindow();
          if (bar) bar.destroy();
        }),
    );

    yield* registerShortcutsImpl({ toggleCommandBar: "Alt+Space", toggleTalk: "Control+Space" });
  });

  return DesktopAgentManager.of({
    configure: configureImpl,
    syncSnapshot: syncSnapshotImpl,
    setOverlayVisible: setOverlayVisibleImpl,
    toggleCommandBar: toggleCommandBarImpl,
    setShortcuts: registerShortcutsImpl,
    speak: speakImpl,
    stopSpeaking: stopSpeakingImpl,
    dispatchAction: dispatchActionImpl,
  });
});

export const layer = Layer.effect(DesktopAgentManager, make);
