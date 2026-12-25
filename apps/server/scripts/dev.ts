// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off globalTimers:off - Standalone Node watch launcher.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const serverDir = NodePath.resolve(import.meta.dirname, "..");
const entry = "src/bin.ts";

export interface DevBotActivityMessage {
  readonly type: "mxcode:dev-bot-activity";
  readonly activeCount: number;
}

export function isDevBotActivityMessage(value: unknown): value is DevBotActivityMessage {
  return (
    typeof value === "object" &&
    value !== null &&
    Reflect.get(value, "type") === "mxcode:dev-bot-activity" &&
    typeof Reflect.get(value, "activeCount") === "number" &&
    Number.isFinite(Reflect.get(value, "activeCount"))
  );
}

export function createDevWatchController(options: {
  readonly baseDir: string;
  readonly entry: string;
  readonly now?: () => number;
  readonly log?: (message: string) => void;
  readonly startChild: () => void;
  readonly stopChild: (signal: NodeJS.Signals) => void;
  readonly hasChild: () => boolean;
  readonly cleanupWatchers: () => void;
  readonly onFinalExit?: (exitCode: number) => void;
}) {
  const now = options.now ?? (() => Date.now());
  const log = options.log ?? ((message: string) => console.log(message));
  const rel = (target: string) => NodePath.relative(options.baseDir, target) || target;

  let startedAt = 0;
  let restartPending = false;
  let stopping = false;
  let activeBotTaskCount = 0;
  let deferredChangedPath: string | undefined;

  const triggerRestart = (reasonLabel: string) => {
    log(reasonLabel);
    deferredChangedPath = undefined;
    if (!options.hasChild()) {
      options.startChild();
      return;
    }
    restartPending = true;
    options.stopChild("SIGTERM");
  };

  return {
    get startedAt() {
      return startedAt;
    },
    get activeBotTaskCount() {
      return activeBotTaskCount;
    },
    get deferredChangedPath() {
      return deferredChangedPath;
    },
    get restartPending() {
      return restartPending;
    },
    get stopping() {
      return stopping;
    },
    markChildStarted() {
      startedAt = now();
      restartPending = false;
      activeBotTaskCount = 0;
      deferredChangedPath = undefined;
    },
    onChildMessage(message: unknown) {
      if (!isDevBotActivityMessage(message)) return;
      activeBotTaskCount = Math.max(0, Math.trunc(message.activeCount));
      if (
        activeBotTaskCount === 0 &&
        deferredChangedPath !== undefined &&
        !stopping &&
        !restartPending
      ) {
        triggerRestart(
          `[dev] 运行中任务已全部结束，正在执行延迟重启 '${options.entry}' (${rel(deferredChangedPath)})`,
        );
      }
    },
    onFileFlush(changed: string | undefined) {
      if (changed === undefined || stopping || restartPending) return;
      if (activeBotTaskCount > 0) {
        const isFirstDefer = deferredChangedPath === undefined;
        deferredChangedPath = changed;
        if (isFirstDefer) {
          log(
            `[dev] 代码已更新（${rel(changed)}），当前有 ${activeBotTaskCount} 个任务运行中，任务结束后将自动重启`,
          );
        }
        return;
      }
      triggerRestart(`[dev] Restarting '${options.entry}': ${rel(changed)} changed`);
    },
    onChildExit(code: number | null, signal: NodeJS.Signals | null) {
      activeBotTaskCount = 0;
      if (stopping) {
        const exitCode = code ?? (signal === null ? 1 : 128 + NodeOS.constants.signals[signal]);
        options.onFinalExit?.(exitCode);
        return;
      }
      if (restartPending || deferredChangedPath !== undefined) {
        deferredChangedPath = undefined;
        options.startChild();
        return;
      }
      log(
        `[dev] '${options.entry}' exited (${signal ?? code}). Waiting for file changes before restarting...`,
      );
    },
    stop(signal: NodeJS.Signals) {
      stopping = true;
      deferredChangedPath = undefined;
      options.cleanupWatchers();
      if (options.hasChild()) {
        options.stopChild(signal);
      }
    },
  };
}

if (import.meta.main) {
  const packageDirs = [
    serverDir,
    ...NodeFS.globSync("../../packages/*/package.json", { cwd: serverDir }).map((file) =>
      NodePath.resolve(serverDir, NodePath.dirname(file)),
    ),
  ];

  let child: NodeChildProcess.ChildProcess | undefined;
  let debounce: NodeJS.Timeout | undefined;
  const changedPaths = new Set<string>();
  const watchers: NodeFS.FSWatcher[] = [];

  // `node --watch` cannot be used: on Windows, libuv reports NTFS last-access updates as changes,
  // so merely reading a source file (or an installed dependency directory) restarted the server.
  // A path counts as changed only when it is gone or written since the running server started.
  const isWrittenSinceStart = (path: string) => {
    try {
      const stats = NodeFS.statSync(path);
      return !stats.isDirectory() && Math.max(stats.mtimeMs, stats.ctimeMs) >= controller.startedAt;
    } catch {
      return true;
    }
  };

  const spawnServer = () => {
    controller.markChildStarted();
    const spawned = NodeChildProcess.spawn(process.execPath, [entry, ...process.argv.slice(2)], {
      cwd: serverDir,
      stdio: ["inherit", "inherit", "inherit", "ipc"],
      env: { ...process.env, MXCODE_DEV_WATCH_IPC: "1" },
    });
    child = spawned;
    spawned.on("error", (error) => console.error(error));
    spawned.on("message", (message) => controller.onChildMessage(message));
    spawned.on("exit", (code, signal) => {
      if (child === spawned) {
        child = undefined;
      }
      controller.onChildExit(code, signal);
    });
  };

  const controller = createDevWatchController({
    baseDir: serverDir,
    entry,
    hasChild: () => child !== undefined,
    stopChild: (signal) => {
      child?.kill(signal);
    },
    cleanupWatchers: () => {
      clearTimeout(debounce);
      for (const watcher of watchers) watcher.close();
    },
    onFinalExit: (exitCode) => {
      process.exitCode = exitCode;
    },
    startChild: () => spawnServer(),
  });

  const flush = () => {
    debounce = undefined;
    const changed = [...changedPaths].find(isWrittenSinceStart);
    changedPaths.clear();
    controller.onFileFlush(changed);
  };

  const onChange = (path: string) => {
    changedPaths.add(path);
    debounce ??= setTimeout(flush, 200);
  };

  // Watch only each workspace package's src and package.json, never its node_modules.
  for (const dir of packageDirs) {
    const src = NodePath.join(dir, "src");
    watchers.push(
      NodeFS.watch(dir, (_event, name) => {
        if (name === "package.json") onChange(NodePath.join(dir, name));
      }),
    );
    if (NodeFS.existsSync(src)) {
      watchers.push(
        NodeFS.watch(src, { recursive: true }, (_event, name) =>
          onChange(name ? NodePath.join(src, name) : src),
        ),
      );
    }
  }

  process.on("SIGINT", () => controller.stop("SIGINT"));
  process.on("SIGTERM", () => controller.stop("SIGTERM"));
  process.on("SIGHUP", () => controller.stop("SIGTERM"));

  spawnServer();
}
