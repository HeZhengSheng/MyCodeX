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
  getBotUnreadCount,
  markBotRead,
  resolveBotLastConversationSearch,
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
