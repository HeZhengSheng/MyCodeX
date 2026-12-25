import {
  BotId,
  BotSessionId,
  IsoDateTime,
  ProjectId,
  ThreadId,
  botCollaborationKey,
  type BotDispatchRequest,
  type BotRecord,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { deriveBotSidebarStatus, resolveBotActiveTarget } from "./botWorkStatus.ts";

const NOW_ISO = IsoDateTime.make("2026-12-25T06:00:00.000Z");
const LATER_ISO = IsoDateTime.make("2026-12-25T06:01:00.000Z");
const THREAD_ID = ThreadId.make("thread_test");
const PROJECT_ID = ProjectId.make("proj_test");
const BOT_ETHAN_ID = BotId.make("bot_ethan");
const BOT_ALAM_ID = BotId.make("bot_alam");

function makeBot(overrides: Partial<BotRecord> = {}): BotRecord {
  return {
    id: BOT_ETHAN_ID,
    name: "Ethan",
    avatarColor: "#0f766e",
    soul: "",
    primaryModel: "gemini-4-hydrogen",
    paused: false,
    workspaceDir: "/tmp/bot",
    knowledgeFiles: [],
    triggers: [],
    memories: [],
    messages: [],
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  };
}

function makeDispatch(overrides: Partial<BotDispatchRequest> = {}): BotDispatchRequest {
  return {
    id: "disp_1",
    source: {
      kind: "project",
      projectId: PROJECT_ID,
      threadId: THREAD_ID,
      messageId: "msg_1" as never,
    },
    botId: BOT_ETHAN_ID,
    botName: "Ethan",
    mode: "ask",
    summary: "处理任务",
    status: "running",
    depth: 1,
    callChain: [BOT_ETHAN_ID],
    createdAt: NOW_ISO,
    ...overrides,
  };
}

describe("deriveBotSidebarStatus", () => {
  it("labels running dispatches by originating Bot or project name with clean fallback", () => {
    const ethan = makeBot();
    const alam = makeBot({ id: BOT_ALAM_ID, name: "Alam" });

    // Bot dispatch prefers live directory name over stale snapshot sourceName.
    expect(
      deriveBotSidebarStatus({
        bot: ethan,
        directory: [ethan, alam],
        dispatches: [
          makeDispatch({
            source: { kind: "bot", botId: BOT_ALAM_ID, messageId: "msg_a" },
            sourceName: "旧名字",
          }),
        ],
        summary: "旧摘要",
      }),
    ).toEqual({
      kind: "running",
      queuedCount: 0,
      text: "正在执行来自 Alam 的任务",
    });

    // Project dispatch prefers live projects map over sourceName.
    expect(
      deriveBotSidebarStatus({
        bot: ethan,
        projects: new Map([[PROJECT_ID, "MX Code"]]),
        dispatches: [
          makeDispatch({
            sourceName: "旧项目名",
          }),
        ],
        summary: "旧摘要",
      }),
    ).toEqual({
      kind: "running",
      queuedCount: 0,
      text: "正在执行来自 MX Code 的任务",
    });

    // Falls back to sourceName when map/directory miss, and generic label when both miss.
    expect(
      deriveBotSidebarStatus({
        bot: ethan,
        dispatches: [makeDispatch({ sourceName: "数据中台" })],
        summary: "旧摘要",
      }),
    ).toEqual({
      kind: "running",
      queuedCount: 0,
      text: "正在执行来自 数据中台 的任务",
    });

    expect(
      deriveBotSidebarStatus({
        bot: ethan,
        dispatches: [makeDispatch()],
        summary: "旧摘要",
      }),
    ).toEqual({
      kind: "running",
      queuedCount: 0,
      text: "正在执行协作任务",
    });
  });

  it("distinguishes named user, generic owner placeholder, and system collaboration callbacks", () => {
    const withNamedUser = makeBot({
      sessions: [
        {
          id: BotSessionId.make("sess_1"),
          title: "主对话",
          messages: [
            {
              id: "u1",
              role: "user",
              sender: "老何",
              text: "帮我查个问题",
              createdAt: NOW_ISO,
            },
            {
              id: "b1",
              role: "bot",
              sender: "Ethan",
              text: "",
              status: "running",
              createdAt: NOW_ISO,
              startedAt: NOW_ISO,
            },
          ],
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ],
    });
    expect(
      deriveBotSidebarStatus({
        bot: withNamedUser,
        dispatches: [],
        summary: "旧摘要",
      }),
    ).toEqual({
      kind: "running",
      queuedCount: 0,
      text: "正在执行来自 老何 的任务",
    });

    const withGenericOwner = makeBot({
      sessions: [
        {
          id: BotSessionId.make("sess_owner"),
          title: "主对话",
          messages: [
            {
              id: "u1",
              role: "user",
              sender: "我 (主人)",
              text: "帮我看看",
              createdAt: NOW_ISO,
            },
            {
              id: "b1",
              role: "bot",
              sender: "Ethan",
              text: "",
              status: "running",
              createdAt: NOW_ISO,
              startedAt: NOW_ISO,
            },
          ],
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ],
    });
    expect(
      deriveBotSidebarStatus({
        bot: withGenericOwner,
        dispatches: [],
        summary: "旧摘要",
      }),
    ).toEqual({
      kind: "running",
      queuedCount: 0,
      text: "正在执行你的任务",
    });

    const withCallback = makeBot({
      id: BOT_ALAM_ID,
      name: "Alam",
      sessions: [
        {
          id: BotSessionId.make("sess_cb"),
          title: "主对话",
          messages: [
            {
              id: "s1",
              role: "system",
              sender: "协作回传 · Ethan",
              text: "📩 协作任务已完成 · @Ethan",
              createdAt: NOW_ISO,
            },
            {
              id: "b1",
              role: "bot",
              sender: "Alam",
              text: "",
              status: "running",
              createdAt: NOW_ISO,
              startedAt: NOW_ISO,
            },
          ],
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ],
    });
    expect(
      deriveBotSidebarStatus({
        bot: withCallback,
        dispatches: [],
        summary: "旧摘要",
      }),
    ).toEqual({
      kind: "running",
      queuedCount: 0,
      text: "正在处理来自 Ethan 的协作回传",
    });

    const withBareCallback = makeBot({
      sessions: [
        {
          id: BotSessionId.make("sess_cb_bare"),
          title: "主对话",
          messages: [
            {
              id: "s1",
              role: "system",
              sender: "协作回传",
              text: "回传结果",
              createdAt: NOW_ISO,
            },
            {
              id: "b1",
              role: "bot",
              sender: "Ethan",
              text: "",
              status: "running",
              createdAt: NOW_ISO,
              startedAt: NOW_ISO,
            },
          ],
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ],
    });
    expect(
      deriveBotSidebarStatus({
        bot: withBareCallback,
        dispatches: [],
        summary: "旧摘要",
      }),
    ).toEqual({
      kind: "running",
      queuedCount: 0,
      text: "正在处理协作回传",
    });
  });

  it("enforces priority: needs_confirmation > running > queued > paused > idle and appends unheld queue tail", () => {
    const bot = makeBot({
      paused: true,
      sessions: [
        {
          id: BotSessionId.make("sess_1"),
          title: "主对话",
          messages: [
            {
              id: "u1",
              role: "user",
              sender: "老何",
              text: "跑一下测试",
              createdAt: NOW_ISO,
            },
            {
              id: "msg_run",
              role: "bot",
              sender: "Ethan",
              text: "",
              status: "running",
              createdAt: NOW_ISO,
              startedAt: NOW_ISO,
            },
          ],
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ],
    });

    expect(
      deriveBotSidebarStatus({
        bot,
        dispatches: [makeDispatch({ status: "needs_confirmation" })],
        summary: "旧摘要",
      }),
    ).toEqual({
      kind: "needs_confirmation",
      text: "等待你确认一条协作请求",
    });

    expect(
      deriveBotSidebarStatus({
        bot,
        dispatches: [
          makeDispatch({ id: "q1", status: "queued" }),
          makeDispatch({ id: "q2", status: "queued" }),
          makeDispatch({ id: "q_held", status: "queued", held: true, heldReason: "bot_paused" }),
        ],
        summary: "旧摘要",
      }),
    ).toEqual({
      kind: "running",
      queuedCount: 2,
      text: "正在执行来自 老何 的任务（另有 2 项排队）",
    });

    const latestWins = deriveBotSidebarStatus({
      bot,
      dispatches: [
        makeDispatch({
          id: "d_new",
          status: "running",
          sourceName: "Alam",
          updatedAt: LATER_ISO,
        }),
      ],
      summary: "旧摘要",
    });
    expect(latestWins).toEqual({
      kind: "running",
      queuedCount: 0,
      text: "正在执行来自 Alam 的任务",
    });

    expect(
      deriveBotSidebarStatus({
        bot: makeBot({ paused: false }),
        dispatches: [makeDispatch({ status: "queued" })],
        summary: "旧摘要",
      }),
    ).toEqual({
      kind: "queued",
      queuedCount: 1,
      text: "有协作任务排队待执行",
    });

    expect(
      deriveBotSidebarStatus({
        bot: makeBot({ paused: true }),
        dispatches: [makeDispatch({ status: "queued", held: true, heldReason: "bot_paused" })],
        summary: "旧摘要",
      }),
    ).toEqual({
      kind: "paused",
      text: "已暂停 · 恢复后可继续对话",
    });

    expect(
      deriveBotSidebarStatus({
        bot: makeBot({ paused: false }),
        dispatches: [makeDispatch({ status: "completed" })],
        summary: "已修复并验证通过",
      }),
    ).toEqual({
      kind: "idle",
      text: "已修复并验证通过",
    });
  });

  it("ignores legacy statusPhrases on existing bot records without throwing", () => {
    const legacyBot = makeBot({
      statusPhrases: {
        thinking: ["在推演边界漏洞…"],
        running_command: ["在跑测试验手感"],
      },
      sessions: [
        {
          id: BotSessionId.make("sess_legacy"),
          title: "主对话",
          messages: [
            {
              id: "u1",
              role: "user",
              sender: "老何",
              text: "继续",
              createdAt: NOW_ISO,
            },
            {
              id: "b1",
              role: "bot",
              sender: "Ethan",
              text: "",
              status: "running",
              createdAt: NOW_ISO,
              startedAt: NOW_ISO,
            },
          ],
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ],
    });
    expect(
      deriveBotSidebarStatus({
        bot: legacyBot,
        dispatches: [],
        summary: "旧摘要",
      }),
    ).toEqual({
      kind: "running",
      queuedCount: 0,
      text: "正在执行来自 老何 的任务",
    });
  });
});

describe("resolveBotActiveTarget", () => {
  it("prioritizes needs_confirmation over running, picks latest activity, and ignores queued/paused/settled work", () => {
    const olderSideId = BotSessionId.make("sess_side_old");
    const newerSideId = BotSessionId.make("sess_side_new");
    const collabOlderSource: BotDispatchRequest["source"] = {
      kind: "project",
      projectId: PROJECT_ID,
      threadId: ThreadId.make("thread_old"),
      messageId: "msg_old" as never,
    };
    const collabNewerSource: BotDispatchRequest["source"] = {
      kind: "bot",
      botId: BOT_ALAM_ID,
      messageId: "msg_new",
    };

    const bot = makeBot({
      sessions: [
        {
          id: olderSideId,
          title: "旧支线",
          messages: [
            {
              id: "b_old",
              role: "bot",
              sender: "Ethan",
              text: "",
              status: "running",
              createdAt: NOW_ISO,
              startedAt: NOW_ISO,
            },
          ],
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: newerSideId,
          title: "新支线",
          messages: [
            {
              id: "b_new",
              role: "bot",
              sender: "Ethan",
              text: "",
              status: "running",
              createdAt: LATER_ISO,
              startedAt: LATER_ISO,
            },
          ],
          createdAt: NOW_ISO,
          updatedAt: LATER_ISO,
        },
      ],
    });

    // Multiple needs_confirmation dispatches: latest wins over older and over running work.
    expect(
      resolveBotActiveTarget({
        bot,
        dispatches: [
          makeDispatch({
            id: "d_confirm_old",
            source: collabOlderSource,
            status: "needs_confirmation",
            updatedAt: NOW_ISO,
          }),
          makeDispatch({
            id: "d_confirm_new",
            source: collabNewerSource,
            status: "needs_confirmation",
            updatedAt: LATER_ISO,
          }),
          makeDispatch({
            id: "d_running",
            source: collabOlderSource,
            status: "running",
            updatedAt: IsoDateTime.make("2026-12-25T06:05:00.000Z"),
          }),
        ],
      }),
    ).toEqual({
      kind: "collaboration",
      collaborationId: botCollaborationKey(collabNewerSource),
    });

    // Multiple running targets (direct vs collaboration): most recent activity wins.
    const latestDispatchTime = IsoDateTime.make("2026-12-25T06:02:00.000Z");
    expect(
      resolveBotActiveTarget({
        bot,
        dispatches: [
          makeDispatch({
            id: "d_run_old",
            source: collabOlderSource,
            status: "running",
            updatedAt: NOW_ISO,
          }),
          makeDispatch({
            id: "d_run_new",
            source: collabNewerSource,
            status: "running",
            updatedAt: latestDispatchTime,
          }),
        ],
      }),
    ).toEqual({
      kind: "collaboration",
      collaborationId: botCollaborationKey(collabNewerSource),
    });

    // When direct session is newer than running dispatch, direct session wins.
    expect(
      resolveBotActiveTarget({
        bot,
        dispatches: [
          makeDispatch({
            id: "d_run_old",
            source: collabOlderSource,
            status: "running",
            updatedAt: NOW_ISO,
          }),
        ],
      }),
    ).toEqual({
      kind: "direct",
      sessionId: newerSideId,
    });

    // Queued (held or unheld), paused, completed, failed, cancelled are NOT active.
    const idleBot = makeBot({ paused: false });
    expect(
      resolveBotActiveTarget({
        bot: idleBot,
        dispatches: [
          makeDispatch({ id: "q1", status: "queued" }),
          makeDispatch({ id: "q2", status: "queued", held: true, heldReason: "bot_paused" }),
          makeDispatch({ id: "p1", status: "paused" }),
          makeDispatch({ id: "c1", status: "completed" }),
          makeDispatch({ id: "f1", status: "failed" }),
          makeDispatch({ id: "x1", status: "cancelled" }),
        ],
      }),
    ).toBeUndefined();

    // Paused bot with no running task or confirmation is NOT active.
    expect(
      resolveBotActiveTarget({
        bot: makeBot({ paused: true }),
        dispatches: [makeDispatch({ id: "q_held", status: "queued", held: true })],
      }),
    ).toBeUndefined();

    // Unavailable/archived targets are skipped in favor of next active target.
    expect(
      resolveBotActiveTarget({
        bot,
        dispatches: [
          makeDispatch({
            id: "d_run_archived",
            source: collabNewerSource,
            status: "running",
            updatedAt: latestDispatchTime,
          }),
        ],
        isAvailable: (target) => target.kind === "direct" && target.sessionId === olderSideId,
      }),
    ).toEqual({
      kind: "direct",
      sessionId: olderSideId,
    });

    // Legacy bot without sessions falls back to synthetic default session id.
    const legacyBot = makeBot({
      messages: [
        {
          id: "m_legacy_run",
          role: "bot",
          sender: "Ethan",
          text: "",
          status: "running",
          createdAt: NOW_ISO,
          startedAt: NOW_ISO,
        },
      ],
    });
    expect(resolveBotActiveTarget({ bot: legacyBot, dispatches: [] })).toEqual({
      kind: "direct",
      sessionId: BotSessionId.make(`sess_default_${BOT_ETHAN_ID}`),
    });
  });
});
