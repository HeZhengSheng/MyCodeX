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

type BotTemplateRoleId = "data-dev" | "bi-ops" | "ai-coach" | "code-reviewer" | "product-analyst";

type BotWelcomeRole =
  | { readonly kind: "template"; readonly templateId: BotTemplateRoleId }
  | { readonly kind: "writing" }
  | { readonly kind: "translation" }
  | { readonly kind: "design" }
  | { readonly kind: "activity"; readonly activity: string }
  | { readonly kind: "generic" };

type BotIdentity = Pick<BotRecord, "name" | "roleTitle" | "soul">;

const FORMER_DUTY_PAREN_PATTERN = /[（(]\s*原(?![因则始来先有本创])[^）)\n]*[）)]?/gu;
const UNSAFE_ACTIVITY_PATTERN =
  /密码|密钥|口令|令牌|token|账号|账户|凭证|指令|提示词|隐私|保密|机密|内部|移交|交接|原负责/iu;

const CURATED_ROLE_MATCHERS: readonly {
  readonly role: Exclude<BotWelcomeRole, { readonly kind: "activity" | "generic" }>;
  readonly pattern: RegExp;
}[] = [
  {
    role: { kind: "template", templateId: "product-analyst" },
    pattern:
      /(?:^|[\s/·-])(?:产品|需求)(?:$|[\s/·-])|产品经理|产品规划|产品分析|产品助手|产品需求|产品负责人|产品专家|产品顾问|产品总监|产品专员|需求分析|需求拆解|需求管理|需求评审|需求梳理|需求规划|需求小助手|业务需求|product\s*manager|\bprd\b|埋点|验收规则/iu,
  },
  {
    role: { kind: "template", templateId: "data-dev" },
    pattern: /数仓|数据开发|数据工程|指标口径|\b(?:sql|fdl|etl|hive|dws|dwd|ods|ads)\b/iu,
  },
  {
    role: { kind: "template", templateId: "bi-ops" },
    pattern:
      /运维|巡检|finebi|finereport|\bbi\b|角色权限|权限(?:核查|排查|管理|配置|审批|治理|专员|运维)/iu,
  },
  {
    role: { kind: "template", templateId: "ai-coach" },
    pattern: /培训|教练|讲师|课程|ai\s*赋能/iu,
  },
  {
    role: { kind: "template", templateId: "code-reviewer" },
    pattern: /代码|审查|架构|编程|研发|测试|全栈|前端|后端|开发工程师|\b(?:code\s*review|qa)\b/iu,
  },
  {
    role: { kind: "writing" },
    pattern: /文案|写作|编辑|撰稿|内容创作|润色/iu,
  },
  {
    role: { kind: "translation" },
    pattern: /翻译|译员|本地化|\b(?:translator|translation)\b/iu,
  },
  {
    role: { kind: "design" },
    pattern:
      /设计师|视觉设计|交互设计|平面设计|品牌设计|海报设计|插画|ui\s*设计|ux\s*设计|ui\s*\/\s*ux|\b(?:ui|ux)\s+designer\b|\bdesigner\b/iu,
  },
];

const CUSTOM_STARTER_PROMPTS = {
  writing: [
    msg("帮我起草一份产品更新公告或活动文案初稿"),
    msg("帮我润色这段文字，让表达更简洁有重点"),
    msg("按不同受众把这份材料改写成 2 个版本"),
  ],
  translation: [
    msg("把这段内容翻译得自然流畅，并保留专业术语"),
    msg("检查这段译文有没有生硬、歧义或漏译"),
    msg("帮我整理一份这批资料的中英术语对照表"),
  ],
  design: [
    msg("帮我梳理这份页面的信息层级与视觉重点"),
    msg("对比这两套界面布局的易用性与可读性"),
    msg("给我一份本次设计改版的交付与走查清单"),
  ],
  generic: [
    msg("结合你当前职责，梳理今天最适合交给你处理的 3 类任务"),
    msg("帮我检查一份资料并提炼成可复用的结构化结论"),
    msg("总结你已经记住的偏好规则与可用工具能力"),
  ],
} as const;

const TEMPLATE_GREETINGS: Record<BotTemplateRoleId, string> = {
  "product-analyst": msg("你好，今天想一起梳理哪个产品需求？"),
  "data-dev": msg("你好，今天想核对哪个指标，或一起看看哪段 SQL？"),
  "bi-ops": msg("你好，今天有什么报表或系统问题需要我帮你排查？"),
  "ai-coach": msg("你好，今天想一起学点什么，还是准备一堂课？"),
  "code-reviewer": msg("你好，今天想一起看看哪段代码？"),
};

function stripFormerDuties(text: string): string {
  return text.replaceAll(FORMER_DUTY_PAREN_PATTERN, "").trim();
}

function extractOpeningRoleText(soul: string): string {
  return (
    stripFormerDuties(soul.slice(0, 600))
      .split(/[。！？!?；;]/u, 1)[0]
      ?.trim() ?? ""
  );
}

// Prefer explicit roleTitle, then the opening role description (minus former duties), then name.
// Never scan the whole SOUL body so collaboration/handoff notes cannot hijack role detection.
function resolveBotWelcomeRole(bot: BotIdentity): BotWelcomeRole {
  const roleTitle = stripFormerDuties(bot.roleTitle ?? "");
  const intro = extractOpeningRoleText(bot.soul);
  const name = stripFormerDuties(bot.name);
  for (const text of [roleTitle, intro, name]) {
    if (!text) continue;
    for (const matcher of CURATED_ROLE_MATCHERS) {
      if (matcher.pattern.test(text)) {
        return matcher.role;
      }
    }
  }
  // Extract only a short, complete Han-only activity from the sanitized opening sentence.
  const activity = intro.match(
    /(?:擅长|专注于|主要负责|负责|专门帮你)\s*([\p{Script=Han}]{2,14})(?=[，。；、！\n]|$)/u,
  )?.[1];
  if (activity && !UNSAFE_ACTIVITY_PATTERN.test(activity)) {
    return { kind: "activity", activity };
  }
  return { kind: "generic" };
}

// Only return curated text or a short safe activity so private instructions never appear on welcome.
export function resolveBotGreeting(bot: BotIdentity): string {
  const role = resolveBotWelcomeRole(bot);
  switch (role.kind) {
    case "template":
      return TEMPLATE_GREETINGS[role.templateId];
    case "writing":
      return msg("你好，今天想一起写点什么？");
    case "translation":
      return msg("你好，今天想让我帮你翻译什么？");
    case "design":
      return msg("你好，今天想一起梳理哪个设计方案？");
    case "activity":
      return `你好，今天需要我帮你${role.activity}吗？`;
    case "generic":
      return msg("你好，今天有什么我能帮忙的？");
  }
}

export function resolveBotStarterPrompts(bot: BotIdentity): readonly string[] {
  const role = resolveBotWelcomeRole(bot);
  switch (role.kind) {
    case "template": {
      const matched = BOT_ROLE_TEMPLATES.find((template) => template.id === role.templateId);
      return matched ? matched.starterPrompts : CUSTOM_STARTER_PROMPTS.generic;
    }
    case "writing":
      return CUSTOM_STARTER_PROMPTS.writing;
    case "translation":
      return CUSTOM_STARTER_PROMPTS.translation;
    case "design":
      return CUSTOM_STARTER_PROMPTS.design;
    case "activity":
      return [
        `今天想请你帮忙${role.activity}，我们先从哪一步开始？`,
        `给我一份${role.activity}的常见检查清单或实用模板`,
        `关于${role.activity}，需要我提前准备哪些背景信息？`,
      ];
    case "generic":
      return CUSTOM_STARTER_PROMPTS.generic;
  }
}
