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
  botCollaborationKey,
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
const mockActOnBotDispatch = vi.fn(async () => ({
  _tag: "Success" as const,
  value: { accepted: true },
}));

vi.mock("./botMentions", () => ({
  useBotDirectory: () => mockDirectory(),
}));

vi.mock("../../state/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/server")>();
  const { Atom } = await import("effect/reactivity");
  const allow = Atom.make(true);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      actOnBotDispatch: {
        ...actual.serverEnvironment.actOnBotDispatch,
        permissionAtom: () => allow,
      },
    },
  };
});

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => mockActOnBotDispatch,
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

it("displays exact failure classifications and allows stopping a running dispatch card", async () => {
  const envId = EnvironmentId.make("local");
  const threadId = ThreadId.make("thread_fail");
  const projectId = ProjectId.make("proj_1");
  const messageId = MessageId.make("msg_fail");
  const botId = BotId.make("bot_ethan");
  const now = IsoDateTime.make("2026-12-25T03:00:00.000Z");

  mockActOnBotDispatch.mockClear();
  mockDirectory.mockReturnValue({
    bots: [makeBot(botId, "Ethan")],
    dispatches: [
      {
        id: "disp_running_cancel",
        source: { kind: "project", projectId, threadId, messageId },
        botId,
        botName: "Ethan",
        mode: "handoff",
        origin: "tool",
        summary: "正在执行的任务",
        status: "running",
        depth: 1,
        callChain: [botId],
        createdAt: now,
      },
      {
        id: "disp_restart_fail",
        source: { kind: "project", projectId, threadId, messageId },
        botId,
        botName: "Ethan",
        mode: "ask",
        origin: "tool",
        summary: "重启中断的任务",
        status: "failed",
        failureReason: "server_restart",
        result: "服务在执行期间重启，任务未能完成，请重试。",
        depth: 1,
        callChain: [botId],
        createdAt: now,
      },
      {
        id: "disp_idle_fail",
        source: { kind: "project", projectId, threadId, messageId },
        botId,
        botName: "Ethan",
        mode: "ask",
        origin: "tool",
        summary: "无响应的任务",
        status: "failed",
        failureReason: "idle_timeout",
        result: "执行长时间无进展，已中止。",
        depth: 1,
        callChain: [botId],
        createdAt: now,
      },
      {
        id: "disp_max_fail",
        source: { kind: "project", projectId, threadId, messageId },
        botId,
        botName: "Ethan",
        mode: "ask",
        origin: "tool",
        summary: "超长时限的任务",
        status: "failed",
        failureReason: "max_duration",
        result: "已达到单轮最长执行时间（45 分钟），任务已中止。",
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

  await expect.element(screen.getByRole("status").filter({ hasText: /^执行中$/ })).toBeVisible();
  await expect
    .element(screen.getByRole("status").filter({ hasText: "服务在执行期间重启" }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("status").filter({ hasText: "长时间无响应" }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("status").filter({ hasText: "已达单轮最长执行时限" }))
    .toBeVisible();

  await screen.getByRole("button", { name: "取消" }).click();
  expect(mockActOnBotDispatch).toHaveBeenCalledWith({
    environmentId: envId,
    input: { id: "disp_running_cancel", action: "cancel" },
  });
});

it("supports queued card cancel, silent already-settled cancel, and in-place retry with previousAttempts history", async () => {
  mockActOnBotDispatch.mockClear();
  const envId = EnvironmentId.make("env-queue-cards");
  const projectId = ProjectId.make("proj-queue-cards");
  const threadId = ThreadId.make("thread-queue-cards");
  const messageId = MessageId.make("msg-queue-cards");
  const botId = BotId.make("bot-ethan");
  const now = IsoDateTime.make("2026-12-25T10:00:00.000Z");

  mockDirectory.mockReturnValue({
    bots: [makeBot(botId, "Ethan")],
    dispatches: [
      {
        id: "disp_queued_item",
        source: { kind: "project", projectId, threadId, messageId },
        botId,
        botName: "Ethan",
        mode: "handoff",
        origin: "tool",
        summary: "排队中的任务",
        status: "queued",
        queueAheadCount: 2,
        depth: 0,
        callChain: [botId],
        createdAt: now,
      },
      {
        id: "disp_failed_retry",
        source: { kind: "project", projectId, threadId, messageId },
        botId,
        botName: "Ethan",
        mode: "handoff",
        origin: "mention",
        summary: "可重跑的失败卡片",
        status: "failed",
        failureReason: "provider_error",
        result: "第二次执行报错",
        previousAttempts: [
          {
            status: "failed",
            failureReason: "server_restart",
            result: "第一次因重启中断",
            startedAt: now,
            settledAt: now,
          },
        ],
        depth: 0,
        callChain: [botId],
        createdAt: now,
      },
      {
        id: "disp_cancelled_compact",
        source: { kind: "project", projectId, threadId, messageId },
        botId,
        botName: "Ethan",
        mode: "ask",
        origin: "tool",
        summary: "已取消的协同卡片",
        status: "cancelled",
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

  await expect
    .element(screen.getByRole("status").filter({ hasText: "排队中（前方还有 2 项）" }))
    .toBeVisible();
  await expect.element(screen.getByText("历史执行记录（1 次）")).toBeVisible();

  // Clicking cancel when backend returns accepted: false (already settled) must stay silent without alert.
  mockActOnBotDispatch.mockResolvedValueOnce({
    _tag: "Success" as const,
    value: { accepted: false },
  });
  await screen.getByRole("button", { name: "取消" }).click();
  expect(mockActOnBotDispatch).toHaveBeenCalledWith({
    environmentId: envId,
    input: { id: "disp_queued_item", action: "cancel" },
  });
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();

  // Trigger retry on both failed full card and compact cancelled card.
  const retryButtons = screen.getByRole("button", { name: "重新执行" });
  await retryButtons.nth(0).click();
  expect(mockActOnBotDispatch).toHaveBeenCalledWith({
    environmentId: envId,
    input: { id: "disp_failed_retry", action: "retry" },
  });
  await retryButtons.nth(1).click();
  expect(mockActOnBotDispatch).toHaveBeenCalledWith({
    environmentId: envId,
    input: { id: "disp_cancelled_compact", action: "retry" },
  });
});

it("links both expanded and collapsed '打开 Bot' actions directly to the card's collaboration conversation", async () => {
  const envId = EnvironmentId.make("env-link");
  const projectId = ProjectId.make("proj-link");
  const threadId = ThreadId.make("thread-link");
  const messageId = MessageId.make("msg-link");
  const botId = BotId.make("bot-link");
  const now = IsoDateTime.make("2026-12-25T10:00:00.000Z");
  const source: BotDispatchRequest["source"] = {
    kind: "project",
    projectId,
    threadId,
    messageId,
  };
  const expectedCollabKey = botCollaborationKey(source);

  mockDirectory.mockReturnValue({
    bots: [makeBot(botId, "Ethan")],
    dispatches: [
      {
        id: "disp_open_running",
        source,
        botId,
        botName: "Ethan",
        mode: "handoff",
        origin: "mention",
        summary: "正在执行的协作任务",
        status: "running",
        depth: 1,
        callChain: [botId],
        createdAt: now,
      },
      {
        id: "disp_open_completed",
        source,
        botId,
        botName: "Ethan",
        mode: "ask",
        origin: "tool",
        summary: "已完成的协作任务",
        status: "completed",
        result: "已处理",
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

  // Expand compact completed card so both '打开 Bot' links are visible.
  const compactDetails = screen.container.querySelector("details") as HTMLDetailsElement;
  (compactDetails.querySelector("summary") as HTMLElement).click();
  await expect.poll(() => compactDetails.open).toBe(true);

  const links = Array.from(screen.container.querySelectorAll("a")).filter(
    (anchor) => anchor.textContent?.trim() === "打开 Bot",
  );
  expect(links).toHaveLength(2);
  for (const link of links) {
    const url = new URL(link.href, "http://localhost");
    expect(url.pathname).toBe(`/bots/${botId}`);
    expect(url.searchParams.get("environmentId")).toBe(envId);
    const rawCollaborationId = url.searchParams.get("collaborationId");
    expect(rawCollaborationId ? JSON.parse(rawCollaborationId) : null).toBe(expectedCollabKey);
  }
});
