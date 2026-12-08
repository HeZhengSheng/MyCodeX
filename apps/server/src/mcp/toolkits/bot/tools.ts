import { BotDispatchMode, BotId, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import { BotService } from "../../../bots/BotService.ts";
import { MAX_BOT_MENTIONS } from "../../../bots/BotDispatch.ts";
import { ProjectionStoreV2 } from "../../../orchestration-v2/ProjectionStore.ts";
import { ProjectService } from "../../../project/ProjectService.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const ListBots = Tool.make("t3_bots_list", {
  description:
    "List the IDs and availability of Bots on the current project session's environment.",
  success: Schema.Struct({
    bots: Schema.Array(Schema.Struct({ id: BotId, name: Schema.String, paused: Schema.Boolean })),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext, BotService],
})
  .annotate(Tool.Readonly, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const DispatchBots = Tool.make("t3_bots_dispatch", {
  description:
    "Ask or hand off a specific task to Bots and receive their replies in this project session. Use when the user asks for Bot collaboration. Use IDs from t3_bots_list. The server includes context from the current session and supplies project-scoped read tools.",
  parameters: Schema.Struct({
    botIds: Schema.Array(BotId).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_BOT_MENTIONS)),
    request: Schema.Trimmed.check(Schema.isMinLength(1), Schema.isMaxLength(12_000)),
    mode: Schema.optional(BotDispatchMode),
  }),
  success: Schema.Struct({ results: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    BotService,
    ProjectionStoreV2,
    ProjectService,
    ThreadManagementService,
  ],
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const BotToolkit = Toolkit.make(ListBots, DispatchBots);
