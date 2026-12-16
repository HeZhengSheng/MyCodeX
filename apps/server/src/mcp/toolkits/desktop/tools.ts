import {
  DesktopAgentError,
  DesktopToolActInput,
  DesktopToolActResult,
  DesktopToolDecideInput,
  DesktopToolDecideResult,
  DesktopToolObserveInput,
  DesktopToolObserveResult,
  DesktopToolPointInput,
  DesktopToolPointResult,
  DesktopToolRunTaskInput,
  DesktopToolRunTaskResult,
  DesktopToolSetModeInput,
  DesktopToolSetModeResult,
  DesktopToolStopResult,
  DesktopToolTaskStatusInput,
  DesktopToolTaskStatusResult,
  DesktopToolTasksResult,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as DesktopAgentService from "../../../desktopAgent/DesktopAgentService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  DesktopAgentService.DesktopAgentService,
];

const DesktopToolFailure = Schema.Union([DesktopAgentError, OrchestratorMcpFailure]);

const DesktopObserveTool = Tool.make("desktop_observe", {
  description:
    "Capture the latest Windows desktop frame (JPEG), accessibility elements (#N), open windows, and active tasks.",
  parameters: DesktopToolObserveInput,
  success: DesktopToolObserveResult,
  failure: DesktopToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Observe desktop")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const DesktopRunTaskTool = Tool.make("desktop_run_task", {
  description:
    "Run a natural-language Windows desktop task through the fast streaming planner, safety gate, and executor.",
  parameters: DesktopToolRunTaskInput,
  success: DesktopToolRunTaskResult,
  failure: DesktopToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Run desktop task")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true);

const DesktopTaskStatusTool = Tool.make("desktop_task_status", {
  description: "Get the status and executed steps of one Windows desktop agent task by id.",
  parameters: DesktopToolTaskStatusInput,
  success: DesktopToolTaskStatusResult,
  failure: DesktopToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Get desktop task status")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const DesktopTasksTool = Tool.make("desktop_tasks", {
  description: "List recent Windows desktop agent tasks and any currently running task.",
  parameters: Schema.Struct({
    limit: Schema.optional(Schema.Int),
  }),
  success: DesktopToolTasksResult,
  failure: DesktopToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "List desktop tasks")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const DesktopActTool = Tool.make("desktop_act", {
  description:
    "Execute Freefall command lines (click, type, press, press #N, type #N, open, scroll, drag, box/arrow/answer) through the safety gate and active mode.",
  parameters: DesktopToolActInput,
  success: DesktopToolActResult,
  failure: DesktopToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Act on desktop")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true);

const DesktopDecideTool = Tool.make("desktop_decide", {
  description:
    "Ask the fast decision model a typed yes/no or choice question about the current screen.",
  parameters: DesktopToolDecideInput,
  success: DesktopToolDecideResult,
  failure: DesktopToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Decide on desktop state")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const DesktopPointTool = Tool.make("desktop_point", {
  description: "Resolve a mouse target instruction via the optional Dexter-1 pointer lane.",
  parameters: DesktopToolPointInput,
  success: DesktopToolPointResult,
  failure: DesktopToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Point on desktop")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const DesktopStopTool = Tool.make("desktop_stop", {
  description: "Immediately stop the Windows desktop agent and release all held keys and buttons.",
  parameters: Schema.Struct({
    reason: Schema.optional(Schema.String),
  }),
  success: DesktopToolStopResult,
  failure: DesktopToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Stop desktop agent")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const DesktopSetModeTool = Tool.make("desktop_set_mode", {
  description:
    "Switch the Windows desktop agent between dry-run, background, drive, and guide modes.",
  parameters: DesktopToolSetModeInput,
  success: DesktopToolSetModeResult,
  failure: DesktopToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Set desktop agent mode")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

export const DesktopToolkit = Toolkit.make(
  DesktopObserveTool,
  DesktopRunTaskTool,
  DesktopTaskStatusTool,
  DesktopTasksTool,
  DesktopActTool,
  DesktopDecideTool,
  DesktopPointTool,
  DesktopStopTool,
  DesktopSetModeTool,
);
