import {
  BotId,
  BotSessionId,
  IsoDateTime,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type BotDispatchRequest,
  type BotRecord,
  type BotSession,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { botConversationList } from "./botConversations";
import { BotSidebarRow } from "./BotSidebarRow";

const BOT_ID = BotId.make("bot_alam");

function makeSession(id: string, title: string, minute: number): BotSession {
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    id: BotSessionId.make(id),
    title,
    messages: [],
    createdAt: IsoDateTime.make(`2026-12-24T09:${pad(minute)}:00.000Z`),
    updatedAt: IsoDateTime.make(`2026-12-24T10:${pad(minute)}:00.000Z`),
  };
}

function makeBot(sessions: readonly BotSession[]): BotRecord {
  const now = IsoDateTime.make("2026-12-24T09:00:00.000Z");
  return {
    id: BOT_ID,
    name: "Alam",
    roleTitle: "MX产品经理",
    avatarColor: "#0f766e",
    soul: "负责 MX Code 需求收敛。",
    primaryModel: "gemini-4-hydrogen",
    paused: false,
    workspaceDir: "/tmp/bot-alam",
    knowledgeFiles: [],
    triggers: [],
    memories: [],
    messages: [],
    sessions: [...sessions],
    createdAt: now,
    updatedAt: now,
  };
}

it("excludes main conversation from sub-list, caps at 5 recent sub-items, keeps selected exposed, and resets on collapse", async () => {
  const main = makeSession("sess_main", "1+1", 0);
  const sides = Array.from({ length: 7 }, (_, i) =>
    makeSession(`sess_${i + 1}`, `支线 ${i + 1}`, i + 1),
  );
  const sessions = [main, ...sides];
  const bot = makeBot(sessions);
  const conversations = botConversationList(sessions, []);

  await using screen = await render(
    <ul>
      <BotSidebarRow
        bot={bot}
        summary="最近动态"
        latestAt={IsoDateTime.make("2026-12-24T10:07:00.000Z")}
        dispatches={[]}
        conversations={conversations}
        directory={[bot]}
        projects={new Map()}
        selectedId="sess_1"
        onOpenConversation={vi.fn()}
        active
        onOpen={vi.fn()}
      />
    </ul>,
  );

  expect(screen.container.textContent).toContain("支线 1");
  expect(screen.container.textContent).not.toContain("支线 7");
  // Viewing a sub-conversation keeps the main card clickable without aria-current="page".
  const mainCardButton = screen.container.querySelector("li > div > button")!;
  expect(mainCardButton.getAttribute("aria-current")).toBeNull();

  // Hover the main card: action controls reveal in Row 1 without overlapping the subtitle row.
  await userEvent.hover(mainCardButton);
  const expandRowButton = screen.getByRole("button", { name: "对话列表 · Alam" });
  const expandRect = expandRowButton.element().getBoundingClientRect();
  const subtitleRowRect = mainCardButton.querySelector("span.mt-0\\.5")?.getBoundingClientRect();
  expect(subtitleRowRect).toBeTruthy();
  expect(expandRect.bottom).toBeLessThanOrEqual((subtitleRowRect?.top ?? 0) + 2);
  await userEvent.click(expandRowButton);

  // Main session (1+1) is never duplicated in the sub-list.
  expect(screen.container.querySelector("ul ul")?.textContent).not.toContain("1+1");
  // Top 5 (支线 7..3) + out-of-window selected (支线 1) = 6 visible, 1 hidden (支线 2).
  await expect.element(screen.getByRole("button", { name: /支线 7/ })).toBeVisible();
  const selectedSub = screen.getByRole("button", { name: /支线 1/ });
  await expect.element(selectedSub).toBeVisible();
  await expect.element(selectedSub).toHaveAttribute("aria-current", "page");
  expect(screen.container.textContent).not.toContain("支线 2");

  const showMoreBtn = screen.getByRole("button", { name: "展开其余 1 条" });
  await userEvent.click(showMoreBtn);
  await expect.element(screen.getByRole("button", { name: /支线 2/ })).toBeVisible();

  const collapseBtn = screen.getByRole("button", { name: "收起" });
  await userEvent.click(collapseBtn);
  expect(screen.container.textContent).not.toContain("支线 2");
  await expect.element(screen.getByRole("button", { name: "展开其余 1 条" })).toBeVisible();

  // Expand all, then collapse and reopen the Bot row: show-more state resets cleanly.
  await userEvent.click(screen.getByRole("button", { name: "展开其余 1 条" }));
  await expect.element(screen.getByRole("button", { name: /支线 2/ })).toBeVisible();

  await userEvent.click(expandRowButton);
  await userEvent.click(expandRowButton);
  expect(screen.container.textContent).not.toContain("支线 2");
  await expect.element(screen.getByRole("button", { name: "展开其余 1 条" })).toBeVisible();
});

it("hides expand arrow when a bot only has its main conversation", async () => {
  const main = makeSession("sess_main", "主对话", 0);
  const bot = makeBot([main]);
  await using screen = await render(
    <ul>
      <BotSidebarRow
        bot={bot}
        summary="最近动态"
        latestAt={IsoDateTime.make("2026-12-24T10:00:00.000Z")}
        dispatches={[]}
        conversations={botConversationList([main], [])}
        directory={[bot]}
        projects={new Map()}
        selectedId="sess_main"
        onOpenConversation={vi.fn()}
        active
        onOpen={vi.fn()}
      />
    </ul>,
  );

  expect(screen.container.querySelector('button[aria-label="对话列表 · Alam"]')).toBeNull();
  expect(screen.container.querySelector("li > div > button")?.getAttribute("aria-current")).toBe(
    "page",
  );
});

it("separates running teal ring from unread blue dot, preserves collab timestamps, and resets cleanly", async () => {
  const nowIso = IsoDateTime.make("2026-12-25T10:00:00.000Z");
  const main = makeSession("sess_main", "主对话", 0);
  const runningSide: BotSession = {
    ...makeSession("sess_side_run", "子任务讨论", 5),
    messages: [
      {
        id: "m_run",
        role: "bot",
        sender: "Alam",
        text: "",
        status: "running",
        createdAt: nowIso,
        startedAt: nowIso,
      },
    ],
  };
  const unreadSide = makeSession("sess_side_unread", "未读结果讨论", 4);
  const collabDispatch: BotDispatchRequest = {
    id: "disp_collab",
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make("thread_1"),
      messageId: "msg_1" as never,
    },
    botId: BOT_ID,
    botName: "Alam",
    mode: "ask",
    sourceTitle: "一个非常非常长的协作会话标题用来测试截断后是否还能保住标签和时间",
    summary: "协作",
    status: "completed",
    depth: 1,
    callChain: [BOT_ID],
    createdAt: IsoDateTime.make("2026-12-25T09:00:00.000Z"),
    updatedAt: IsoDateTime.make("2026-12-25T09:30:00.000Z"),
  };
  const botRunning = makeBot([main, runningSide, unreadSide]);
  const conversations = botConversationList(botRunning.sessions!, [collabDispatch]);

  await using screen = await render(
    <ul>
      <BotSidebarRow
        bot={botRunning}
        summary="上轮摘要"
        latestAt={nowIso}
        dispatches={[collabDispatch]}
        conversations={conversations}
        directory={[botRunning]}
        projects={new Map([[ProjectId.make("proj_1"), "MX Code"]])}
        selectedId={undefined}
        unreadCount={2}
        unreadConversationIds={new Set([unreadSide.id])}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );

  expect(screen.container.textContent).toContain("子任务讨论");
  expect(screen.container.textContent).toContain("未读结果讨论");
  // Main card shows running emerald-green ring, NO blue unread dot on avatar, and unread beside timestamp.
  expect(screen.container.querySelector('[data-avatar-status="running"]')?.className).toContain(
    "ring-success",
  );
  expect(screen.container.querySelector('[data-avatar-unread="true"]')).toBeNull();
  const rowUnread = screen.container.querySelector('[data-row-unread="true"]');
  expect(rowUnread).not.toBeNull();
  expect(rowUnread?.textContent).toBe("2");

  const mainCardButton = screen.container.querySelector("li > div > button")!;
  await userEvent.hover(mainCardButton);
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Alam" }));

  // Running sub-conversation shows running ring; unread sub-conversation shows blue dot.
  const runBtn = screen.getByRole("button", { name: /子任务讨论/ });
  const unreadBtn = screen.getByRole("button", { name: /未读结果讨论/ });
  expect(runBtn.element().querySelector('[data-conversation-status="running"]')).not.toBeNull();
  expect(unreadBtn.element().querySelector('[data-conversation-status="unread"]')).not.toBeNull();

  // Collaboration row keeps BOTH the 协作 badge and a non-empty timestamp right column.
  const collabBtn = screen.getByRole("button", { name: /一个非常非常长的协作会话标题/ });
  expect(collabBtn.element().textContent).toContain("协作");
  const collabTimeSpan = collabBtn.element().lastElementChild;
  expect(collabTimeSpan?.textContent?.trim().length).toBeGreaterThan(0);
  expect(collabTimeSpan?.textContent?.trim()).not.toBe("协作");

  // Completing/stopping the running message clears BOTH main card and sub-row running rings cleanly.
  const settledSide: BotSession = {
    ...runningSide,
    messages: [{ ...runningSide.messages[0]!, status: "interrupted", completedAt: nowIso }],
  };
  const settledBot = makeBot([main, settledSide, unreadSide]);
  await screen.rerender(
    <ul>
      <BotSidebarRow
        bot={settledBot}
        summary="上轮摘要"
        latestAt={nowIso}
        dispatches={[collabDispatch]}
        conversations={botConversationList(settledBot.sessions!, [collabDispatch])}
        directory={[settledBot]}
        projects={new Map([[ProjectId.make("proj_1"), "MX Code"]])}
        selectedId={undefined}
        unreadCount={0}
        unreadConversationIds={new Set()}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );
  expect(screen.container.querySelector('[data-avatar-status="running"]')).toBeNull();
  expect(screen.container.querySelector('[data-row-unread="true"]')).toBeNull();
  expect(screen.container.querySelector('[data-conversation-status="running"]')).toBeNull();
  expect(screen.container.querySelector('[data-conversation-status="unread"]')).toBeNull();
});

it("renders A0/A3 provider badges on main cards, dims paused avatars without ||, handles single/missing states, and omits badges on sub-conversations", async () => {
  const main = makeSession("sess_main", "主对话", 0);
  const side = makeSession("sess_side", "支线讨论", 1);
  const pausedBot = { ...makeBot([main, side]), name: "Cody", paused: true };
  const conversations = botConversationList([main, side], []);

  await using screen = await render(
    <ul>
      <BotSidebarRow
        bot={pausedBot}
        summary="已暂停"
        latestAt={IsoDateTime.make("2026-12-25T10:00:00.000Z")}
        now={Date.parse("2026-12-25T10:00:00.000Z")}
        providerBadge={{
          kind: "provider",
          instanceId: ProviderInstanceId.make("antigravity_3"),
          driverKind: ProviderDriverKind.make("antigravity"),
          displayName: "Antigravity 3",
          accentColor: undefined,
          acpRegistryAgentId: undefined,
          acpRegistryIconUrl: undefined,
          shortLabel: "A3",
          unavailable: false,
          statusReason: null,
          fiveHourRemainingPercent: 72,
          fiveHourResetsAt: undefined,
          weeklyRemainingPercent: null,
          weeklyResetsAt: undefined,
          quotaUnavailableReason: null,
          tone: null,
        }}
        dispatches={[]}
        conversations={conversations}
        directory={[pausedBot]}
        projects={new Map()}
        selectedId={undefined}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );

  // Main card shows A3 badge dimmed with paused avatar and NO || pause icon.
  const badge = screen.container.querySelector<HTMLElement>(
    '[data-bot-provider-badge="provider"]',
  )!;
  expect(badge.getAttribute("data-bot-provider-label")).toBe("A3");
  expect(badge.textContent).toContain("A3");
  expect(badge.className).toContain("grayscale");
  expect(screen.container.querySelector(".lucide-pause")).toBeNull();
  await userEvent.hover(badge);
  await vi.waitFor(() => {
    const popup = document.querySelector('[data-slot="tooltip-popup"]:not([data-ending-style])');
    expect(popup?.textContent).toContain("Antigravity 3");
    expect(popup?.textContent).toContain("72%");
  });
  await userEvent.unhover(badge);

  // Sub-conversations never carry provider badges.
  await userEvent.hover(screen.container.querySelector("li > div > button")!);
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Cody" }));
  expect(screen.container.querySelector("ul ul [data-bot-provider-badge]")).toBeNull();

  // Single-account renders icon only (no short label).
  await screen.rerender(
    <ul>
      <BotSidebarRow
        bot={{ ...pausedBot, paused: false }}
        summary="正常"
        latestAt={IsoDateTime.make("2026-12-25T10:00:00.000Z")}
        providerBadge={{
          kind: "provider",
          instanceId: ProviderInstanceId.make("codex"),
          driverKind: ProviderDriverKind.make("codex"),
          displayName: "Codex",
          accentColor: undefined,
          acpRegistryAgentId: undefined,
          acpRegistryIconUrl: undefined,
          shortLabel: null,
          unavailable: false,
          statusReason: null,
          fiveHourRemainingPercent: null,
          fiveHourResetsAt: undefined,
          weeklyRemainingPercent: null,
          weeklyResetsAt: undefined,
          quotaUnavailableReason: null,
          tone: null,
        }}
        dispatches={[]}
        conversations={conversations}
        directory={[pausedBot]}
        projects={new Map()}
        selectedId={undefined}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );
  const singleBadge = screen.container.querySelector<HTMLElement>(
    '[data-bot-provider-badge="provider"]',
  )!;
  expect(singleBadge.getAttribute("data-bot-provider-label")).toBeNull();
  expect(singleBadge.textContent?.trim()).toBe("");
  await userEvent.hover(singleBadge);
  await vi.waitFor(() => {
    const popup = document.querySelector('[data-slot="tooltip-popup"]:not([data-ending-style])');
    expect(popup?.textContent).toContain("暂无额度数据");
  });
  await userEvent.unhover(singleBadge);

  // Unconfigured shows restrained placeholder.
  await screen.rerender(
    <ul>
      <BotSidebarRow
        bot={{ ...pausedBot, paused: false }}
        summary="未配"
        latestAt={IsoDateTime.make("2026-12-25T10:00:00.000Z")}
        providerBadge={{ kind: "unconfigured" }}
        dispatches={[]}
        conversations={conversations}
        directory={[pausedBot]}
        projects={new Map()}
        selectedId={undefined}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );
  const placeholder = screen.container.querySelector<HTMLElement>(
    '[data-bot-provider-badge="unconfigured"]',
  )!;
  expect(placeholder.getAttribute("data-bot-provider-unavailable")).toBe("true");
  await userEvent.hover(placeholder);
  await vi.waitFor(() => {
    const popup = document.querySelector('[data-slot="tooltip-popup"]:not([data-ending-style])');
    expect(popup?.textContent).toContain("未配置提供方");
  });
});

it("renders concise source-based live running status with trailing queue count and keeps critical states factual", async () => {
  const nowIso = IsoDateTime.make("2026-12-25T10:00:00.000Z");
  const nowDt = DateTime.makeUnsafe("2026-12-25T10:00:00.000Z");
  const alam = makeBot([]);
  const ethan = {
    ...makeBot([]),
    id: BotId.make("bot_ethan"),
    name: "Ethan",
    roleTitle: "开发工程师",
    soul: "负责全栈研发与测试。",
  };
  const runningDispatch: BotDispatchRequest = {
    id: "disp_run",
    source: {
      kind: "bot",
      botId: alam.id,
      messageId: "msg_1",
    },
    botId: ethan.id,
    botName: "Ethan",
    mode: "handoff",
    summary: "修复状态文案",
    status: "running",
    startedAt: nowIso,
    turnItems: [
      {
        id: TurnItemId.make("item_cmd_1"),
        threadId: ThreadId.make("thread_1"),
        runId: RunId.make("run_1"),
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
        type: "command_execution",
        input: "vp test run packages/shared/src/botWorkStatus.test.ts",
      },
    ],
    depth: 1,
    callChain: [alam.id, ethan.id],
    createdAt: nowIso,
  };
  const queuedDispatch: BotDispatchRequest = {
    ...runningDispatch,
    id: "disp_q",
    source: {
      kind: "bot",
      botId: alam.id,
      sessionId: BotSessionId.make("sess_q"),
      messageId: "msg_q",
    },
    queueAheadCount: 1,
    status: "queued",
    turnItems: undefined,
  };

  const row = (dispatches: readonly BotDispatchRequest[]) => (
    <ul>
      <BotSidebarRow
        bot={ethan}
        summary="上轮已完成"
        latestAt={nowIso}
        dispatches={dispatches}
        conversations={botConversationList([], dispatches)}
        directory={[alam, ethan]}
        projects={new Map()}
        selectedId={undefined}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>
  );
  await using screen = await render(row([runningDispatch, queuedDispatch]));

  await expect.element(screen.getByText("正在执行来自 Alam 的任务（另有 1 项排队）")).toBeVisible();
  await userEvent.hover(screen.container.querySelector("li > div > button")!);
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Ethan" }));
  const queued = screen.getByRole("img", { name: /queued/ });
  expect(queued.elements()).toHaveLength(1);
  await userEvent.hover(queued);
  await vi.waitFor(() => {
    expect(document.querySelector('[data-slot="tooltip-popup"]')?.textContent).toContain("1 ahead");
  });
  expect(screen.container.textContent).not.toContain("在跑测试验手感");
  expect(screen.container.textContent).not.toContain("正在思考并执行步骤");

  const waitingRow = queued.element().closest("button")!;
  await screen.rerender(
    row([
      { ...runningDispatch, status: "failed" },
      { ...queuedDispatch, status: "running" },
    ]),
  );
  expect(queued.elements()).toHaveLength(0);
  expect(waitingRow.querySelector('[data-conversation-status="running"]')).not.toBeNull();
  expect(screen.container.textContent).not.toContain("另有");
  await screen.rerender(row([{ ...runningDispatch, status: "needs_confirmation" }]));
  await expect.element(screen.getByText("等待你确认一条协作请求")).toBeVisible();

  await screen.rerender(
    <ul>
      <BotSidebarRow
        bot={ethan}
        summary="上轮已完成"
        latestAt={nowIso}
        dispatches={[{ ...runningDispatch, status: "completed" }]}
        conversations={[]}
        directory={[alam, ethan]}
        projects={new Map()}
        selectedId={undefined}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );
  await expect.element(screen.getByText("上轮已完成")).toBeVisible();
});

it("keeps the opened result in place until leaving it and hides a cancelled branch", async () => {
  const main = makeSession("main", "Main", 0);
  const side = makeSession("side", "Branch result", 1);
  const open = vi.fn();
  const view = (queued: boolean, unread: boolean, selectedId?: string) => {
    const branch = {
      ...side,
      queuedMessages: queued
        ? [
            {
              id: "q",
              sender: "Owner",
              text: "Task",
              createdAt: side.createdAt,
              queueAheadCount: 2,
            },
          ]
        : [],
    };
    const bot = makeBot([main, branch]);
    return (
      <ul>
        <BotSidebarRow
          bot={bot}
          summary="Test"
          latestAt={side.updatedAt}
          dispatches={[]}
          conversations={botConversationList([main, branch], [])}
          directory={[bot]}
          projects={new Map()}
          selectedId={selectedId}
          unreadConversationIds={new Set(unread ? [side.id] : [])}
          onOpenConversation={open}
          active={!!selectedId}
          onOpen={vi.fn()}
        />
      </ul>
    );
  };
  await using screen = await render(view(true, false));
  const row = screen.getByRole("button", { name: /Branch result/ });
  expect(row.element().querySelector('[data-conversation-status="queued"]')).not.toBeNull();
  await screen.rerender(view(false, false));
  expect(row.elements()).toHaveLength(0);
  await screen.rerender(view(false, true));
  const original = row.element();
  await userEvent.click(row);
  expect(open).toHaveBeenCalledOnce();
  await screen.rerender(view(false, false, side.id));
  expect(row.element()).toBe(original);
  await expect.element(row).toHaveAttribute("aria-current", "page");
  await screen.rerender(view(false, false, main.id));
  expect(row.elements()).toHaveLength(0);
});

it("supports hover and context-menu archiving on sub-rows, blocks busy rows, hides in read-only mode, and exposes batch archive only when eligible items exist", async () => {
  const ts = IsoDateTime.make("2026-12-25T10:00:00.000Z");
  const userMsg = { id: "m_u", role: "user" as const, sender: "Owner", text: "hi", createdAt: ts };
  const main: BotSession = { ...makeSession("main", "主对话", 0), messages: [userMsg] };
  const idleSide: BotSession = { ...makeSession("idle_side", "已读支线", 2), messages: [userMsg] };
  const unreadSide: BotSession = {
    ...makeSession("unread_side", "未读支线", 3),
    messages: [userMsg],
  };
  const runningSide: BotSession = {
    ...makeSession("running_side", "运行中支线", 4),
    messages: [
      userMsg,
      { id: "m_r", role: "bot", sender: "Alam", text: "", status: "running", createdAt: ts },
    ],
  };
  const emptySide = makeSession("empty_side", "空白支线", 1);
  const doneCollab: BotDispatchRequest = {
    id: "disp_done",
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make("thread_done"),
      messageId: "msg_done" as never,
    },
    botId: BOT_ID,
    botName: "Alam",
    mode: "ask",
    sourceTitle: "已完协作",
    summary: "done",
    status: "completed",
    depth: 1,
    callChain: [BOT_ID],
    createdAt: ts,
    updatedAt: ts,
  };
  const confirmCollab: BotDispatchRequest = {
    ...doneCollab,
    id: "disp_confirm",
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make("thread_confirm"),
      messageId: "msg_confirm" as never,
    },
    sourceTitle: "待确认协作",
    status: "needs_confirmation",
  };
  const bot = makeBot([main, idleSide, unreadSide, runningSide, emptySide]);
  const conversations = botConversationList(bot.sessions!, [doneCollab, confirmCollab]);
  const onArchive = vi.fn();
  const onBatchArchive = vi.fn();

  const renderRow = (canArchive: boolean, list = conversations) => (
    <ul>
      <BotSidebarRow
        bot={bot}
        summary="Test"
        latestAt={ts}
        dispatches={[doneCollab, confirmCollab]}
        conversations={list}
        directory={[bot]}
        projects={new Map()}
        selectedId={undefined}
        unreadConversationIds={new Set([unreadSide.id])}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
        canArchive={canArchive}
        onArchiveConversation={onArchive}
        onBatchArchiveConversations={onBatchArchive}
      />
    </ul>
  );

  // Read-only mode exposes no archive buttons or batch archive actions.
  await using screen = await render(renderRow(false));
  await userEvent.hover(screen.container.querySelector("li > div > button")!);
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Alam" }));
  expect(screen.container.querySelector('button[aria-label^="归档 "]')).toBeNull();
  expect(screen.container.textContent).not.toContain("归档旧会话");

  // Writable mode: hover reveals single-row archive button for idle direct & collab rows only.
  await screen.rerender(renderRow(true));
  const idleBtn = screen.getByRole("button", { name: /^已读支线/ });
  await userEvent.hover(idleBtn);
  const idleArchiveBtn = screen.getByRole("button", { name: "归档 已读支线" });
  await expect.element(idleArchiveBtn).toBeVisible();
  await userEvent.click(idleArchiveBtn);
  expect(onArchive).toHaveBeenCalledTimes(1);
  expect(onArchive.mock.calls[0]?.[0]?.id).toBe("idle_side");

  // Busy & empty rows hide hover archive buttons.
  expect(screen.container.querySelector('button[aria-label="归档 运行中支线"]')).toBeNull();
  expect(screen.container.querySelector('button[aria-label="归档 待确认协作"]')).toBeNull();
  expect(screen.container.querySelector('button[aria-label="归档 空白支线"]')).toBeNull();

  // Right-click menu: archivable collab offers enabled 归档; busy collab shows disabled reason.
  const collabBtn = screen.getByRole("button", { name: /^已完协作/ });
  await userEvent.click(collabBtn, { button: "right" });
  const archiveMenuItem = page.getByRole("menuitem", { name: "归档" });
  await expect.element(archiveMenuItem).toBeVisible();
  await userEvent.click(archiveMenuItem);
  expect(onArchive).toHaveBeenCalledTimes(2);
  expect(onArchive.mock.calls[1]?.[0]?.kind).toBe("collaboration");

  const confirmBtn = screen.getByRole("button", { name: /^待确认协作/ });
  await userEvent.click(confirmBtn, { button: "right" });
  const blockedItem = page.getByRole("menuitem", { name: "待确认，暂不可归档" });
  await expect.element(blockedItem).toBeVisible();
  await expect.element(blockedItem).toHaveAttribute("aria-disabled", "true");
  await userEvent.keyboard("{Escape}");

  // Batch archive footer button passes only idle seen non-empty non-busy entries (idle_side + doneCollab).
  const batchBtn = screen.getByRole("button", { name: "归档旧会话 (2)" });
  await expect.element(batchBtn).toBeVisible();
  await userEvent.click(batchBtn);
  expect(onBatchArchive).toHaveBeenCalledTimes(1);
  expect(onBatchArchive.mock.calls[0]?.[0]?.map((e: { id: string }) => e.id)).toEqual([
    JSON.stringify(["project", "proj_1", "thread_done"]),
    "idle_side",
  ]);

  // Zero eligible entries hides batch archive button completely.
  await screen.rerender(
    renderRow(true, botConversationList([main, runningSide, emptySide], [confirmCollab])),
  );
  expect(screen.container.textContent).not.toContain("归档旧会话");
});

it("displays collaboration task summary instead of legacy main-chat title 1+1 in sidebar sub-rows", async () => {
  const ts = IsoDateTime.make("2026-12-26T10:00:00.000Z");
  const alamMain = makeSession("sess_alam_main", "1+1", 0);
  const alam = makeBot([alamMain]);
  const ethanId = BotId.make("bot_ethan");
  const ethanMain = makeSession("sess_ethan_main", "主对话", 0);
  const ethan: BotRecord = {
    ...makeBot([ethanMain]),
    id: ethanId,
    name: "Ethan",
    roleTitle: "开发工程师",
  };
  const fromAlamMain: BotDispatchRequest = {
    id: "disp_from_alam",
    source: {
      kind: "bot",
      botId: alam.id,
      sessionId: alamMain.id,
      messageId: "msg_from_alam",
    },
    botId: ethan.id,
    botName: ethan.name,
    mode: "ask",
    sourceName: "Alam",
    sourceTitle: "1+1",
    summary: "@Ethan 补齐 Bot 子对话归档入口",
    request: "@Ethan 补齐 Bot 子对话归档入口",
    status: "running",
    depth: 1,
    callChain: [alam.id, ethan.id],
    createdAt: ts,
    updatedAt: ts,
  };
  const conversations = botConversationList(ethan.sessions!, [fromAlamMain]);

  await using screen = await render(
    <ul>
      <BotSidebarRow
        bot={ethan}
        summary="执行中"
        latestAt={ts}
        dispatches={[fromAlamMain]}
        conversations={conversations}
        directory={[alam, ethan]}
        projects={new Map()}
        selectedId={undefined}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );

  const subRow = screen.getByRole("button", { name: /补齐 Bot 子对话归档入口/ });
  await expect.element(subRow).toBeVisible();
  expect(screen.container.querySelector("ul ul")?.textContent).not.toContain("1+1");
});

it("handles rename, delete, archived restore, new chat copy, and search hits from the sidebar", async () => {
  const ts = IsoDateTime.make("2026-12-26T10:00:00.000Z");
  const userMsg = { id: "u1", role: "user" as const, sender: "Owner", text: "Hi", createdAt: ts };
  const main = makeSession("sess_main", "主对话", 0);
  const side: BotSession = { ...makeSession("sess_side", "需求评审", 5), messages: [userMsg] };
  const archivedSide: BotSession = {
    ...makeSession("sess_arch", "已归档旧方案", 1),
    messages: [userMsg],
    archivedAt: ts,
  };
  const archivedCollab: BotDispatchRequest = {
    id: "disp_arch_1",
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make("thread_arch_1"),
      messageId: "msg_arch_1" as never,
    },
    botId: BOT_ID,
    botName: "Alam",
    mode: "ask",
    sourceTitle: "历史协作归档",
    sourceName: "MX Code",
    summary: "旧协作结论",
    status: "completed",
    depth: 1,
    callChain: [BOT_ID],
    createdAt: ts,
    updatedAt: ts,
    archivedAt: ts,
  };
  const bot = makeBot([main, side, archivedSide]);
  const activeConversations = botConversationList([main, side], []);
  const archivedConversations = botConversationList([archivedSide], [archivedCollab]);
  const onNewThread = vi.fn();
  const onRenameSession = vi.fn();
  const onDeleteSession = vi.fn();
  const onRestoreConversation = vi.fn();

  const renderRow = (props?: {
    conversations?: typeof activeConversations;
    archived?: typeof archivedConversations;
    searchQuery?: string;
  }) => (
    <ul>
      <BotSidebarRow
        bot={bot}
        summary="最近动态"
        latestAt={ts}
        dispatches={[archivedCollab]}
        conversations={props?.conversations ?? activeConversations}
        archivedConversations={props?.archived ?? archivedConversations}
        directory={[bot]}
        projects={new Map([[ProjectId.make("proj_1"), "MX Code"]])}
        selectedId={undefined}
        searchQuery={props?.searchQuery}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
        onNewThread={onNewThread}
        canArchive
        onArchiveConversation={vi.fn()}
        onRestoreConversation={onRestoreConversation}
        onRenameSession={onRenameSession}
        onDeleteSession={onDeleteSession}
      />
    </ul>
  );

  await using screen = await render(renderRow());

  // Bot more menu uses "新对话" (no legacy "新开支线对话") and exposes "已归档（2）" with restore.
  await userEvent.hover(screen.container.querySelector("li > div > button")!);
  await userEvent.click(screen.getByRole("button", { name: "更多操作 · Alam" }));
  await expect.element(page.getByRole("menuitem", { name: "新对话" })).toBeVisible();
  expect(document.body.textContent ?? "").not.toContain("新开支线");
  const archivedSub = page.getByRole("menuitem", { name: "已归档（2）" });
  await expect.element(archivedSub).toBeVisible();
  await userEvent.hover(archivedSub);
  await expect.element(page.getByText("已归档旧方案")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "恢复 已归档旧方案" }));
  expect(onRestoreConversation).toHaveBeenCalledTimes(1);
  expect(onRestoreConversation.mock.calls[0]?.[0]?.id).toBe("sess_arch");
  await userEvent.keyboard("{Escape}");

  // Expand list -> right-click sub-conversation supports rename & delete.
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Alam" }));
  const sideBtn = screen.getByRole("button", { name: /^需求评审/ });
  await userEvent.click(sideBtn, { button: "right" });
  await expect.element(page.getByRole("menuitem", { name: "重命名" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "删除" })).toBeVisible();
  await userEvent.click(page.getByRole("menuitem", { name: "重命名" }));
  const renameInput = screen.getByRole("textbox", { name: "重命名对话" });
  await expect.element(renameInput).toBeVisible();
  await userEvent.clear(renameInput);
  await userEvent.type(renameInput, "新需求评审{Enter}");
  expect(onRenameSession).toHaveBeenCalledWith(side, "新需求评审");

  await userEvent.click(screen.getByRole("button", { name: /^需求评审/ }), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "删除" }));
  expect(onDeleteSession).toHaveBeenCalledWith(side);

  // Even when only main chat remains active, archived items keep the expand arrow visible and restorable inline.
  onRestoreConversation.mockClear();
  await screen.rerender(renderRow({ conversations: botConversationList([main], []) }));
  await expect.element(screen.getByRole("button", { name: "对话列表 · Alam" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "已归档（2）" }));
  await userEvent.click(screen.getByRole("button", { name: "恢复 历史协作归档" }));
  expect(onRestoreConversation).toHaveBeenCalledTimes(1);
  expect(onRestoreConversation.mock.calls[0]?.[0]?.kind).toBe("collaboration");

  // Searching auto-reveals matching archived conversation with restore action even when collapsed.
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Alam" }));
  await screen.rerender(renderRow({ searchQuery: "旧方案" }));
  await expect
    .element(screen.getByRole("button", { name: "已归档旧方案", exact: true }))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "恢复 已归档旧方案" })).toBeVisible();
});
