// @effect-diagnostics globalTimers:off -- WebSocket handshake timeout outside Effect runtime.
import { WebSocket, type ErrorEvent, type MessageEvent } from "undici";
import type { DesktopAgentSettings } from "@t3tools/contracts";

export interface PointerLaneResult {
  readonly ok: boolean;
  readonly commandLine: string | null;
  readonly x: number | null;
  readonly y: number | null;
  readonly via: string;
  readonly error?: string;
}

function validateDexterUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  const isLoopback = host === "127.0.0.1" || host === "::1" || host === "localhost";
  if (
    parsed.protocol === "ws:" &&
    !isLoopback &&
    process.env.FREEFALL_DEXTER_ALLOW_CLEARTEXT !== "1"
  ) {
    throw new Error(
      `Refusing cleartext ws:// Dexter pointer connection to non-loopback host '${parsed.hostname}'. Use wss:// or an SSH tunnel.`,
    );
  }
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new Error(`Unsupported Dexter URL protocol '${parsed.protocol}'.`);
  }
  return parsed;
}

export async function queryPointerLane(input: {
  readonly instruction: string;
  readonly frameJpegBase64: string;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly settings: DesktopAgentSettings;
}): Promise<PointerLaneResult> {
  if (input.settings.pointerLane !== "dexter") {
    return {
      ok: false,
      commandLine: null,
      x: null,
      y: null,
      via: "disabled",
      error: "Pointer lane is disabled. Enable Dexter-1 in Settings > Desktop Agent.",
    };
  }

  const url = validateDexterUrl(input.settings.dexterUrl || "ws://127.0.0.1:8769/ws");
  const apiKey =
    typeof input.settings.dexterApiKey === "string" &&
    input.settings.dexterApiKey.trim() &&
    !input.settings.dexterApiKey.includes("••")
      ? input.settings.dexterApiKey.trim()
      : process.env.FREEFALL_DEXTER_KEY;

  return new Promise<PointerLaneResult>((resolve) => {
    const ws = new WebSocket(
      url.toString(),
      apiKey ? { headers: { Authorization: `Bearer ${apiKey}` } } : undefined,
    );
    const timer = setTimeout(() => {
      ws.close();
      resolve({
        ok: false,
        commandLine: null,
        x: null,
        y: null,
        via: "dexter",
        error: "Dexter pointer request timed out.",
      });
    }, 8000);

    ws.addEventListener("open", () => {
      ws.send(
        JSON.stringify({
          type: "point",
          instruction: input.instruction,
          image_base64: input.frameJpegBase64,
          width: input.frameWidth,
          height: input.frameHeight,
        }),
      );
    });

    ws.addEventListener("message", (event: MessageEvent) => {
      clearTimeout(timer);
      ws.close();
      try {
        const parsed = JSON.parse(String(event.data)) as {
          x?: number;
          y?: number;
          command?: string;
          error?: string;
        };
        if (parsed.error) {
          resolve({
            ok: false,
            commandLine: null,
            x: null,
            y: null,
            via: "dexter",
            error: parsed.error,
          });
          return;
        }
        const x = typeof parsed.x === "number" ? Math.round(parsed.x) : null;
        const y = typeof parsed.y === "number" ? Math.round(parsed.y) : null;
        const commandLine = parsed.command ?? (x !== null && y !== null ? `click ${x} ${y}` : null);
        resolve({
          ok: commandLine !== null,
          commandLine,
          x,
          y,
          via: "dexter",
          ...(commandLine === null ? { error: "Dexter returned no coordinates" } : {}),
        });
      } catch (err) {
        resolve({
          ok: false,
          commandLine: null,
          x: null,
          y: null,
          via: "dexter",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    ws.addEventListener("error", (err: ErrorEvent) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        commandLine: null,
        x: null,
        y: null,
        via: "dexter",
        error: err.message || "WebSocket error",
      });
    });
  });
}
