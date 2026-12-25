import {
  BotId,
  BotSessionId,
  IsoDateTime,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
  type BotDispatchRequest,
  type BotRecord,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveBotSidebarStatus,
  deriveItemWorkStatus,
  detectBotStatusRolePreset,
  formatBotWorkStatusText,
  normalizeBotStatusPhrases,
  sanitizeStatusCommandTarget,
  sanitizeStatusFileTarget,
  sanitizeStatusSearchTarget,
} from "./botWorkStatus.ts";

const NOW_ISO = IsoDateTime.make("2026-12-25T06:00:00.000Z");
const LATER_ISO = IsoDateTime.make("2026-12-25T06:01:00.000Z");
const NOW_DT = DateTime.makeUnsafe("2026-12-25T06:00:00.000Z");
const THREAD_ID = ThreadId.make("thread_test");
const RUN_ID = RunId.make("run_test");
const PROJECT_ID = ProjectId.make("proj_test");

function makeBot(overrides: Partial<BotRecord> = {}): BotRecord {
  return {
    id: BotId.make("bot_test"),
    name: "TestBot",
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
    botId: BotId.make("bot_test"),
    botName: "TestBot",
    mode: "ask",
    summary: "处理任务",
    status: "running",
    depth: 1,
    callChain: [BotId.make("bot_test")],
    createdAt: NOW_ISO,
    ...overrides,
  };
}

function makeTurnItem(
  partial: Partial<OrchestrationV2TurnItem> & Pick<OrchestrationV2TurnItem, "type">,
): OrchestrationV2TurnItem {
  return {
    id: TurnItemId.make(`item_${partial.type}`),
    threadId: THREAD_ID,
    runId: RUN_ID,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "running",
    title: null,
    startedAt: NOW_DT,
    completedAt: null,
    updatedAt: NOW_DT,
    ...partial,
  } as OrchestrationV2TurnItem;
}

describe("detectBotStatusRolePreset", () => {
  it("distinguishes team roles and prefers roleTitle over stray soul keywords", () => {
    expect(
      detectBotStatusRolePreset({
        name: "Alam",
        roleTitle: "MX产品经理",
        soul: "负责代码审查协作",
      }),
    ).toBe("product");
    expect(
      detectBotStatusRolePreset({ name: "Ethan", roleTitle: "开发工程师", soul: "全栈研发测试" }),
    ).toBe("engineering");
    expect(
      detectBotStatusRolePreset({ name: "Bob", roleTitle: "数据开发", soul: "负责 FDL 和 SQL" }),
    ).toBe("data_dev");
    expect(
      detectBotStatusRolePreset({
        name: "Daisy",
        roleTitle: "数据治理",
        soul: "负责指标治理与质量",
      }),
    ).toBe("data_gov");
    expect(
      detectBotStatusRolePreset({ name: "Guard", roleTitle: "代码审查", soul: "评审并发竞态" }),
    ).toBe("code_review");
    expect(
      detectBotStatusRolePreset({ name: "Coach", roleTitle: "AI 培训教练", soul: "设计课程" }),
    ).toBe("trainer");
    expect(detectBotStatusRolePreset({ name: "Helper", roleTitle: "", soul: "" })).toBe("general");
  });

  it("produces visibly different running labels across roles for the same phase", () => {
    const work = { phase: "thinking" as const };
    const labels = new Set([
      formatBotWorkStatusText({ bot: { roleTitle: "产品经理" }, workStatus: work }),
      formatBotWorkStatusText({ bot: { roleTitle: "开发工程师" }, workStatus: work }),
      formatBotWorkStatusText({ bot: { roleTitle: "数据开发" }, workStatus: work }),
      formatBotWorkStatusText({ bot: { roleTitle: "数据治理" }, workStatus: work }),
      formatBotWorkStatusText({ bot: { roleTitle: "代码审查" }, workStatus: work }),
      formatBotWorkStatusText({ bot: { roleTitle: "培训教练" }, workStatus: work }),
      formatBotWorkStatusText({ bot: {}, workStatus: work }),
    ]);
    expect(labels.size).toBe(7);
  });
});

describe("target sanitization", () => {
  it("extracts bare file names and strips long directory paths", () => {
    expect(
      sanitizeStatusFileTarget("C:\\Users\\hank\\Desktop\\repo\\apps\\web\\BotSidebarRow.tsx"),
    ).toBe("BotSidebarRow.tsx");
    expect(sanitizeStatusFileTarget("/workspace/docs/功能清单.xlsx?tab=1")).toBe("功能清单.xlsx");
    expect(sanitizeStatusFileTarget('{"path":"secret","token":"sk-1234567890"}')).toBeUndefined();
  });

  it("translates known commands to concise labels and hides raw CLI args or secrets", () => {
    expect(
      sanitizeStatusCommandTarget("vp test run packages/shared/src/botWorkStatus.test.ts"),
    ).toBe("测试");
    expect(sanitizeStatusCommandTarget("vp run typecheck")).toBe("类型检查");
    expect(sanitizeStatusCommandTarget("vp run check:changed")).toBe("代码检查");
    expect(sanitizeStatusCommandTarget("vp run build")).toBe("构建");
    expect(
      sanitizeStatusCommandTarget(
        "curl -H 'Authorization: Bearer sk-secret' https://api.example.com",
      ),
    ).toBeUndefined();
    expect(sanitizeStatusCommandTarget("node scripts/foo.mjs --token=abc")).toBeUndefined();
  });

  it("keeps concise search terms and strips noisy flags/URLs/JSON", () => {
    expect(sanitizeStatusSearchTarget("BotSidebarRow")).toBe("BotSidebarRow");
    expect(sanitizeStatusSearchTarget("https://example.com/path?a=1&b=2")).toBeUndefined();
    expect(sanitizeStatusSearchTarget("--flag foo")).toBeUndefined();
    expect(sanitizeStatusSearchTarget('{"query":"test"}')).toBeUndefined();
  });
});

describe("normalizeBotStatusPhrases", () => {
  it("trims, dedupes, clips length, and drops invalid JSON-like phrases", () => {
    const normalized = normalizeBotStatusPhrases(
      {
        reading: ["  在翻代码定位  ", "在翻代码定位", '{"bad":1}', "在查文档说明···"],
        thinking: ["一二三四五六七八九十十一十二十三十四十五"],
        writing: [],
      },
      { maxLength: 14, maxPerPhase: 3 },
    );
    expect(normalized).toEqual({
      reading: ["在翻代码定位", "在查文档说明"],
      thinking: ["一二三四五六七八九十十一十二"],
    });
  });
});

describe("deriveItemWorkStatus", () => {
  it("derives all 6 phases accurately and ignores terminal items", () => {
    expect(deriveItemWorkStatus({ status: "completed", streamingText: "done" })).toBeNull();
    expect(deriveItemWorkStatus({ status: "failed", startupPhase: "mcp" })).toBeNull();
    expect(deriveItemWorkStatus({ status: "cancelled" })).toBeNull();

    expect(deriveItemWorkStatus({ status: "running", startupPhase: "mcp" })).toEqual({
      phase: "starting",
    });
    expect(
      deriveItemWorkStatus({
        status: "running",
        turnItems: [
          makeTurnItem({
            type: "file_search",
            pattern: "BotStatus",
            status: "running",
          } as Partial<OrchestrationV2TurnItem> & { type: "file_search" }),
        ],
      }),
    ).toEqual({ phase: "reading", target: "BotStatus" });

    expect(
      deriveItemWorkStatus({
        status: "running",
        streamingText: "我先看看文件…",
        turnItems: [
          makeTurnItem({
            type: "file_change",
            fileName: "C:\\repo\\apps\\web\\src\\BotSidebarRow.tsx",
            status: "running",
          } as Partial<OrchestrationV2TurnItem> & { type: "file_change" }),
        ],
      }),
    ).toEqual({ phase: "editing", target: "BotSidebarRow.tsx" });

    expect(
      deriveItemWorkStatus({
        status: "running",
        turnItems: [
          makeTurnItem({
            type: "command_execution",
            input: "vp test run src/foo.test.ts",
            status: "running",
          } as Partial<OrchestrationV2TurnItem> & { type: "command_execution" }),
        ],
      }),
    ).toEqual({ phase: "running_command", target: "测试" });

    expect(
      deriveItemWorkStatus({
        status: "running",
        turnItems: [
          makeTurnItem({
            type: "command_execution",
            input: "vp test run src/foo.test.ts",
            status: "completed",
          } as Partial<OrchestrationV2TurnItem> & { type: "command_execution" }),
        ],
      }),
    ).toEqual({ phase: "thinking" });

    expect(
      deriveItemWorkStatus({
        status: "running",
        streamingText: "正在输出结论正文",
      }),
    ).toEqual({ phase: "writing" });

    expect(
      deriveItemWorkStatus({
        status: "running",
        streamingText: "⏳ 正在切换备用模型...",
      }),
    ).toEqual({ phase: "thinking" });
  });
});

describe("deriveBotSidebarStatus", () => {
  it("enforces priority: needs_confirmation > running > queued > paused > idle", () => {
    const bot = makeBot({
      roleTitle: "开发工程师",
      paused: true,
      sessions: [
        {
          id: BotSessionId.make("sess_1"),
          title: "主对话",
          messages: [
            {
              id: "msg_run",
              role: "bot",
              sender: "Ethan",
              text: "",
              status: "running",
              createdAt: NOW_ISO,
              startedAt: NOW_ISO,
              turnItems: [
                makeTurnItem({
                  type: "command_execution",
                  input: "vp test run",
                  status: "running",
                } as Partial<OrchestrationV2TurnItem> & { type: "command_execution" }),
              ],
            },
          ],
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ],
    });

    // needs_confirmation beats running and paused and never uses persona jokes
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

    // running beats queued and paused, appends trailing count of unheld queued dispatches only
    const runningStatus = deriveBotSidebarStatus({
      bot,
      dispatches: [
        makeDispatch({ id: "q1", status: "queued" }),
        makeDispatch({ id: "q2", status: "queued" }),
        makeDispatch({ id: "q_held", status: "queued", held: true, heldReason: "bot_paused" }),
      ],
      summary: "旧摘要",
    });
    expect(runningStatus).toEqual({
      kind: "running",
      phase: "running_command",
      target: "测试",
      queuedCount: 2,
      text: "在跑测试验手感 · 测试（另有 2 项排队）",
    });

    // Latest running item wins when both direct message and dispatch are running
    const latestWins = deriveBotSidebarStatus({
      bot,
      dispatches: [
        makeDispatch({
          id: "d_new",
          status: "running",
          updatedAt: LATER_ISO,
          streamingText: "正在汇总最新结果",
        }),
      ],
      summary: "旧摘要",
    });
    expect(latestWins.kind).toBe("running");
    if (latestWins.kind === "running") {
      expect(latestWins.phase).toBe("writing");
    }

    // Idle bot with custom phrases and settled message falls back cleanly to summary
    const settled = deriveBotSidebarStatus({
      bot: makeBot({ paused: false }),
      dispatches: [makeDispatch({ status: "completed" })],
      summary: "已修复并验证通过",
    });
    expect(settled).toEqual({
      kind: "idle",
      text: "已修复并验证通过",
    });

    // Paused bot with only held queued dispatch stays paused with factual copy
    const paused = deriveBotSidebarStatus({
      bot: makeBot({ paused: true }),
      dispatches: [makeDispatch({ status: "queued", held: true, heldReason: "bot_paused" })],
      summary: "旧摘要",
    });
    expect(paused).toEqual({
      kind: "paused",
      text: "已暂停 · 恢复后可继续对话",
    });
  });

  it("uses custom bot statusPhrases and rotates thinking phrases without mutating target", () => {
    const bot = makeBot({
      statusPhrases: {
        thinking: ["第一句推演…", "第二句核对…"],
        reading: ["先瞄一眼"],
      },
    });
    expect(
      formatBotWorkStatusText({
        bot,
        workStatus: { phase: "thinking" },
        rotationIndex: 0,
      }),
    ).toBe("第一句推演…");
    expect(
      formatBotWorkStatusText({
        bot,
        workStatus: { phase: "thinking" },
        rotationIndex: 1,
      }),
    ).toBe("第二句核对…");
    expect(
      formatBotWorkStatusText({
        bot,
        workStatus: { phase: "reading", target: "README.md" },
      }),
    ).toBe("先瞄一眼 · README.md");
  });
});
