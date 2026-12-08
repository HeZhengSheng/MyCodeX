import { BotId, EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { BotWorkspacePanel } from "../components/bots/BotWorkspacePanel";

function BotWorkspaceRoute() {
  const { botId } = Route.useParams();
  const { environmentId } = Route.useSearch();
  return (
    <BotWorkspacePanel
      key={`${environmentId ?? ""}:${botId}`}
      botId={BotId.make(botId)}
      environmentId={environmentId}
    />
  );
}

export const Route = createFileRoute("/_chat/bots/$botId")({
  validateSearch: (search: Record<string, unknown>): { environmentId?: EnvironmentId } =>
    typeof search["environmentId"] === "string" && search["environmentId"].trim() !== ""
      ? { environmentId: EnvironmentId.make(search["environmentId"]) }
      : {},
  component: BotWorkspaceRoute,
});
