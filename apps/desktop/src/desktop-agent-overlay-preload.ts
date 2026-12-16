import type { DesktopAgentStateSnapshot, DesktopAgentUiAction } from "@t3tools/contracts";
import { contextBridge, ipcRenderer } from "electron";

import {
  DESKTOP_AGENT_OVERLAY_ACTION_CHANNEL,
  DESKTOP_AGENT_OVERLAY_INTERACTIVE_CHANNEL,
  DESKTOP_AGENT_OVERLAY_SNAPSHOT_CHANNEL,
} from "./ipc/channels.ts";

contextBridge.exposeInMainWorld("desktopAgentOverlay", {
  onSnapshot: (listener: (snapshot: DesktopAgentStateSnapshot) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, snapshot: unknown) => {
      if (typeof snapshot !== "object" || snapshot === null) return;
      listener(snapshot as DesktopAgentStateSnapshot);
    };
    ipcRenderer.on(DESKTOP_AGENT_OVERLAY_SNAPSHOT_CHANNEL, wrapped);
    return () => ipcRenderer.removeListener(DESKTOP_AGENT_OVERLAY_SNAPSHOT_CHANNEL, wrapped);
  },
  setInteractive: (interactive: boolean) => {
    ipcRenderer.send(DESKTOP_AGENT_OVERLAY_INTERACTIVE_CHANNEL, Boolean(interactive));
  },
  sendAction: (action: DesktopAgentUiAction) => {
    ipcRenderer.send(DESKTOP_AGENT_OVERLAY_ACTION_CHANNEL, action);
  },
});
