import {
  BotId,
  BotSessionId,
  IsoDateTime,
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

it("caps expanded sidebar sub-list to main + 5 recent items, keeps selected exposed, and resets on collapse", async () => {
  const main = makeSession("sess_main", "主对话", 0);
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

  const expandRowButton = screen.getByRole("button", { name: "对话列表 · Alam" });
  await userEvent.click(expandRowButton);

  // Main + top 5 (支线 7..3) + out-of-window selected (支线 1) = 7 visible, 1 hidden (支线 2).
  await expect.element(screen.getByRole("button", { name: "主对话" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /支线 7/ })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /支线 1/ })).toBeVisible();
  expect(screen.container.textContent).not.toContain("支线 2");

  const showMoreBtn = screen.getByRole("button", { name: "展开更多（剩余 1 条）" });
  await userEvent.click(showMoreBtn);
  await expect.element(screen.getByRole("button", { name: /支线 2/ })).toBeVisible();

  const collapseBtn = screen.getByRole("button", { name: "收起" });
  await userEvent.click(collapseBtn);
  expect(screen.container.textContent).not.toContain("支线 2");
  await expect.element(screen.getByRole("button", { name: "展开更多（剩余 1 条）" })).toBeVisible();

  // Expand all, then collapse and reopen the Bot row: show-more state resets cleanly.
  await userEvent.click(screen.getByRole("button", { name: "展开更多（剩余 1 条）" }));
  await expect.element(screen.getByRole("button", { name: /支线 2/ })).toBeVisible();

  await userEvent.click(expandRowButton);
  await userEvent.click(expandRowButton);
  expect(screen.container.textContent).not.toContain("支线 2");
  await expect.element(screen.getByRole("button", { name: "展开更多（剩余 1 条）" })).toBeVisible();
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
    status: "queued",
    turnItems: undefined,
  };

  await using screen = await render(
    <ul>
      <BotSidebarRow
        bot={ethan}
        summary="上轮已完成"
        latestAt={nowIso}
        dispatches={[runningDispatch, queuedDispatch]}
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

  await expect.element(screen.getByText("正在执行来自 Alam 的任务（另有 1 项排队）")).toBeVisible();
  expect(screen.container.textContent).not.toContain("在跑测试验手感");
  expect(screen.container.textContent).not.toContain("正在思考并执行步骤");

  await screen.rerender(
    <ul>
      <BotSidebarRow
        bot={ethan}
        summary="上轮已完成"
        latestAt={nowIso}
        dispatches={[{ ...runningDispatch, status: "needs_confirmation" }]}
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
