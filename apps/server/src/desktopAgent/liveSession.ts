// @effect-diagnostics globalTimers:off -- Realtime WebSocket handshake timeout outside Effect runtime.
import { WebSocket, type ErrorEvent, type MessageEvent } from "undici";
import type { DesktopAgentLiveSnapshot, DesktopAgentSettings } from "@t3tools/contracts";
import { parseProviderSpec, resolveApiKey } from "./providers.ts";
import { isLocalOnlyStt } from "./speech.ts";

export interface LiveSessionCallbacks {
  readonly onState: (snapshot: DesktopAgentLiveSnapshot) => void;
  readonly onTranscript: (role: "user" | "assistant", text: string, final: boolean) => void;
  readonly onToolCall: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
}

export class LiveRealtimeSession {
  private ws: WebSocket | null = null;
  private snapshot: DesktopAgentLiveSnapshot;
  private readonly callbacks: LiveSessionCallbacks;

  constructor(provider: string, callbacks: LiveSessionCallbacks) {
    this.callbacks = callbacks;
    this.snapshot = {
      active: false,
      state: "idle",
      provider,
    };
  }

  getSnapshot(): DesktopAgentLiveSnapshot {
    return this.snapshot;
  }

  private setSnapshot(next: Partial<DesktopAgentLiveSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next };
    this.callbacks.onState(this.snapshot);
  }

  async start(settings: DesktopAgentSettings, providerOverride?: string): Promise<void> {
    if (isLocalOnlyStt(settings.sttProvider)) {
      throw new Error(
        "Live mode is refused while local-only voice ('Voice stays on this PC') is enabled, because Live streams microphone audio to the model provider.",
      );
    }

    const spec = providerOverride || settings.liveProvider || "gemini-live:gemini-2.5-flash";
    const { vendor, model } = parseProviderSpec(spec);

    if (vendor === "fake") {
      this.setSnapshot({ active: true, state: "listening", provider: spec });
      return;
    }

    const apiKey = resolveApiKey(vendor, settings);
    if (!apiKey) {
      throw new Error(`Missing API key for Live provider '${vendor}'.`);
    }

    this.stop();
    this.setSnapshot({ active: true, state: "connecting", provider: spec });

    if (vendor === "gemini-live") {
      const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error("Gemini Live connection timed out")),
          8000,
        );
        ws.addEventListener("open", () => {
          clearTimeout(timeout);
          ws.send(
            JSON.stringify({
              setup: {
                model: `models/${model || "gemini-2.5-flash"}`,
                generationConfig: { responseModalities: ["TEXT"] },
                tools: [
                  {
                    functionDeclarations: [
                      {
                        name: "act",
                        description: "Run Freefall line commands on Windows",
                        parameters: {
                          type: "object",
                          properties: { lines: { type: "string" } },
                          required: ["lines"],
                        },
                      },
                      {
                        name: "find",
                        description: "Locate an accessibility or visual target on screen",
                        parameters: {
                          type: "object",
                          properties: { description: { type: "string" } },
                          required: ["description"],
                        },
                      },
                      {
                        name: "check",
                        description: "Ask the decision model whether a condition holds",
                        parameters: {
                          type: "object",
                          properties: { question: { type: "string" } },
                          required: ["question"],
                        },
                      },
                      {
                        name: "say",
                        description: "Show a short reply to the user",
                        parameters: {
                          type: "object",
                          properties: { text: { type: "string" } },
                          required: ["text"],
                        },
                      },
                      {
                        name: "task",
                        description: "Delegate a multi-step task to the regular planner",
                        parameters: {
                          type: "object",
                          properties: { op: { type: "string" }, text: { type: "string" } },
                          required: ["op"],
                        },
                      },
                    ],
                  },
                ],
              },
            }),
          );
          this.setSnapshot({ active: true, state: "listening", provider: spec });
          resolve();
        });
        ws.addEventListener("message", (event: MessageEvent) => {
          void this.handleGeminiMessage(String(event.data));
        });
        ws.addEventListener("error", (err: ErrorEvent) => {
          clearTimeout(timeout);
          this.setSnapshot({
            active: false,
            state: "error",
            error: err.message || "WebSocket error",
          });
          reject(new Error(err.message || "Gemini Live WebSocket error"));
        });
        ws.addEventListener("close", () => {
          if (this.ws === ws) {
            this.ws = null;
            this.setSnapshot({ active: false, state: "idle" });
          }
        });
      });
      return;
    }

    if (vendor === "openai-realtime") {
      const wsUrl = `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model || "gpt-4o-realtime-preview")}`;
      const ws = new WebSocket(wsUrl, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "OpenAI-Beta": "realtime=v1",
        },
      });
      this.ws = ws;
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error("OpenAI Realtime connection timed out")),
          8000,
        );
        ws.addEventListener("open", () => {
          clearTimeout(timeout);
          this.setSnapshot({ active: true, state: "listening", provider: spec });
          resolve();
        });
        ws.addEventListener("message", (event: MessageEvent) => {
          void this.handleOpenAiRealtimeMessage(String(event.data));
        });
        ws.addEventListener("error", (err: ErrorEvent) => {
          clearTimeout(timeout);
          this.setSnapshot({
            active: false,
            state: "error",
            error: err.message || "WebSocket error",
          });
          reject(new Error(err.message || "OpenAI Realtime WebSocket error"));
        });
        ws.addEventListener("close", () => {
          if (this.ws === ws) {
            this.ws = null;
            this.setSnapshot({ active: false, state: "idle" });
          }
        });
      });
      return;
    }

    throw new Error(
      `Unsupported Live provider '${vendor}'. Use gemini-live:<model> or openai-realtime:<model>.`,
    );
  }

  private async handleGeminiMessage(raw: string): Promise<void> {
    try {
      const msg = JSON.parse(raw) as {
        serverContent?: { modelTurn?: { parts?: Array<{ text?: string }> } };
        toolCall?: {
          functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>;
        };
      };
      const parts = msg.serverContent?.modelTurn?.parts ?? [];
      for (const p of parts) {
        if (typeof p.text === "string" && p.text.trim()) {
          this.callbacks.onTranscript("assistant", p.text, true);
        }
      }
      const calls = msg.toolCall?.functionCalls ?? [];
      for (const call of calls) {
        if (!call.name) continue;
        this.setSnapshot({ state: "acting" });
        const result = await this.callbacks.onToolCall(call.name, call.args ?? {});
        this.ws?.send(
          JSON.stringify({
            toolResponse: {
              functionResponses: [
                {
                  id: call.id,
                  name: call.name,
                  response: result,
                },
              ],
            },
          }),
        );
        this.setSnapshot({ state: "listening" });
      }
    } catch {}
  }

  private async handleOpenAiRealtimeMessage(raw: string): Promise<void> {
    try {
      const msg = JSON.parse(raw) as {
        type?: string;
        transcript?: string;
        delta?: string;
        name?: string;
        arguments?: string;
        call_id?: string;
      };
      if (msg.type === "response.text.delta" && msg.delta) {
        this.callbacks.onTranscript("assistant", msg.delta, false);
      } else if (
        msg.type === "conversation.item.input_audio_transcription.completed" &&
        msg.transcript
      ) {
        this.callbacks.onTranscript("user", msg.transcript, true);
      } else if (msg.type === "response.function_call_arguments.done" && msg.name) {
        this.setSnapshot({ state: "acting" });
        const args = msg.arguments ? (JSON.parse(msg.arguments) as Record<string, unknown>) : {};
        const result = await this.callbacks.onToolCall(msg.name, args);
        this.ws?.send(
          JSON.stringify({
            type: "conversation.item.create",
            item: {
              type: "function_call_output",
              call_id: msg.call_id,
              output: JSON.stringify(result),
            },
          }),
        );
        this.setSnapshot({ state: "listening" });
      }
    } catch {}
  }

  sendFrame(jpegBase64: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.snapshot.provider.startsWith("gemini-live")) {
      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            mediaChunks: [{ mimeType: "image/jpeg", data: jpegBase64 }],
          },
        }),
      );
    }
  }

  sendAudioPcm16(pcm16Base64: string, sampleRate = 16000): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.snapshot.provider.startsWith("gemini-live")) {
      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            mediaChunks: [{ mimeType: `audio/pcm;rate=${sampleRate}`, data: pcm16Base64 }],
          },
        }),
      );
    } else if (this.snapshot.provider.startsWith("openai-realtime")) {
      this.ws.send(
        JSON.stringify({
          type: "input_audio_buffer.append",
          audio: pcm16Base64,
        }),
      );
    }
  }

  stop(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.setSnapshot({ active: false, state: "idle" });
  }
}
