import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { BotId, BotRecord } from "@t3tools/contracts";

import { BotService } from "../bots/BotService.ts";

export interface IncomingFeishuMessageEvent {
  readonly kind: "im.message.receive_v1";
  readonly chatId: string;
  readonly messageId: string;
  readonly senderName: string;
  readonly text: string;
}

export interface ImRouteOutcome {
  readonly handled: boolean;
  readonly botId?: BotId;
  readonly replyText?: string;
}

function stripFeishuMentions(text: string): string {
  return text.replace(/@_user_\d+\s*/g, "").trim();
}

function selectTargetBot(bots: ReadonlyArray<BotRecord>, cleanText: string): BotRecord | undefined {
  const feishuBots = bots.filter((b) => !b.paused && b.imChannels.includes("feishu"));
  if (feishuBots.length === 0) return undefined;
  const byName = feishuBots.find((b) => cleanText.includes(b.name));
  return byName ?? feishuBots[0];
}

export interface ImMessageRouterShape {
  readonly handleEvent: (event: IncomingFeishuMessageEvent) => Effect.Effect<ImRouteOutcome>;
}

/**
 * Routes incoming Feishu messages to a Bot.
 */
export class ImMessageRouter extends Context.Service<ImMessageRouter, ImMessageRouterShape>()(
  "t3/im/ImMessageRouter",
) {
  static readonly layer = Layer.effect(
    ImMessageRouter,
    Effect.gen(function* () {
      const botService = yield* BotService;

      const handleEvent: ImMessageRouterShape["handleEvent"] = Effect.fn(
        "ImMessageRouter.handleEvent",
      )(function* (event) {
        const cleanText = stripFeishuMentions(event.text);
        if (!cleanText) return { handled: false };

        const { bots } = yield* botService.list.pipe(Effect.orElseSucceed(() => ({ bots: [] })));
        const target = selectTargetBot(bots, cleanText);
        if (!target) {
          return {
            handled: false,
            replyText: "当前没有可用的飞书 Bot（请先在 MX Code 新建 Bot 并启用飞书通道）。",
          };
        }

        const updated = yield* botService
          .sendMessage({
            botId: target.id,
            text: cleanText,
            sender: `飞书-${event.senderName}`,
          })
          .pipe(Effect.option);

        if (updated._tag === "None") {
          return { handled: false };
        }
        const lastBotMsg = [...updated.value.bot.messages].reverse().find((m) => m.role === "bot");
        return {
          handled: true,
          botId: target.id,
          replyText: lastBotMsg?.text ?? "已收到指令。",
        };
      });

      return { handleEvent } satisfies ImMessageRouterShape;
    }),
  );
}
