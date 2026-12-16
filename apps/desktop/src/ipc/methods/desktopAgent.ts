import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { DesktopAgentStateSnapshot } from "@t3tools/contracts";

import * as DesktopAgentManager from "../../desktopAgent/DesktopAgentManager.ts";
import {
  DESKTOP_AGENT_SET_OVERLAY_VISIBLE_CHANNEL,
  DESKTOP_AGENT_SET_SHORTCUTS_CHANNEL,
  DESKTOP_AGENT_SPEAK_CHANNEL,
  DESKTOP_AGENT_STOP_SPEAKING_CHANNEL,
  DESKTOP_AGENT_SYNC_SNAPSHOT_CHANNEL,
  DESKTOP_AGENT_TOGGLE_COMMAND_BAR_CHANNEL,
} from "../channels.ts";

const decodeSnapshot = Schema.decodeUnknownEffect(DesktopAgentStateSnapshot);
const decodeBoolInput = Schema.decodeUnknownEffect(
  Schema.Struct({
    visible: Schema.optionalKey(Schema.Boolean),
    open: Schema.optionalKey(Schema.Boolean),
  }),
);
const decodeShortcutsInput = Schema.decodeUnknownEffect(
  Schema.Struct({
    toggleCommandBar: Schema.optionalKey(Schema.String),
    toggleTalk: Schema.optionalKey(Schema.String),
  }),
);
const decodeSpeakInput = Schema.decodeUnknownEffect(Schema.Struct({ text: Schema.String }));

export const syncDesktopAgentSnapshot = {
  channel: DESKTOP_AGENT_SYNC_SNAPSHOT_CHANNEL,
  handler: Effect.fn("desktop.ipc.syncDesktopAgentSnapshot")(function* (raw: unknown) {
    const snapshot = yield* decodeSnapshot(raw);
    const manager = yield* DesktopAgentManager.DesktopAgentManager;
    yield* manager.syncSnapshot(snapshot);
  }),
};

export const setDesktopAgentOverlayVisible = {
  channel: DESKTOP_AGENT_SET_OVERLAY_VISIBLE_CHANNEL,
  handler: Effect.fn("desktop.ipc.setDesktopAgentOverlayVisible")(function* (raw: unknown) {
    const input = yield* decodeBoolInput(raw);
    const manager = yield* DesktopAgentManager.DesktopAgentManager;
    yield* manager.setOverlayVisible(input.visible ?? true);
  }),
};

export const toggleDesktopAgentCommandBar = {
  channel: DESKTOP_AGENT_TOGGLE_COMMAND_BAR_CHANNEL,
  handler: Effect.fn("desktop.ipc.toggleDesktopAgentCommandBar")(function* (raw: unknown) {
    const input = yield* decodeBoolInput(raw ?? {});
    const manager = yield* DesktopAgentManager.DesktopAgentManager;
    return yield* manager.toggleCommandBar(input.open);
  }),
};

export const setDesktopAgentShortcuts = {
  channel: DESKTOP_AGENT_SET_SHORTCUTS_CHANNEL,
  handler: Effect.fn("desktop.ipc.setDesktopAgentShortcuts")(function* (raw: unknown) {
    const input = yield* decodeShortcutsInput(raw ?? {});
    const manager = yield* DesktopAgentManager.DesktopAgentManager;
    return yield* manager.setShortcuts(input);
  }),
};

export const speakDesktopAgentText = {
  channel: DESKTOP_AGENT_SPEAK_CHANNEL,
  handler: Effect.fn("desktop.ipc.speakDesktopAgentText")(function* (raw: unknown) {
    const input = yield* decodeSpeakInput(raw);
    const manager = yield* DesktopAgentManager.DesktopAgentManager;
    yield* manager.speak(input.text);
  }),
};

export const stopDesktopAgentSpeech = {
  channel: DESKTOP_AGENT_STOP_SPEAKING_CHANNEL,
  handler: Effect.fn("desktop.ipc.stopDesktopAgentSpeech")(function* () {
    const manager = yield* DesktopAgentManager.DesktopAgentManager;
    yield* manager.stopSpeaking;
  }),
};
