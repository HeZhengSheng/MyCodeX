import { matchBotMentions, type BotMentionCandidate } from "../bots/botMentions";

export function matchChatMentions(
  bots: ReadonlyArray<BotMentionCandidate>,
  servers: readonly { name: string; enabled: boolean }[],
  query: string,
) {
  const normalized = query.trim().toLowerCase();
  const mcpOnly = normalized.startsWith("mcp:");
  const search = mcpOnly ? normalized.slice(4) : normalized;
  return {
    bots: mcpOnly ? [] : matchBotMentions(bots, query),
    servers: servers.filter(({ name }) => name.toLowerCase().includes(search)),
  };
}
