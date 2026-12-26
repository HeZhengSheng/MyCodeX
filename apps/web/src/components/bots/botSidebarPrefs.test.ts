import {
  BotId,
  BotSessionId,
  IsoDateTime,
  ProjectId,
  ThreadId,
  type BotDispatchRequest,
  type BotRecord,
} from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { botConversationList } from "./botConversations";
import {
  assignBotToSidebarGroup,
  createBotSidebarGroup,
  deleteBotSidebarGroup,
  getBotUnreadConversationIds,
  getBotUnreadCount,
  markBotRead,
  resolveBotLastConversationSearch,
  resolveBotOpenConversationSearch,
  setBotLastConversation,
  toggleBotPinned,
  toggleBotUnreadFlag,
} from "./botSidebarPrefs";
import { buildBotUpsertInput } from "./botTheme";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function makeBot(id: string, messages: BotRecord["messages"] = []): BotRecord {
  const createdAt = IsoDateTime.make("2026-12-08T09:00:00.000Z");
  return {
    id: BotId.make(id),
    name: "数仓小智",
    roleTitle: "数据开发",
    avatarColor: "#0f766e",
    avatar: "mascot:E1",
    soul: "负责数仓建模与 SQL 调优",
    primaryModel: "inst_1::claude-sonnet",
    fallbackModel: "inst_1::gpt-5.4",
    reflectionModel: "inst_1::gemini-flash",
    autoEvolutionEnabled: true,
    paused: false,
    workspaceDir: "/tmp/bot",
    knowledgeFiles: [],
    triggers: [],
    memories: [],
    messages,
    createdAt,
    updatedAt: createdAt,
  };
}

describe("botSidebarPrefs", () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
      writable: true,
    });
  });

  it("persists pins, custom groups, and unread counts", () => {
    toggleBotPinned("bot_1");
    createBotSidebarGroup("数据组", "bot_1");
    const raw = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
    expect(raw.pinnedIds).toEqual(["bot_1"]);
    expect(raw.groups).toHaveLength(1);
    expect(raw.groups[0].name).toBe("数据组");
    expect(raw.groups[0].botIds).toEqual(["bot_1"]);

    const groupId = raw.groups[0].id as string;
    assignBotToSidebarGroup("bot_1", null);
    const afterUnassign = JSON.parse(
      globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!,
    );
    expect(afterUnassign.groups[0].botIds).toEqual([]);

    deleteBotSidebarGroup(groupId);
    const afterDelete = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
    expect(afterDelete.groups).toEqual([]);
  });

  it("computes unread counts relative to lastReadAt and supports manual unread toggle", () => {
    const bot = makeBot("bot_2", [
      {
        id: "m1",
        role: "bot",
        sender: "数仓小智",
        text: "历史消息",
        createdAt: IsoDateTime.make("2026-12-08T09:00:00.000Z"),
      },
      {
        id: "m2",
        role: "bot",
        sender: "数仓小智",
        text: "最新回复",
        createdAt: IsoDateTime.make("2026-12-25T10:00:00.000Z"),
      },
    ]);
    markBotRead("bot_2", "2026-12-08T10:00:00.000Z");
    const prefs = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
    const dispatches: BotDispatchRequest[] = [];
    expect(getBotUnreadCount(bot, dispatches, prefs)).toBe(1);

    markBotRead("bot_2", "2026-12-25T10:00:00.000Z");
    const readPrefs = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
    expect(getBotUnreadCount(bot, dispatches, readPrefs)).toBe(0);

    toggleBotUnreadFlag("bot_2", true);
    const flaggedPrefs = JSON.parse(
      globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!,
    );
    expect(getBotUnreadCount(bot, dispatches, flaggedPrefs)).toBe(1);

    // Settled direct/dispatch statuses include completed & failed, exclude running/interrupted/cancelled,
    // use completedAt for direct messages, normalize ISO precision, and ignore archived collaboration groups.
    const tCutoff = IsoDateTime.make("2026-12-25T10:00:00.000Z");
    const tBefore = IsoDateTime.make("2026-12-25T09:59:00.000Z");
    const tAfter1 = IsoDateTime.make("2026-12-25T10:01:00.000Z");
    const tAfter2 = IsoDateTime.make("2026-12-25T10:02:00.000Z");
    const statusBot = makeBot("bot_status");
    const statusBotWithMessages: BotRecord = {
      ...statusBot,
      sessions: [
        {
          id: BotSessionId.make("sess_status"),
          title: "状态检查",
          messages: [
            {
              id: "m_same_sec_z",
              role: "bot",
              sender: "数仓小智",
              text: "同秒边界",
              status: "completed",
              createdAt: "2026-12-25T10:00:00Z" as IsoDateTime,
            },
            {
              id: "m_finished_after_cutoff",
              role: "bot",
              sender: "数仓小智",
              text: "先启动后完成",
              status: "completed",
              createdAt: tBefore,
              completedAt: tAfter1,
            },
            {
              id: "m_failed",
              role: "bot",
              sender: "数仓小智",
              text: "执行失败",
              status: "failed",
              createdAt: tAfter1,
            },
            {
              id: "m_running",
              role: "bot",
              sender: "数仓小智",
              text: "运行中",
              status: "running",
              createdAt: tAfter2,
            },
            {
              id: "m_interrupted",
              role: "bot",
              sender: "数仓小智",
              text: "已中断",
              status: "interrupted",
              createdAt: tAfter2,
            },
          ],
          createdAt: tBefore,
          updatedAt: tAfter2,
        },
      ],
    };
    const statusDispatches: BotDispatchRequest[] = [
      {
        id: "d_failed",
        source: {
          kind: "project",
          projectId: ProjectId.make("proj_f"),
          threadId: ThreadId.make("thread_f"),
          messageId: "msg_f" as never,
        },
        botId: BotId.make("bot_status"),
        botName: "数仓小智",
        mode: "ask",
        summary: "失败协作",
        status: "failed",
        depth: 1,
        callChain: [BotId.make("bot_status")],
        createdAt: tBefore,
        updatedAt: tAfter1,
      },
      {
        id: "d_cancelled",
        source: {
          kind: "project",
          projectId: ProjectId.make("proj_x"),
          threadId: ThreadId.make("thread_x"),
          messageId: "msg_x" as never,
        },
        botId: BotId.make("bot_status"),
        botName: "数仓小智",
        mode: "ask",
        summary: "取消协作",
        status: "cancelled",
        depth: 1,
        callChain: [BotId.make("bot_status")],
        createdAt: tBefore,
        updatedAt: tAfter2,
      },
      {
        id: "d_arch_old",
        source: {
          kind: "project",
          projectId: ProjectId.make("proj_arch"),
          threadId: ThreadId.make("thread_arch"),
          messageId: "msg_arch_1" as never,
        },
        botId: BotId.make("bot_status"),
        botName: "数仓小智",
        mode: "ask",
        summary: "已归档组旧任务",
        status: "completed",
        depth: 1,
        callChain: [BotId.make("bot_status")],
        createdAt: tBefore,
        updatedAt: tAfter1,
      },
      {
        id: "d_arch_latest",
        source: {
          kind: "project",
          projectId: ProjectId.make("proj_arch"),
          threadId: ThreadId.make("thread_arch"),
          messageId: "msg_arch_2" as never,
        },
        botId: BotId.make("bot_status"),
        botName: "数仓小智",
        mode: "ask",
        summary: "已归档组最新任务",
        status: "completed",
        archivedAt: tAfter2,
        depth: 1,
        callChain: [BotId.make("bot_status")],
        createdAt: tBefore,
        updatedAt: tAfter2,
      },
    ];
    markBotRead("bot_status", tCutoff);
    const statusPrefs = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
    expect(getBotUnreadCount(statusBotWithMessages, statusDispatches, statusPrefs)).toBe(3);
    expect(
      getBotUnreadConversationIds(statusBotWithMessages, statusDispatches, statusPrefs),
    ).toEqual(new Set(["sess_status", JSON.stringify(["project", "proj_f", "thread_f"])]));
    markBotRead("bot_status", tAfter2, "sess_status");
    const afterOpen = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
    expect(getBotUnreadConversationIds(statusBotWithMessages, statusDispatches, afterOpen)).toEqual(
      new Set([JSON.stringify(["project", "proj_f", "thread_f"])]),
    );
  });

  it("remembers last conversation per environment and bot, skips redundant writes, and falls back when deleted or archived", () => {
    const ts = IsoDateTime.make("2026-12-25T10:00:00.000Z");
    const mainSession = {
      id: BotSessionId.make("sess_main"),
      title: "主对话",
      messages: [],
      createdAt: ts,
      updatedAt: ts,
    };
    const sideSession = {
      id: BotSessionId.make("sess_side"),
      title: "支线讨论",
      messages: [],
      createdAt: ts,
      updatedAt: ts,
    };
    const archivedSession = {
      id: BotSessionId.make("sess_archived"),
      title: "已归档支线",
      messages: [],
      archivedAt: ts,
      createdAt: ts,
      updatedAt: ts,
    };
    const collabDispatch: BotDispatchRequest = {
      id: "disp_1",
      source: {
        kind: "project",
        projectId: ProjectId.make("proj_1"),
        threadId: ThreadId.make("thread_1"),
        messageId: "msg_1" as never,
      },
      botId: BotId.make("bot_mem"),
      botName: "数仓小智",
      mode: "ask",
      summary: "协作任务",
      status: "completed",
      depth: 1,
      callChain: [BotId.make("bot_mem")],
      createdAt: ts,
      updatedAt: ts,
    };
    const collabId = JSON.stringify(["project", "proj_1", "thread_1"]);
    const conversations = botConversationList(
      [mainSession, sideSession, archivedSession],
      [collabDispatch],
    );

    const setItemSpy = vi.spyOn(globalThis.localStorage, "setItem");

    setBotLastConversation("env_a", "bot_mem", { kind: "direct", sessionId: "sess_side" });
    setBotLastConversation("env_b", "bot_mem", {
      kind: "collaboration",
      collaborationId: collabId,
    });
    const writesAfterInitial = setItemSpy.mock.calls.length;
    setBotLastConversation("env_a", "bot_mem", { kind: "direct", sessionId: "sess_side" });
    expect(setItemSpy).toHaveBeenCalledTimes(writesAfterInitial);

    const prefs = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
    expect(resolveBotLastConversationSearch("env_a", "bot_mem", conversations, prefs)).toEqual({
      sessionId: "sess_side",
    });
    expect(resolveBotLastConversationSearch("env_b", "bot_mem", conversations, prefs)).toEqual({
      collaborationId: collabId,
    });
    expect(resolveBotLastConversationSearch("env_c", "bot_mem", conversations, prefs)).toEqual({});

    setBotLastConversation("env_a", "bot_mem", { kind: "direct", sessionId: "sess_archived" });
    const archivedPrefs = JSON.parse(
      globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!,
    );
    expect(
      resolveBotLastConversationSearch("env_a", "bot_mem", conversations, archivedPrefs),
    ).toEqual({});

    setBotLastConversation("env_a", "bot_mem", { kind: "direct", sessionId: "sess_deleted" });
    const deletedPrefs = JSON.parse(
      globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!,
    );
    expect(
      resolveBotLastConversationSearch("env_a", "bot_mem", conversations, deletedPrefs),
    ).toEqual({});

    const archivedCollabList = botConversationList(
      [mainSession],
      [{ ...collabDispatch, archivedAt: ts }],
    );
    expect(
      resolveBotLastConversationSearch("env_b", "bot_mem", archivedCollabList, deletedPrefs),
    ).toEqual({});

    setItemSpy.mockRestore();
  });

  it("opens active confirmation/running target first, ignores queued/paused, and falls back to last unarchived or main", () => {
    const t1 = IsoDateTime.make("2026-12-25T10:00:00.000Z");
    const t2 = IsoDateTime.make("2026-12-25T10:01:00.000Z");
    const t3 = IsoDateTime.make("2026-12-25T10:02:00.000Z");
    const mainSession = {
      id: BotSessionId.make("sess_main"),
      title: "主对话",
      messages: [],
      createdAt: t1,
      updatedAt: t1,
    };
    const rememberedSession = {
      id: BotSessionId.make("sess_side_remembered"),
      title: "上次支线",
      messages: [],
      createdAt: t1,
      updatedAt: t1,
    };
    const runningSideSession = {
      id: BotSessionId.make("sess_side_running"),
      title: "执行中支线",
      messages: [
        {
          id: "m_run",
          role: "bot" as const,
          sender: "数仓小智",
          text: "",
          status: "running" as const,
          createdAt: t2,
          startedAt: t2,
        },
      ],
      createdAt: t1,
      updatedAt: t2,
    };
    const collabDispatch: BotDispatchRequest = {
      id: "disp_collab",
      source: {
        kind: "project",
        projectId: ProjectId.make("proj_1"),
        threadId: ThreadId.make("thread_1"),
        messageId: "msg_1" as never,
      },
      botId: BotId.make("bot_open"),
      botName: "数仓小智",
      mode: "ask",
      summary: "协作任务",
      status: "running",
      depth: 1,
      callChain: [BotId.make("bot_open")],
      createdAt: t1,
      updatedAt: t3,
    };
    const collabId = JSON.stringify(["project", "proj_1", "thread_1"]);

    setBotLastConversation("env_a", "bot_open", {
      kind: "direct",
      sessionId: rememberedSession.id,
    });
    const prefs = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);

    // Running collaboration (t3) beats running direct session (t2) and remembered session.
    const activeBot: BotRecord = {
      ...makeBot("bot_open"),
      sessions: [mainSession, rememberedSession, runningSideSession],
    };
    const activeConversations = botConversationList(activeBot.sessions!, [collabDispatch]);
    expect(
      resolveBotOpenConversationSearch(
        "env_a",
        activeBot,
        [collabDispatch],
        activeConversations,
        prefs,
      ),
    ).toEqual({ collaborationId: collabId });

    // Queued task is not active: opens remembered unarchived session.
    const idleBot: BotRecord = {
      ...makeBot("bot_open"),
      sessions: [mainSession, rememberedSession],
    };
    const queuedDispatch: BotDispatchRequest = { ...collabDispatch, status: "queued" };
    const queuedConversations = botConversationList(idleBot.sessions!, [queuedDispatch]);
    expect(
      resolveBotOpenConversationSearch(
        "env_a",
        idleBot,
        [queuedDispatch],
        queuedConversations,
        prefs,
      ),
    ).toEqual({ sessionId: rememberedSession.id });

    // Paused bot with only held queue opens remembered unarchived session.
    const pausedBot: BotRecord = { ...idleBot, paused: true };
    const heldDispatch: BotDispatchRequest = {
      ...collabDispatch,
      status: "queued",
      held: true,
      heldReason: "bot_paused",
    };
    expect(
      resolveBotOpenConversationSearch(
        "env_a",
        pausedBot,
        [heldDispatch],
        botConversationList(pausedBot.sessions!, [heldDispatch]),
        prefs,
      ),
    ).toEqual({ sessionId: rememberedSession.id });

    // If remembered session is archived/deleted and nothing is active, falls back to {} (main chat).
    const onlyMainConversations = botConversationList([mainSession], []);
    expect(
      resolveBotOpenConversationSearch(
        "env_a",
        { ...idleBot, sessions: [mainSession] },
        [],
        onlyMainConversations,
        prefs,
      ),
    ).toEqual({});

    // If the running collaboration is archived, skip it and fall back cleanly to remembered session.
    const archivedCollab: BotDispatchRequest = { ...collabDispatch, archivedAt: t3 };
    expect(
      resolveBotOpenConversationSearch(
        "env_a",
        idleBot,
        [archivedCollab],
        botConversationList(idleBot.sessions!, [archivedCollab]).filter(
          (entry) => entry.kind !== "collaboration",
        ),
        prefs,
      ),
    ).toEqual({ sessionId: rememberedSession.id });
  });

  it("opens latest unread completed or failed result before remembered session, skips cancelled/interrupted/archived/manual-flag, and reverts after markBotRead", () => {
    const tCutoff = IsoDateTime.make("2026-12-25T10:00:00.000Z");
    const t1 = IsoDateTime.make("2026-12-25T10:01:00.000Z");
    const t2 = IsoDateTime.make("2026-12-25T10:02:00.000Z");
    const t3 = IsoDateTime.make("2026-12-25T10:03:00.000Z");
    const t4 = IsoDateTime.make("2026-12-25T10:04:00.000Z");

    const mainSession = {
      id: BotSessionId.make("sess_main"),
      title: "主对话",
      messages: [],
      createdAt: tCutoff,
      updatedAt: tCutoff,
    };
    const rememberedSession = {
      id: BotSessionId.make("sess_remembered"),
      title: "上次支线",
      messages: [],
      createdAt: tCutoff,
      updatedAt: tCutoff,
    };
    const unreadFailedSession = {
      id: BotSessionId.make("sess_failed"),
      title: "失败支线",
      messages: [
        {
          id: "m_fail",
          role: "bot" as const,
          sender: "数仓小智",
          text: "失败了",
          status: "failed" as const,
          createdAt: t1,
          completedAt: t2,
        },
      ],
      createdAt: tCutoff,
      updatedAt: t2,
    };
    const completedCollab: BotDispatchRequest = {
      id: "d_done",
      source: {
        kind: "project",
        projectId: ProjectId.make("proj_done"),
        threadId: ThreadId.make("thread_done"),
        messageId: "msg_done" as never,
      },
      botId: BotId.make("bot_unread"),
      botName: "数仓小智",
      mode: "ask",
      summary: "已完成协作",
      status: "completed",
      depth: 1,
      callChain: [BotId.make("bot_unread")],
      createdAt: tCutoff,
      updatedAt: t3,
    };
    const completedCollabId = JSON.stringify(["project", "proj_done", "thread_done"]);
    const cancelledCollab: BotDispatchRequest = {
      ...completedCollab,
      id: "d_cancel",
      source: {
        kind: "project",
        projectId: ProjectId.make("proj_cancel"),
        threadId: ThreadId.make("thread_cancel"),
        messageId: "msg_cancel" as never,
      },
      status: "cancelled",
      updatedAt: t4,
    };

    markBotRead("bot_unread", tCutoff);
    setBotLastConversation("env_a", "bot_unread", {
      kind: "direct",
      sessionId: rememberedSession.id,
    });
    const basePrefs = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);

    // Multiple unread results: latest completed collaboration (t3) beats older failed session (t2) and cancelled (t4).
    const botWithBoth: BotRecord = {
      ...makeBot("bot_unread"),
      sessions: [mainSession, rememberedSession, unreadFailedSession],
    };
    const bothConversations = botConversationList(botWithBoth.sessions!, [
      completedCollab,
      cancelledCollab,
    ]);
    expect(
      resolveBotOpenConversationSearch(
        "env_a",
        botWithBoth,
        [completedCollab, cancelledCollab],
        bothConversations,
        basePrefs,
      ),
    ).toEqual({ collaborationId: completedCollabId });

    // If the newer collaboration is archived, skip it and jump to the unread failed direct session.
    const archivedDone: BotDispatchRequest = { ...completedCollab, archivedAt: t3 };
    expect(
      resolveBotOpenConversationSearch(
        "env_a",
        botWithBoth,
        [archivedDone, cancelledCollab],
        botConversationList(botWithBoth.sessions!, [archivedDone, cancelledCollab]),
        basePrefs,
      ),
    ).toEqual({ sessionId: unreadFailedSession.id });

    // Running work still outranks a newer unread completed/failed result.
    const runningSession = {
      id: BotSessionId.make("sess_running"),
      title: "执行中支线",
      messages: [
        {
          id: "m_run",
          role: "bot" as const,
          sender: "数仓小智",
          text: "",
          status: "running" as const,
          createdAt: t1,
          startedAt: t1,
        },
      ],
      createdAt: tCutoff,
      updatedAt: t1,
    };
    const botWithRunning: BotRecord = {
      ...makeBot("bot_unread"),
      sessions: [mainSession, rememberedSession, unreadFailedSession, runningSession],
    };
    expect(
      resolveBotOpenConversationSearch(
        "env_a",
        botWithRunning,
        [completedCollab],
        botConversationList(botWithRunning.sessions!, [completedCollab]),
        basePrefs,
      ),
    ).toEqual({ sessionId: runningSession.id });

    // needs_confirmation outranks running and unread.
    const confirmDispatch: BotDispatchRequest = {
      ...completedCollab,
      id: "d_confirm",
      source: {
        kind: "project",
        projectId: ProjectId.make("proj_confirm"),
        threadId: ThreadId.make("thread_confirm"),
        messageId: "msg_confirm" as never,
      },
      status: "needs_confirmation",
      updatedAt: tCutoff,
    };
    expect(
      resolveBotOpenConversationSearch(
        "env_a",
        botWithRunning,
        [completedCollab, confirmDispatch],
        botConversationList(botWithRunning.sessions!, [completedCollab, confirmDispatch]),
        basePrefs,
      ),
    ).toEqual({ collaborationId: JSON.stringify(["project", "proj_confirm", "thread_confirm"]) });

    // After marking read, clicking again falls back to remembered unarchived session.
    markBotRead("bot_unread", t4);
    const readPrefs = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
    expect(
      resolveBotOpenConversationSearch(
        "env_a",
        botWithBoth,
        [completedCollab],
        botConversationList(botWithBoth.sessions!, [completedCollab]),
        readPrefs,
      ),
    ).toEqual({ sessionId: rememberedSession.id });

    // Manual unread flag with no new settled content still falls back to remembered session.
    toggleBotUnreadFlag("bot_unread", true);
    const manualPrefs = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
    expect(
      resolveBotOpenConversationSearch(
        "env_a",
        botWithBoth,
        [completedCollab],
        botConversationList(botWithBoth.sessions!, [completedCollab]),
        manualPrefs,
      ),
    ).toEqual({ sessionId: rememberedSession.id });

    // Cancelled dispatch and interrupted direct message alone do not trigger unread jump.
    const interruptedSession = {
      id: BotSessionId.make("sess_interrupted"),
      title: "已中断支线",
      messages: [
        {
          id: "m_int",
          role: "bot" as const,
          sender: "数仓小智",
          text: "已中断",
          status: "interrupted" as const,
          createdAt: t4,
          completedAt: t4,
        },
      ],
      createdAt: tCutoff,
      updatedAt: t4,
    };
    const botInterrupted: BotRecord = {
      ...makeBot("bot_unread"),
      sessions: [mainSession, rememberedSession, interruptedSession],
    };
    markBotRead("bot_unread", tCutoff);
    const freshPrefs = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
    expect(
      resolveBotOpenConversationSearch(
        "env_a",
        botInterrupted,
        [cancelledCollab],
        botConversationList(botInterrupted.sessions!, [cancelledCollab]),
        freshPrefs,
      ),
    ).toEqual({ sessionId: rememberedSession.id });

    // Legacy bot without sessions resolves unread completed/failed messages to synthetic default session.
    const legacyBot: BotRecord = {
      ...makeBot("bot_legacy_unread", [
        {
          id: "m_leg_fail",
          role: "bot",
          sender: "数仓小智",
          text: "旧记录失败",
          status: "failed",
          createdAt: t2,
        },
      ]),
    };
    const legacyDefaultId = BotSessionId.make("sess_default_bot_legacy_unread");
    markBotRead("bot_legacy_unread", tCutoff);
    const legacyPrefs = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
    expect(
      resolveBotOpenConversationSearch(
        "env_a",
        legacyBot,
        [],
        botConversationList(
          [
            {
              id: legacyDefaultId,
              title: "主对话",
              messages: legacyBot.messages,
              createdAt: tCutoff,
              updatedAt: t2,
            },
          ],
          [],
        ),
        legacyPrefs,
      ),
    ).toEqual({ sessionId: legacyDefaultId });
  });
});

describe("buildBotUpsertInput", () => {
  it("preserves existing fallbackModel, reflectionModel, avatar, and roleTitle on partial patch", () => {
    const bot = makeBot("bot_preserve");
    const payload = buildBotUpsertInput(bot, { primaryModel: "inst_1::gpt-5.4" });
    expect(payload.primaryModel).toBe("inst_1::gpt-5.4");
    expect(payload.fallbackModel).toBe("inst_1::gpt-5.4");
    expect(payload.reflectionModel).toBe("inst_1::gemini-flash");
    expect(payload.roleTitle).toBe("数据开发");
    expect(payload.avatar).toBe("mascot:E1");
    expect(payload.avatarColor).toBe("#0f766e");
  });
});
