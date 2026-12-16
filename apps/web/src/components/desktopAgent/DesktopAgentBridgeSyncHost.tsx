import type { EnvironmentId } from "@t3tools/contracts";

import { isElectron } from "~/env";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { useDesktopAgentBridgeSync, useDesktopAgentState } from "~/state/desktopAgent";

function DesktopAgentBridgeSyncInner(props: {
  readonly environmentId: EnvironmentId;
  readonly onOpenPanel?: (() => void) | undefined;
}) {
  const { streamState } = useDesktopAgentState(props.environmentId);
  const ttsMode =
    useEnvironmentSettings(props.environmentId, (s) => s.desktopAgent?.ttsMode) ?? "off";
  useDesktopAgentBridgeSync(props.environmentId, streamState, ttsMode, props.onOpenPanel);
  return null;
}

export function DesktopAgentBridgeSyncHost(props: {
  readonly environmentId: EnvironmentId | null;
  readonly onOpenPanel?: () => void;
}) {
  if (!isElectron || props.environmentId === null) return null;
  return (
    <DesktopAgentBridgeSyncInner
      environmentId={props.environmentId}
      onOpenPanel={props.onOpenPanel}
    />
  );
}
