import { EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { BotCreateStudio } from "../components/bots/BotCreateStudio";

function BotCreateStudioRoute() {
  const { environmentId } = Route.useSearch();
  return <BotCreateStudio environmentId={environmentId} />;
}

export const Route = createFileRoute("/_chat/bots/new")({
  validateSearch: (search: Record<string, unknown>): { environmentId?: EnvironmentId } => {
    const env = search["environmentId"];
    if (typeof env === "string" && env.trim() !== "") {
      return { environmentId: EnvironmentId.make(env) };
    }
    return {};
  },
  component: BotCreateStudioRoute,
});
