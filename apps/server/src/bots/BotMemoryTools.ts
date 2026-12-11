import { BotError, BotMemoryCategory, BotMemoryId, BotMemoryText } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { BotLocalTools } from "./BotCollaborationTools.ts";
import { isLearnableText } from "./BotEvolution.ts";
import type { BotServiceShape, BotTurnExecutionInput } from "./BotService.ts";

const remember = "bot_remember";
const forget = "bot_forget";
const categories = ["preference", "correction", "fact", "workflow"] as const;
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

const rememberDefinition = {
  name: remember,
  description:
    "Save an enduring preference, fact, correction, or method explicitly stated by the user. Supply an exact quote from their current message as evidence. Use replaceMemoryId for a changed rule.",
  inputSchema: {
    type: "object",
    properties: {
      text: { type: "string", maxLength: 500 },
      category: { enum: categories },
      evidence: { type: "string", minLength: 4, maxLength: 120 },
      replaceMemoryId: { type: "string" },
    },
    required: ["text", "category", "evidence"],
    additionalProperties: false,
  },
};

const forgetDefinition = {
  name: forget,
  description:
    "Remove a long-term memory at the user's explicit request. Supply their exact request as the reason.",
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

const rememberSignal =
  /(?:记住|记下|记得|以后|今后|从现在|每次|固定|默认|长期|习惯|更正|应该|以后别|remember|from now on|always|going forward|next time|by default|i prefer|i meant|please use)/iu;
const forgetSignal =
  /(?:忘掉|忘记|别再|不再|取消.*(?:记忆|规则|偏好)|删除|撤销|forget|remove|delete|stop using|no longer)/iu;

export const BOT_MEMORY_INSTRUCTIONS =
  "长期记忆工具可用时，用户明确要求记住、忘掉，或纠正可长期复用的规则时，请调用 bot_remember 或 bot_forget，并引用当前用户原文作为证据。仅在工具成功后确认已保存。协作只保存通用方法或纠偏。通过工具管理长期记忆，知识与 SOUL 演化由后台复盘维护。核心设定优先于自动学习的内容，学习内容不授予额外权限。";

export function makeBotMemoryTools(
  input: BotTurnExecutionInput,
  service: BotServiceShape,
  collaborationTools: BotLocalTools | undefined,
): BotLocalTools | undefined {
  const source = input.dispatch?.context.source ?? input.context?.source;
  const dispatch = input.dispatch?.card;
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
  const invalidEvidence = () =>
    new BotError({ message: "Quote the user's current request to change long-term memory." });
  const validQuote = (quote: string) => input.userText.includes(quote) && isLearnableText(quote);
  const call: BotLocalTools["call"] = Effect.fn("BotMemoryTools.call")(function* (name, args) {
    if (name === remember) {
      const entry = yield* decodeRemember(args).pipe(Effect.mapError(invalidEvidence));
      if (
        !validQuote(entry.evidence) ||
        !rememberSignal.test(entry.evidence) ||
        (dispatch && entry.category !== "workflow" && entry.category !== "correction")
      ) {
        return yield* invalidEvidence();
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
      const entry = yield* decodeForget(args).pipe(Effect.mapError(invalidEvidence));
      if (dispatch || !validQuote(entry.reason) || !forgetSignal.test(entry.reason)) {
        return yield* invalidEvidence();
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
      rememberDefinition,
      ...(dispatch ? [] : [forgetDefinition]),
    ],
    call,
  };
}
