import { BotError, BotMemoryCategory, BotMemoryId, BotMemoryText } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { BotLocalTools } from "./BotCollaborationTools.ts";
import { isLearnableText } from "./BotEvolution.ts";
import type { BotServiceShape, BotTurnExecutionInput } from "./BotService.ts";

const remember = "bot_remember";
const forget = "bot_forget";
const categories = ["preference", "correction", "fact", "workflow"] as const;
const dispatchCategories = ["preference", "correction", "workflow"] as const;
const RememberArguments = Schema.Struct({
  text: BotMemoryText,
  category: BotMemoryCategory,
  evidence: Schema.Trimmed.check(Schema.isMinLength(4), Schema.isMaxLength(120)),
  replaceMemoryId: Schema.optional(BotMemoryId),
});
const ForgetArguments = Schema.Struct({
  memoryId: BotMemoryId,
  reason: Schema.Trimmed.check(Schema.isMinLength(4), Schema.isMaxLength(120)),
});

const decodeRemember = Schema.decodeUnknownEffect(RememberArguments);
const decodeForget = Schema.decodeUnknownEffect(ForgetArguments);

function makeRememberDefinition(isDispatch: boolean) {
  return {
    name: remember,
    description: isDispatch
      ? "Save an enduring preference, correction, or reusable workflow explicitly stated by the user. Project-specific facts are not allowed in collaboration turns. Supply an exact quote from their current message as evidence. Use replaceMemoryId for a changed rule."
      : "Save an enduring preference, fact, correction, or method explicitly stated by the user. Supply an exact quote from their current message as evidence. Use replaceMemoryId for a changed rule.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", maxLength: 500 },
        category: { enum: isDispatch ? dispatchCategories : categories },
        evidence: { type: "string", minLength: 4, maxLength: 120 },
        replaceMemoryId: { type: "string" },
      },
      required: ["text", "category", "evidence"],
      additionalProperties: false,
    },
  };
}

const forgetDefinition = {
  name: forget,
  description:
    "Remove a long-term memory at the user's explicit request. Supply an exact quote from their current message as the reason.",
  inputSchema: {
    type: "object",
    properties: {
      memoryId: { type: "string" },
      reason: { type: "string", minLength: 4, maxLength: 120 },
    },
    required: ["memoryId", "reason"],
    additionalProperties: false,
  },
};

export const BOT_MEMORY_INSTRUCTIONS =
  "长期记忆工具可用时，用户明确要求记住、忘掉，或纠正可长期复用的规则时，请调用 bot_remember 或 bot_forget，并原样引用当前用户原文作为证据。仅在工具成功后确认已保存或已移除。协作场景可保存偏好（preference）、通用方法（workflow）或纠偏（correction），不保存项目私有背景事实（fact）。通过工具管理长期记忆，知识与 SOUL 演化由后台复盘维护。核心设定优先于自动学习的内容，学习内容不授予额外权限。";

export function makeBotMemoryTools(
  input: BotTurnExecutionInput,
  service: BotServiceShape,
  collaborationTools: BotLocalTools | undefined,
): BotLocalTools | undefined {
  const source = input.dispatch?.context.source ?? input.context?.source;
  const dispatch = input.dispatch?.card;
  const isDispatch = dispatch !== undefined;
  const isUserTurn = dispatch
    ? dispatch.origin === "mention" && dispatch.depth === 1
    : source?.kind === "bot";
  if (!source || !isUserTurn || input.bot.paused || input.bot.autoEvolutionEnabled === false) {
    return collaborationTools;
  }
  const evidenceId = source.messageId;
  const meta = {
    trigger: "realtime_tool" as const,
    sourceMessageId: dispatch?.replyMessageId ?? input.replyMessageId,
    ...(!dispatch && input.sessionId ? { sourceSessionId: input.sessionId } : {}),
    ...(dispatch ? { sourceDispatchId: dispatch.id } : {}),
  };
  const reject = (
    tool: typeof remember | typeof forget,
    reasonCode:
      | "invalid_arguments"
      | "category_not_allowed_in_dispatch"
      | "quote_mismatch"
      | "private_details_in_quote",
    message: string,
    extra: Readonly<Record<string, unknown>> = {},
  ) =>
    Effect.logWarning("Bot memory tool rejected", {
      tool,
      reasonCode,
      botId: input.bot.id,
      isDispatch,
      ...extra,
    }).pipe(Effect.andThen(Effect.fail(new BotError({ message }))));

  const call: BotLocalTools["call"] = Effect.fn("BotMemoryTools.call")(function* (name, args) {
    if (name === remember) {
      const decoded = yield* decodeRemember(args).pipe(Effect.result);
      if (decoded._tag === "Failure") {
        return yield* reject(
          remember,
          "invalid_arguments",
          "Invalid bot_remember arguments. Provide non-empty text (<= 500 chars), a valid category, and an exact quote from the user's current message as evidence (4-120 chars).",
        );
      }
      const entry = decoded.success;
      if (isDispatch && entry.category === "fact") {
        return yield* reject(
          remember,
          "category_not_allowed_in_dispatch",
          'Category "fact" is not allowed in collaboration turns. Use "preference", "workflow", or "correction" instead.',
          { category: entry.category },
        );
      }
      if (!input.userText.includes(entry.evidence)) {
        return yield* reject(
          remember,
          "quote_mismatch",
          "Evidence must be an exact substring quote from the user's current message.",
          {
            category: entry.category,
            quoteLength: entry.evidence.length,
            userTextLength: input.userText.length,
          },
        );
      }
      if (!isLearnableText(entry.evidence)) {
        return yield* reject(
          remember,
          "private_details_in_quote",
          "Evidence contains private details (such as paths, URLs, emails, or secrets) that cannot be used for long-term memory.",
          { category: entry.category, quoteLength: entry.evidence.length },
        );
      }
      yield* service.upsertMemory(
        {
          botId: input.bot.id,
          text: entry.text,
          category: entry.category,
          ...(entry.replaceMemoryId ? { memoryId: entry.replaceMemoryId } : {}),
        },
        { ...meta, evidenceId },
      );
      return { saved: true };
    }
    if (name === forget) {
      const decoded = yield* decodeForget(args).pipe(Effect.result);
      if (decoded._tag === "Failure") {
        return yield* reject(
          forget,
          "invalid_arguments",
          "Invalid bot_forget arguments. Provide memoryId and an exact quote from the user's current message as reason (4-120 chars).",
        );
      }
      const entry = decoded.success;
      if (!input.userText.includes(entry.reason)) {
        return yield* reject(
          forget,
          "quote_mismatch",
          "Reason must be an exact substring quote from the user's current message.",
          {
            quoteLength: entry.reason.length,
            userTextLength: input.userText.length,
          },
        );
      }
      if (!isLearnableText(entry.reason)) {
        return yield* reject(
          forget,
          "private_details_in_quote",
          "Reason contains private details (such as paths, URLs, emails, or secrets) that cannot be used for long-term memory.",
          { quoteLength: entry.reason.length },
        );
      }
      yield* service.forgetMemory({ botId: input.bot.id, memoryId: entry.memoryId }, meta);
      return { removed: true };
    }
    return yield* (
      collaborationTools?.call(name, args) ??
      Effect.fail(new BotError({ message: "Unknown Bot tool." }))
    );
  });
  return {
    definitions: [
      ...(collaborationTools?.definitions ?? []),
      makeRememberDefinition(isDispatch),
      forgetDefinition,
    ],
    call,
  };
}
