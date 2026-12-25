import {
  BOT_WORK_PHASES,
  MAX_BOT_STATUS_PHRASE_LENGTH,
  MAX_BOT_STATUS_PHRASES_PER_PHASE,
  type BotChatMessage,
  type BotDispatchRequest,
  type BotRecord,
  type BotStatusPhrases,
  type BotWorkPhase,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";

export type BotStatusRolePresetId =
  | "product"
  | "engineering"
  | "data_dev"
  | "data_gov"
  | "code_review"
  | "trainer"
  | "general";

export type ResolvedBotStatusPhrases = Record<BotWorkPhase, readonly string[]>;

const BOT_ROLE_STATUS_PRESETS: Record<BotStatusRolePresetId, ResolvedBotStatusPhrases> = {
  product: {
    starting: ["在帮你理头绪…", "先对齐需求背景…", "正在看上下文…"],
    reading: ["在翻资料找卡点", "在查相关文档", "在看现有口径"],
    editing: ["在收敛需求方案", "在整理规格说明", "在补齐边界条件"],
    running_command: ["在核对边界条件", "在走查验收项", "在验证流程细节"],
    thinking: ["在帮你砍伪需求…", "在梳理取舍逻辑…", "在对齐体验红线…"],
    writing: ["在整理大白话结论…", "在汇总方案要点…", "在写验收建议…"],
  },
  engineering: {
    starting: ["在接单看上下文…", "在理清受影响链路…", "在准备排查环境…"],
    reading: ["在翻代码定位", "在查相关实现", "在核对调用链路"],
    editing: ["在改逻辑补边界", "在打磨代码改动", "在同步更新实现"],
    running_command: ["在跑测试验手感", "在做检查校验", "在实证复现验证"],
    thinking: ["在推演边界漏洞…", "在排查并发竞态…", "在评估最小改法…"],
    writing: ["在汇总改动与验收…", "在整理验证结果…", "在写排查结论…"],
  },
  data_dev: {
    starting: ["在看取数要求…", "在确认数据范围…", "在对接数据源…"],
    reading: ["在核对表和口径", "在查字段与依赖", "在看调度逻辑"],
    editing: ["在调整数据脚本", "在修订 SQL 逻辑", "在补齐字段映射"],
    running_command: ["在跑数验结果", "在核对数据一致性", "在验证查询性能"],
    thinking: ["在捋统计粒度…", "在防关联膨胀…", "在核对时间口径…"],
    writing: ["在整理数据结果…", "在汇总核查结论…", "在写 SQL 说明…"],
  },
  data_gov: {
    starting: ["在确认治理范围…", "在看问题背景…", "在连上排查上下文…"],
    reading: ["在查指标定义", "在核对权限与配置", "在翻巡检记录"],
    editing: ["在修订口径文档", "在调整配置说明", "在补全治理条目"],
    running_command: ["在核验数据质量", "在巡检报表状态", "在验证规则结果"],
    thinking: ["在对齐业务定义…", "在梳理影响范围…", "在排查异常来源…"],
    writing: ["在整理核对结论…", "在汇总治理建议…", "在输出巡检清单…"],
  },
  code_review: {
    starting: ["在看变更范围…", "在准备审查清单…", "在对齐改动目标…"],
    reading: ["在审阅关键代码", "在核对类型与契约", "在查边界处理"],
    editing: ["在整理审查意见", "在补齐改进建议", "在标出风险点"],
    running_command: ["在验证回归风险", "在跑检查核对", "在复核边界用例"],
    thinking: ["在盯竞态与漏口…", "在评估异常回滚…", "在权衡复杂度…"],
    writing: ["在按级别整理问题…", "在写评审结论…", "在汇总修改建议…"],
  },
  trainer: {
    starting: ["在梳理学习目标…", "在准备讲解思路…", "在看问题场景…"],
    reading: ["在翻课件与案例", "在查参考材料", "在整理例子"],
    editing: ["在打磨示例说明", "在完善练习步骤", "在整理大纲要点"],
    running_command: ["在试跑演示步骤", "在核对示例效果", "在验证操作路径"],
    thinking: ["在想好懂的类比…", "在拆解难点步骤…", "在把术语翻译人话…"],
    writing: ["在整理通俗讲解…", "在写实操步骤…", "在汇总练习要点…"],
  },
  general: {
    starting: ["在准备开始处理…", "正在看上下文…", "在接手这项任务…"],
    reading: ["在查看资料", "在翻阅相关信息", "在检索需要的内容"],
    editing: ["在修改内容", "在整理草稿", "在更新文件"],
    running_command: ["在运行检查", "在核对执行结果", "在验证处理效果"],
    thinking: ["在理思路…", "在核对细节…", "在琢磨怎么处理…"],
    writing: ["在整理回复…", "在汇总结论…", "在写答复内容…"],
  },
};

export interface BotPersonaLike {
  readonly name?: string | undefined;
  readonly roleTitle?: string | undefined;
  readonly soul?: string | undefined;
  readonly statusPhrases?: BotStatusPhrases | undefined;
}

export function detectBotStatusRolePreset(bot: BotPersonaLike | undefined): BotStatusRolePresetId {
  if (!bot) return "general";
  const intro = bot.soul?.slice(0, 600).split(/[。！？!?；;]|[（(]原/u, 1)[0];
  for (const raw of [bot.roleTitle, intro, bot.name]) {
    const text = raw?.trim();
    if (!text) continue;
    if (/数据治理|bi\s*运维|finebi|finereport|指标治理|权限治理|运维|巡检/iu.test(text)) {
      return "data_gov";
    }
    if (/数仓|数据开发|数据工程|\b(?:fdl|etl|sql|hive|clickhouse|dws|dwd)\b/iu.test(text)) {
      return "data_dev";
    }
    if (/代码审查|code\s*review|架构审查|评审|reviewer/iu.test(text)) {
      return "code_review";
    }
    if (/产品经理|需求分析|产品分析|产品规划|product\s*manager|\bprd\b/iu.test(text)) {
      return "product";
    }
    if (/培训|教练|讲师|课程|赋能/iu.test(text)) {
      return "trainer";
    }
    if (/研发|全栈|前端|后端|工程师|开发|测试|\b(?:qa|engineer|developer)\b/iu.test(text)) {
      return "engineering";
    }
  }
  return "general";
}

export function normalizeBotStatusPhrases(
  input: Partial<Record<BotWorkPhase, readonly string[] | undefined>> | undefined,
  options?: {
    readonly maxLength?: number;
    readonly maxPerPhase?: number;
  },
): BotStatusPhrases | undefined {
  if (!input) return undefined;
  const maxLength = options?.maxLength ?? MAX_BOT_STATUS_PHRASE_LENGTH;
  const maxPerPhase = options?.maxPerPhase ?? MAX_BOT_STATUS_PHRASES_PER_PHASE;
  const next: Partial<Record<BotWorkPhase, string[]>> = {};

  for (const phase of BOT_WORK_PHASES) {
    const rawList = input[phase];
    if (!Array.isArray(rawList)) continue;
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const rawItem of rawList) {
      if (typeof rawItem !== "string") continue;
      const phrase = rawItem
        .replace(/[\r\n\t]+/gu, " ")
        .replace(/\s+/gu, " ")
        .replace(/[·•]+$/gu, "")
        .trim();
      if (!phrase) continue;
      if (/[{}[\]]/u.test(phrase)) continue;
      const clipped = phrase.length > maxLength ? phrase.slice(0, maxLength).trim() : phrase;
      if (!clipped || seen.has(clipped)) continue;
      seen.add(clipped);
      cleaned.push(clipped);
      if (cleaned.length >= maxPerPhase) break;
    }
    if (cleaned.length > 0) {
      next[phase] = cleaned;
    }
  }

  return Object.keys(next).length > 0 ? next : undefined;
}

export function resolveEffectiveStatusPhrases(
  bot: BotPersonaLike | undefined,
  phase: BotWorkPhase,
): readonly string[] {
  const custom = bot?.statusPhrases?.[phase];
  if (custom && custom.length > 0) {
    return custom;
  }
  return BOT_ROLE_STATUS_PRESETS[detectBotStatusRolePreset(bot)][phase];
}

export interface BotWorkStatus {
  readonly phase: BotWorkPhase;
  readonly target?: string | undefined;
}

const SENSITIVE_OR_NOISE_TARGET =
  /(?:[{}]|"[^"]+"\s*:|(?:^|\s)--?[a-zA-Z][\w-]*|\b(?:bearer|sk-|ghp_|gho_|github_pat_|eyJ[a-zA-Z0-9_-]{8,})|(?:password|token|secret|api[_-]?key|密码|令牌|密钥)\s*[:=：])/iu;

function clampText(value: string, maxChars: number): string {
  return value.length > maxChars ? `${value.slice(0, maxChars - 1)}…` : value;
}

function isBareFileName(value: string): boolean {
  return !/\s/u.test(value) && /^[\w.\-\u4e00-\u9fff]+$/u.test(value);
}

export function sanitizeStatusFileTarget(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().replace(/^['"`]+|['"`]+$/gu, "");
  if (!trimmed || SENSITIVE_OR_NOISE_TARGET.test(trimmed)) return undefined;
  const withoutQuery = trimmed.split(/[?#]/u, 1)[0] ?? trimmed;
  const parts = withoutQuery.split(/[\\/]+/u).filter(Boolean);
  const base = parts.at(-1)?.trim();
  if (!base || SENSITIVE_OR_NOISE_TARGET.test(base)) return undefined;
  return clampText(base, isBareFileName(base) ? 20 : 14);
}

export function sanitizeStatusSearchTarget(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw
    .trim()
    .replace(/^['"`]+|['"`]+$/gu, "")
    .replace(/\s+/gu, " ");
  if (!trimmed || SENSITIVE_OR_NOISE_TARGET.test(trimmed)) return undefined;
  if (/^https?:\/\//iu.test(trimmed)) return undefined;
  if (trimmed.includes("\\") || (trimmed.includes("/") && trimmed.split("/").length > 2)) {
    return sanitizeStatusFileTarget(trimmed);
  }
  const stripped = trimmed.replace(/[\\^$*+?()|[\]{}]/gu, "").trim();
  if (!stripped || stripped.length < 2) return undefined;
  if (stripped.length > 18) return undefined;
  return clampText(stripped, 14);
}

export function sanitizeStatusCommandTarget(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const command = raw.replace(/[\r\n]+/gu, " ").trim();
  if (!command) return undefined;
  if (
    /\b(?:vitest|pytest|jest|vp\s+test|(?:npm|pnpm|yarn|bun)\s+test|go\s+test|cargo\s+test)\b/iu.test(
      command,
    )
  ) {
    return "测试";
  }
  if (/\b(?:typecheck|tsc|tsrs)\b/iu.test(command)) {
    return "类型检查";
  }
  if (/\b(?:check:changed|oxlint|eslint|prettier|lint|vp\s+check)\b/iu.test(command)) {
    return "代码检查";
  }
  if (
    /\b(?:vite\s+build|vp\s+(?:run\s+)?build|(?:npm|pnpm|yarn)\s+(?:run\s+)?build)\b/iu.test(
      command,
    )
  ) {
    return "构建";
  }
  if (/\b(?:i18n:|gt\s+generate)\b/iu.test(command)) {
    return "多语言文案";
  }
  if (/\bgit\s+(?:status|diff|log|show|branch)\b/iu.test(command)) {
    return "Git 记录";
  }
  if (/\bgit\s+(?:add|commit|push)\b/iu.test(command)) {
    return "Git 提交";
  }
  if (/\b(?:rg|grep|Select-String)\b/iu.test(command)) {
    return "检索";
  }
  if (/\b(?:Get-Content|cat|head|tail)\b/iu.test(command)) {
    return "文件";
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function extractDynamicToolStatus(
  toolName: string | null | undefined,
  input: unknown,
): BotWorkStatus {
  const name = (toolName ?? "").toLowerCase();
  const record = asRecord(input);
  const pathCandidate =
    typeof record?.Path === "string"
      ? record.Path
      : typeof record?.path === "string"
        ? record.path
        : typeof record?.file_path === "string"
          ? record.file_path
          : typeof record?.filePath === "string"
            ? record.filePath
            : undefined;
  const tableCandidate = typeof record?.table === "string" ? record.table : undefined;
  const queryCandidate =
    typeof record?.query === "string"
      ? record.query
      : typeof record?.pattern === "string"
        ? record.pattern
        : undefined;

  const fileTarget = sanitizeStatusFileTarget(pathCandidate);
  const tableTarget =
    tableCandidate && /^[a-zA-Z0-9_.\u4e00-\u9fff]{2,20}$/u.test(tableCandidate.trim())
      ? tableCandidate.trim()
      : undefined;
  const searchTarget = sanitizeStatusSearchTarget(queryCandidate);

  if (/(?:edit|write|patch|create_file|update_file|replace)/u.test(name)) {
    return { phase: "editing", target: fileTarget };
  }
  if (/(?:sql|query|fdl_query|exec|run_command|bash|shell|terminal|command)/u.test(name)) {
    const commandTarget =
      typeof record?.CommandLine === "string"
        ? sanitizeStatusCommandTarget(record.CommandLine)
        : typeof record?.command === "string"
          ? sanitizeStatusCommandTarget(record.command)
          : undefined;
    return {
      phase: "running_command",
      target: commandTarget ?? tableTarget ?? (/(?:sql|query)/u.test(name) ? "查询" : undefined),
    };
  }
  if (/(?:web_search|search_web)/u.test(name)) {
    return { phase: "reading", target: searchTarget };
  }
  if (/(?:read|view|open|list|find|search|grep|glob|get|fetch|inspect)/u.test(name)) {
    return { phase: "reading", target: fileTarget ?? tableTarget ?? searchTarget };
  }
  return { phase: "reading", target: fileTarget ?? tableTarget ?? searchTarget };
}

function isTurnItemActive(item: OrchestrationV2TurnItem): boolean {
  return item.status === "running" || item.status === "pending" || item.status === "idle";
}

function classifyTurnItem(item: OrchestrationV2TurnItem): BotWorkStatus | null {
  switch (item.type) {
    case "file_change":
      return { phase: "editing", target: sanitizeStatusFileTarget(item.fileName) };
    case "command_execution":
      return { phase: "running_command", target: sanitizeStatusCommandTarget(item.input) };
    case "file_search":
      return { phase: "reading", target: sanitizeStatusSearchTarget(item.pattern) };
    case "web_search":
      return { phase: "reading", target: sanitizeStatusSearchTarget(item.patterns?.[0]) };
    case "dynamic_tool":
      return extractDynamicToolStatus(item.toolName, item.input);
    case "assistant_message":
      return { phase: "writing" };
    case "subagent":
    case "reasoning":
      return { phase: "thinking" };
    default:
      return null;
  }
}

export interface BotLiveItemLike {
  readonly status?: string | undefined;
  readonly startupPhase?: string | undefined;
  readonly turnItems?: ReadonlyArray<OrchestrationV2TurnItem> | undefined;
  readonly streamingText?: string | undefined;
  readonly startedAt?: string | undefined;
  readonly updatedAt?: string | undefined;
  readonly createdAt?: string | undefined;
}

export function deriveItemWorkStatus(item: BotLiveItemLike): BotWorkStatus | null {
  if (item.status !== "running") return null;

  const turnItems = item.turnItems ?? [];
  let sawActiveThinking = false;
  for (let i = turnItems.length - 1; i >= 0; i -= 1) {
    const entry = turnItems[i]!;
    if (!isTurnItemActive(entry)) continue;
    const classified = classifyTurnItem(entry);
    if (!classified) continue;
    if (classified.phase === "thinking") {
      sawActiveThinking = true;
      continue;
    }
    return classified;
  }

  const streaming = item.streamingText?.trim() ?? "";
  if (streaming.length > 0 && !streaming.startsWith("⏳ ")) {
    return { phase: "writing" };
  }

  if (sawActiveThinking) {
    return { phase: "thinking" };
  }

  if (turnItems.length === 0 && item.startupPhase?.trim()) {
    return { phase: "starting" };
  }

  return { phase: "thinking" };
}

export function formatBotWorkStatusText(input: {
  readonly bot: BotPersonaLike | undefined;
  readonly workStatus: BotWorkStatus;
  readonly rotationIndex?: number;
  readonly queuedCount?: number;
}): string {
  const { bot, workStatus, rotationIndex = 0, queuedCount = 0 } = input;
  const phrases = resolveEffectiveStatusPhrases(bot, workStatus.phase);
  const rawPhrase = phrases[Math.abs(rotationIndex) % phrases.length] ?? phrases[0] ?? "处理中…";
  const target = workStatus.target?.trim();
  const basePhrase = target ? rawPhrase.replace(/[….]+$/u, "").trim() : rawPhrase;
  const main = target ? `${basePhrase} · ${target}` : basePhrase;
  return queuedCount > 0 ? `${main}（另有 ${queuedCount} 项排队）` : main;
}

export type BotSidebarStatus =
  | { readonly kind: "needs_confirmation"; readonly text: string }
  | {
      readonly kind: "running";
      readonly phase: BotWorkPhase;
      readonly target?: string | undefined;
      readonly queuedCount: number;
      readonly text: string;
    }
  | { readonly kind: "queued"; readonly queuedCount: number; readonly text: string }
  | { readonly kind: "paused"; readonly text: string }
  | { readonly kind: "idle"; readonly text: string };

interface ActiveCandidate {
  readonly timestampMs: number;
  readonly hasConcreteAction: boolean;
  readonly workStatus: BotWorkStatus;
}

function parseTimestampMs(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function collectRunningDirectMessages(bot: BotRecord): readonly BotChatMessage[] {
  const sessions = bot.sessions ?? [];
  if (sessions.length > 0) {
    return sessions.flatMap((session) =>
      session.messages.filter((message) => message.status === "running"),
    );
  }
  return bot.messages.filter((message) => message.status === "running");
}

export function deriveBotSidebarStatus(input: {
  readonly bot: BotRecord;
  readonly dispatches: readonly BotDispatchRequest[];
  readonly summary: string;
  readonly rotationIndex?: number;
}): BotSidebarStatus {
  const { bot, dispatches, summary, rotationIndex = 0 } = input;

  if (dispatches.some((entry) => entry.status === "needs_confirmation")) {
    return {
      kind: "needs_confirmation",
      text: "等待你确认一条协作请求",
    };
  }

  const activeQueuedDispatches = dispatches.filter(
    (entry) => entry.status === "queued" && entry.held !== true,
  );
  const candidates: ActiveCandidate[] = [];

  for (const dispatch of dispatches) {
    if (dispatch.status !== "running") continue;
    const workStatus = deriveItemWorkStatus({
      status: dispatch.status,
      startupPhase: dispatch.startupPhase,
      turnItems: dispatch.turnItems,
      streamingText: dispatch.streamingText,
      startedAt: dispatch.startedAt,
      updatedAt: dispatch.updatedAt,
      createdAt: dispatch.createdAt,
    });
    if (!workStatus) continue;
    candidates.push({
      timestampMs: parseTimestampMs(dispatch.updatedAt ?? dispatch.startedAt ?? dispatch.createdAt),
      hasConcreteAction: workStatus.phase !== "thinking" && workStatus.phase !== "starting",
      workStatus,
    });
  }

  for (const message of collectRunningDirectMessages(bot)) {
    const workStatus = deriveItemWorkStatus({
      status: message.status,
      startupPhase: message.startupPhase,
      turnItems: message.turnItems,
      streamingText: message.text,
      startedAt: message.startedAt,
      updatedAt: message.completedAt,
      createdAt: message.createdAt,
    });
    if (!workStatus) continue;
    candidates.push({
      timestampMs: parseTimestampMs(message.startedAt ?? message.createdAt),
      hasConcreteAction: workStatus.phase !== "thinking" && workStatus.phase !== "starting",
      workStatus,
    });
  }

  if (candidates.length > 0) {
    candidates.sort(
      (a, b) =>
        b.timestampMs - a.timestampMs || Number(b.hasConcreteAction) - Number(a.hasConcreteAction),
    );
    const chosen = candidates[0]!.workStatus;
    const queuedCount = activeQueuedDispatches.length;
    return {
      kind: "running",
      phase: chosen.phase,
      ...(chosen.target ? { target: chosen.target } : {}),
      queuedCount,
      text: formatBotWorkStatusText({
        bot,
        workStatus: chosen,
        rotationIndex,
        queuedCount,
      }),
    };
  }

  if (activeQueuedDispatches.length > 0) {
    const count = activeQueuedDispatches.length;
    return {
      kind: "queued",
      queuedCount: count,
      text: count > 1 ? `排队中（有 ${count} 项协作任务待执行）` : "有协作任务排队待执行",
    };
  }

  if (bot.paused) {
    return {
      kind: "paused",
      text: "已暂停 · 恢复后可继续对话",
    };
  }

  return {
    kind: "idle",
    text: summary || "暂无消息",
  };
}
