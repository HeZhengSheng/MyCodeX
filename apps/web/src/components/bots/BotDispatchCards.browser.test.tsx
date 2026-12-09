import {
  BotId,
  EnvironmentId,
  IsoDateTime,
  MessageId,
  ProjectId,
  ThreadId,
  type BotDispatchRequest,
  type BotRecord,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";

const mockDirectory = vi.fn<
  () => {
    readonly bots: ReadonlyArray<BotRecord>;
    readonly dispatches: ReadonlyArray<BotDispatchRequest>;
  }
>();

vi.mock("./botMentions", () => ({
  useBotDirectory: () => mockDirectory(),
}));

import { BotDispatchCards } from "./BotDispatchCards";

function makeBot(id: BotId, name: string, messages: BotRecord["messages"] = []): BotRecord {
  const now = IsoDateTime.make("2026-12-09T09:00:00.000Z");
  return {
    id,
    name,
    avatarColor: "#0f766e",
    soul: "Data governance specialist.",
    primaryModel: "gemini-4-hydrogen",
    paused: false,
    workspaceDir: "/tmp/bot-daisy",
    knowledgeFiles: [],
    imChannels: [],
    triggers: [],
    memories: [],
    messages,
    createdAt: now,
    updatedAt: now,
  };
}

it("expands direct @Bot mention cards by default at full width, allows collapsing, and streams live replies", async () => {
  const envId = EnvironmentId.make("local");
  const threadId = ThreadId.make("thread_1");
  const projectId = ProjectId.make("proj_1");
  const messageId = MessageId.make("msg_1");
  const botId = BotId.make("bot_daisy");
  const now = IsoDateTime.make("2026-12-09T09:00:00.000Z");

  // 1. Streaming state: live text from target.messages renders expanded immediately.
  mockDirectory.mockReturnValue({
    bots: [
      makeBot(botId, "Daisy", [
        {
          id: "reply_live_1",
          role: "bot",
          sender: "Daisy",
          text: "正在分析 132 条历史问题...",
          createdAt: now,
          dispatchId: "disp_direct_1",
        },
      ]),
    ],
    dispatches: [
      {
        id: "disp_direct_1",
        source: { kind: "project", projectId, threadId, messageId },
        botId,
        botName: "Daisy",
        mode: "ask",
        origin: "mention",
        replyMessageId: "reply_live_1",
        summary: "@Daisy 梳理数据治理问题",
        status: "running",
        depth: 1,
        callChain: [botId],
        createdAt: now,
      },
    ],
  });

  await using screen = await render(
    <BotDispatchCards
      environmentId={envId}
      sourceKind="project"
      messageId={messageId}
      sourceId={threadId}
    />,
  );

  const wrapper = screen.container.firstElementChild as HTMLElement;
  expect(wrapper.className).not.toContain("max-w-2xl");
  await expect.element(screen.getByText("正在分析 132 条历史问题...")).toBeVisible();
  expect(screen.container.textContent).not.toContain("@Daisy 梳理数据治理问题");

  const details = screen.container.querySelector("details") as HTMLDetailsElement;
  expect(details.open).toBe(true);

  // 2. Manual collapse works and stays collapsed.
  const summary = details.querySelector("summary") as HTMLElement;
  summary.click();
  await expect.poll(() => details.open).toBe(false);
});

it("keeps tool-invoked dispatch sub-cards collapsed by default with compact width and summary", async () => {
  const envId = EnvironmentId.make("local");
  const threadId = ThreadId.make("thread_2");
  const projectId = ProjectId.make("proj_1");
  const messageId = MessageId.make("msg_2");
  const botId = BotId.make("bot_bob");
  const now = IsoDateTime.make("2026-12-09T09:00:00.000Z");

  mockDirectory.mockReturnValue({
    bots: [makeBot(botId, "Bob")],
    dispatches: [
      {
        id: "disp_tool_1",
        source: { kind: "project", projectId, threadId, messageId },
        botId,
        botName: "Bob",
        mode: "ask",
        origin: "tool",
        summary: "核查 FDL 映射表",
        status: "completed",
        result: "核查完成，共发现 3 处缺失映射。",
        depth: 1,
        callChain: [botId],
        createdAt: now,
      },
    ],
  });

  await using screen = await render(
    <BotDispatchCards
      environmentId={envId}
      sourceKind="project"
      messageId={messageId}
      sourceId={threadId}
    />,
  );

  const wrapper = screen.container.firstElementChild as HTMLElement;
  expect(wrapper.className).toContain("max-w-2xl");
  await expect.element(screen.getByText("核查 FDL 映射表")).toBeVisible();
  const details = screen.container.querySelector("details") as HTMLDetailsElement;
  expect(details.open).toBe(false);
});
