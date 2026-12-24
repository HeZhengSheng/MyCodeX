import { expect, it } from "vite-plus/test";
import { resolveBotGreeting } from "./botTemplates";

const greet = (soul: string) => resolveBotGreeting({ name: "Alam", roleTitle: "", soul });

it("greets by current role without showing the SOUL document", () => {
  const soul =
    "# SOUL.md — Alam（产品经理）\n你负责产品规划（原数据治理已移交）。" + "代码审查".repeat(500);
  expect(greet(soul)).toBe("你好，今天想一起梳理哪个产品需求？");
  expect(greet("你是数仓开发专家。")).toContain("指标");
  expect(greet("你是翻译。")).toContain("翻译");
  expect(greet("你是旅行助手，擅长规划周末行程。")).toBe("你好，今天需要我帮你规划周末行程吗？");
  expect(greet("## 私密信息")).toBe(greet(""));
});
