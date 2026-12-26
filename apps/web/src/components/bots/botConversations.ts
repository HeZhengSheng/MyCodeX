import {
  botCollaborationKey,
  BotSessionId,
  type BotChatMessage,
  type BotDispatchRequest,
  type BotRecord,
  type BotSession,
  type ProjectId,
} from "@t3tools/contracts";
import { isActiveQueuedDispatch } from "@t3tools/shared/botWorkStatus";

import type { TimelineMinimapItem } from "../chat/timelineMinimapItems";

const BOT_SIDEBAR_CONVERSATION_LIMIT = 5;
const BOT_TOP_SIDE_TAB_LIMIT = 5;
const MAX_COLLABORATION_TASK_TITLE_CHARS = 28;
const LEGACY_MAIN_SESSION_PLACEHOLDER_TITLES = new Set(["主对话", "默认对话", "新对话"]);
export const BOT_TIMELINE_WINDOW_INITIAL = 40;
export const BOT_TIMELINE_WINDOW_STEP = 40;

interface BotCollaboration {
  readonly id: string;
  readonly latest: BotDispatchRequest;
  readonly queuedDispatches: readonly BotDispatchRequest[];
  readonly dispatches: readonly BotDispatchRequest[];
  readonly updatedAt: string;
  readonly busy: boolean;
}

export function isBotSessionEmpty(session: BotSession): boolean {
  return !session.messages.some((message) => message.dispatchId === undefined);
}

export function botDirectSessions(bot: BotRecord, defaultTitle: string): readonly BotSession[] {
  if (bot.sessions?.length) return bot.sessions;
  const messages = bot.messages.filter((message) => message.dispatchId === undefined);
  return [
    {
      id: BotSessionId.make("sess_default_" + bot.id),
      title: defaultTitle,
      messages,
      createdAt: bot.createdAt,
      updatedAt: messages.at(-1)?.createdAt ?? bot.updatedAt,
    },
  ];
}

function botCollaborations(dispatches: readonly BotDispatchRequest[]): BotCollaboration[] {
  const groups = new Map<string, BotDispatchRequest[]>();
  for (const dispatch of dispatches) {
    const key = botCollaborationKey(dispatch.source);
    const group = groups.get(key);
    if (group) group.push(dispatch);
    else groups.set(key, [dispatch]);
  }
  return [...groups].map(([id, entries]) => ({
    id,
    latest: entries[entries.length - 1]!,
    dispatches: entries,
    queuedDispatches: entries.filter(isActiveQueuedDispatch),
    updatedAt: entries.reduce((latest, entry) => {
      const timestamp = entry.updatedAt ?? entry.createdAt;
      return timestamp > latest ? timestamp : latest;
    }, entries[0]!.createdAt),
    busy: entries.some(
      ({ status }) =>
        status === "running" ||
        status === "queued" ||
        status === "paused" ||
        status === "needs_confirmation",
    ),
  }));
}

function isBotMainSessionSource(
  source: Extract<BotDispatchRequest["source"], { kind: "bot" }>,
  sourceBot: BotRecord | undefined,
  sourceName: string,
  sourceTitle: string | undefined,
): boolean {
  if (!source.sessionId) return true;
  if (sourceBot?.sessions?.length) {
    const indexed = sourceBot.sessions.map((session, index) => ({ session, index }));
    // Server createSession prepends newer sessions, so break equal-timestamp ties in favor of the later index.
    const compare = (
      a: { session: BotSession; index: number },
      b: { session: BotSession; index: number },
    ) => Date.parse(a.session.createdAt) - Date.parse(b.session.createdAt) || b.index - a.index;
    const activeSessions = indexed.filter(({ session }) => !session.archivedAt).toSorted(compare);
    const mainSession = activeSessions[0]?.session ?? indexed.toSorted(compare)[0]?.session;
    return mainSession?.id === source.sessionId;
  }
  if (source.sessionId === `sess_default_${source.botId}`) return true;
  const trimmedSourceTitle = sourceTitle?.trim();
  if (!trimmedSourceTitle) return false;
  for (const placeholder of LEGACY_MAIN_SESSION_PLACEHOLDER_TITLES) {
    if (
      trimmedSourceTitle === placeholder ||
      trimmedSourceTitle === `${sourceName} · ${placeholder}`
    ) {
      return true;
    }
  }
  return false;
}

function cleanCollaborationTaskText(raw: string | undefined): string {
  if (!raw) return "";
  const firstMeaningfulLine = raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        .replace(/^(?:@[A-Za-z0-9_\u4e00-\u9fa5().-]+\s*)+/, "")
        .replace(/^(?:#{1,6}\s+|[-*+]\s+|>\s+|\d+\.\s+)/, "")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .find((line) => line.length > 0);
  if (!firstMeaningfulLine) return "";
  return firstMeaningfulLine.length > MAX_COLLABORATION_TASK_TITLE_CHARS
    ? `${firstMeaningfulLine.slice(0, MAX_COLLABORATION_TASK_TITLE_CHARS)}…`
    : firstMeaningfulLine;
}

function deriveCollaborationTaskTitle(latest: BotDispatchRequest, fallbackTitle: string): string {
  return (
    cleanCollaborationTaskText(latest.summary) ||
    cleanCollaborationTaskText(latest.request) ||
    fallbackTitle
  );
}

export function botCollaborationLabels(
  { latest }: BotCollaboration,
  bots: readonly BotRecord[],
  projects: ReadonlyMap<ProjectId, string>,
  fallback: { project: string; bot: string; title: string; taskTitle?: string },
) {
  const { source } = latest;
  const sourceBot = source.kind === "bot" ? bots.find(({ id }) => id === source.botId) : undefined;
  const sourceSession =
    source.kind === "bot"
      ? sourceBot?.sessions?.find(({ id }) => id === source.sessionId)
      : undefined;
  const sourceName =
    source.kind === "project"
      ? (projects.get(source.projectId) ?? latest.sourceName ?? fallback.project)
      : (sourceBot?.name ?? latest.sourceName ?? fallback.bot);
  const isMainBotSource =
    source.kind === "bot" &&
    isBotMainSessionSource(source, sourceBot, sourceName, latest.sourceTitle);
  const title = isMainBotSource
    ? deriveCollaborationTaskTitle(latest, `${sourceName} · ${fallback.taskTitle ?? "协作任务"}`)
    : (sourceSession?.title ?? (latest.sourceTitle || latest.summary.trim() || fallback.title));
  return { sourceName, title };
}

export type BotConversation =
  | {
      readonly kind: "direct";
      readonly session: BotSession;
      readonly id: BotSessionId;
      readonly updatedAt: string;
    }
  | ({ readonly kind: "collaboration" } & BotCollaboration);

export function botConversationList(
  sessions: readonly BotSession[],
  dispatches: readonly BotDispatchRequest[],
): BotConversation[] {
  return [
    ...sessions.map((session) => ({
      kind: "direct" as const,
      session,
      id: session.id,
      updatedAt: session.updatedAt,
    })),
    ...botCollaborations(dispatches).map((group) => ({ kind: "collaboration" as const, ...group })),
  ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function botConversationArchived(entry: BotConversation): boolean {
  return Boolean(entry.kind === "direct" ? entry.session.archivedAt : entry.latest.archivedAt);
}

export function botConversationSearch(entry: BotConversation | undefined) {
  return entry?.kind === "direct"
    ? { sessionId: entry.id }
    : entry?.kind === "collaboration"
      ? { collaborationId: entry.id }
      : {};
}

export function isBotConversationRunning(entry: BotConversation): boolean {
  return entry.kind === "direct"
    ? entry.session.messages.some((message) => message.status === "running")
    : entry.dispatches.some((dispatch) => dispatch.status === "running");
}

export type BotConversationArchiveBlockReason =
  | "main"
  | "running"
  | "queued"
  | "needs_confirmation"
  | "paused"
  | "empty";

export function getBotConversationArchiveBlockReason(
  entry: BotConversation,
  mainSessionId: string | undefined,
): BotConversationArchiveBlockReason | null {
  if (entry.kind === "direct") {
    if (entry.id === mainSessionId) return "main";
    if (isBotConversationRunning(entry)) return "running";
    if ((entry.session.queuedMessages?.length ?? 0) > 0) return "queued";
    if (isBotSessionEmpty(entry.session)) return "empty";
    return null;
  }
  if (entry.dispatches.some((dispatch) => dispatch.status === "running")) return "running";
  if (entry.dispatches.some((dispatch) => dispatch.status === "needs_confirmation")) {
    return "needs_confirmation";
  }
  if (entry.dispatches.some((dispatch) => dispatch.status === "queued")) return "queued";
  if (entry.dispatches.some((dispatch) => dispatch.status === "paused")) return "paused";
  return null;
}

export function selectBotBatchArchivableConversations(
  conversations: readonly BotConversation[],
  mainSessionId: string | undefined,
  unreadIds?: ReadonlySet<string>,
): BotConversation[] {
  return conversations.filter((entry) => {
    if (botConversationArchived(entry)) return false;
    if (unreadIds?.has(entry.id)) return false;
    return getBotConversationArchiveBlockReason(entry, mainSessionId) === null;
  });
}

export function partitionBotSidebarConversations(
  conversations: readonly BotConversation[],
  selectedId: string | undefined,
  showAll: boolean,
  limit = BOT_SIDEBAR_CONVERSATION_LIMIT,
  unreadIds?: ReadonlySet<string>,
  paused = false,
): {
  readonly mainEntry: Extract<BotConversation, { kind: "direct" }> | undefined;
  readonly visibleEntries: readonly BotConversation[];
  readonly hiddenCount: number;
  readonly canCollapse: boolean;
} {
  const directEntries = conversations
    .filter(
      (entry): entry is Extract<BotConversation, { kind: "direct" }> => entry.kind === "direct",
    )
    .toSorted((a, b) => Date.parse(a.session.createdAt) - Date.parse(b.session.createdAt));
  const mainEntry = directEntries[0];
  const otherEntries = conversations.filter((entry) => entry.id !== mainEntry?.id);

  if (otherEntries.length <= limit) {
    return {
      mainEntry,
      visibleEntries: otherEntries,
      hiddenCount: 0,
      canCollapse: false,
    };
  }

  const collapsedOthers = otherEntries.filter(
    (entry, index) =>
      index < limit ||
      entry.id === selectedId ||
      unreadIds?.has(entry.id) ||
      isBotConversationRunning(entry) ||
      (entry.kind === "collaboration"
        ? entry.dispatches.some((d) => d.status === "needs_confirmation") ||
          (!paused && entry.queuedDispatches.length > 0)
        : !paused && entry.session.queuedMessages?.some((item) => !item.held)),
  );
  const canCollapse = otherEntries.length > collapsedOthers.length;
  const visibleOthers = showAll && canCollapse ? otherEntries : collapsedOthers;

  return {
    mainEntry,
    visibleEntries: visibleOthers,
    hiddenCount: Math.max(0, otherEntries.length - visibleOthers.length),
    canCollapse,
  };
}

export function selectBotTopSideSessions(
  sideSessions: readonly BotSession[],
  pinnedIds: ReadonlyArray<BotSessionId | null | undefined>,
  maxTabs = BOT_TOP_SIDE_TAB_LIMIT,
): readonly BotSession[] {
  if (sideSessions.length <= maxTabs) {
    return sideSessions;
  }

  const recent = sideSessions.toSorted(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt),
  );
  const base = recent.slice(0, maxTabs);
  const baseIds = new Set(base.map((session) => session.id));

  const extraPinned: BotSession[] = [];
  const seenExtra = new Set<BotSessionId>();
  for (const pinnedId of pinnedIds) {
    if (!pinnedId || baseIds.has(pinnedId) || seenExtra.has(pinnedId)) continue;
    const match = sideSessions.find((session) => session.id === pinnedId);
    if (match) {
      extraPinned.push(match);
      seenExtra.add(pinnedId);
    }
  }

  if (extraPinned.length === 0) {
    return base;
  }

  const keptRecent = recent
    .filter((session) => !seenExtra.has(session.id))
    .slice(0, Math.max(0, maxTabs - extraPinned.length));
  return [...keptRecent, ...extraPinned];
}

export function matchesBotConversationQuery(
  query: string,
  fields: ReadonlyArray<string | undefined>,
): boolean {
  const folded = query.trim().toLocaleLowerCase();
  if (!folded) return true;
  return fields.some((field) => field?.toLocaleLowerCase().includes(folded) ?? false);
}

export interface BotHistoryWindowState {
  readonly contextKey: string;
  readonly extraCount: number;
  readonly prevTotal: number;
}

export function syncBotHistoryWindowState(
  current: BotHistoryWindowState,
  contextKey: string,
  totalCount: number,
): BotHistoryWindowState {
  if (current.contextKey !== contextKey) {
    return { contextKey, extraCount: 0, prevTotal: totalCount };
  }
  if (current.prevTotal === totalCount) {
    return current;
  }
  // Keep already-expanded history visible when new messages or cards append at the tail.
  const delta =
    current.prevTotal > 0 && current.extraCount > 0 && totalCount > current.prevTotal
      ? totalCount - current.prevTotal
      : 0;
  return {
    contextKey,
    extraCount: current.extraCount + delta,
    prevTotal: totalCount,
  };
}

export function sliceBotTimelineWindow<T>(
  items: readonly T[],
  extraCount: number,
  initialCount = BOT_TIMELINE_WINDOW_INITIAL,
): {
  readonly visibleItems: readonly T[];
  readonly hiddenCount: number;
} {
  const limit = Math.max(0, initialCount + extraCount);
  if (items.length <= limit) {
    return { visibleItems: items, hiddenCount: 0 };
  }
  const startIndex = items.length - limit;
  return {
    visibleItems: items.slice(startIndex),
    hiddenCount: startIndex,
  };
}

export function deriveBotDirectMinimapItems(
  messages: readonly BotChatMessage[],
  attachmentFallbackLabel?: (attachments: BotChatMessage["attachments"]) => string | undefined,
): TimelineMinimapItem[] {
  const items: TimelineMinimapItem[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message?.role !== "user") continue;
    let assistantText: string | null = null;
    for (let nextIndex = index + 1; nextIndex < messages.length; nextIndex += 1) {
      const candidate = messages[nextIndex];
      if (!candidate) continue;
      if (candidate.role === "user") break;
      if (candidate.role === "bot" && candidate.text.trim().length > 0) {
        assistantText = candidate.text;
      }
    }
    const userText =
      message.text.trim().length > 0
        ? message.text
        : (attachmentFallbackLabel?.(message.attachments) ?? "");
    items.push({
      id: message.id,
      rowIndex: index,
      userText,
      assistantText,
    });
  }
  return items;
}

export function deriveBotCollaborationMinimapItems(
  dispatches: readonly BotDispatchRequest[],
): TimelineMinimapItem[] {
  return dispatches.map((card, index) => {
    const rawReply = card.result ?? (card.streamingText?.trim() ? card.streamingText : undefined);
    return {
      id: card.id,
      rowIndex: index,
      userText: (card.request ?? card.summary) || "",
      assistantText: rawReply ?? null,
    };
  });
}
