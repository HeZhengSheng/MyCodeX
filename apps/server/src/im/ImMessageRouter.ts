import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { type BotApprovalRequest, BotApprovalId, BotId, type BotRecord } from "@t3tools/contracts";

import { BotService } from "../bots/BotService.ts";

export interface IncomingFeishuMessageEvent {
  readonly kind: "im.message.receive_v1";
  readonly chatId: string;
  readonly messageId: string;
  readonly senderName: string;
  readonly text: string;
}

export interface IncomingFeishuCardActionEvent {
  readonly kind: "card.action.trigger";
  readonly operatorName: string;
  readonly actionValue: string;
}

export type IncomingImEvent = IncomingFeishuMessageEvent | IncomingFeishuCardActionEvent;

export interface ImRouteOutcome {
  readonly handled: boolean;
  readonly botId?: BotId;
  readonly replyText?: string;
  readonly pendingApproval?: BotApprovalRequest;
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
  readonly handleEvent: (event: IncomingImEvent) => Effect.Effect<ImRouteOutcome>;
}

/**
 * Routes incoming Feishu/WeCom messages and interactive card actions to the owning Bot.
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
        if (event.kind === "card.action.trigger") {
          const parts = event.actionValue.split(":");
          if (
            parts.length === 3 &&
            (parts[0] === "approval_approve" || parts[0] === "approval_reject")
          ) {
            const decision = parts[0] === "approval_approve" ? "approved" : "rejected";
            const botId = BotId.make(parts[1]!);
            const approvalId = BotApprovalId.make(parts[2]!);
            const res = yield* botService
              .decideApproval({ botId, approvalId, decision })
              .pipe(Effect.option);
            if (res._tag === "Some") {
              return {
                handled: true,
                botId,
                replyText:
                  decision === "approved"
                    ? `✓ 已由 ${event.operatorName} 确认批准执行。`
                    : `✕ 已由 ${event.operatorName} 拒绝该操作。`,
              };
            }
            return {
              handled: false,
              replyText: "该审批卡片已处理或已失效，请勿重复操作。",
            };
          }
          return { handled: false };
        }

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

        const prevPendingIds = new Set(
          target.approvals.filter((a) => a.status === "pending").map((a) => a.id),
        );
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
        const newPending = updated.value.bot.approvals.find(
          (a) => a.status === "pending" && !prevPendingIds.has(a.id),
        );
        return {
          handled: true,
          botId: target.id,
          replyText: lastBotMsg?.text ?? "已收到指令。",
          ...(newPending ? { pendingApproval: newPending } : {}),
        };
      });

      return { handleEvent } satisfies ImMessageRouterShape;
    }),
  );
}
