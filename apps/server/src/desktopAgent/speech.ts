// @effect-diagnostics nodeBuiltinImport:off globalFetch:off -- Streaming model file download, SHA-256 verification, and multipart STT HTTP requests.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  DesktopAgentSettings,
  DesktopAgentSpeechModelId,
  DesktopAgentSpeechModelInfo,
} from "@t3tools/contracts";
import { resolveApiKey } from "./providers.ts";
import { redactSecrets } from "./safetyGate.ts";

export interface SpeechModelSpec {
  readonly id: DesktopAgentSpeechModelId;
  readonly label: string;
  readonly sizeMb: number;
  readonly notes: string;
  readonly url: string;
  readonly filename: string;
  readonly sha256?: string;
}

const SPEECH_MODELS: ReadonlyArray<SpeechModelSpec> = [
  {
    id: "parakeet:v3",
    label: "NVIDIA Parakeet TDT v3 (ONNX)",
    sizeMb: 670,
    notes: "Recommended, 25 European languages",
    url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/encoder-model.int8.onnx",
    filename: "encoder-model.int8.onnx",
  },
  {
    id: "canary:180m-flash",
    label: "NVIDIA Canary 180M Flash (ONNX)",
    sizeMb: 580,
    notes: "English, French, German, Spanish",
    url: "https://huggingface.co/istupakov/canary-180m-flash-onnx/resolve/main/encoder-model.int8.onnx",
    filename: "encoder-model.int8.onnx",
  },
  {
    id: "whisper:small",
    label: "Whisper Small (ONNX)",
    sizeMb: 250,
    notes: "99 languages, compact",
    url: "https://huggingface.co/onnx-community/whisper-small/resolve/main/onnx/encoder_model_quantized.onnx",
    filename: "encoder_model_quantized.onnx",
  },
  {
    id: "whisper:turbo",
    label: "Whisper Large v3 Turbo (ONNX)",
    sizeMb: 1100,
    notes: "99 languages, highest accuracy",
    url: "https://huggingface.co/onnx-community/whisper-large-v3-turbo/resolve/main/onnx/encoder_model_quantized.onnx",
    filename: "encoder_model_quantized.onnx",
  },
];

function assertStrictLoopbackUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (host !== "127.0.0.1" && host !== "::1") {
    throw new Error(
      `Local Whisper refuses non-loopback host '${parsed.hostname}'; only 127.0.0.1 or ::1 is allowed.`,
    );
  }
  return parsed;
}

export function isLocalOnlyStt(stt: DesktopAgentSettings["sttProvider"]): boolean {
  return (
    stt === "whisper-local" ||
    stt === "parakeet:v3" ||
    stt === "canary:180m-flash" ||
    stt === "whisper:small" ||
    stt === "whisper:turbo"
  );
}

export class SpeechModelManager {
  private readonly baseDir: string;
  private readonly progress = new Map<
    DesktopAgentSpeechModelId,
    { downloading: boolean; progressPct: number; error?: string }
  >();

  constructor(baseDir: string) {
    this.baseDir = baseDir;
  }

  private modelDir(id: DesktopAgentSpeechModelId): string {
    return NodePath.join(this.baseDir, id.replace(":", "-"));
  }

  list(): DesktopAgentSpeechModelInfo[] {
    return SPEECH_MODELS.map((spec) => {
      const dir = this.modelDir(spec.id);
      const file = NodePath.join(dir, spec.filename);
      const installed = NodeFS.existsSync(file);
      const state = this.progress.get(spec.id);
      return {
        id: spec.id,
        label: spec.label,
        sizeMb: spec.sizeMb,
        notes: spec.notes,
        installed,
        downloading: state?.downloading ?? false,
        progressPct: installed ? 100 : (state?.progressPct ?? 0),
        ...(installed ? { path: dir } : {}),
        ...(state?.error ? { error: state.error } : {}),
      };
    });
  }

  async install(id: DesktopAgentSpeechModelId): Promise<DesktopAgentSpeechModelInfo> {
    const spec = SPEECH_MODELS.find((m) => m.id === id);
    if (!spec) throw new Error(`Unknown speech model '${id}'`);
    const dir = this.modelDir(id);
    const target = NodePath.join(dir, spec.filename);
    const tmpTarget = `${target}.part`;
    await NodeFS.promises.mkdir(dir, { recursive: true });
    this.progress.set(id, { downloading: true, progressPct: 0 });
    try {
      const resp = await fetch(spec.url, { signal: AbortSignal.timeout(10 * 60_000) });
      if (!resp.ok || !resp.body) {
        throw new Error(`Download failed with HTTP ${resp.status}`);
      }
      const total = Number(resp.headers.get("content-length") ?? 0);
      const hash = NodeCrypto.createHash("sha256");
      const out = NodeFS.createWriteStream(tmpTarget);
      const reader = resp.body.getReader();
      let received = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          hash.update(value);
          out.write(value);
          if (total > 0) {
            this.progress.set(id, {
              downloading: true,
              progressPct: Math.min(99, Math.round((received / total) * 100)),
            });
          }
        }
      } finally {
        await new Promise<void>((resolve) => out.end(resolve));
      }
      const digest = hash.digest("hex");
      if (spec.sha256 && digest !== spec.sha256) {
        await NodeFS.promises.unlink(tmpTarget).catch(() => undefined);
        throw new Error(`SHA-256 mismatch for ${id}`);
      }
      await NodeFS.promises.rename(tmpTarget, target);
      this.progress.set(id, { downloading: false, progressPct: 100 });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.progress.set(id, { downloading: false, progressPct: 0, error: message });
      throw err;
    }
    return this.list().find((m) => m.id === id)!;
  }

  async remove(id: DesktopAgentSpeechModelId): Promise<boolean> {
    const dir = this.modelDir(id);
    if (!NodeFS.existsSync(dir)) return false;
    await NodeFS.promises.rm(dir, { recursive: true, force: true });
    this.progress.delete(id);
    return true;
  }
}

export async function transcribeAudio(input: {
  readonly audioBase64: string;
  readonly mimeType: string;
  readonly settings: DesktopAgentSettings;
  readonly secrets: ReadonlyArray<string>;
}): Promise<string> {
  const provider = input.settings.sttProvider;
  if (provider === "off") {
    throw new Error("Speech-to-text is turned off in Settings > Desktop Agent.");
  }

  const audioBytes = Buffer.from(input.audioBase64, "base64");
  const lang = input.settings.sttLanguage.trim();

  if (provider === "whisper-local") {
    const base = assertStrictLoopbackUrl(
      input.settings.whisperLocalBaseUrl || "http://127.0.0.1:8178/v1",
    );
    const url = `${base.toString().replace(/\/+$/, "")}/audio/transcriptions`;
    const form = new FormData();
    form.append("file", new Blob([audioBytes], { type: input.mimeType }), "audio.wav");
    form.append("model", "whisper-1");
    if (lang) form.append("language", lang);
    const resp = await fetch(url, {
      method: "POST",
      redirect: "error",
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) {
      throw new Error(
        `Local Whisper failed (${resp.status}): ${(await resp.text()).slice(0, 200)}`,
      );
    }
    const json = (await resp.json()) as { text?: string };
    return (json.text ?? "").trim();
  }

  if (provider === "openai" || provider === "deepseek") {
    const key = resolveApiKey(provider, input.settings);
    if (!key) throw new Error(`Missing API key for STT provider '${provider}'.`);
    const url =
      provider === "deepseek"
        ? "https://api.deepseek.com/v1/audio/transcriptions"
        : "https://api.openai.com/v1/audio/transcriptions";
    const form = new FormData();
    form.append("file", new Blob([audioBytes], { type: input.mimeType }), "audio.wav");
    form.append("model", provider === "deepseek" ? "deepseek-asr" : "gpt-4o-mini-transcribe");
    if (lang) form.append("language", lang);
    const resp = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) {
      const msg = redactSecrets(await resp.text(), input.secrets);
      throw new Error(`STT ${resp.status}: ${msg.slice(0, 200)}`);
    }
    const json = (await resp.json()) as { text?: string };
    return (json.text ?? "").trim();
  }

  if (provider === "gemini") {
    const key = resolveApiKey("gemini", input.settings);
    if (!key) throw new Error("Missing Gemini API key for speech-to-text.");
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`;
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: lang
                  ? `Transcribe this spoken request verbatim in language '${lang}'. Output only the transcript.`
                  : "Transcribe this spoken request verbatim. Output only the transcript.",
              },
              { inlineData: { mimeType: input.mimeType, data: input.audioBase64 } },
            ],
          },
        ],
      }),
    });
    if (!resp.ok) {
      const msg = redactSecrets(await resp.text(), input.secrets);
      throw new Error(`Gemini STT ${resp.status}: ${msg.slice(0, 200)}`);
    }
    const json = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return (json.candidates?.[0]?.content?.parts?.[0]?.text ?? "").trim();
  }

  // On-device ONNX models (parakeet:v3, canary:180m-flash, whisper:small, whisper:turbo)
  // Route through local whisper-server if running on loopback when local ONNX model is selected.
  const base = assertStrictLoopbackUrl(
    input.settings.whisperLocalBaseUrl || "http://127.0.0.1:8178/v1",
  );
  const url = `${base.toString().replace(/\/+$/, "")}/audio/transcriptions`;
  const form = new FormData();
  form.append("file", new Blob([audioBytes], { type: input.mimeType }), "audio.wav");
  form.append("model", provider);
  if (lang) form.append("language", lang);
  const resp = await fetch(url, {
    method: "POST",
    redirect: "error",
    body: form,
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (resp?.ok) {
    const json = (await resp.json()) as { text?: string };
    return (json.text ?? "").trim();
  }
  throw new Error(
    `Local speech model '${provider}' requires the local speech server on ${base.host} to be running.`,
  );
}
