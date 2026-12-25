import * as NodeUtil from "node:util";
import {
  BotDispatchRequest,
  BotError,
  BotEvolutionEvent,
  BotMemoryCategory,
  BotMemoryId,
  BotMemoryText,
  BotRecord,
  type BotEvolutionChange,
  type BotEvolutionEventSummary,
  type BotChatMessage,
  type BotSessionId,
  type IsoDateTime,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const ManagedKnowledge = Schema.Record(
  Schema.String.check(Schema.isPattern(/^auto-[a-z0-9-]{1,64}\.md$/)),
  Schema.NullOr(Schema.String),
);

export const StoredBotRecord = Schema.Struct({
  ...BotRecord.fields,
  evolutionHistory: Schema.optional(Schema.Array(BotEvolutionEvent)),
  managedKnowledge: Schema.optional(ManagedKnowledge),
  reflectedDispatchIds: Schema.optional(Schema.Array(BotDispatchRequest.fields.id)),
  growthStartedAt: Schema.optional(Schema.String),
});
export type StoredBotRecord = typeof StoredBotRecord.Type;

export type EvolutionSource = Pick<
  BotEvolutionEventSummary,
  "trigger" | "sourceSessionId" | "sourceMessageId" | "sourceDispatchId"
>;

export interface ReflectionCheckpoint {
  readonly sessionId?: BotSessionId;
  readonly previousId?: string;
  readonly messageId?: string;
  readonly dispatchId?: string;
}

export const MAX_ACTIVE_MEMORIES = 60;
const MAX_EVOLVED_SOUL = 1500;
const boundedText = (max: number) =>
  Schema.Trimmed.check(Schema.isMinLength(1), Schema.isMaxLength(max));
const Evidence = Schema.Array(boundedText(120)).check(Schema.isMinLength(1), Schema.isMaxLength(6));

export const ReflectionPlan = Schema.Struct({
  memoryOps: Schema.Array(
    Schema.Struct({
      text: BotMemoryText,
      category: BotMemoryCategory,
      replaceMemoryId: Schema.optional(BotMemoryId),
      keepPriorEvidence: Schema.optional(Schema.Boolean),
      evidence: Evidence,
    }),
  ).check(Schema.isMaxLength(8)),
  knowledgeOps: Schema.Array(
    Schema.Struct({
      slug: Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,63}$/)),
      content: boundedText(4000),
      evidence: Evidence,
    }),
  ).check(Schema.isMaxLength(2)),
  evolvedSoulUpdate: Schema.optional(
    Schema.Struct({ text: boundedText(MAX_EVOLVED_SOUL), evidence: Evidence }),
  ),
});
export type ReflectionPlan = typeof ReflectionPlan.Type;

export interface ReflectionEvidence {
  readonly id: string;
  readonly createdAt: string;
  readonly text: string;
}

export interface ReflectionBatch {
  readonly checkpoint: ReflectionCheckpoint;
  readonly source: Omit<EvolutionSource, "trigger">;
  readonly messages: ReadonlyArray<{
    readonly role: string;
    readonly text: string;
    readonly id: string;
  }>;
  readonly evidence: ReadonlyArray<ReflectionEvidence>;
  readonly collaboration: boolean;
  readonly excludedNames?: ReadonlyArray<string>;
}

const privateDetails =
  /(?:\bhttps?:\/\/|\bssh:\/\/|\b[A-Z]:[\\/]|\\\\|(?:^|\s)\.{1,2}[\\/]|(?:^|\s)\/[\w.-]+|[\w.-]+[\\/][\w.-]+\.[a-z]{1,8}\b|[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|\b(?:bearer\s+|sk-[\w-]{8,}|gh[pousr]_[\w-]{8,}|github_pat_|eyJ[\w-]{10,}\.|AKIA[A-Z0-9]{16})|(?:password|api[_ -]?key|access[_ -]?token|密码|密钥|令牌)\s*[:=：])/iu;

export function scrubLearningText(text: string, excludedNames: ReadonlyArray<string> = []): string {
  return text
    .split(/\r?\n/u)
    .filter((line) => isLearnableText(line, excludedNames))
    .join("\n")
    .slice(0, 5_000);
}

export function isLearnableText(text: string, excludedNames: ReadonlyArray<string> = []): boolean {
  return (
    !privateDetails.test(text) &&
    !excludedNames.some((name) => text.toLowerCase().includes(name.toLowerCase()))
  );
}

const categoryOrder = ["preference", "correction", "workflow", "fact"] as const;
const labels = { preference: "偏好", correction: "纠偏", workflow: "常用做法", fact: "背景事实" };

export function renderBotMemory(bot: BotRecord): string {
  const sections = categoryOrder.flatMap((category) => {
    const entries = bot.memories.filter((entry) => (entry.category ?? "fact") === category);
    if (entries.length === 0) return [];
    const lines = entries.map(
      (entry) =>
        `- ${entry.createdAt.slice(0, 10)} ${entry.text} · from: ${entry.source} · id: ${entry.id}`,
    );
    return [`## ${labels[category]}\n${lines.join("\n")}`];
  });
  return sections.length === 0 ? "" : `${sections.join("\n\n")}\n`;
}

export function renderBotSoul(bot: BotRecord): string {
  return [
    "<!-- CORE_SOUL -->",
    bot.soul,
    "<!-- EVOLVED_SOUL: AUTO-MANAGED -->",
    bot.evolvedSoul ?? "",
  ].join("\n\n");
}

export function reflectedMessages(
  messages: ReadonlyArray<BotChatMessage>,
  previousId: string | undefined,
) {
  const start = previousId === undefined ? 0 : messages.findIndex((m) => m.id === previousId) + 1;
  const pending = messages.slice(start);
  const lastCompleted = pending.findLastIndex(
    (m) =>
      m.role === "bot" &&
      m.dispatchId === undefined &&
      m.status !== "running" &&
      m.status !== "interrupted" &&
      m.status !== "failed" &&
      !m.text.startsWith("⏳ "),
  );
  return pending
    .slice(0, lastCompleted + 1)
    .filter(
      (m) =>
        m.dispatchId === undefined &&
        m.role !== "system" &&
        m.status !== "running" &&
        m.status !== "interrupted" &&
        m.status !== "failed" &&
        !m.text.startsWith("⏳ "),
    );
}

function evidenceIds(quotes: ReadonlyArray<string>, evidence: ReflectionBatch["evidence"]) {
  return evidence
    .filter(({ text }) => quotes.some((quote) => quote.length >= 4 && text.includes(quote)))
    .map(({ id }) => id);
}

const explicitSoulRequest =
  /(?:以后|今后|每次|默认|固定|请记住|从现在起|一直|工作方式|口吻|from now on|always|going forward|by default|remember)/iu;

export function planReflectionChanges(
  bot: StoredBotRecord,
  proposal: ReflectionPlan,
  batch: ReflectionBatch,
  now: IsoDateTime,
  newId: () => string,
): BotEvolutionChange[] {
  const changes: BotEvolutionChange[] = [];
  const memories = [...bot.memories];
  const touched = new Set<string>();
  const soulEvidence = new Set<string>();
  const forgottenAt = new Map<string, string>();
  for (const event of bot.evolutionHistory ?? []) {
    for (const change of event.changes) {
      if (change.target !== "memory") continue;
      const removed = event.revertedAt
        ? change.after
        : change.after === null
          ? change.before
          : null;
      if (removed) {
        const key = removed.text.trim().toLowerCase();
        const at = event.revertedAt ?? event.createdAt;
        if (at > (forgottenAt.get(key) ?? "")) forgottenAt.set(key, at);
      }
    }
  }
  for (const operation of proposal.memoryOps) {
    if (!isLearnableText(operation.text, batch.excludedNames)) continue;
    if (
      batch.collaboration &&
      operation.category !== "workflow" &&
      operation.category !== "correction"
    ) {
      continue;
    }
    const removedAt = forgottenAt.get(operation.text.toLowerCase()) ?? "";
    const ids = evidenceIds(
      operation.evidence,
      batch.evidence.filter((item) => item.createdAt > removedAt),
    );
    if (ids.length === 0) continue;
    const duplicate = memories.find(
      (entry) => entry.text.trim().toLowerCase() === operation.text.toLowerCase(),
    );
    const before = duplicate ?? memories.find((entry) => entry.id === operation.replaceMemoryId);
    if (before && (!before.undoable || touched.has(before.id))) continue;
    if (operation.replaceMemoryId && !before) continue;
    const id = before?.id ?? BotMemoryId.make(`mem_${newId()}`);
    const replacing =
      before !== undefined &&
      before.text !== operation.text &&
      duplicate === undefined &&
      operation.keepPriorEvidence !== true;
    const accumulated = [
      ...new Set([...(replacing ? [] : (before?.evidenceIds ?? [])), ...ids]),
    ].slice(-12);
    if (
      accumulated.length >= 2 &&
      (operation.category === "preference" || operation.category === "correction")
    ) {
      for (const evidenceId of accumulated) soulEvidence.add(evidenceId);
    }
    const after = {
      id,
      text: duplicate?.text ?? operation.text,
      source: duplicate?.source ?? "Conversation reflection",
      createdAt: before?.createdAt ?? now,
      undoable: true,
      category: duplicate?.category ?? operation.category,
      origin: duplicate?.origin ?? ("reflection" as const),
      evidenceIds: accumulated,
      ...(batch.source.sourceSessionId ? { sourceSessionId: batch.source.sourceSessionId } : {}),
      ...(batch.source.sourceMessageId ? { sourceMessageId: batch.source.sourceMessageId } : {}),
      ...(batch.source.sourceDispatchId ? { sourceDispatchId: batch.source.sourceDispatchId } : {}),
    };
    if (
      before &&
      before.text === after.text &&
      NodeUtil.isDeepStrictEqual(before.evidenceIds ?? [], accumulated)
    )
      continue;
    touched.add(id);
    memories.push(after);
    changes.push({ target: "memory", id, before: before ?? null, after });
  }
  for (const operation of proposal.knowledgeOps) {
    if (
      !isLearnableText(operation.slug, batch.excludedNames) ||
      !isLearnableText(operation.content, batch.excludedNames) ||
      !evidenceIds(operation.evidence, batch.evidence).length
    ) {
      continue;
    }
    const id = `auto-${operation.slug}.md`;
    if (touched.has(id)) continue;
    touched.add(id);
    const before = bot.managedKnowledge?.[id] ?? null;
    if (before !== operation.content) {
      changes.push({ target: "knowledge", id, before, after: operation.content });
    }
  }
  const soul = proposal.evolvedSoulUpdate;
  if (!batch.collaboration && soul && isLearnableText(soul.text)) {
    const ids = evidenceIds(soul.evidence, batch.evidence);
    const explicit = soul.evidence.some(
      (quote) =>
        explicitSoulRequest.test(quote) && batch.evidence.some(({ text }) => text.includes(quote)),
    );
    if (
      (explicit || (ids.length > 0 && ids.every((id) => soulEvidence.has(id)))) &&
      soul.text !== bot.evolvedSoul
    ) {
      changes.push({
        target: "evolved_soul",
        id: "SOUL.md",
        before: bot.evolvedSoul || null,
        after: soul.text,
      });
    }
  }
  return changes;
}

export function applyEvolutionChanges(
  bot: StoredBotRecord,
  changes: ReadonlyArray<BotEvolutionChange>,
  { trim = false }: { readonly trim?: boolean } = {},
): StoredBotRecord {
  const memories = new Map(bot.memories.map((entry) => [entry.id, entry]));
  const knowledge = { ...bot.managedKnowledge };
  let evolvedSoul = bot.evolvedSoul ?? "";
  for (const change of changes) {
    const { id, before } = change;
    const current =
      change.target === "memory"
        ? (memories.get(change.id) ?? null)
        : change.target === "knowledge"
          ? (knowledge[id] ?? null)
          : evolvedSoul || null;
    if (!NodeUtil.isDeepStrictEqual(current, before)) {
      throw new BotError({
        message: "This asset changed after the selected event. Undo its newer changes first.",
      });
    }
    if (change.target === "memory") {
      if (change.after === null) memories.delete(change.id);
      else memories.set(change.id, change.after);
    } else if (change.target === "knowledge") {
      knowledge[id] = change.after;
    } else {
      evolvedSoul = change.after ?? "";
    }
  }
  if (trim && memories.size > MAX_ACTIVE_MEMORIES) {
    const changedIds = new Set(
      changes.filter((change) => change.target === "memory").map(({ id }) => id),
    );
    const evictable = [...memories.values()]
      .filter((entry) => entry.undoable && !changedIds.has(entry.id))
      .toSorted(
        (a, b) =>
          Number(a.origin === "manual") - Number(b.origin === "manual") ||
          (a.evidenceIds?.length ?? 0) - (b.evidenceIds?.length ?? 0) ||
          a.createdAt.localeCompare(b.createdAt),
      );
    for (const entry of evictable.slice(0, memories.size - MAX_ACTIVE_MEMORIES)) {
      memories.delete(entry.id);
    }
  }
  const activeManagedFiles = Object.keys(knowledge).filter((id) => knowledge[id] !== null);
  return {
    ...bot,
    evolvedSoul,
    memories: [...memories.values()],
    knowledgeFiles: [
      ...bot.knowledgeFiles.filter((file) => !Object.hasOwn(knowledge, file)),
      ...activeManagedFiles,
    ],
    managedKnowledge: knowledge,
  };
}

export function recentEvolutionEvents(history: ReadonlyArray<BotEvolutionEvent>) {
  return history.slice(0, 100).map(({ changes: _changes, ...summary }) => summary);
}
