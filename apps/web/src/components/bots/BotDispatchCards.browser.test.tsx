import {
  BotId,
  EnvironmentId,
  IsoDateTime,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  RunId,
  ThreadId,
  TurnItemId,
  type BotDispatchRequest,
  type BotRecord,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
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

  // 1. Streaming state: live text from card.streamingText renders expanded immediately without polluting target.messages.
  mockDirectory.mockReturnValue({
    bots: [makeBot(botId, "Daisy")],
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
        streamingText: "正在分析 132 条历史问题...",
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

it("shows live provider startup, live tool work log, and collapsible worked summary on bot dispatches", async () => {
  const envId = EnvironmentId.make("local");
  const threadId = ThreadId.make("thread_3");
  const projectId = ProjectId.make("proj_1");
  const messageId = MessageId.make("msg_3");
  const botId = BotId.make("bot_bob_live");
  const nowIso = IsoDateTime.make("2026-12-09T09:00:00.000Z");
  const laterIso = IsoDateTime.make("2026-12-09T09:00:15.000Z");
  const nowDt = DateTime.makeUnsafe("2026-12-09T09:00:00.000Z");
  const laterDt = DateTime.makeUnsafe("2026-12-09T09:00:15.000Z");
  const runId = RunId.make("run_bot_live_1");

  // 1. Provider startup phase before any turnItems arrive.
  mockDirectory.mockReturnValue({
    bots: [makeBot(botId, "Bob")],
    dispatches: [
      {
        id: "disp_live_work_1",
        source: { kind: "project", projectId, threadId, messageId },
        botId,
        botName: "Bob",
        mode: "ask",
        origin: "mention",
        summary: "@Bob 核查汇率",
        status: "running",
        providerDriver: ProviderDriverKind.make("antigravity"),
        startupPhase: "mcp",
        startedAt: nowIso,
        depth: 1,
        callChain: [botId],
        createdAt: nowIso,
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
  await expect.element(screen.getByText("Starting Antigravity MCP servers").first()).toBeVisible();

  // 2. Live turnItems while running: shows thought preview and active tool call.
  mockDirectory.mockReturnValue({
    bots: [makeBot(botId, "Bob")],
    dispatches: [
      {
        id: "disp_live_work_1",
        source: { kind: "project", projectId, threadId, messageId },
        botId,
        botName: "Bob",
        mode: "ask",
        origin: "mention",
        summary: "@Bob 核查汇率",
        status: "running",
        providerDriver: ProviderDriverKind.make("antigravity"),
        startedAt: nowIso,
        turnItems: [
          {
            id: TurnItemId.make("item-r-1"),
            threadId,
            runId,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            status: "running",
            title: null,
            startedAt: nowDt,
            completedAt: null,
            updatedAt: nowDt,
            type: "reasoning",
            text: "先查询 FDL 汇率同步日志",
            streaming: true,
          },
          {
            id: TurnItemId.make("item-t-1"),
            threadId,
            runId,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 2,
            status: "running",
            title: "fdl_query",
            startedAt: nowDt,
            completedAt: null,
            updatedAt: nowDt,
            type: "dynamic_tool",
            toolName: "fdl_query",
            input: { table: "dim_rate" },
          },
        ],
        depth: 1,
        callChain: [botId],
        createdAt: nowIso,
      },
    ],
  });

  await screen.rerender(
    <BotDispatchCards
      environmentId={envId}
      sourceKind="project"
      messageId={messageId}
      sourceId={threadId}
    />,
  );
  await expect.element(screen.getByText("先查询 FDL 汇率同步日志").first()).toBeVisible();
  await expect.element(screen.getByText(/fdl_query/i).first()).toBeVisible();

  // 3. Settled: collapses into a "Worked for 15s" fold that expands on click.
  mockDirectory.mockReturnValue({
    bots: [makeBot(botId, "Bob")],
    dispatches: [
      {
        id: "disp_live_work_1",
        source: { kind: "project", projectId, threadId, messageId },
        botId,
        botName: "Bob",
        mode: "ask",
        origin: "mention",
        summary: "@Bob 核查汇率",
        status: "completed",
        providerDriver: ProviderDriverKind.make("antigravity"),
        startedAt: nowIso,
        updatedAt: laterIso,
        turnItems: [
          {
            id: TurnItemId.make("item-t-1"),
            threadId,
            runId,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 2,
            status: "completed",
            title: "fdl_query",
            startedAt: nowDt,
            completedAt: laterDt,
            updatedAt: laterDt,
            type: "dynamic_tool",
            toolName: "fdl_query",
            input: { table: "dim_rate" },
            output: { rows: 12 },
          },
        ],
        result: "核查完成。",
        depth: 1,
        callChain: [botId],
        createdAt: nowIso,
      },
    ],
  });

  await screen.rerender(
    <BotDispatchCards
      environmentId={envId}
      sourceKind="project"
      messageId={messageId}
      sourceId={threadId}
    />,
  );
  const workedButton = screen.getByRole("button", { name: /^Worked for 15s/ });
  await expect.element(workedButton).toBeVisible();
  await workedButton.click();
  await expect.element(screen.getByText(/fdl_query/i).first()).toBeVisible();
});
