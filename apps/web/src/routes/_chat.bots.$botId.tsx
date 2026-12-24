import { BotId, BotSessionId, EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { BotWorkspacePanel } from "../components/bots/BotWorkspacePanel";

function BotWorkspaceRoute() {
  const { botId } = Route.useParams();
  const { environmentId, sessionId, collaborationId, inspector } = Route.useSearch();
  return (
    <BotWorkspacePanel
      key={`${environmentId ?? ""}:${botId}`}
      botId={BotId.make(botId)}
      environmentId={environmentId}
      sessionId={sessionId}
      collaborationId={collaborationId}
      initialInspectorOpen={inspector === "1"}
    />
  );
}

export const Route = createFileRoute("/_chat/bots/$botId")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    environmentId?: EnvironmentId;
    sessionId?: BotSessionId;
    collaborationId?: string;
    inspector?: string;
  } => ({
    ...(typeof search["environmentId"] === "string" && search["environmentId"].trim() !== ""
      ? { environmentId: EnvironmentId.make(search["environmentId"]) }
      : {}),
    ...(typeof search["sessionId"] === "string" && search["sessionId"].trim() !== ""
      ? { sessionId: BotSessionId.make(search["sessionId"]) }
      : {}),
    ...(typeof search["collaborationId"] === "string" && search["collaborationId"].trim() !== ""
      ? { collaborationId: search["collaborationId"] }
      : {}),
    ...(search["inspector"] === "1" ? { inspector: "1" } : {}),
  }),
  component: BotWorkspaceRoute,
});
