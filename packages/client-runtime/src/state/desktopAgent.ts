import {
  type DesktopAgentStateSnapshot,
  type DesktopAgentStreamEvent,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Stream from "effect/Stream";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export interface DesktopAgentLiveTranscriptLine {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly final: boolean;
}

export interface DesktopAgentClientStreamState {
  readonly snapshot: DesktopAgentStateSnapshot | null;
  readonly lastEvent: DesktopAgentStreamEvent | null;
  readonly liveTranscripts: ReadonlyArray<DesktopAgentLiveTranscriptLine>;
}

const INITIAL_STREAM_STATE: DesktopAgentClientStreamState = {
  snapshot: null,
  lastEvent: null,
  liveTranscripts: [],
};

export function createDesktopAgentEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    stream: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:desktop-agent:stream",
      tag: WS_METHODS.desktopAgentSubscribe,
      transform: (stream) =>
        stream.pipe(
          Stream.scan(
            () => INITIAL_STREAM_STATE,
            (prev, event): DesktopAgentClientStreamState => {
              if (event.type === "snapshot") {
                return {
                  ...prev,
                  snapshot: event.snapshot,
                  lastEvent: event,
                };
              }
              if (event.type === "liveTranscript") {
                const line: DesktopAgentLiveTranscriptLine = {
                  role: event.role,
                  text: event.text,
                  final: event.final,
                };
                const nextLines =
                  prev.liveTranscripts.length > 0 && !prev.liveTranscripts.at(-1)?.final
                    ? [...prev.liveTranscripts.slice(0, -1), line]
                    : [...prev.liveTranscripts, line].slice(-20);
                return {
                  ...prev,
                  lastEvent: event,
                  liveTranscripts: nextLines,
                };
              }
              return {
                ...prev,
                lastEvent: event,
              };
            },
          ),
        ),
    }),
    getState: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:desktop-agent:get-state",
      tag: WS_METHODS.desktopAgentGetState,
    }),
    listWindows: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:list-windows",
      tag: WS_METHODS.desktopAgentListWindows,
    }),
    act: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:act",
      tag: WS_METHODS.desktopAgentAct,
    }),
    runTask: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:run-task",
      tag: WS_METHODS.desktopAgentRunTask,
    }),
    stop: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:stop",
      tag: WS_METHODS.desktopAgentStop,
    }),
    confirm: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:confirm",
      tag: WS_METHODS.desktopAgentConfirm,
    }),
    setMode: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:set-mode",
      tag: WS_METHODS.desktopAgentSetMode,
    }),
    clearDrawings: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:clear-drawings",
      tag: WS_METHODS.desktopAgentClearDrawings,
    }),
    listAppNotes: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:list-app-notes",
      tag: WS_METHODS.desktopAgentListAppNotes,
    }),
    addAppNote: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:add-app-note",
      tag: WS_METHODS.desktopAgentAddAppNote,
    }),
    removeAppNote: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:remove-app-note",
      tag: WS_METHODS.desktopAgentRemoveAppNote,
    }),
    clearAppNotes: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:clear-app-notes",
      tag: WS_METHODS.desktopAgentClearAppNotes,
    }),
    listModels: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:list-models",
      tag: WS_METHODS.desktopAgentListModels,
    }),
    doctor: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:doctor",
      tag: WS_METHODS.desktopAgentDoctor,
    }),
    bench: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:bench",
      tag: WS_METHODS.desktopAgentBench,
    }),
    listSpeechModels: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:list-speech-models",
      tag: WS_METHODS.desktopAgentListSpeechModels,
    }),
    installSpeechModel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:install-speech-model",
      tag: WS_METHODS.desktopAgentInstallSpeechModel,
    }),
    removeSpeechModel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:remove-speech-model",
      tag: WS_METHODS.desktopAgentRemoveSpeechModel,
    }),
    transcribe: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:transcribe",
      tag: WS_METHODS.desktopAgentTranscribe,
    }),
    startLive: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:start-live",
      tag: WS_METHODS.desktopAgentLiveStart,
    }),
    stopLive: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:stop-live",
      tag: WS_METHODS.desktopAgentLiveStop,
    }),
    sendLiveAudio: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-agent:send-live-audio",
      tag: WS_METHODS.desktopAgentLiveAudio,
    }),
  };
}
