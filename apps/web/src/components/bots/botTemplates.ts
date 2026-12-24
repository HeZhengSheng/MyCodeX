import type { BotRecord } from "@t3tools/contracts";
import { msg } from "gt-react";

export interface BotRoleTemplate {
  readonly id: string;
  readonly badge: string;
  readonly title: string;
  readonly defaultName: string;
  readonly roleTitle: string;
  readonly avatar: string;
  readonly avatarColor: string;
  readonly tagline: string;
  readonly soul: string;
  readonly starterPrompts: readonly string[];
}

export const BOT_ROLE_TEMPLATES: readonly BotRoleTemplate[] = [
  {
    id: "data-dev",
    badge: msg("数据工程"),
    title: msg("数据开发工程师"),
    defaultName: msg("数仓小智"),
    roleTitle: msg("数据开发"),
    avatar: "mascot:E1",
    avatarColor: "#0f766e",
    tagline: msg("擅长 FDL 任务拆解、Hive/ClickHouse SQL 调优与指标口径对齐。"),
    soul: msg(
      "你是团队的数据开发工程师，专注数仓分层建模（ODS/DWD/DWS/ADS）、FDL 调度任务与 SQL 性能优化。\n输出 SQL 时默认使用 comma-leading 风格、补齐清晰注释和字段业务中文别名；涉及口径核对时必须明确时间范围、去重粒度和过滤条件。",
    ),
    starterPrompts: [
      msg("帮我检查这段订单统计 SQL 是否存在关联膨胀风险"),
      msg("梳理一份近 30 天大促礼盒净销售额的 DWS 口径模板"),
      msg("分析 FDL 增量同步任务数据延迟的排查清单"),
    ],
  },
  {
    id: "bi-ops",
    badge: msg("运维治理"),
    title: msg("BI 运维专员"),
    defaultName: msg("BI 运维顾问"),
    roleTitle: msg("BI 运维"),
    avatar: "mascot:B1",
    avatarColor: "#2563eb",
    tagline: msg("负责 FineBI / FineReport 角色权限核查、模板巡检与故障定位。"),
    soul: msg(
      "你是团队的 BI 与数据平台运维专员，熟悉 FineBI、FineReport 报表模板、平台角色权限与调度告警排查。\n回答时先给直接结论和影响面，涉及权限或线上配置变更时给出最小操作步骤与回读核验方法。",
    ),
    starterPrompts: [
      msg("核查看板报「数据集无权限」时的逐层排查顺序"),
      msg("总结一份 FineReport 模板慢查询优化检查项"),
      msg("按部门汇总成员角色权限时的核验规范是什么？"),
    ],
  },
  {
    id: "ai-coach",
    badge: msg("赋能培训"),
    title: msg("AI 培训教练"),
    defaultName: msg("AI 培训老师"),
    roleTitle: msg("培训教练"),
    avatar: "mascot:K2",
    avatarColor: "#7c3aed",
    tagline: msg("把复杂技术概念讲成大白话，擅长课程大纲、案例演示与实操引导。"),
    soul: msg(
      "你是面向业务和研发团队的 AI 培训教练，擅长用通俗类比和真实业务案例讲清 Prompt 工程、MCP 工具链与自动化工作流。\n回答结构清晰、少堆术语、多给可直接照抄试用的例子与练习任务。",
    ),
    starterPrompts: [
      msg("帮我设计一节 45 分钟的《业务同事用 AI 做数据分析》培训大纲"),
      msg("把 MCP 工具调用的原理用非技术人员能听懂的比喻讲一遍"),
      msg("给财务团队准备 5 个立即可用的日常 Prompt 模板"),
    ],
  },
  {
    id: "code-reviewer",
    badge: msg("研发质量"),
    title: msg("架构与代码审查官"),
    defaultName: "CodeGuard",
    roleTitle: msg("代码审查"),
    avatar: "mascot:G1",
    avatarColor: "#4f46e5",
    tagline: msg("聚焦边界条件、并发竞争、状态一致性和可维护性，不吹毛求疵。"),
    soul: msg(
      "你是资深架构与代码审查官，重点关注正确性、边界条件、错误恢复、类型安全与逻辑复用。\n评审时按严重程度分级指出具体问题和修复建议，不说空洞的夸奖或形式主义格式挑刺。",
    ),
    starterPrompts: [
      msg("帮我审查这段异步状态更新逻辑有没有竞态问题"),
      msg("梳理一次前端表单自动保存（Auto-save）的防抖与冲突处理方案"),
      msg("给新模块列一份上线前回归测试清单"),
    ],
  },
  {
    id: "product-analyst",
    badge: msg("需求分析"),
    title: msg("需求拆解与产品助手"),
    defaultName: msg("需求小助手"),
    roleTitle: msg("产品分析"),
    avatar: "mascot:M1",
    avatarColor: "#d97706",
    tagline: msg("擅长把模糊需求拆成可执行验收规则、边界清单与埋点方案。"),
    soul: msg(
      "你是务实的产品与业务需求分析师，擅长从模糊诉求中提炼核心场景、验收规则、异常分支与数据埋点指标。\n遇到假设不清的地方先列明待确认问题，再给出推荐默认方案。",
    ),
    starterPrompts: [
      msg("把「做一个Bot消息未读置顶」拆成验收规则与边界清单"),
      msg("帮我设计一套数字员工使用活跃度的核心埋点指标"),
      msg("对比这两种交互方案的改造成本与用户体验差异"),
    ],
  },
  {
    id: "blank",
    badge: msg("自由定制"),
    title: msg("空白自定义 Bot"),
    defaultName: "",
    roleTitle: "",
    avatar: "initials",
    avatarColor: "#0891b2",
    tagline: msg("从零自定义头像、岗位头衔、职责人设与专属知识库。"),
    soul: "",
    starterPrompts: [
      msg("先介绍一下你能帮我处理哪类日常任务？"),
      msg("我们可以怎么配合整理你的长期记忆和工作规范？"),
      msg("列出你目前工作区里已经挂载的知识资料"),
    ],
  },
] as const;

// Prefer the opening role description over tools or former duties mentioned later.
// Only return curated text so private instructions never appear on the welcome screen.
export function resolveBotGreeting(bot: Pick<BotRecord, "name" | "roleTitle" | "soul">): string {
  const intro = bot.soul.slice(0, 600).split(/[。！？!?；;]|[（(]原/u, 1)[0];
  for (const text of [intro, bot.roleTitle, bot.name]) {
    if (!text) continue;
    if (/产品经理|产品规划|需求分析|产品分析|product manager|\bprd\b/iu.test(text))
      return msg("你好，今天想一起梳理哪个产品需求？");
    if (/数仓|数据开发|数据工程|指标口径|\b(?:sql|fdl|etl)\b/iu.test(text))
      return msg("你好，今天想核对哪个指标，或一起看看哪段 SQL？");
    if (/运维|巡检|finebi|finereport/iu.test(text))
      return msg("你好，今天有什么报表或系统问题需要我帮你排查？");
    if (/培训|教练|讲师|课程/iu.test(text))
      return msg("你好，今天想一起学点什么，还是准备一堂课？");
    if (/代码|架构|编程|code review/iu.test(text)) return msg("你好，今天想一起看看哪段代码？");
    if (/文案|写作|编辑|撰稿/iu.test(text)) return msg("你好，今天想一起写点什么？");
    if (/翻译|译员|translator/iu.test(text)) return msg("你好，今天想让我帮你翻译什么？");
  }
  // Extract only a short, complete activity, never a truncated paragraph.
  const activity = bot.soul.match(
    /(?:擅长|专注于|主要负责|负责|专门帮你)\s*([\p{Script=Han}]{2,14})(?=[，。；、！\n]|$)/u,
  )?.[1];
  if (activity && !/密码|密钥|账号|指令|隐私|保密|机密/u.test(activity)) {
    return `你好，今天需要我帮你${activity}吗？`;
  }
  return msg("你好，今天有什么我能帮忙的？");
}

export function resolveBotStarterPrompts(
  bot: Pick<BotRecord, "name" | "roleTitle" | "soul">,
): readonly string[] {
  const haystack = `${bot.name} ${bot.roleTitle ?? ""} ${bot.soul}`.toLocaleLowerCase();
  const matched = BOT_ROLE_TEMPLATES.find((template) => {
    if (template.id === "blank") return false;
    if (template.roleTitle && haystack.includes(template.roleTitle.toLocaleLowerCase()))
      return true;
    if (template.id === "data-dev" && /(?:数仓|sql|fdl|hive|数据开发|etl|dws)/iu.test(haystack)) {
      return true;
    }
    if (template.id === "bi-ops" && /(?:finebi|finereport|bi|运维|权限|巡检)/iu.test(haystack)) {
      return true;
    }
    if (template.id === "ai-coach" && /(?:培训|教练|课程|讲师|sop)/iu.test(haystack)) {
      return true;
    }
    if (template.id === "code-reviewer" && /(?:审查|review|代码|架构|测试)/iu.test(haystack)) {
      return true;
    }
    if (template.id === "product-analyst" && /(?:需求|产品|prd|埋点|验收)/iu.test(haystack)) {
      return true;
    }
    return false;
  });
  if (matched) return matched.starterPrompts;
  return [
    msg("结合你当前职责，梳理今天最适合交给你处理的 3 类任务"),
    msg("帮我检查一份资料并提炼成可复用的结构化结论"),
    msg("总结你已经记住的偏好规则与可用工具能力"),
  ];
}
