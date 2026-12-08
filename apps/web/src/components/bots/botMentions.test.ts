import { BotId, type BotRecord, IsoDateTime } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botMentionsAsText,
  formatBotMention,
  matchBotMentions,
  selectedBotMentions,
} from "./botMentions";

function makeBot(
  id: string,
  name: string,
  mentionToken: string,
  paused = false,
): BotRecord & { readonly mentionToken: string } {
  return {
    id: BotId.make(id),
    name,
    avatarColor: "#0f766e",
    soul: "",
    primaryModel: "mock",
    permissionMode: "read_only",
    paused,
    mentionToken,
    workspaceDir: "/tmp/bot",
    mcpPolicies: [],
    knowledgeFiles: [],
    imChannels: [],
    triggers: [],
    memories: [],
    approvals: [],
    messages: [],
    createdAt: IsoDateTime.make("2026-12-08T00:00:00.000Z"),
    updatedAt: IsoDateTime.make("2026-12-08T00:00:00.000Z"),
  };
}

describe("botMentions", () => {
  const botA = makeBot("bot_a", "数据产品经理", "bmn_token_a");
  const botB = makeBot("bot_b", "数据开发工程师", "bmn_token_b", true);
  const botC = makeBot("bot_c", "Platform Ops", "bmn_token_c");

  it("formats, extracts, deduplicates, and renders visible text for bot mentions", () => {
    const tokenA = formatBotMention(botA);
    const tokenB = formatBotMention(botB);
    const stale = formatBotMention({ name: "Old", mentionToken: "bmn_expired" });
    const prompt = `${tokenA} 请与 ${tokenB} 和 ${tokenA} 协同，忽略 ${stale}`;

    expect(selectedBotMentions(prompt, [botA, botB, botC])).toEqual([
      { botId: botA.id, token: "bmn_token_a" },
      { botId: botB.id, token: "bmn_token_b" },
    ]);
    expect(botMentionsAsText(prompt)).toBe(
      "@数据产品经理 请与 @数据开发工程师 和 @数据产品经理 协同，忽略 @Old",
    );
  });

  it("matches bots by query case-insensitively while excluding the active bot", () => {
    const bots = [botA, botB, botC];
    expect(matchBotMentions(bots, "数据", botA.id).map((entry) => entry.id)).toEqual([botB.id]);
    expect(matchBotMentions(bots, "ops").map((entry) => entry.id)).toEqual([botC.id]);
    expect(matchBotMentions(bots, "", botC.id).map((entry) => entry.id)).toEqual([
      botA.id,
      botB.id,
    ]);
  });
});
