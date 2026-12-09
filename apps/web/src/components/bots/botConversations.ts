import {
  botCollaborationKey,
  BotSessionId,
  type BotDispatchRequest,
  type BotRecord,
  type BotSession,
  type ProjectId,
} from "@t3tools/contracts";

interface BotCollaboration {
  readonly id: string;
  readonly latest: BotDispatchRequest;
  readonly dispatches: readonly BotDispatchRequest[];
  readonly updatedAt: string;
  readonly busy: boolean;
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
    updatedAt: entries.reduce((latest, entry) => {
      const timestamp = entry.updatedAt ?? entry.createdAt;
      return timestamp > latest ? timestamp : latest;
    }, entries[0]!.createdAt),
    busy: entries.some(
      ({ status }) =>
        status === "running" || status === "paused" || status === "needs_confirmation",
    ),
  }));
}

export function botCollaborationLabels(
  { latest }: BotCollaboration,
  bots: readonly BotRecord[],
  projects: ReadonlyMap<ProjectId, string>,
  fallback: { project: string; bot: string; title: string },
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
  const title =
    sourceSession?.title ?? (latest.sourceTitle || latest.summary.trim() || fallback.title);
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
