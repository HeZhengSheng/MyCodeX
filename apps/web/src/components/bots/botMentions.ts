import type {
  BotId,
  BotListResult,
  BotMentionReference,
  BotRecord,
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

export function useBotDirectory(environmentId: EnvironmentId | null | undefined): BotListResult {
  const [result] = useAtomValue(
    botsByEnvironment(environmentIdsKey(environmentId ? [environmentId] : [])),
  );
  return result === undefined ? EMPTY : AsyncResult.getOrElse(result, () => EMPTY);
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

export function matchBotMentions(
  bots: ReadonlyArray<BotMentionCandidate>,
  query: string,
  exclude?: BotId,
) {
  const normalized = query.trim().toLocaleLowerCase();
  return bots
    .flatMap((bot) =>
      bot.mentionToken && bot.id !== exclude && bot.name.toLocaleLowerCase().includes(normalized)
        ? [{ ...bot, mentionToken: bot.mentionToken }]
        : [],
    )
    .slice(0, 8);
}
