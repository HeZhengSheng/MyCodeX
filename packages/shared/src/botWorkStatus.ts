import {
  botCollaborationKey,
  BotSessionId,
  type BotChatMessage,
  type BotDispatchRequest,
  type BotRecord,
  type ProjectId,
} from "@t3tools/contracts";

export type BotSidebarActivityTarget =
  | { readonly kind: "direct"; readonly sessionId: BotSessionId }
  | { readonly kind: "collaboration"; readonly collaborationId: string };

export type BotSidebarStatus =
  | { readonly kind: "needs_confirmation"; readonly text: string }
  | { readonly kind: "running"; readonly queuedCount: number; readonly text: string }
  | { readonly kind: "queued"; readonly queuedCount: number; readonly text: string }
  | { readonly kind: "paused"; readonly text: string }
  | { readonly kind: "idle"; readonly text: string };

const GENERIC_USER_SENDERS = new Set([
  "我 (主人)",
  "我（主人）",
  "我",
  "主人",
  "你",
  "owner",
  "user",
  "me",
]);

const GENERIC_SYSTEM_SENDERS = new Set(["协作回传", "系统", "system"]);

function parseTimestampMs(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeLabel(value: string | undefined): string | undefined {
  const cleaned = value?.trim().replace(/^@+/u, "").trim();
  return cleaned ? cleaned : undefined;
}

function formatWithQueueTail(main: string, queuedCount: number): string {
  return queuedCount > 0 ? `${main}（另有 ${queuedCount} 项排队）` : main;
}

function resolveDispatchRunningText(
  dispatch: BotDispatchRequest,
  directory: ReadonlyArray<Pick<BotRecord, "id" | "name">> | undefined,
  projects: ReadonlyMap<ProjectId, string> | undefined,
): string {
  const { source } = dispatch;
  const sourceName =
    source.kind === "bot"
      ? normalizeLabel(
          directory?.find((entry) => entry.id === source.botId)?.name ?? dispatch.sourceName,
        )
      : normalizeLabel(projects?.get(source.projectId) ?? dispatch.sourceName);
  return sourceName ? `正在执行来自 ${sourceName} 的任务` : "正在执行协作任务";
}

function findTriggerMessage(
  messages: readonly BotChatMessage[],
  runningIndex: number,
): BotChatMessage | undefined {
  for (let index = runningIndex - 1; index >= 0; index -= 1) {
    const candidate = messages[index];
    if (!candidate) continue;
    if (candidate.role === "user" || candidate.role === "system") {
      return candidate;
    }
  }
  return undefined;
}

function resolveDirectRunningText(trigger: BotChatMessage | undefined): string {
  if (!trigger) {
    return "正在执行你的任务";
  }
  if (trigger.role === "system") {
    const stripped = normalizeLabel(trigger.sender.replace(/^协作回传\s*[·•:\-：]\s*/u, ""));
    if (!stripped || GENERIC_SYSTEM_SENDERS.has(stripped.toLowerCase())) {
      return "正在处理协作回传";
    }
    return `正在处理来自 ${stripped} 的协作回传`;
  }
  const sender = normalizeLabel(trigger.sender);
  if (!sender || GENERIC_USER_SENDERS.has(sender.toLowerCase())) {
    return "正在执行你的任务";
  }
  return `正在执行来自 ${sender} 的任务`;
}

interface BotRunningCandidate {
  readonly timestampMs: number;
  readonly text: string;
  readonly target: BotSidebarActivityTarget;
}

function dispatchTimestampMs(dispatch: BotDispatchRequest): number {
  return parseTimestampMs(dispatch.updatedAt ?? dispatch.startedAt ?? dispatch.createdAt);
}

function collectRunningDirectCandidates(bot: BotRecord): BotRunningCandidate[] {
  const sessionLists =
    bot.sessions && bot.sessions.length > 0
      ? bot.sessions.map((session) => ({ id: session.id, messages: session.messages }))
      : [{ id: BotSessionId.make("sess_default_" + bot.id), messages: bot.messages }];
  const candidates: BotRunningCandidate[] = [];
  for (const session of sessionLists) {
    for (let index = session.messages.length - 1; index >= 0; index -= 1) {
      const message = session.messages[index];
      if (!message || message.status !== "running") continue;
      candidates.push({
        timestampMs: parseTimestampMs(message.startedAt ?? message.createdAt),
        text: resolveDirectRunningText(findTriggerMessage(session.messages, index)),
        target: { kind: "direct", sessionId: session.id },
      });
    }
  }
  return candidates;
}

export function isActiveQueuedDispatch(entry: BotDispatchRequest): boolean {
  return entry.status === "queued" && entry.held !== true;
}

function collectBotActivity(input: {
  readonly bot: BotRecord;
  readonly dispatches: readonly BotDispatchRequest[];
  readonly directory?: ReadonlyArray<Pick<BotRecord, "id" | "name">> | undefined;
  readonly projects?: ReadonlyMap<ProjectId, string> | undefined;
}) {
  const { bot, dispatches, directory, projects } = input;
  const needsConfirmation = dispatches
    .filter((entry) => entry.status === "needs_confirmation")
    .map((entry) => ({
      timestampMs: dispatchTimestampMs(entry),
      target: {
        kind: "collaboration" as const,
        collaborationId: botCollaborationKey(entry.source),
      },
    }))
    .sort((a, b) => b.timestampMs - a.timestampMs);

  const activeQueuedDispatches = dispatches.filter(isActiveQueuedDispatch);
  const running: BotRunningCandidate[] = [];

  for (const dispatch of dispatches) {
    if (dispatch.status !== "running") continue;
    running.push({
      timestampMs: dispatchTimestampMs(dispatch),
      text: resolveDispatchRunningText(dispatch, directory, projects),
      target: {
        kind: "collaboration",
        collaborationId: botCollaborationKey(dispatch.source),
      },
    });
  }

  running.push(...collectRunningDirectCandidates(bot));
  running.sort((a, b) => b.timestampMs - a.timestampMs);

  return { needsConfirmation, running, activeQueuedDispatches };
}

export function resolveBotActiveTarget(input: {
  readonly bot: BotRecord;
  readonly dispatches: readonly BotDispatchRequest[];
  readonly isAvailable?: ((target: BotSidebarActivityTarget) => boolean) | undefined;
}): BotSidebarActivityTarget | undefined {
  const { isAvailable } = input;
  const { needsConfirmation, running } = collectBotActivity(input);
  const matches = (target: BotSidebarActivityTarget) => (isAvailable ? isAvailable(target) : true);
  return (
    needsConfirmation.find((entry) => matches(entry.target))?.target ??
    running.find((entry) => matches(entry.target))?.target
  );
}

export function deriveBotSidebarStatus(input: {
  readonly bot: BotRecord;
  readonly dispatches: readonly BotDispatchRequest[];
  readonly summary: string;
  readonly directory?: ReadonlyArray<Pick<BotRecord, "id" | "name">> | undefined;
  readonly projects?: ReadonlyMap<ProjectId, string> | undefined;
}): BotSidebarStatus {
  const { bot, summary } = input;
  const { needsConfirmation, running, activeQueuedDispatches } = collectBotActivity(input);

  if (needsConfirmation.length > 0) {
    return {
      kind: "needs_confirmation",
      text: "等待你确认一条协作请求",
    };
  }

  if (running.length > 0) {
    const queuedCount = activeQueuedDispatches.length;
    return {
      kind: "running",
      queuedCount,
      text: formatWithQueueTail(running[0]!.text, queuedCount),
    };
  }

  if (activeQueuedDispatches.length > 0) {
    const count = activeQueuedDispatches.length;
    return {
      kind: "queued",
      queuedCount: count,
      text: count > 1 ? `排队中（有 ${count} 项协作任务待执行）` : "有协作任务排队待执行",
    };
  }

  if (bot.paused) {
    return {
      kind: "paused",
      text: "已暂停 · 恢复后可继续对话",
    };
  }

  return {
    kind: "idle",
    text: summary || "暂无消息",
  };
}
