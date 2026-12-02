import { DesktopAutoStartStateSchema } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopAutoStart from "../../app/DesktopAutoStart.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

export const getAutoStartState = makeIpcMethod({
  channel: IpcChannels.GET_AUTO_START_STATE_CHANNEL,
  payload: Schema.Void,
  result: DesktopAutoStartStateSchema,
  handler: Effect.fn("desktop.ipc.autoStart.getState")(function* () {
    return yield* (yield* DesktopAutoStart.DesktopAutoStart).getState;
  }),
});

export const setAutoStartEnabled = makeIpcMethod({
  channel: IpcChannels.SET_AUTO_START_ENABLED_CHANNEL,
  payload: Schema.Struct({ enabled: Schema.Boolean }),
  result: DesktopAutoStartStateSchema,
  handler: Effect.fn("desktop.ipc.autoStart.setEnabled")(function* ({ enabled }) {
    return yield* (yield* DesktopAutoStart.DesktopAutoStart).setEnabled(enabled);
  }),
});
