import {
  BotId,
  BotSessionId,
  IsoDateTime,
  ProjectId,
  ThreadId,
  type BotChatMessage,
  type BotDispatchRequest,
  type BotSession,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  BOT_TIMELINE_WINDOW_INITIAL,
  botConversationList,
  deriveBotCollaborationMinimapItems,
  deriveBotDirectMinimapItems,
  getBotConversationArchiveBlockReason,
  isBotConversationRunning,
  isBotSessionEmpty,
  matchesBotConversationQuery,
  partitionBotSidebarConversations,
  selectBotBatchArchivableConversations,
  selectBotTopSideSessions,
  sliceBotTimelineWindow,
  syncBotHistoryWindowState,
} from "./botConversations";

const BOT_ID = BotId.make("bot_ethan");

function makeSession(
  id: string,
  title: string,
  createdMinute: number,
  updatedMinute: number,
): BotSession {
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    id: BotSessionId.make(id),
    title,
    messages: [],
    createdAt: IsoDateTime.make(`2026-12-24T09:${pad(createdMinute)}:00.000Z`),
    updatedAt: IsoDateTime.make(`2026-12-24T10:${pad(updatedMinute)}:00.000Z`),
  };
}

function makeDispatch(
  id: string,
  updatedMinute: number,
  overrides?: Partial<BotDispatchRequest>,
): BotDispatchRequest {
  const pad = (n: number) => String(n).padStart(2, "0");
  const ts = IsoDateTime.make(`2026-12-24T10:${pad(updatedMinute)}:00.000Z`);
  return {
    id,
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make(`thread_${id}`),
      messageId: `msg_${id}` as BotDispatchRequest["source"] extends { messageId: infer M }
        ? M
        : never,
    } as BotDispatchRequest["source"],
    botId: BOT_ID,
    botName: "Ethan",
    mode: "ask",
    summary: `Summary ${id}`,
    request: `Request ${id}`,
    status: "completed",
    result: `Result ${id}`,
    depth: 1,
    callChain: [BOT_ID],
    createdAt: ts,
    updatedAt: ts,
    ...overrides,
  };
}

describe("partitionBotSidebarConversations", () => {
  it("excludes main conversation from sub-list, caps active others at 5, and preserves an out-of-window selection", () => {
    const main = makeSession("sess_main", "主对话", 0, 1);
    const sides = Array.from({ length: 7 }, (_, i) =>
      makeSession(`sess_${i + 1}`, `支线 ${i + 1}`, i + 1, i + 10),
    );
    const collab = makeDispatch("disp_1", 25);
    const collabId = JSON.stringify(["project", "proj_1", "thread_disp_1"]);
    const conversations = botConversationList([main, ...sides], [collab]);

    const collapsed = partitionBotSidebarConversations(conversations, undefined, false);
    expect(collapsed.mainEntry?.id).toBe(main.id);
    expect(collapsed.visibleEntries.map((entry) => entry.id)).toEqual([
      collabId,
      "sess_7",
      "sess_6",
      "sess_5",
      "sess_4",
    ]);
    expect(collapsed.hiddenCount).toBe(3);
    expect(collapsed.canCollapse).toBe(true);

    const withOlderSelected = partitionBotSidebarConversations(conversations, "sess_1", false);
    expect(withOlderSelected.visibleEntries.map((entry) => entry.id)).toEqual([
      collabId,
      "sess_7",
      "sess_6",
      "sess_5",
      "sess_4",
      "sess_1",
    ]);
    expect(withOlderSelected.hiddenCount).toBe(2);
    expect(withOlderSelected.canCollapse).toBe(true);

    const expanded = partitionBotSidebarConversations(conversations, undefined, true);
    expect(expanded.visibleEntries).toHaveLength(8);
    expect(expanded.visibleEntries.some((entry) => entry.id === main.id)).toBe(false);
    expect(expanded.hiddenCount).toBe(0);
    expect(expanded.canCollapse).toBe(true);

    const waiting = makeDispatch("waiting", 3, { status: "queued" });
    const grouped = botConversationList(
      [main, ...sides],
      [
        waiting,
        { ...waiting, id: "also_waiting" },
        { ...waiting, id: "held", held: true },
        makeDispatch("stopped", 2, { status: "cancelled" }),
        makeDispatch("active", 1, { status: "running" }),
      ],
    );
    const visible = partitionBotSidebarConversations(grouped, undefined, false).visibleEntries;
    expect(
      visible
        .slice(5)
        .map(
          (entry) =>
            entry.kind === "collaboration" && entry.queuedDispatches.map((task) => task.id),
        ),
    ).toEqual([["waiting", "also_waiting"], []]);

    const onlyMain = partitionBotSidebarConversations(
      botConversationList([main], []),
      undefined,
      false,
    );
    expect(onlyMain.mainEntry?.id).toBe(main.id);
    expect(onlyMain.visibleEntries).toEqual([]);
    expect(onlyMain.hiddenCount).toBe(0);
    expect(onlyMain.canCollapse).toBe(false);
  });
});

describe("isBotConversationRunning", () => {
  it("matches only actively running messages or dispatches", () => {
    const ts = IsoDateTime.make("2026-12-24T10:00:00.000Z");
    const runningDirect = makeSession("sess_run", "运行中", 0, 1);
    const settledDirect = makeSession("sess_done", "已完成", 1, 2);
    const directEntries = botConversationList(
      [
        {
          ...runningDirect,
          messages: [
            { id: "m1", role: "bot", sender: "Ethan", text: "", status: "running", createdAt: ts },
          ],
        },
        {
          ...settledDirect,
          messages: [
            {
              id: "m2",
              role: "bot",
              sender: "Ethan",
              text: "ok",
              status: "interrupted",
              createdAt: ts,
            },
          ],
        },
      ],
      [
        makeDispatch("d_run", 3, { status: "running" }),
        makeDispatch("d_queued", 4, { status: "queued" }),
        makeDispatch("d_paused", 5, { status: "paused" }),
        makeDispatch("d_confirm", 6, { status: "needs_confirmation" }),
        makeDispatch("d_cancel", 7, { status: "cancelled" }),
      ],
    );
    const byId = new Map(directEntries.map((entry) => [entry.id, entry]));
    expect(isBotConversationRunning(byId.get("sess_run")!)).toBe(true);
    expect(isBotConversationRunning(byId.get("sess_done")!)).toBe(false);
    expect(
      isBotConversationRunning(byId.get(JSON.stringify(["project", "proj_1", "thread_d_run"]))!),
    ).toBe(true);
    expect(
      isBotConversationRunning(byId.get(JSON.stringify(["project", "proj_1", "thread_d_queued"]))!),
    ).toBe(false);
    expect(
      isBotConversationRunning(byId.get(JSON.stringify(["project", "proj_1", "thread_d_paused"]))!),
    ).toBe(false);
    expect(
      isBotConversationRunning(
        byId.get(JSON.stringify(["project", "proj_1", "thread_d_confirm"]))!,
      ),
    ).toBe(false);
    expect(
      isBotConversationRunning(byId.get(JSON.stringify(["project", "proj_1", "thread_d_cancel"]))!),
    ).toBe(false);
  });
});

describe("selectBotTopSideSessions", () => {
  it("keeps at most 5 recent side sessions while ensuring pinned active/renaming tabs remain visible", () => {
    const sides = Array.from({ length: 8 }, (_, i) =>
      makeSession(`sess_${i + 1}`, `支线 ${i + 1}`, i + 1, i + 10),
    );

    const defaultTop = selectBotTopSideSessions(sides, [undefined]);
    expect(defaultTop.map((s) => s.id)).toEqual(["sess_8", "sess_7", "sess_6", "sess_5", "sess_4"]);

    const withPinnedOld = selectBotTopSideSessions(sides, [BotSessionId.make("sess_2")]);
    expect(withPinnedOld).toHaveLength(5);
    expect(withPinnedOld.map((s) => s.id)).toEqual([
      "sess_8",
      "sess_7",
      "sess_6",
      "sess_5",
      "sess_2",
    ]);
  });
});

describe("matchesBotConversationQuery", () => {
  it("matches case-insensitively across candidate fields", () => {
    expect(matchesBotConversationQuery("", ["abc"])).toBe(true);
    expect(matchesBotConversationQuery("  mycodex ", ["MyCodeX 研发", "Alam"])).toBe(true);
    expect(matchesBotConversationQuery("bob", ["协作标题", "Bob"])).toBe(true);
    expect(matchesBotConversationQuery("missing", ["主对话", "Alam"])).toBe(false);
  });
});

describe("bot timeline windowing", () => {
  it("slices recent window, keeps expanded history across tail appends, and resets on context switch", () => {
    const items = Array.from({ length: 50 }, (_, i) => `item_${i + 1}`);
    const initial = sliceBotTimelineWindow(items, 0);
    expect(initial.hiddenCount).toBe(50 - BOT_TIMELINE_WINDOW_INITIAL);
    expect(initial.visibleItems).toHaveLength(BOT_TIMELINE_WINDOW_INITIAL);
    expect(initial.visibleItems[0]).toBe("item_11");

    let state = { contextKey: "bot:sess_1", extraCount: 0, prevTotal: 50 };
    state = { ...state, extraCount: 10 };
    // New message arrives at the tail while user expanded earlier history.
    state = syncBotHistoryWindowState(state, "bot:sess_1", 51);
    expect(state.extraCount).toBe(11);

    const expandedSlice = sliceBotTimelineWindow([...items, "item_51"], state.extraCount);
    expect(expandedSlice.hiddenCount).toBe(0);
    expect(expandedSlice.visibleItems).toHaveLength(51);

    // Switching conversations resets pagination state cleanly.
    const switched = syncBotHistoryWindowState(state, "bot:sess_2", 45);
    expect(switched).toEqual({ contextKey: "bot:sess_2", extraCount: 0, prevTotal: 45 });
  });
});

describe("bot minimap item derivation", () => {
  it("pairs each user prompt with its final bot reply and indexes collaboration dispatches", () => {
    const ts = IsoDateTime.make("2026-12-24T10:00:00.000Z");
    const messages: BotChatMessage[] = [
      { id: "u1", role: "user", sender: "Hank", text: "第一问", createdAt: ts },
      { id: "b1a", role: "bot", sender: "Ethan", text: "中间回复", createdAt: ts },
      { id: "b1b", role: "bot", sender: "Ethan", text: "最终答复 1", createdAt: ts },
      { id: "u2", role: "user", sender: "Hank", text: "第二问", createdAt: ts },
      { id: "b2", role: "bot", sender: "Ethan", text: "最终答复 2", createdAt: ts },
    ];

    expect(deriveBotDirectMinimapItems(messages)).toEqual([
      { id: "u1", rowIndex: 0, userText: "第一问", assistantText: "最终答复 1" },
      { id: "u2", rowIndex: 3, userText: "第二问", assistantText: "最终答复 2" },
    ]);

    const dispatches = [
      makeDispatch("d1", 1, { request: "协作问题 1", result: "协作结论 1" }),
      makeDispatch("d2", 2, {
        request: undefined,
        summary: "摘要问题 2",
        result: undefined,
        streamingText: "流式输出 2",
      }),
    ];
    expect(deriveBotCollaborationMinimapItems(dispatches)).toEqual([
      { id: "d1", rowIndex: 0, userText: "协作问题 1", assistantText: "协作结论 1" },
      { id: "d2", rowIndex: 1, userText: "摘要问题 2", assistantText: "流式输出 2" },
    ]);
  });
});

describe("isBotSessionEmpty", () => {
  it("treats sessions without direct messages as empty and ignores dispatch-scoped entries", () => {
    const ts = IsoDateTime.make("2026-12-24T10:00:00.000Z");
    const empty = makeSession("sess_empty", "空白", 0, 0);
    const dispatchOnly: BotSession = {
      ...makeSession("sess_dispatch_only", "仅调度", 1, 1),
      messages: [
        {
          id: "m_disp",
          role: "bot",
          sender: "Ethan",
          text: "协作消息",
          dispatchId: "disp_1",
          createdAt: ts,
        },
      ],
    };
    const nonEmpty: BotSession = {
      ...makeSession("sess_direct", "有消息", 2, 2),
      messages: [
        {
          id: "m_user",
          role: "user",
          sender: "Hank",
          text: "你好",
          createdAt: ts,
        },
      ],
    };

    expect(isBotSessionEmpty(empty)).toBe(true);
    expect(isBotSessionEmpty(dispatchOnly)).toBe(true);
    expect(isBotSessionEmpty(nonEmpty)).toBe(false);
  });
});

it("auto-shows every active or unread branch, excluding held work and the main chat", () => {
  const main = makeSession("main", "main", 0, 0);
  const sides = Array.from({ length: 7 }, (_, i) => ({
    ...makeSession("side" + i, "side", i + 1, i + 1),
    queuedMessages: [
      { id: "q" + i, text: "task", sender: "me", createdAt: main.createdAt, held: i === 6 },
    ],
  }));
  const entries = botConversationList(
    [main, ...sides],
    [
      makeDispatch("confirm", 9, { status: "needs_confirmation" }),
      makeDispatch("held", 10, { status: "queued", held: true }),
      makeDispatch("failed", 11, { status: "failed" }),
    ],
  );
  const unread = new Set(["main", entries[0]!.id]);
  const auto = partitionBotSidebarConversations(entries, undefined, false, 0, unread);
  expect(auto.visibleEntries.map((e) => e.id)).toEqual(
    entries.filter((e) => e.id !== "main" && e.id !== "side6" && e !== entries[1]).map((e) => e.id),
  );
  expect(
    partitionBotSidebarConversations(entries, undefined, false, 0, new Set(), true).visibleEntries,
  ).toEqual([entries[2]]);
});

describe("bot archive helpers", () => {
  it("blocks main, running, queued, needs_confirmation, paused, and empty direct conversations", () => {
    const ts = IsoDateTime.make("2026-12-24T10:00:00.000Z");
    const msg = { id: "m1", role: "user" as const, sender: "Owner", text: "Hi", createdAt: ts };
    const main: BotSession = { ...makeSession("main", "主对话", 0, 0), messages: [msg] };
    const empty = makeSession("empty", "空白", 1, 1);
    const idle: BotSession = { ...makeSession("idle", "闲置", 2, 2), messages: [msg] };
    const runningDirect: BotSession = {
      ...makeSession("run_direct", "运行中", 3, 3),
      messages: [
        { id: "mr", role: "bot", sender: "Ethan", text: "", status: "running", createdAt: ts },
      ],
    };
    const queuedDirect: BotSession = {
      ...makeSession("q_direct", "排队中", 4, 4),
      messages: [msg],
      queuedMessages: [{ id: "q1", text: "next", sender: "Owner", createdAt: ts }],
    };
    const heldDirect: BotSession = {
      ...makeSession("h_direct", "暂停排队", 5, 5),
      messages: [msg],
      queuedMessages: [{ id: "q2", text: "held", sender: "Owner", createdAt: ts, held: true }],
    };
    const entries = botConversationList(
      [main, empty, idle, runningDirect, queuedDirect, heldDirect],
      [
        makeDispatch("c_run", 6, { status: "running" }),
        makeDispatch("c_confirm", 7, { status: "needs_confirmation" }),
        makeDispatch("c_queue", 8, { status: "queued" }),
        makeDispatch("c_paused", 9, { status: "paused" }),
        makeDispatch("c_done", 10, { status: "completed" }),
        makeDispatch("c_failed", 11, { status: "failed" }),
      ],
    );
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const collabId = (id: string) => JSON.stringify(["project", "proj_1", `thread_${id}`]);

    expect(getBotConversationArchiveBlockReason(byId.get("main")!, "main")).toBe("main");
    expect(getBotConversationArchiveBlockReason(byId.get("empty")!, "main")).toBe("empty");
    expect(getBotConversationArchiveBlockReason(byId.get("idle")!, "main")).toBeNull();
    expect(getBotConversationArchiveBlockReason(byId.get("run_direct")!, "main")).toBe("running");
    expect(getBotConversationArchiveBlockReason(byId.get("q_direct")!, "main")).toBe("queued");
    expect(getBotConversationArchiveBlockReason(byId.get("h_direct")!, "main")).toBe("queued");
    expect(getBotConversationArchiveBlockReason(byId.get(collabId("c_run"))!, "main")).toBe(
      "running",
    );
    expect(getBotConversationArchiveBlockReason(byId.get(collabId("c_confirm"))!, "main")).toBe(
      "needs_confirmation",
    );
    expect(getBotConversationArchiveBlockReason(byId.get(collabId("c_queue"))!, "main")).toBe(
      "queued",
    );
    expect(getBotConversationArchiveBlockReason(byId.get(collabId("c_paused"))!, "main")).toBe(
      "paused",
    );
    expect(getBotConversationArchiveBlockReason(byId.get(collabId("c_done"))!, "main")).toBeNull();
    expect(
      getBotConversationArchiveBlockReason(byId.get(collabId("c_failed"))!, "main"),
    ).toBeNull();

    // Batch archive excludes main, archived, unread/unread-error, busy, and empty entries.
    const unread = new Set([collabId("c_failed")]);
    const archivedDirect: BotSession = {
      ...makeSession("arch", "已归档", 12, 12),
      messages: [msg],
      archivedAt: ts,
    };
    const batchTargets = selectBotBatchArchivableConversations(
      [
        ...entries,
        { kind: "direct", session: archivedDirect, id: archivedDirect.id, updatedAt: ts },
      ],
      "main",
      unread,
    );
    expect(batchTargets.map((entry) => entry.id)).toEqual([collabId("c_done"), "idle"]);
  });
});
