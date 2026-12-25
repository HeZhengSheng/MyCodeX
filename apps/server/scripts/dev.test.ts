import { describe, expect, it } from "vite-plus/test";

import { createDevWatchController } from "./dev.ts";

describe("createDevWatchController", () => {
  it("defers restart when bot tasks are running and restarts automatically once idle", () => {
    const logs: string[] = [];
    const started: number[] = [];
    const stopped: Array<NodeJS.Signals> = [];
    let hasChild = true;
    let currentTime = 1_000;

    const controller = createDevWatchController({
      baseDir: "/repo/apps/server",
      entry: "src/bin.ts",
      now: () => currentTime,
      log: (msg) => logs.push(msg),
      hasChild: () => hasChild,
      startChild: () => {
        hasChild = true;
        started.push(currentTime);
        controller.markChildStarted();
      },
      stopChild: (signal) => {
        stopped.push(signal);
      },
      cleanupWatchers: () => {},
    });

    controller.markChildStarted();
    controller.onChildMessage({ type: "mxcode:dev-bot-activity", activeCount: 2 });

    const changedPath = "/repo/apps/server/src/bots/BotRunner.ts";
    currentTime = 2_000;
    controller.onFileFlush(changedPath);

    expect(stopped).toEqual([]);
    expect(controller.restartPending).toBe(false);
    expect(controller.deferredChangedPath).toBe(changedPath);
    expect(logs.some((line) => line.includes("当前有 2 个任务运行中"))).toBe(true);

    // Partial completion (still 1 active) must continue waiting.
    controller.onChildMessage({ type: "mxcode:dev-bot-activity", activeCount: 1 });
    expect(stopped).toEqual([]);

    // Dropping to 0 immediately triggers the deferred restart.
    currentTime = 3_000;
    controller.onChildMessage({ type: "mxcode:dev-bot-activity", activeCount: 0 });
    expect(stopped).toEqual(["SIGTERM"]);
    expect(controller.restartPending).toBe(true);

    hasChild = false;
    controller.onChildExit(0, "SIGTERM");
    expect(started).toEqual([3_000]);
    expect(controller.deferredChangedPath).toBeUndefined();
    expect(controller.restartPending).toBe(false);
  });

  it("allows immediate manual stop even when bot tasks are active and restart is deferred", () => {
    const stopped: Array<NodeJS.Signals> = [];
    let finalCode: number | undefined;
    let watchersCleaned = false;

    const controller = createDevWatchController({
      baseDir: "/repo/apps/server",
      entry: "src/bin.ts",
      log: () => {},
      hasChild: () => true,
      startChild: () => {
        throw new Error("should not restart while stopping");
      },
      stopChild: (signal) => {
        stopped.push(signal);
      },
      cleanupWatchers: () => {
        watchersCleaned = true;
      },
      onFinalExit: (code) => {
        finalCode = code;
      },
    });

    controller.markChildStarted();
    controller.onChildMessage({ type: "mxcode:dev-bot-activity", activeCount: 1 });
    controller.onFileFlush("/repo/apps/server/src/ws.ts");
    expect(controller.deferredChangedPath).toBe("/repo/apps/server/src/ws.ts");

    controller.stop("SIGINT");
    expect(watchersCleaned).toBe(true);
    expect(stopped).toEqual(["SIGINT"]);
    expect(controller.stopping).toBe(true);
    expect(controller.deferredChangedPath).toBeUndefined();

    controller.onChildExit(0, null);
    expect(finalCode).toBe(0);
  });
});
