import {
  type BotDispatchRequest,
  BotId,
  type BotRecord,
  BotSessionId,
  IsoDateTime,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botMentionsAsText,
  formatBotMention,
  getBotComposerQueueNotices,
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
    paused,
    mentionToken,
    workspaceDir: "/tmp/bot",
    knowledgeFiles: [],
    triggers: [],
    memories: [],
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

  it("reports busy, paused, and unretried last_failed notices cleanly", () => {
    const mainSess = BotSessionId.make("sess_main");
    const sideSess = BotSessionId.make("sess_side");
    const busyBot: BotRecord = {
      ...botA,
      sessions: [
        {
          id: mainSess,
          title: "主对话",
          createdAt: IsoDateTime.make("2026-12-08T00:00:00.000Z"),
          updatedAt: IsoDateTime.make("2026-12-08T00:00:00.000Z"),
          messages: [
            {
              id: "msg_running",
              role: "bot",
              sender: botA.name,
              text: "working...",
              status: "running",
              createdAt: IsoDateTime.make("2026-12-08T00:00:00.000Z"),
            },
          ],
        },
        {
          id: sideSess,
          title: "支线",
          createdAt: IsoDateTime.make("2026-12-08T00:00:00.000Z"),
          updatedAt: IsoDateTime.make("2026-12-08T00:00:00.000Z"),
          messages: [],
        },
      ],
    };

    const failDispatch: BotDispatchRequest = {
      id: "disp_fail_1",
      source: {
        kind: "project",
        projectId: ProjectId.make("proj_1"),
        threadId: ThreadId.make("thread_1"),
        messageId: MessageId.make("msg_1"),
      },
      botId: botC.id,
      botName: botC.name,
      mode: "handoff",
      summary: "failed work",
      status: "failed",
      depth: 0,
      callChain: [botC.id],
      createdAt: IsoDateTime.make("2026-12-08T00:01:00.000Z"),
    };

    expect(
      getBotComposerQueueNotices({
        bots: [busyBot, botB, botC],
        dispatches: [failDispatch],
        mentionedBotIds: [botB.id, botC.id],
        activeBotId: botA.id,
        activeSessionId: sideSess,
      }),
    ).toEqual([
      { botId: botA.id, botName: botA.name, kind: "busy" },
      { botId: botB.id, botName: botB.name, kind: "paused" },
      { botId: botC.id, botName: botC.name, kind: "last_failed" },
    ]);

    const okDispatch: BotDispatchRequest = {
      ...failDispatch,
      id: "disp_ok_2",
      status: "completed",
      createdAt: IsoDateTime.make("2026-12-08T00:05:00.000Z"),
      updatedAt: IsoDateTime.make("2026-12-08T00:06:00.000Z"),
    };
    expect(
      getBotComposerQueueNotices({
        bots: [botC],
        dispatches: [failDispatch, okDispatch],
        mentionedBotIds: [botC.id],
      }),
    ).toEqual([]);
  });
});
