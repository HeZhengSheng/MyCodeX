import { BotId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { BotWorkspacePanel } from "../components/bots/BotWorkspacePanel";

function BotWorkspaceRoute() {
  const { botId } = Route.useParams();
  return <BotWorkspacePanel botId={BotId.make(botId)} />;
}

export const Route = createFileRoute("/_chat/bots/$botId")({
  component: BotWorkspaceRoute,
});
