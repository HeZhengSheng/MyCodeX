import { createFileRoute } from "@tanstack/react-router";
import { DesktopAgentSettingsPanel } from "../components/settings/DesktopAgentSettings";

export const Route = createFileRoute("/_chat/settings/desktop-agent")({
  component: DesktopAgentSettingsPanel,
});
