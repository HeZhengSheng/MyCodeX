import * as Effect from "effect/Effect";
import * as DesktopAgentService from "../../../desktopAgent/DesktopAgentService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { DesktopToolkit } from "./tools.ts";

const handlers = {
  desktop_observe: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const service = yield* DesktopAgentService.DesktopAgentService;
      return yield* service.observe({
        ...(input.displayId !== undefined ? { displayId: input.displayId } : {}),
        ...(input.includeElements !== undefined ? { includeElements: input.includeElements } : {}),
        ...(input.targetApp !== undefined ? { targetApp: input.targetApp } : {}),
      });
    }),
  ),
  desktop_run_task: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const service = yield* DesktopAgentService.DesktopAgentService;
      const task = yield* service.runTask({
        text: input.text,
        ...(input.mode !== undefined ? { mode: input.mode } : {}),
        ...(input.targetApp !== undefined ? { targetApp: input.targetApp } : {}),
        ...(input.provider !== undefined ? { provider: input.provider } : {}),
        ...(input.decider !== undefined ? { decider: input.decider } : {}),
      });
      return { task };
    }),
  ),
  desktop_task_status: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const service = yield* DesktopAgentService.DesktopAgentService;
      const snap = yield* service.getState;
      const found =
        snap.activeTask?.id === input.taskId
          ? snap.activeTask
          : (snap.tasks.find((t) => t.id === input.taskId) ?? null);
      return { task: found };
    }),
  ),
  desktop_tasks: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const service = yield* DesktopAgentService.DesktopAgentService;
      const snap = yield* service.getState;
      const limit = input.limit ?? 20;
      return {
        tasks: snap.tasks.slice(0, limit),
        activeTask: snap.activeTask,
      };
    }),
  ),
  desktop_act: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const service = yield* DesktopAgentService.DesktopAgentService;
      return yield* service.act({
        lines: input.lines,
        ...(input.mode !== undefined ? { mode: input.mode } : {}),
        ...(input.targetApp !== undefined ? { targetApp: input.targetApp } : {}),
      });
    }),
  ),
  desktop_decide: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const service = yield* DesktopAgentService.DesktopAgentService;
      return yield* service.decide({
        question: input.question,
        ...(input.kind !== undefined ? { kind: input.kind } : {}),
        ...(input.choices !== undefined ? { choices: input.choices } : {}),
      });
    }),
  ),
  desktop_point: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const service = yield* DesktopAgentService.DesktopAgentService;
      return yield* service.point({
        instruction: input.instruction,
        ...(input.targetApp !== undefined ? { targetApp: input.targetApp } : {}),
      });
    }),
  ),
  desktop_stop: McpToolAccess.writes((_input) =>
    Effect.gen(function* () {
      const service = yield* DesktopAgentService.DesktopAgentService;
      return yield* service.stop;
    }),
  ),
  desktop_set_mode: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const service = yield* DesktopAgentService.DesktopAgentService;
      return yield* service.setMode({
        mode: input.mode,
        ...(input.targetApp !== undefined ? { targetApp: input.targetApp } : {}),
        ...(input.captureScope !== undefined ? { captureScope: input.captureScope } : {}),
      });
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof DesktopToolkit.tools>;

export const layer = McpToolAccess.toLayer(DesktopToolkit, handlers);
