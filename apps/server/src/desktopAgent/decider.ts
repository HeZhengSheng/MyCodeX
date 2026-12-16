// @effect-diagnostics globalFetch:off -- Direct low-latency HTTP calls to decision backends.
import type { DesktopAgentSettings } from "@t3tools/contracts";
import { parseProviderSpec, resolveApiKey, runPlannerTurn } from "./providers.ts";
import { redactSecrets } from "./safetyGate.ts";

export interface DecisionQuery {
  readonly question: string;
  readonly kind: "predicate" | "choice";
  readonly choices?: ReadonlyArray<string>;
  readonly frameJpegBase64?: string | null;
}

export interface DecisionAnswer {
  readonly answer: string;
  readonly probability: number | null;
  readonly backend: string;
  readonly decisionMs: number;
}

export async function runDecision(
  spec: string,
  query: DecisionQuery,
  settings: DesktopAgentSettings,
  secrets: ReadonlyArray<string>,
): Promise<DecisionAnswer> {
  const start = performance.now();
  const normalized = spec.trim().toLowerCase();

  if (!normalized || normalized === "local") {
    const q = query.question.toLowerCase();
    const risky = /\b(?:delete|remove|pay|purchase|send|submit|credential|password)\b/.test(q);
    return {
      answer: query.kind === "choice" ? (query.choices?.[0] ?? "yes") : risky ? "yes" : "no",
      probability: risky ? 0.85 : 0.15,
      backend: "local",
      decisionMs: Math.round((performance.now() - start) * 10) / 10,
    };
  }

  if (normalized === "nemotron") {
    const base = (settings.nemotronBaseUrl || "http://127.0.0.1:8000/v1").replace(/\/+$/, "");
    try {
      const resp = await fetch(`${base}/chat/completions`, {
        method: "POST",
        signal: AbortSignal.timeout(4000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "nvidia/nemotron-3.5-decision-8b",
          max_tokens: 32,
          messages: [
            {
              role: "system",
              content: 'Answer strictly with JSON {"answer":"yes"|"no","probability":0..1}.',
            },
            { role: "user", content: query.question },
          ],
        }),
      });
      if (!resp.ok) throw new Error(`Nemotron HTTP ${resp.status}`);
      const json = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = json.choices?.[0]?.message?.content ?? "";
      const parsed = JSON.parse(raw) as { answer?: string; probability?: number };
      if (parsed.answer !== "yes" && parsed.answer !== "no") {
        throw new Error("malformed nemotron reply");
      }
      return {
        answer: parsed.answer,
        probability: typeof parsed.probability === "number" ? parsed.probability : null,
        backend: "nemotron",
        decisionMs: Math.round((performance.now() - start) * 10) / 10,
      };
    } catch {
      // Fail closed on error or malformed reply.
      return {
        answer: "yes",
        probability: 1,
        backend: "nemotron-fail-closed",
        decisionMs: Math.round((performance.now() - start) * 10) / 10,
      };
    }
  }

  // `structured:<vendor:model>` or `jev:openrouter:...` or `openai:...`
  const innerSpec = normalized.startsWith("structured:")
    ? spec.slice("structured:".length)
    : normalized.startsWith("jev:openrouter:")
      ? spec.slice("jev:".length)
      : normalized === "jev"
        ? "openrouter:typesafe/jev-1.14"
        : spec;

  const { vendor, model } = parseProviderSpec(innerSpec);
  const apiKey = resolveApiKey(vendor, settings);
  if (!apiKey && !["ollama", "lmstudio", "vllm", "openai-compatible"].includes(vendor)) {
    return {
      answer: "yes",
      probability: null,
      backend: `${vendor}-no-key-fail-closed`,
      decisionMs: Math.round((performance.now() - start) * 10) / 10,
    };
  }

  try {
    let raw = "";
    const choicePrompt =
      query.kind === "choice" && query.choices?.length
        ? `Pick exactly one choice from: ${query.choices.join(", ")}. Respond with JSON {"answer":"<choice>","probability":0.9}. Question: ${query.question}`
        : `Answer yes or no. Respond strictly with JSON {"answer":"yes"|"no","probability":0..1}. Question: ${query.question}`;
    await runPlannerTurn({
      spec: `${vendor}:${model || "gpt-4o-mini"}`,
      prompt: choicePrompt,
      mode: "dry-run",
      frameJpegBase64: query.frameJpegBase64 ?? null,
      frameWidth: 1280,
      frameHeight: 720,
      elements: [],
      targetApp: null,
      appNotes: [],
      history: [],
      settings,
      secrets,
      signal: AbortSignal.timeout(6000),
      onLine: (l) => {
        raw += l;
      },
    });
    const jsonMatch = /\{[\s\S]*\}/.exec(raw);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]) as { answer?: string; probability?: number };
      if (typeof parsed.answer === "string" && parsed.answer.trim()) {
        return {
          answer: parsed.answer.trim(),
          probability: typeof parsed.probability === "number" ? parsed.probability : null,
          backend: innerSpec,
          decisionMs: Math.round((performance.now() - start) * 10) / 10,
        };
      }
    }
    return {
      answer: /\byes\b/i.test(raw) ? "yes" : "no",
      probability: null,
      backend: innerSpec,
      decisionMs: Math.round((performance.now() - start) * 10) / 10,
    };
  } catch (err) {
    return {
      answer: redactSecrets(err instanceof Error ? err.message : "error", secrets),
      probability: null,
      backend: `${innerSpec}-error`,
      decisionMs: Math.round((performance.now() - start) * 10) / 10,
    };
  }
}
