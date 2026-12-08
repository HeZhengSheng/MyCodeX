import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { botDirectoryEntries } from "../../../bots/BotCollaborationTools.ts";
import { BOT_OWNER_SENDER, BotService } from "../../../bots/BotService.ts";
import { formatBotDispatchResults } from "../../../bots/BotDispatch.ts";
import { projectBotContext } from "../../../bots/ProjectBotCollaboration.ts";
import { ProjectionStoreV2 } from "../../../orchestration-v2/ProjectionStore.ts";
import { ProjectService } from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { BotToolkit } from "./tools.ts";

const handlers = {
  t3_bots_list: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const service = yield* BotService;
      const { bots } = yield* service.list;
      return { bots: botDirectoryEntries(bots) };
    }).pipe(
      Effect.mapError(
        (error) =>
          new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
      ),
    ),
  ),
  t3_bots_dispatch: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      if (!scope.thread || scope.thread.subagent || scope.client) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Only the main project session can call Bots.",
        });
      }
      const service = yield* BotService;
      const projectionStore = yield* ProjectionStoreV2;
      const projects = yield* ProjectService;
      const { context } = yield* projectBotContext({
        threadId: scope.thread.threadId,
        projectionStore,
        projects,
      }).pipe(
        Effect.mapError(
          (error) =>
            new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
        ),
      );
      const results = yield* service
        .dispatch({ ...input, context, sender: BOT_OWNER_SENDER })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
        );
      return { results: formatBotDispatchResults(results) };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof BotToolkit.tools>;

export const layer = McpToolAccess.toLayer(BotToolkit, handlers);
