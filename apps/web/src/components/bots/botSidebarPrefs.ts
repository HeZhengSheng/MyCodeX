import {
  botCollaborationKey,
  BotSessionId,
  type BotChatMessage,
  type BotDispatchRequest,
  type BotRecord,
} from "@t3tools/contracts";
import { resolveBotActiveTarget } from "@t3tools/shared/botWorkStatus";
import { msg } from "gt-react";
import { useSyncExternalStore } from "react";

import { m } from "../../i18n/messages";
import {
  botConversationArchived,
  botConversationSearch,
  type BotConversation,
} from "./botConversations";

export type BotLastConversationRef =
  | { readonly kind: "direct"; readonly sessionId: string }
  | { readonly kind: "collaboration"; readonly collaborationId: string };

export interface BotSidebarGroup {
  readonly id: string;
  readonly name: string;
  readonly botIds: readonly string[];
}

export interface BotSidebarPrefs {
  readonly pinnedIds: readonly string[];
  readonly groups: readonly BotSidebarGroup[];
  readonly collapsedGroupIds: readonly string[];
  readonly lastReadAtByBotId: Readonly<Record<string, string>>;
  readonly lastConversationByKey: Readonly<Record<string, BotLastConversationRef>>;
  readonly unreadFlagIds: readonly string[];
  readonly filterMode: "all" | "unread";
  readonly baselineIso: string;
}

const STORAGE_KEY = "mxcode:bot-sidebar-prefs:v1";

const DEFAULT_PREFS: BotSidebarPrefs = {
  pinnedIds: [],
  groups: [],
  collapsedGroupIds: [],
  lastReadAtByBotId: {},
  lastConversationByKey: {},
  unreadFlagIds: [],
  filterMode: "all",
  baselineIso: new Date().toISOString(),
};

let cachedRaw: string | null = null;
let cachedSnapshot: BotSidebarPrefs = DEFAULT_PREFS;
const listeners = new Set<() => void>();

function getStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function normalizePrefs(parsed: unknown): BotSidebarPrefs {
  if (!parsed || typeof parsed !== "object") return DEFAULT_PREFS;
  const obj = parsed as Record<string, unknown>;
  const pinnedIds = Array.isArray(obj.pinnedIds)
    ? obj.pinnedIds.filter((v): v is string => typeof v === "string")
    : [];
  const fallbackGroupName = m(msg("未命名分组"));
  const groups: BotSidebarGroup[] = Array.isArray(obj.groups)
    ? obj.groups
        .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === "object"))
        .map((g) => ({
          id: typeof g.id === "string" ? g.id : `grp_${Math.random().toString(36).slice(2, 8)}`,
          name: typeof g.name === "string" && g.name.trim() ? g.name.trim() : fallbackGroupName,
          botIds: Array.isArray(g.botIds)
            ? g.botIds.filter((v): v is string => typeof v === "string")
            : [],
        }))
    : [];
  const collapsedGroupIds = Array.isArray(obj.collapsedGroupIds)
    ? obj.collapsedGroupIds.filter((v): v is string => typeof v === "string")
    : [];
  const lastReadAtByBotId: Record<string, string> = {};
  if (obj.lastReadAtByBotId && typeof obj.lastReadAtByBotId === "object") {
    for (const [key, val] of Object.entries(obj.lastReadAtByBotId)) {
      if (typeof val === "string") lastReadAtByBotId[key] = val;
    }
  }
  const lastConversationByKey: Record<string, BotLastConversationRef> = {};
  if (obj.lastConversationByKey && typeof obj.lastConversationByKey === "object") {
    for (const [key, val] of Object.entries(obj.lastConversationByKey)) {
      if (!val || typeof val !== "object") continue;
      const entry = val as Record<string, unknown>;
      if (entry.kind === "direct" && typeof entry.sessionId === "string" && entry.sessionId) {
        lastConversationByKey[key] = { kind: "direct", sessionId: entry.sessionId };
      } else if (
        entry.kind === "collaboration" &&
        typeof entry.collaborationId === "string" &&
        entry.collaborationId
      ) {
        lastConversationByKey[key] = {
          kind: "collaboration",
          collaborationId: entry.collaborationId,
        };
      }
    }
  }
  const unreadFlagIds = Array.isArray(obj.unreadFlagIds)
    ? obj.unreadFlagIds.filter((v): v is string => typeof v === "string")
    : [];
  const filterMode = obj.filterMode === "unread" ? "unread" : "all";
  const baselineIso =
    typeof obj.baselineIso === "string" ? obj.baselineIso : DEFAULT_PREFS.baselineIso;

  return {
    pinnedIds,
    groups,
    collapsedGroupIds,
    lastReadAtByBotId,
    lastConversationByKey,
    unreadFlagIds,
    filterMode,
    baselineIso,
  };
}

function readPrefs(): BotSidebarPrefs {
  const storage = getStorage();
  if (!storage) return cachedSnapshot;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      const fresh: BotSidebarPrefs = {
        ...DEFAULT_PREFS,
        baselineIso: new Date().toISOString(),
      };
      const serialized = JSON.stringify(fresh);
      storage.setItem(STORAGE_KEY, serialized);
      cachedRaw = serialized;
      cachedSnapshot = fresh;
      return cachedSnapshot;
    }
    if (raw === cachedRaw) return cachedSnapshot;
    cachedRaw = raw;
    cachedSnapshot = normalizePrefs(JSON.parse(raw));
    return cachedSnapshot;
  } catch {
    return cachedSnapshot;
  }
}

function writePrefs(updater: (prev: BotSidebarPrefs) => BotSidebarPrefs) {
  const prev = readPrefs();
  const next = updater(prev);
  if (next === prev) return;
  cachedSnapshot = next;
  const storage = getStorage();
  if (storage) {
    try {
      const serialized = JSON.stringify(next);
      cachedRaw = serialized;
      storage.setItem(STORAGE_KEY, serialized);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      cachedRaw = null;
      listener();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

export function useBotSidebarPrefs(): BotSidebarPrefs {
  return useSyncExternalStore(subscribe, readPrefs, () => DEFAULT_PREFS);
}

export function setBotSidebarFilterMode(filterMode: "all" | "unread") {
  writePrefs((prev) => (prev.filterMode === filterMode ? prev : { ...prev, filterMode }));
}

export function toggleBotPinned(botId: string) {
  writePrefs((prev) => {
    const exists = prev.pinnedIds.includes(botId);
    return {
      ...prev,
      pinnedIds: exists ? prev.pinnedIds.filter((id) => id !== botId) : [botId, ...prev.pinnedIds],
    };
  });
}

export function createBotSidebarGroup(name: string, initialBotId?: string) {
  const trimmed = name.trim();
  if (!trimmed) return;
  const id = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  writePrefs((prev) => ({
    ...prev,
    groups: [
      ...prev.groups.map((group) =>
        initialBotId
          ? { ...group, botIds: group.botIds.filter((idItem) => idItem !== initialBotId) }
          : group,
      ),
      {
        id,
        name: trimmed,
        botIds: initialBotId ? [initialBotId] : [],
      },
    ],
  }));
}

export function deleteBotSidebarGroup(groupId: string) {
  writePrefs((prev) => ({
    ...prev,
    groups: prev.groups.filter((group) => group.id !== groupId),
    collapsedGroupIds: prev.collapsedGroupIds.filter((id) => id !== groupId),
  }));
}

export function toggleBotGroupCollapsed(groupId: string) {
  writePrefs((prev) => {
    const collapsed = prev.collapsedGroupIds.includes(groupId);
    return {
      ...prev,
      collapsedGroupIds: collapsed
        ? prev.collapsedGroupIds.filter((id) => id !== groupId)
        : [...prev.collapsedGroupIds, groupId],
    };
  });
}

export function assignBotToSidebarGroup(botId: string, groupId: string | null) {
  writePrefs((prev) => ({
    ...prev,
    ...(groupId ? { pinnedIds: prev.pinnedIds.filter((id) => id !== botId) } : {}),
    groups: prev.groups.map((group) => {
      const filtered = group.botIds.filter((id) => id !== botId);
      if (groupId && group.id === groupId) {
        return { ...group, botIds: [...filtered, botId] };
      }
      return { ...group, botIds: filtered };
    }),
  }));
}

export function markBotRead(botId: string, timestamp?: string, conversationId?: string) {
  const key = conversationId ? JSON.stringify([botId, conversationId]) : botId;
  const readAt = timestamp ?? new Date().toISOString();
  writePrefs((prev) => {
    const current = prev.lastReadAtByBotId[key];
    const hasFlag = prev.unreadFlagIds.includes(botId);
    if (!hasFlag && current && current >= readAt) return prev;
    return {
      ...prev,
      unreadFlagIds: prev.unreadFlagIds.filter((id) => id !== botId),
      lastReadAtByBotId: {
        ...prev.lastReadAtByBotId,
        [key]: current && current > readAt ? current : readAt,
      },
    };
  });
}

function botConversationMemoryKey(environmentId: string, botId: string): string {
  return `${environmentId}:${botId}`;
}

export function setBotLastConversation(
  environmentId: string,
  botId: string,
  ref: BotLastConversationRef,
) {
  const key = botConversationMemoryKey(environmentId, botId);
  writePrefs((prev) => {
    const current = prev.lastConversationByKey[key];
    if (
      current &&
      current.kind === ref.kind &&
      (current.kind === "direct"
        ? ref.kind === "direct" && current.sessionId === ref.sessionId
        : ref.kind === "collaboration" && current.collaborationId === ref.collaborationId)
    ) {
      return prev;
    }
    return {
      ...prev,
      lastConversationByKey: {
        ...prev.lastConversationByKey,
        [key]: ref,
      },
    };
  });
}

function matchActiveConversation(
  conversations: readonly BotConversation[],
  ref: BotLastConversationRef,
): BotConversation | undefined {
  return conversations.find(
    (entry) =>
      !botConversationArchived(entry) &&
      (ref.kind === "direct"
        ? entry.kind === "direct" && entry.id === ref.sessionId
        : entry.kind === "collaboration" && entry.id === ref.collaborationId),
  );
}

export function resolveBotLastConversationSearch(
  environmentId: string,
  botId: string,
  conversations: readonly BotConversation[],
  prefs: BotSidebarPrefs,
): ReturnType<typeof botConversationSearch> {
  const saved = prefs.lastConversationByKey[botConversationMemoryKey(environmentId, botId)];
  if (!saved) return {};
  const matched = matchActiveConversation(conversations, saved);
  return matched ? botConversationSearch(matched) : {};
}

function parseTimestampMs(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isAfterCutoff(timestamp: string | undefined, cutoff: string): boolean {
  if (!timestamp) return false;
  const tsMs = Date.parse(timestamp);
  const cutoffMs = Date.parse(cutoff);
  if (Number.isFinite(tsMs) && Number.isFinite(cutoffMs)) {
    return tsMs > cutoffMs;
  }
  return timestamp > cutoff;
}

function isUnreadDirectMessage(message: BotChatMessage, cutoff: string): boolean {
  if (message.role !== "bot" || message.dispatchId !== undefined) return false;
  if (message.status === "running" || message.status === "interrupted") return false;
  return isAfterCutoff(message.completedAt ?? message.createdAt, cutoff);
}

interface BotUnreadEntry {
  readonly timestampMs: number;
  readonly target: BotLastConversationRef;
}

function collectBotUnreadEntries(
  bot: BotRecord,
  dispatches: readonly BotDispatchRequest[],
  prefs: BotSidebarPrefs,
): BotUnreadEntry[] {
  const allReadAt = prefs.lastReadAtByBotId[bot.id] ?? prefs.baselineIso;
  const cutoffFor = (id: string) => {
    const readAt = prefs.lastReadAtByBotId[JSON.stringify([bot.id, id])];
    return readAt && isAfterCutoff(readAt, allReadAt) ? readAt : allReadAt;
  };
  const entries: BotUnreadEntry[] = [];
  const sessions = bot.sessions ?? [];

  for (const session of sessions) {
    if (session.archivedAt) continue;
    const cutoff = cutoffFor(session.id);
    for (const msgEntry of session.messages) {
      if (!isUnreadDirectMessage(msgEntry, cutoff)) continue;
      entries.push({
        timestampMs: parseTimestampMs(msgEntry.completedAt ?? msgEntry.createdAt),
        target: { kind: "direct", sessionId: session.id },
      });
    }
  }
  if (sessions.length === 0) {
    const defaultSessionId = BotSessionId.make("sess_default_" + bot.id);
    const cutoff = cutoffFor(defaultSessionId);
    for (const msgEntry of bot.messages) {
      if (!isUnreadDirectMessage(msgEntry, cutoff)) continue;
      entries.push({
        timestampMs: parseTimestampMs(msgEntry.completedAt ?? msgEntry.createdAt),
        target: { kind: "direct", sessionId: defaultSessionId },
      });
    }
  }

  const latestDispatchByCollab = new Map<string, BotDispatchRequest>();
  for (const dispatch of dispatches) {
    latestDispatchByCollab.set(botCollaborationKey(dispatch.source), dispatch);
  }
  for (const dispatch of dispatches) {
    const collaborationId = botCollaborationKey(dispatch.source);
    if (dispatch.archivedAt || latestDispatchByCollab.get(collaborationId)?.archivedAt) continue;
    if (dispatch.status !== "completed" && dispatch.status !== "failed") continue;
    const ts = dispatch.updatedAt ?? dispatch.createdAt;
    if (!isAfterCutoff(ts, cutoffFor(collaborationId))) continue;
    entries.push({
      timestampMs: parseTimestampMs(ts),
      target: { kind: "collaboration", collaborationId },
    });
  }

  entries.sort((a, b) => b.timestampMs - a.timestampMs);
  return entries;
}

export function resolveBotOpenConversationSearch(
  environmentId: string,
  bot: BotRecord,
  dispatches: readonly BotDispatchRequest[],
  conversations: readonly BotConversation[],
  prefs: BotSidebarPrefs,
): ReturnType<typeof botConversationSearch> {
  const isAvailable = (target: BotLastConversationRef) =>
    matchActiveConversation(conversations, target) !== undefined;
  const activeTarget = resolveBotActiveTarget({
    bot,
    dispatches,
    isAvailable,
  });
  if (activeTarget) {
    const matched = matchActiveConversation(conversations, activeTarget);
    if (matched) return botConversationSearch(matched);
  }
  const unreadTarget = collectBotUnreadEntries(bot, dispatches, prefs).find((entry) =>
    isAvailable(entry.target),
  )?.target;
  if (unreadTarget) {
    const matched = matchActiveConversation(conversations, unreadTarget);
    if (matched) return botConversationSearch(matched);
  }
  return resolveBotLastConversationSearch(environmentId, bot.id, conversations, prefs);
}

export function toggleBotUnreadFlag(botId: string, unread: boolean) {
  writePrefs((prev) => {
    const exists = prev.unreadFlagIds.includes(botId);
    if (unread && exists) return prev;
    if (!unread && !exists) return prev;
    return {
      ...prev,
      unreadFlagIds: unread
        ? [...prev.unreadFlagIds, botId]
        : prev.unreadFlagIds.filter((id) => id !== botId),
    };
  });
}

export function getBotUnreadConversationIds(
  bot: BotRecord,
  dispatches: readonly BotDispatchRequest[],
  prefs: BotSidebarPrefs,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const entry of collectBotUnreadEntries(bot, dispatches, prefs)) {
    ids.add(entry.target.kind === "direct" ? entry.target.sessionId : entry.target.collaborationId);
  }
  return ids;
}

export function getBotUnreadCount(
  bot: BotRecord,
  dispatches: readonly BotDispatchRequest[],
  prefs: BotSidebarPrefs,
): number {
  const count = collectBotUnreadEntries(bot, dispatches, prefs).length;
  if (count === 0 && prefs.unreadFlagIds.includes(bot.id)) {
    return 1;
  }
  return count;
}
