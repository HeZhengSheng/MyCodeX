import { BotId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { matchChatMentions } from "./matchChatMentions";

it("limits @ to bots and MCP and reserves @mcp: for servers", () => {
  const bots = [
    {
      id: BotId.make("bot"),
      name: "Daisy",
      roleTitle: "数据产品",
      paused: false,
      mentionToken: "daisy",
      avatarColor: "#123456",
    },
    {
      id: BotId.make("bot2"),
      name: "MCP:Helper",
      roleTitle: "数据开发",
      paused: true,
      mentionToken: "helper",
      avatarColor: "#123456",
    },
  ];
  const servers = [
    { name: "fdl_query", enabled: true },
    { name: "qq-mail", enabled: false },
  ];
  expect(matchChatMentions(bots, servers, "")).toEqual({ bots, servers });
  expect(matchChatMentions(bots, servers, "dai")).toEqual({ bots: [bots[0]], servers: [] });
  expect(matchChatMentions(bots, servers, "开发")).toEqual({ bots: [bots[1]], servers: [] });
  expect(matchChatMentions(bots, servers, "mcp:")).toEqual({ bots: [], servers });
  expect(matchChatMentions(bots, servers, "MCP:QQ")).toEqual({ bots: [], servers: [servers[1]] });
  expect(matchChatMentions(bots, servers, "README.md")).toEqual({ bots: [], servers: [] });
});
