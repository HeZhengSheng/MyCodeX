import { describe, expect, it } from "vite-plus/test";
import { BOT_ROLE_TEMPLATES, resolveBotGreeting, resolveBotStarterPrompts } from "./botTemplates";

const templatePrompts = (id: string) => {
  const found = BOT_ROLE_TEMPLATES.find((template) => template.id === id);
  if (!found) throw new Error(`Missing template: ${id}`);
  return found.starterPrompts;
};

const greet = (soul: string, opts?: { name?: string; roleTitle?: string }) =>
  resolveBotGreeting({ name: opts?.name ?? "Alam", roleTitle: opts?.roleTitle ?? "", soul });

const prompts = (soul: string, opts?: { name?: string; roleTitle?: string }) =>
  resolveBotStarterPrompts({ name: opts?.name ?? "Alam", roleTitle: opts?.roleTitle ?? "", soul });

describe("resolveBotGreeting & resolveBotStarterPrompts", () => {
  it("keeps product manager out of data-dev when SOUL mentions handoffs or collaborations", () => {
    const soul =
      "# SOUL.md — Alam（产品经理）\n你负责产品规划（原数据治理已移交）。\n数仓/SQL/FDL 开发交 Bob，数据平台权限交 Cody。" +
      "代码审查".repeat(500);
    expect(greet(soul)).toBe("你好，今天想一起梳理哪个产品需求？");
    expect(prompts(soul)).toEqual(templatePrompts("product-analyst"));
    expect(prompts(soul).join("\n")).not.toMatch(/SQL|FDL|DWS|数据治理|已移交|Bob|Cody/iu);
  });

  it("prefers roleTitle over collaboration mentions in SOUL and strips former duties", () => {
    const ethanSoul =
      "# SOUL.md — Ethan（MX-Code研发测试）\n你是 Ethan，专职负责 MX Code 研发与测试的全栈工程师，是产品经理 Alam 的固定工程搭档。";
    expect(greet(ethanSoul, { name: "Ethan", roleTitle: "开发工程师" })).toBe(
      "你好，今天想一起看看哪段代码？",
    );
    expect(prompts(ethanSoul, { name: "Ethan", roleTitle: "开发工程师" })).toEqual(
      templatePrompts("code-reviewer"),
    );

    expect(
      prompts("负责 FineBI 权限核查。", {
        name: "小王",
        roleTitle: "BI 运维（原数据开发）",
      }),
    ).toEqual(templatePrompts("bi-ops"));

    const movedToPm = "# SOUL.md — 小明（原数仓开发已移交）\n你现在是产品经理，负责 PRD 评审。";
    expect(greet(movedToPm, { name: "小明" })).toBe("你好，今天想一起梳理哪个产品需求？");
    expect(prompts(movedToPm, { name: "小明" })).toEqual(templatePrompts("product-analyst"));
  });

  it("matches all built-in role templates consistently with greeting", () => {
    const cases = [
      {
        id: "data-dev",
        bot: { name: "Bob", roleTitle: "数仓开发", soul: "你是数仓开发专家，专注 SQL 与 FDL。" },
        greetingMatch: /指标|SQL/u,
      },
      {
        id: "bi-ops",
        bot: {
          name: "Cody",
          roleTitle: "数据平台权限专员",
          soul: "负责 FineBI / FineReport 角色权限核查与平台巡检。",
        },
        greetingMatch: /报表|排查/u,
      },
      {
        id: "ai-coach",
        bot: { name: "Coach", roleTitle: "AI 培训教练", soul: "面向业务团队开展课程与实操培训。" },
        greetingMatch: /学点什么|课/u,
      },
      {
        id: "code-reviewer",
        bot: { name: "Guard", roleTitle: "代码审查", soul: "专注代码审查、架构边界与回归测试。" },
        greetingMatch: /代码/u,
      },
      {
        id: "product-analyst",
        bot: { name: "PM", roleTitle: "产品经理", soul: "负责 PRD 撰写、产品规划与需求评审。" },
        greetingMatch: /产品需求/u,
      },
    ] as const;

    const seenPromptSets = new Set<string>();
    for (const entry of cases) {
      expect(resolveBotGreeting(entry.bot)).toMatch(entry.greetingMatch);
      const resolved = resolveBotStarterPrompts(entry.bot);
      expect(resolved).toEqual(templatePrompts(entry.id));
      expect(resolved).toHaveLength(3);
      seenPromptSets.add(resolved.join("||"));
    }
    expect(seenPromptSets.size).toBe(cases.length);
  });

  it("avoids false positives on SOP, bare 'bi', and non-former-duty parentheticals", () => {
    const qaSoul = "你是测试工程师，按需求测试 SOP 执行功能回归。";
    expect(greet(qaSoul, { name: "QA" })).toBe("你好，今天想一起看看哪段代码？");
    expect(prompts(qaSoul, { name: "QA" })).toEqual(templatePrompts("code-reviewer"));

    const principleSoul = "你是产品经理（原则上先对齐验收规则）。";
    expect(greet(principleSoul, { name: "PM" })).toBe("你好，今天想一起梳理哪个产品需求？");
    expect(prompts(principleSoul, { name: "PM" })).toEqual(templatePrompts("product-analyst"));

    const englishAbilitySoul = "You improve team ability and build great habits.";
    expect(prompts(englishAbilitySoul, { name: "CoachX" })).not.toEqual(templatePrompts("bi-ops"));
  });

  it("generates distinct prompts for custom roles and safe activity fallbacks without leaking secrets", () => {
    const translationSoul =
      "你是翻译。\n\n## 协作与私密\n原负责数仓 SQL 与 FDL，密码是 secret-token-123。";
    const writingSoul = "你是品牌文案编辑，负责活动推文与润色（原负责 FineBI 权限）。";
    const designSoul = "你是 UI/UX 设计师，擅长视觉规范与海报设计。\n数仓开发交 Bob。";
    const travelSoul =
      "你是旅行助手，擅长规划周末行程。\n\n## 协作规则\n原负责 SQL，内部密钥放 vault。";

    const translationPrompts = prompts(translationSoul, { name: "译小助手" });
    const writingPrompts = prompts(writingSoul, { name: "文小助手" });
    const designPrompts = prompts(designSoul, { name: "设小助手" });
    const travelPrompts = prompts(travelSoul, { name: "旅小助手" });

    expect(greet(translationSoul, { name: "译小助手" })).toContain("翻译");
    expect(greet(writingSoul, { name: "文小助手" })).toContain("写点什么");
    expect(greet(designSoul, { name: "设小助手" })).toContain("设计方案");
    expect(greet(travelSoul, { name: "旅小助手" })).toBe("你好，今天需要我帮你规划周末行程吗？");

    expect(travelPrompts).toHaveLength(3);
    expect(travelPrompts.every((item) => item.includes("规划周末行程"))).toBe(true);

    const promptSets = [
      translationPrompts,
      writingPrompts,
      designPrompts,
      travelPrompts,
      prompts("", { name: "空白" }),
    ].map((items) => items.join("||"));
    expect(new Set(promptSets).size).toBe(5);

    const combined = [
      ...translationPrompts,
      ...writingPrompts,
      ...designPrompts,
      ...travelPrompts,
    ].join("\n");
    expect(combined).not.toMatch(/SQL|FDL|FineBI|密码|密钥|secret-token|vault|Bob|原负责/iu);
  });

  it("falls back to generic greeting and prompts for private or unsafe activity text", () => {
    expect(greet("## 私密信息")).toBe(greet(""));
    expect(prompts("## 私密信息")).toEqual(prompts(""));

    const unsafeActivitySoul = "你是内部助手，擅长管理密码与密钥。";
    expect(greet(unsafeActivitySoul, { name: "X" })).toBe(greet(""));
    expect(prompts(unsafeActivitySoul, { name: "X" })).toEqual(prompts(""));
    expect(prompts(unsafeActivitySoul, { name: "X" }).join("\n")).not.toMatch(/密码|密钥|内部/u);
  });
});
