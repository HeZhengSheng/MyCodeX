import { createFileRoute } from "@tanstack/react-router";

import { BotsImSettingsPanel } from "../components/settings/BotsImSettingsPanel";

function SettingsBotsRoute() {
  return <BotsImSettingsPanel />;
}

export const Route = createFileRoute("/_chat/settings/bots")({
  component: SettingsBotsRoute,
});
