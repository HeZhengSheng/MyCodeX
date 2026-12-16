import {
  createDesktopAgentEnvironmentAtoms,
  type DesktopAgentClientStreamState,
  type DesktopAgentLiveTranscriptLine,
} from "@t3tools/client-runtime/state/desktopAgent";
import { type DesktopAgentStateSnapshot, type EnvironmentId } from "@t3tools/contracts";
import { useEffect, useEffectEvent } from "react";
import { useMessages } from "gt-react";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";
import { useAtomCommand } from "./use-atom-command";

export const desktopAgentEnvironment = createDesktopAgentEnvironmentAtoms(connectionAtomRuntime);

const EMPTY_DESKTOP_AGENT_SNAPSHOT: DesktopAgentStateSnapshot = {
  available: false,
  status: "idle",
  mode: "background",
  captureScope: "screen",
  targetApp: null,
  driveConsent: false,
  confirmations: true,
  activeTask: null,
  tasks: [],
  pendingConfirmation: null,
  lastReplyCard: null,
  lastSay: null,
  drawings: [],
  companion: { state: "idle" },
  live: { active: false, state: "idle", provider: "gemini-live:gemini-2.5-flash" },
  timings: [],
  frameSize: null,
  region: null,
};

export function useDesktopAgentState(environmentId: EnvironmentId | null): {
  readonly snapshot: DesktopAgentStateSnapshot;
  readonly streamState: DesktopAgentClientStreamState | null;
  readonly liveTranscripts: ReadonlyArray<DesktopAgentLiveTranscriptLine>;
  readonly loaded: boolean;
  readonly error: string | null;
  readonly refresh: () => void;
} {
  const resolve = useMessages();
  const query = useEnvironmentQuery(
    environmentId === null ? null : desktopAgentEnvironment.stream({ environmentId, input: {} }),
    resolve,
  );
  return {
    snapshot: query.data?.snapshot ?? EMPTY_DESKTOP_AGENT_SNAPSHOT,
    streamState: query.data,
    liveTranscripts: query.data?.liveTranscripts ?? [],
    loaded: query.data !== null && query.data.snapshot !== null,
    error: query.error,
    refresh: query.refresh,
  };
}

/**
 * Syncs live DesktopAgentStateSnapshot and speech events to Electron overlay/command-bar
 * and handles actions coming back from global shortcuts, tray, or the overlay pills.
 */
export function useDesktopAgentBridgeSync(
  environmentId: EnvironmentId | null,
  streamState: DesktopAgentClientStreamState | null,
  ttsMode: "off" | "system" | "openai",
  onOpenPanel?: () => void,
) {
  const runTask = useAtomCommand(desktopAgentEnvironment.runTask);
  const stop = useAtomCommand(desktopAgentEnvironment.stop);
  const setMode = useAtomCommand(desktopAgentEnvironment.setMode);
  const confirm = useAtomCommand(desktopAgentEnvironment.confirm);
  const clearDrawings = useAtomCommand(desktopAgentEnvironment.clearDrawings);
  const startLive = useAtomCommand(desktopAgentEnvironment.startLive);
  const stopLive = useAtomCommand(desktopAgentEnvironment.stopLive);
  const transcribe = useAtomCommand(desktopAgentEnvironment.transcribe);
  const snapshot = streamState?.snapshot ?? null;
  const liveActive = snapshot?.live.active ?? false;

  const handleBridgeAction = useEffectEvent(
    (
      action: Parameters<
        Parameters<NonNullable<typeof window.desktopBridge>["desktopAgent"]["onAction"]>[0]
      >[0],
    ) => {
      const bridge = window.desktopBridge?.desktopAgent;
      if (!bridge || environmentId === null) return;
      switch (action.type) {
        case "runTask":
          void runTask({ environmentId, input: { text: action.text } });
          break;
        case "stop":
          void bridge.stopSpeaking();
          void stop({ environmentId, input: {} });
          break;
        case "setMode":
          void setMode({ environmentId, input: { mode: action.mode } });
          break;
        case "confirm":
          void confirm({
            environmentId,
            input: { confirmationId: action.confirmationId, approved: action.approved },
          });
          break;
        case "clearDrawings":
          void clearDrawings({ environmentId, input: {} });
          break;
        case "toggleLive":
          if (liveActive) {
            void stopLive({ environmentId, input: {} });
          } else {
            void startLive({ environmentId, input: {} });
          }
          break;
        case "transcribeAudio":
          void transcribe({
            environmentId,
            input: {
              audioBase64: action.audioBase64,
              mimeType: action.mimeType,
              runTask: action.runTask,
            },
          });
          break;
        case "openMainPanel":
        case "toggleTalk":
          onOpenPanel?.();
          break;
      }
    },
  );

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- pushes snapshot across Electron IPC to native overlay & command bar windows
  useEffect(() => {
    if (!snapshot) return;
    void window.desktopBridge?.desktopAgent.syncSnapshot(snapshot);
  }, [snapshot]);

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- speaks streamed say events via Windows System.Speech when ttsMode=system
  useEffect(() => {
    const ev = streamState?.lastEvent;
    if (!ev || ev.type !== "say" || !ev.speak || ttsMode !== "system") return;
    void window.desktopBridge?.desktopAgent.speak(ev.text);
  }, [streamState?.lastEvent, ttsMode]);

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- subscribes to Electron main-process UI actions for the active environment
  useEffect(() => {
    const bridge = window.desktopBridge?.desktopAgent;
    if (!bridge || environmentId === null) return;
    return bridge.onAction(handleBridgeAction);
  }, [environmentId]);
}
