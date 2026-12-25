import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { buildStatusPhrasesPrompt, parseGeneratedStatusPhrases } from "./BotStatusPhrases.ts";

it("builds a minimal prompt with persona fields and no private workspace data", () => {
  const prompt = buildStatusPhrasesPrompt({
    name: "Ethan",
    roleTitle: "开发工程师",
    soul: "礼貌克制、先做功课再动手",
    evolvedSoul: "改前先写复现用例",
  });
  assert.include(prompt, "Ethan");
  assert.include(prompt, "开发工程师");
  assert.include(prompt, "starting, reading, editing, running_command, thinking, writing");
});

it.effect("parses and normalizes generated JSON including markdown fences", () =>
  Effect.gen(function* () {
    const parsed = yield* parseGeneratedStatusPhrases(
      [
        "```json",
        JSON.stringify({
          starting: ["先看上下文…", "接单摸底…", "先看上下文…"],
          reading: ["翻代码定位", "核对链路"],
          editing: ["改逻辑补边界"],
          running_command: ["跑测试验手感"],
          thinking: ["一二三四五六七八九十十一十二十三十四十五"],
          writing: ["汇总改动结论…"],
        }),
        "```",
      ].join("\n"),
    );
    assert.deepStrictEqual(parsed, {
      starting: ["先看上下文…", "接单摸底…"],
      reading: ["翻代码定位", "核对链路"],
      editing: ["改逻辑补边界"],
      running_command: ["跑测试验手感"],
      thinking: ["一二三四五六七八九十十一十二"],
      writing: ["汇总改动结论…"],
    });
  }),
);
