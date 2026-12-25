import type {
  BotDispatchRequest,
  BotId,
  BotListResult,
  BotMentionReference,
  BotRecord,
  BotSessionId,
  EnvironmentId,
} from "@t3tools/contracts";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
  replaceComposerContextReferences,
  sanitizeComposerContextLabel,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { createContext } from "react";

import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { serverEnvironment } from "../../state/server";
import type { BotAvatarIdentity } from "./BotAvatar";

export type BotMentionCandidate = Pick<BotRecord, "id" | "paused" | "mentionToken" | "roleTitle"> &
  BotAvatarIdentity;

export const BotMentionDirectoryContext = createContext<ReadonlyArray<BotMentionCandidate> | null>(
  null,
);

const EMPTY: BotListResult = { bots: [], dispatches: [] };
const botsByEnvironment = environmentAtomList("web-composer-bots", (environmentId) =>
  serverEnvironment.botsLive({ environmentId, input: {} }),
);

export interface BotDirectoryResult extends BotListResult {
  readonly loaded?: boolean;
}

export function useBotDirectory(
  environmentId: EnvironmentId | null | undefined,
): BotDirectoryResult {
  const [result] = useAtomValue(
    botsByEnvironment(environmentIdsKey(environmentId ? [environmentId] : [])),
  );
  if (result === undefined || !AsyncResult.isSuccess(result)) {
    return { ...EMPTY, loaded: false };
  }
  return { ...result.value, loaded: true };
}

export function useBotDirectories(environmentIds: ReadonlyArray<EnvironmentId>) {
  const results = useAtomValue(botsByEnvironment(environmentIdsKey(environmentIds)));
  return environmentIds.map((environmentId, index) => ({
    environmentId,
    ...AsyncResult.getOrElse(results[index] ?? AsyncResult.initial(), () => EMPTY),
  }));
}

const mentionId = (token: string) => toKindScopedComposerContextId("bot", token);

export function findMentionedBot(bots: ReadonlyArray<BotMentionCandidate>, contextId: string) {
  return bots.find((bot) => bot.mentionToken && mentionId(bot.mentionToken) === contextId);
}

export function formatBotMention(bot: {
  readonly name: string;
  readonly mentionToken: string;
}): string {
  return formatComposerContextReference({
    kind: "bot",
    contextId: mentionId(bot.mentionToken),
    label: `@${sanitizeComposerContextLabel(bot.name, "bot")}`,
  });
}

export function selectedBotMentions(
  text: string,
  bots: ReadonlyArray<BotRecord>,
): ReadonlyArray<BotMentionReference> {
  const known = new Map(
    bots.flatMap((bot) =>
      bot.mentionToken
        ? [[mentionId(bot.mentionToken), { botId: bot.id, token: bot.mentionToken }] as const]
        : [],
    ),
  );
  return [
    ...new Set(
      collectComposerContextReferences(text).flatMap((reference) => {
        const match = reference.kind === "bot" ? known.get(reference.contextId) : undefined;
        return match === undefined ? [] : [match];
      }),
    ),
  ];
}

export function botMentionsAsText(text: string): string {
  return replaceComposerContextReferences(text, (reference) =>
    reference.kind === "bot" ? reference.label : reference.source,
  );
}

export function hydrateBotMentionsInText(
  text: string,
  mentions: ReadonlyArray<BotMentionReference> | undefined,
  bots: ReadonlyArray<BotMentionCandidate>,
): string {
  if (!mentions?.length || !text.includes("@")) return text;
  const targets = mentions
    .map((mention) => {
      const bot = bots.find(
        (candidate) => candidate.id === mention.botId && candidate.mentionToken,
      );
      return bot && bot.mentionToken
        ? {
            name: bot.name,
            token: formatBotMention({ name: bot.name, mentionToken: bot.mentionToken }),
          }
        : null;
    })
    .filter((entry): entry is { readonly name: string; readonly token: string } => entry !== null)
    .toSorted((a, b) => b.name.length - a.name.length);
  if (targets.length === 0) return text;
  const pattern = new RegExp(
    `(${targets.map((target) => `@${target.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).join("|")})(?=$|[\\s,.;:!?，。；：！？、])`,
    "g",
  );
  const byHandle = new Map(targets.map((target) => [`@${target.name}`, target.token]));
  return text.replace(pattern, (match) => byHandle.get(match) ?? match);
}

export interface BotComposerQueueNotice {
  readonly botId: BotId;
  readonly botName: string;
  readonly kind: "busy" | "paused" | "last_failed";
}

function isBotMessageBusy(bot: BotRecord, excludeSessionId?: BotSessionId): boolean {
  if (bot.sessions && bot.sessions.length > 0) {
    return bot.sessions.some(
      (session) =>
        session.id !== excludeSessionId &&
        session.messages.some((message) => message.status === "running"),
    );
  }
  return excludeSessionId === undefined
    ? bot.messages.some((message) => message.status === "running")
    : false;
}

function hasBotActiveOrQueuedDispatch(
  botId: BotId,
  dispatches: ReadonlyArray<BotDispatchRequest>,
): boolean {
  return dispatches.some(
    (dispatch) =>
      dispatch.botId === botId &&
      (dispatch.status === "running" || (dispatch.status === "queued" && dispatch.held !== true)),
  );
}

function hasUnretriedLatestFailure(
  bot: BotRecord,
  dispatches: ReadonlyArray<BotDispatchRequest>,
): boolean {
  let latestTimestamp = -1;
  let latestStatus: "completed" | "failed" | null = null;
  const consider = (status: "completed" | "failed", rawTime: string | undefined) => {
    const parsed = rawTime ? Date.parse(rawTime) : Number.NaN;
    const timestamp = Number.isFinite(parsed) ? parsed : 0;
    if (timestamp >= latestTimestamp) {
      latestTimestamp = timestamp;
      latestStatus = status;
    }
  };
  for (const dispatch of dispatches) {
    if (dispatch.botId !== bot.id) continue;
    if (dispatch.status === "completed" || dispatch.status === "failed") {
      consider(dispatch.status, dispatch.updatedAt ?? dispatch.createdAt);
    }
  }
  const sessions = bot.sessions && bot.sessions.length > 0 ? bot.sessions : null;
  const messages = sessions ? sessions.flatMap((session) => session.messages) : bot.messages;
  for (const message of messages) {
    if (message.role !== "bot" || message.dispatchId !== undefined) continue;
    if (message.status === "completed" || message.status === "failed") {
      consider(message.status, message.completedAt ?? message.createdAt);
    }
  }
  return latestStatus === "failed";
}

export function getBotComposerQueueNotices(input: {
  readonly bots: ReadonlyArray<BotRecord>;
  readonly dispatches: ReadonlyArray<BotDispatchRequest>;
  readonly mentionedBotIds: ReadonlyArray<BotId>;
  readonly activeBotId?: BotId;
  readonly activeSessionId?: BotSessionId;
}): ReadonlyArray<BotComposerQueueNotice> {
  const notices: BotComposerQueueNotice[] = [];
  const seenBotIds = new Set<BotId>();

  if (input.activeBotId) {
    const activeBot = input.bots.find((bot) => bot.id === input.activeBotId);
    if (
      activeBot &&
      !activeBot.paused &&
      (isBotMessageBusy(activeBot, input.activeSessionId) ||
        hasBotActiveOrQueuedDispatch(activeBot.id, input.dispatches))
    ) {
      seenBotIds.add(activeBot.id);
      notices.push({
        botId: activeBot.id,
        botName: activeBot.name,
        kind: "busy",
      });
    }
  }

  for (const botId of input.mentionedBotIds) {
    if (seenBotIds.has(botId)) continue;
    const target = input.bots.find((bot) => bot.id === botId);
    if (!target) continue;
    seenBotIds.add(botId);
    if (target.paused) {
      notices.push({ botId: target.id, botName: target.name, kind: "paused" });
      continue;
    }
    if (isBotMessageBusy(target) || hasBotActiveOrQueuedDispatch(target.id, input.dispatches)) {
      notices.push({ botId: target.id, botName: target.name, kind: "busy" });
      continue;
    }
    if (hasUnretriedLatestFailure(target, input.dispatches)) {
      notices.push({ botId: target.id, botName: target.name, kind: "last_failed" });
    }
  }

  return notices;
}

export function toBotComposerCommandItem(
  bot: BotMentionCandidate & { readonly mentionToken: string },
) {
  return {
    id: `bot:${bot.id}`,
    type: "bot" as const,
    mentionToken: bot.mentionToken,
    name: bot.name,
    avatar: bot.avatar,
    avatarColor: bot.avatarColor,
    label: `@${bot.name}`,
    description: bot.roleTitle?.trim() ?? "",
    paused: bot.paused,
  };
}

export function matchBotMentions(
  bots: ReadonlyArray<BotMentionCandidate>,
  query: string,
  exclude?: BotId,
) {
  const normalized = query.trim().toLocaleLowerCase();
  return bots
    .flatMap((bot) => {
      if (!bot.mentionToken || bot.id === exclude) return [];
      const matchesName = bot.name.toLocaleLowerCase().includes(normalized);
      const matchesRole = bot.roleTitle?.toLocaleLowerCase().includes(normalized) ?? false;
      return matchesName || matchesRole ? [{ ...bot, mentionToken: bot.mentionToken }] : [];
    })
    .slice(0, 8);
}
