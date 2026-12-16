// @effect-diagnostics nodeBuiltinImport:off globalFetch:off -- Direct streaming HTTP adapters and Codex CLI subprocess boundary.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import type {
  DesktopAgentAxElement,
  DesktopAgentCatalogModel,
  DesktopAgentMode,
  DesktopAgentSettings,
} from "@t3tools/contracts";
import { redactSecrets } from "./safetyGate.ts";

export interface PlannerTurnInput {
  readonly spec: string;
  readonly prompt: string;
  readonly mode: DesktopAgentMode;
  readonly frameJpegBase64: string | null;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly elements: ReadonlyArray<DesktopAgentAxElement>;
  readonly targetApp: string | null;
  readonly appNotes: ReadonlyArray<string>;
  readonly history: ReadonlyArray<{ readonly role: "user" | "assistant"; readonly text: string }>;
  readonly sttLanguage?: string;
  readonly settings: DesktopAgentSettings;
  readonly secrets: ReadonlyArray<string>;
  readonly signal?: AbortSignal;
  readonly onHeaders?: (atMs: number) => void;
  readonly onFirstToken?: (atMs: number) => void;
  readonly onLine: (line: string, lineStartMs: number, lineDoneMs: number) => Promise<void> | void;
}

export interface PlannerTurnResult {
  readonly rawText: string;
  readonly lines: ReadonlyArray<string>;
}

export function parseProviderSpec(spec: string): {
  readonly vendor: string;
  readonly model: string;
} {
  const idx = spec.indexOf(":");
  if (idx === -1) return { vendor: spec.trim().toLowerCase(), model: "" };
  return {
    vendor: spec.slice(0, idx).trim().toLowerCase(),
    model: spec.slice(idx + 1).trim(),
  };
}

export function resolveApiKey(vendor: string, settings: DesktopAgentSettings): string | undefined {
  const pick = (settingVal: unknown, envName: string): string | undefined => {
    if (
      typeof settingVal === "string" &&
      settingVal.trim().length > 0 &&
      !settingVal.includes("••")
    ) {
      return settingVal.trim();
    }
    const envVal = process.env[envName];
    return envVal && envVal.trim().length > 0 ? envVal.trim() : undefined;
  };
  switch (vendor) {
    case "openai":
    case "openai-realtime":
      return pick(settings.openaiApiKey, "OPENAI_API_KEY");
    case "anthropic":
      return pick(settings.anthropicApiKey, "ANTHROPIC_API_KEY");
    case "gemini":
    case "gemini-live":
    case "gemini-computer-use":
      return (
        pick(settings.geminiApiKey, "GEMINI_API_KEY") ??
        pick(settings.geminiApiKey, "GOOGLE_API_KEY")
      );
    case "openrouter":
    case "jev":
      return pick(settings.openrouterApiKey, "OPENROUTER_API_KEY");
    case "deepseek":
      return pick(settings.deepseekApiKey, "DEEPSEEK_API_KEY");
    case "vercel":
      return pick(settings.vercelApiKey, "AI_GATEWAY_API_KEY");
    default:
      return undefined;
  }
}

function buildPlannerSystemPrompt(input: {
  readonly mode: DesktopAgentMode;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly elements: ReadonlyArray<DesktopAgentAxElement>;
  readonly targetApp: string | null;
  readonly appNotes: ReadonlyArray<string>;
  readonly sttLanguage?: string;
}): string {
  const lines = [
    "You are MX Code Desktop Agent, a fast Windows desktop operator.",
    "Output ONE command per line using ONLY this grammar. No prose unless inside say/done/answer.",
    "Commands:",
    "  move X Y | click X Y [left|right|middle] [xN] | double X Y | drag X1 Y1 X2 Y2",
    '  scroll X Y DX DY | type "text" | press KEY[+KEY] | hold KEY | release KEY|all | wait MS',
    '  press #N | type #N "text" | focus #N   (accessibility element #N from the table below)',
    '  open "App or URL" | copy X Y W H | inspect X Y W H',
    '  say "short reply" | done "summary"',
    '  Guide / overlay drawings: box X Y W H ["label"], circle X Y R ["label"], arrow X1 Y1 X2 Y2 ["label"],',
    '  highlight X Y W H, step K X Y ["label"], label X Y "text", card X Y "text", answer "markdown", clear',
    `Screen frame: ${input.frameWidth}x${input.frameHeight} pixels. Active mode: ${input.mode}.`,
  ];

  if (input.mode === "guide") {
    lines.push(
      "GUIDE MODE IS ACTIVE: NEVER output click, type, press, drag, scroll, hold, or open. ONLY use say, done, answer, point, arrow, box, circle, highlight, step, label, card, or clear.",
    );
  } else if (input.mode === "background") {
    lines.push(
      'BACKGROUND MODE IS ACTIVE: Prefer element commands (press #N, type #N "text") over raw coordinates, and avoid focus-stealing shortcuts.',
    );
  }

  if (input.targetApp) {
    lines.push(`Target app: ${input.targetApp}`);
  }
  if (input.appNotes.length > 0) {
    lines.push(`Per-app notes for ${input.targetApp ?? "current app"}:`);
    for (const note of input.appNotes) {
      lines.push(`- ${note}`);
    }
  }
  if (input.sttLanguage) {
    lines.push(`User language preference: ${input.sttLanguage}. Keep command verbs in English.`);
  }
  if (input.elements.length > 0) {
    lines.push("Accessibility elements (#id role title value rect):");
    for (const el of input.elements.slice(0, 80)) {
      const desc =
        [el.title, el.label, el.automationId].filter(Boolean).join(" / ") || "(unlabeled)";
      const val = el.value ? ` val=${JSON.stringify(el.value)}` : "";
      lines.push(
        `  #${el.id} ${el.role} ${JSON.stringify(desc)}${val} [${el.x},${el.y},${el.w},${el.h}]`,
      );
    }
  }
  return lines.join("\n");
}

async function consumeSseLines(
  response: Response,
  extractChunk: (eventData: string) => string | null,
  input: PlannerTurnInput,
): Promise<PlannerTurnResult> {
  if (!response.body) {
    throw new Error("Empty response stream from model provider");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let sseBuf = "";
  let textBuf = "";
  let rawText = "";
  let firstTokenSent = false;
  let lineStartMs: number | undefined;
  const lines: string[] = [];

  const emitCompleteLines = async () => {
    let nl = textBuf.indexOf("\n");
    while (nl !== -1) {
      const line = textBuf.slice(0, nl).trim();
      textBuf = textBuf.slice(nl + 1);
      if (line.length > 0) {
        lines.push(line);
        await input.onLine(line, lineStartMs ?? performance.now(), performance.now());
      }
      lineStartMs = textBuf.trim().length > 0 ? performance.now() : undefined;
      nl = textBuf.indexOf("\n");
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    sseBuf += decoder.decode(value, { stream: true });
    let nlIdx = sseBuf.indexOf("\n");
    while (nlIdx !== -1) {
      const rawSseLine = sseBuf.slice(0, nlIdx).trim();
      sseBuf = sseBuf.slice(nlIdx + 1);
      if (rawSseLine.startsWith("data:")) {
        const data = rawSseLine.slice(5).trim();
        if (data === "[DONE]") continue;
        const delta = extractChunk(data);
        if (delta) {
          const now = performance.now();
          if (!firstTokenSent) {
            firstTokenSent = true;
            input.onFirstToken?.(now);
          }
          if (lineStartMs === undefined) lineStartMs = now;
          rawText += delta;
          textBuf += delta;
          await emitCompleteLines();
        }
      }
      nlIdx = sseBuf.indexOf("\n");
    }
  }
  if (textBuf.trim().length > 0) {
    const tail = textBuf.trim();
    lines.push(tail);
    await input.onLine(tail, lineStartMs ?? performance.now(), performance.now());
  }
  return { rawText, lines };
}

async function runFakeDemo(input: PlannerTurnInput): Promise<PlannerTurnResult> {
  const now = performance.now();
  input.onHeaders?.(now);
  input.onFirstToken?.(now);
  const cx = Math.round(input.frameWidth / 2);
  const cy = Math.round(input.frameHeight / 2);
  const searchEl = input.elements.find((e) => e.role === "field");
  const btnEl = input.elements.find((e) => e.role === "button");
  const script =
    input.mode === "guide"
      ? [
          `say "Guide demo: showing where to act without clicking."`,
          searchEl ? `box #${searchEl.id} "Type here"` : `circle ${cx} ${cy} 44 "Target area"`,
          `answer "### Demo Guide\\n- Step 1: Focus the highlighted area\\n- Step 2: Enter your text"`,
          `done "Guide demo complete"`,
        ]
      : [
          `say "Demo dry-run on ${input.frameWidth}x${input.frameHeight} screen"`,
          searchEl ? `type #${searchEl.id} "demo"` : `click ${cx} ${cy}`,
          btnEl ? `press #${btnEl.id}` : `move ${Math.min(input.frameWidth - 1, cx + 60)} ${cy}`,
          `done "Demo completed for: ${input.prompt.slice(0, 60)}"`,
        ];

  for (const line of script) {
    const t = performance.now();
    await input.onLine(line, t, t);
  }
  return { rawText: script.join("\n"), lines: script };
}

async function runOpenAiResponses(
  model: string,
  apiKey: string,
  system: string,
  input: PlannerTurnInput,
): Promise<PlannerTurnResult> {
  const content: Array<Record<string, unknown>> = [{ type: "input_text", text: input.prompt }];
  if (input.frameJpegBase64) {
    content.push({
      type: "input_image",
      image_url: `data:image/jpeg;base64,${input.frameJpegBase64}`,
    });
  }
  const resp = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    ...(input.signal ? { signal: input.signal } : {}),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      stream: true,
      instructions: system,
      input: [
        ...input.history.map((h) => ({ role: h.role, content: h.text })),
        { role: "user", content },
      ],
    }),
  });
  input.onHeaders?.(performance.now());
  if (!resp.ok) {
    const errText = redactSecrets(await resp.text(), input.secrets);
    throw new Error(`OpenAI ${resp.status}: ${errText.slice(0, 300)}`);
  }
  return consumeSseLines(
    resp,
    (data) => {
      try {
        const evt = JSON.parse(data) as { type?: string; delta?: string };
        return evt.type === "response.output_text.delta" && typeof evt.delta === "string"
          ? evt.delta
          : null;
      } catch {
        return null;
      }
    },
    input,
  );
}

async function runAnthropic(
  model: string,
  apiKey: string,
  system: string,
  input: PlannerTurnInput,
): Promise<PlannerTurnResult> {
  const userContent: Array<Record<string, unknown>> = [];
  if (input.frameJpegBase64) {
    userContent.push({
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: input.frameJpegBase64 },
    });
  }
  userContent.push({ type: "text", text: input.prompt });
  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    ...(input.signal ? { signal: input.signal } : {}),
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      stream: true,
      system,
      messages: [
        ...input.history.map((h) => ({ role: h.role, content: h.text })),
        { role: "user", content: userContent },
      ],
    }),
  });
  input.onHeaders?.(performance.now());
  if (!resp.ok) {
    const errText = redactSecrets(await resp.text(), input.secrets);
    throw new Error(`Anthropic ${resp.status}: ${errText.slice(0, 300)}`);
  }
  return consumeSseLines(
    resp,
    (data) => {
      try {
        const evt = JSON.parse(data) as {
          type?: string;
          delta?: { type?: string; text?: string };
        };
        return evt.type === "content_block_delta" && evt.delta?.type === "text_delta"
          ? (evt.delta.text ?? null)
          : null;
      } catch {
        return null;
      }
    },
    input,
  );
}

async function runGemini(
  model: string,
  apiKey: string,
  system: string,
  input: PlannerTurnInput,
  computerUse: boolean,
): Promise<PlannerTurnResult> {
  const parts: Array<Record<string, unknown>> = [{ text: input.prompt }];
  if (input.frameJpegBase64) {
    parts.push({
      inlineData: { mimeType: "image/jpeg", data: input.frameJpegBase64 },
    });
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
  const body: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts }],
  };
  if (computerUse) {
    body.tools = [{ computerUse: { environment: "ENVIRONMENT_BROWSER" } }];
  }
  const resp = await fetch(url, {
    method: "POST",
    ...(input.signal ? { signal: input.signal } : {}),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  input.onHeaders?.(performance.now());
  if (!resp.ok) {
    const errText = redactSecrets(await resp.text(), input.secrets);
    throw new Error(`Gemini ${resp.status}: ${errText.slice(0, 300)}`);
  }
  return consumeSseLines(
    resp,
    (data) => {
      try {
        const parsed = JSON.parse(data) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{
                text?: string;
                functionCall?: { name?: string; args?: Record<string, unknown> };
              }>;
            };
          }>;
        };
        const cParts = parsed.candidates?.[0]?.content?.parts ?? [];
        const chunks: string[] = [];
        for (const p of cParts) {
          if (typeof p.text === "string") chunks.push(p.text);
          if (p.functionCall?.name) {
            const converted = convertComputerUseCall(
              p.functionCall.name,
              p.functionCall.args ?? {},
              input.frameWidth,
              input.frameHeight,
            );
            if (converted) chunks.push(`${converted}\n`);
          }
        }
        return chunks.length > 0 ? chunks.join("") : null;
      } catch {
        return null;
      }
    },
    input,
  );
}

function convertComputerUseCall(
  name: string,
  args: Record<string, unknown>,
  width: number,
  height: number,
): string | null {
  const scaleX = (v: unknown) => Math.round((Number(v ?? 0) / 1000) * width);
  const scaleY = (v: unknown) => Math.round((Number(v ?? 0) / 1000) * height);
  switch (name) {
    case "click_at":
      return `click ${scaleX(args.x)} ${scaleY(args.y)}`;
    case "type_text_at":
      return `click ${scaleX(args.x)} ${scaleY(args.y)}\ntype ${JSON.stringify(String(args.text ?? ""))}`;
    case "key_combination":
      return `press ${Array.isArray(args.keys) ? args.keys.join("+") : String(args.keys ?? "")}`;
    case "scroll_document":
    case "scroll_at": {
      const dir = String(args.direction ?? "down").toLowerCase();
      const dy = dir === "up" ? 360 : dir === "down" ? -360 : 0;
      const dx = dir === "left" ? -360 : dir === "right" ? 360 : 0;
      return `scroll ${args.x !== undefined ? scaleX(args.x) : Math.round(width / 2)} ${args.y !== undefined ? scaleY(args.y) : Math.round(height / 2)} ${dx} ${dy}`;
    }
    default:
      return null;
  }
}

async function runOpenAiCompatibleChat(
  url: string,
  model: string,
  apiKey: string | undefined,
  system: string,
  input: PlannerTurnInput,
  extraBody?: Record<string, unknown>,
): Promise<PlannerTurnResult> {
  const userContent: Array<Record<string, unknown>> = [{ type: "text", text: input.prompt }];
  if (input.frameJpegBase64) {
    userContent.push({
      type: "image_url",
      image_url: { url: `data:image/jpeg;base64,${input.frameJpegBase64}` },
    });
  }
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const resp = await fetch(url, {
    method: "POST",
    ...(input.signal ? { signal: input.signal } : {}),
    headers,
    body: JSON.stringify({
      model,
      stream: true,
      messages: [
        { role: "system", content: system },
        ...input.history.map((h) => ({ role: h.role, content: h.text })),
        { role: "user", content: userContent },
      ],
      ...extraBody,
    }),
  });
  input.onHeaders?.(performance.now());
  if (!resp.ok) {
    const errText = redactSecrets(await resp.text(), input.secrets);
    throw new Error(`Provider ${resp.status}: ${errText.slice(0, 300)}`);
  }
  return consumeSseLines(
    resp,
    (data) => {
      try {
        const evt = JSON.parse(data) as {
          choices?: Array<{ delta?: { content?: string } }>;
        };
        return evt.choices?.[0]?.delta?.content ?? null;
      } catch {
        return null;
      }
    },
    input,
  );
}

async function runChatGptCodexCli(
  model: string,
  system: string,
  input: PlannerTurnInput,
): Promise<PlannerTurnResult> {
  const prompt = `${system}\n\nUser request: ${input.prompt}`;
  const args = ["exec", "--sandbox", "read-only", "--skip-git-repo-check"];
  if (model) args.push("-m", model);
  args.push(prompt);

  const output = await new Promise<string>((resolve, reject) => {
    const child = NodeChildProcess.spawn("codex", args, { shell: NodePath.sep === "\\" });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`codex CLI exited ${code}: ${stderr.slice(0, 240)}`));
    });
  });

  const now = performance.now();
  input.onHeaders?.(now);
  input.onFirstToken?.(now);
  const lines = output
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    await input.onLine(line, now, performance.now());
  }
  return { rawText: output, lines };
}

export async function runPlannerTurn(input: PlannerTurnInput): Promise<PlannerTurnResult> {
  const { vendor, model } = parseProviderSpec(input.spec);
  if (vendor === "fake") {
    return runFakeDemo(input);
  }
  const system = buildPlannerSystemPrompt({
    mode: input.mode,
    frameWidth: input.frameWidth,
    frameHeight: input.frameHeight,
    elements: input.elements,
    targetApp: input.targetApp,
    appNotes: input.appNotes,
    ...(input.sttLanguage ? { sttLanguage: input.sttLanguage } : {}),
  });

  if (vendor === "chatgpt") {
    return runChatGptCodexCli(model, system, input);
  }

  const apiKey = resolveApiKey(vendor, input.settings);
  if (!apiKey && !["ollama", "lmstudio", "vllm", "openai-compatible"].includes(vendor)) {
    throw new Error(
      `Missing API key for desktop agent provider '${vendor}'. Configure it in Settings > Desktop Agent.`,
    );
  }

  switch (vendor) {
    case "openai":
      return runOpenAiResponses(model || "gpt-4o", apiKey!, system, input);
    case "anthropic":
      return runAnthropic(model || "claude-sonnet-4-20250514", apiKey!, system, input);
    case "gemini":
      return runGemini(model || "gemini-2.5-flash", apiKey!, system, input, false);
    case "gemini-computer-use":
      return runGemini(model || "gemini-2.5-computer-use-preview", apiKey!, system, input, true);
    case "openrouter":
      return runOpenAiCompatibleChat(
        "https://openrouter.ai/api/v1/chat/completions",
        model || "anthropic/claude-sonnet-4",
        apiKey,
        system,
        input,
      );
    case "deepseek":
      return runOpenAiCompatibleChat(
        "https://api.deepseek.com/chat/completions",
        model || "deepseek-chat",
        apiKey,
        system,
        input,
        { thinking: { type: "disabled" } },
      );
    case "vercel":
      return runOpenAiCompatibleChat(
        "https://ai-gateway.vercel.sh/v1/chat/completions",
        model || "openai/gpt-4o-mini",
        apiKey,
        system,
        input,
      );
    case "ollama":
      return runOpenAiCompatibleChat(
        "http://127.0.0.1:11434/v1/chat/completions",
        model || "qwen2.5vl",
        undefined,
        system,
        input,
        { think: false },
      );
    case "lmstudio":
      return runOpenAiCompatibleChat(
        "http://127.0.0.1:1234/v1/chat/completions",
        model || "local-model",
        undefined,
        system,
        input,
      );
    case "vllm":
      return runOpenAiCompatibleChat(
        "http://127.0.0.1:8000/v1/chat/completions",
        model || "default",
        undefined,
        system,
        input,
      );
    case "openai-compatible": {
      const base = (input.settings.openaiCompatibleBaseUrl || "http://127.0.0.1:11434/v1").replace(
        /\/+$/,
        "",
      );
      return runOpenAiCompatibleChat(
        `${base}/chat/completions`,
        model || "default",
        apiKey,
        system,
        input,
      );
    }
    default:
      throw new Error(`Unsupported planner provider '${vendor}'.`);
  }
}

const CURATED_DESKTOP_MODELS: ReadonlyArray<DesktopAgentCatalogModel> = [
  {
    spec: "fake:demo",
    provider: "fake",
    modelId: "demo",
    label: "Demo (Offline Scripted)",
    vision: true,
    tools: true,
  },
  {
    spec: "openai:gpt-4o",
    provider: "openai",
    modelId: "gpt-4o",
    label: "OpenAI GPT-4o",
    vision: true,
    tools: true,
  },
  {
    spec: "openai:gpt-4o-mini",
    provider: "openai",
    modelId: "gpt-4o-mini",
    label: "OpenAI GPT-4o mini",
    vision: true,
    tools: true,
  },
  {
    spec: "anthropic:claude-sonnet-4-20250514",
    provider: "anthropic",
    modelId: "claude-sonnet-4-20250514",
    label: "Anthropic Claude Sonnet 4",
    vision: true,
    tools: true,
  },
  {
    spec: "gemini:gemini-2.5-flash",
    provider: "gemini",
    modelId: "gemini-2.5-flash",
    label: "Google Gemini 2.5 Flash",
    vision: true,
    tools: true,
  },
  {
    spec: "gemini-computer-use:gemini-2.5-computer-use-preview",
    provider: "gemini-computer-use",
    modelId: "gemini-2.5-computer-use-preview",
    label: "Gemini Computer Use",
    vision: true,
    tools: true,
  },
  {
    spec: "openrouter:anthropic/claude-sonnet-4",
    provider: "openrouter",
    modelId: "anthropic/claude-sonnet-4",
    label: "OpenRouter Claude Sonnet 4",
    vision: true,
    tools: true,
  },
  {
    spec: "deepseek:deepseek-chat",
    provider: "deepseek",
    modelId: "deepseek-chat",
    label: "DeepSeek Chat",
    vision: false,
    tools: true,
  },
  {
    spec: "ollama:qwen2.5vl",
    provider: "ollama",
    modelId: "qwen2.5vl",
    label: "Ollama Qwen2.5-VL (Local)",
    vision: true,
    tools: false,
  },
  {
    spec: "chatgpt:",
    provider: "chatgpt",
    modelId: "codex-cli",
    label: "ChatGPT Plan (via Codex CLI)",
    vision: false,
    tools: true,
  },
];

export async function fetchOpenRouterCatalog(
  refresh: boolean,
): Promise<{ readonly models: ReadonlyArray<DesktopAgentCatalogModel>; readonly source: string }> {
  if (!refresh) {
    return { models: CURATED_DESKTOP_MODELS, source: "built-in" };
  }
  try {
    const resp = await fetch("https://openrouter.ai/api/v1/models", {
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) {
      return { models: CURATED_DESKTOP_MODELS, source: "built-in (network fallback)" };
    }
    const payload = (await resp.json()) as {
      data?: Array<{
        id?: string;
        name?: string;
        architecture?: { input_modalities?: string[] };
        supported_parameters?: string[];
      }>;
    };
    const remote: DesktopAgentCatalogModel[] = [];
    for (const m of payload.data ?? []) {
      const id = m.id;
      if (!id) continue;
      const vision = m.architecture?.input_modalities?.includes("image") ?? false;
      const tools = m.supported_parameters?.includes("tools") ?? false;
      if (!vision) continue;
      remote.push({
        spec: `openrouter:${id}`,
        provider: "openrouter",
        modelId: id,
        label: m.name ?? id,
        vision,
        tools,
      });
    }
    return {
      models: [...CURATED_DESKTOP_MODELS, ...remote.slice(0, 60)],
      source: "openrouter-live",
    };
  } catch {
    return { models: CURATED_DESKTOP_MODELS, source: "built-in (offline)" };
  }
}

export async function pingProviderSpec(
  spec: string,
  settings: DesktopAgentSettings,
  secrets: ReadonlyArray<string>,
): Promise<{ readonly ok: boolean; readonly detail: string }> {
  const { vendor, model } = parseProviderSpec(spec);
  if (vendor === "fake") return { ok: true, detail: "Offline Demo model ready" };
  const apiKey = resolveApiKey(vendor, settings);
  if (!apiKey && !["ollama", "lmstudio", "vllm", "openai-compatible", "chatgpt"].includes(vendor)) {
    return { ok: false, detail: `No API key configured for ${vendor}` };
  }
  try {
    let text = "";
    await runPlannerTurn({
      spec: `${vendor}:${model}`,
      prompt: 'Reply with: say "pong"',
      mode: "dry-run",
      frameJpegBase64: null,
      frameWidth: 1280,
      frameHeight: 720,
      elements: [],
      targetApp: null,
      appNotes: [],
      history: [],
      settings,
      secrets,
      signal: AbortSignal.timeout(8000),
      onLine: (line) => {
        text += line;
      },
    });
    return text.trim().length > 0
      ? { ok: true, detail: `${spec} answered` }
      : { ok: false, detail: `${spec} returned empty reply` };
  } catch (err) {
    return {
      ok: false,
      detail: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
    };
  }
}
