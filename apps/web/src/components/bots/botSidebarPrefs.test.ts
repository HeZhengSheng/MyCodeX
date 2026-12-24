import { BotId, IsoDateTime, type BotDispatchRequest, type BotRecord } from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  assignBotToSidebarGroup,
  createBotSidebarGroup,
  deleteBotSidebarGroup,
  getBotUnreadCount,
  markBotRead,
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
