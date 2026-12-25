import { useAtomValue } from "@effect/atom-react";
import type {
  BotDispatchRequest,
  BotRecord,
  BotSessionId,
  EnvironmentId,
} from "@t3tools/contracts";
import { deriveItemWorkStatus, formatBotWorkStatusText } from "@t3tools/shared/botWorkStatus";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronRightIcon,
  MessageSquareIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useBotDirectory } from "./botMentions";
import { BotAvatar } from "./BotAvatar";
import { BotDispatchWorkLog } from "./BotDispatchWorkLog";
import { resolveBotAccentColor } from "./botTheme";
import { useBotThinkingTick } from "./useBotThinkingTick";

export function BotDispatchCards(props: {
  readonly environmentId: EnvironmentId;
  readonly sourceKind: BotDispatchRequest["source"]["kind"];
  readonly messageId: string;
  readonly sourceId: string;
  readonly sessionId?: BotSessionId | undefined;
}) {
  const { bots, dispatches } = useBotDirectory(props.environmentId);
  const cards = (dispatches ?? []).filter(
    (entry) =>
      entry.source.kind === props.sourceKind &&
      entry.source.messageId === props.messageId &&
      (entry.source.kind === "bot"
        ? entry.source.botId === props.sourceId &&
          (props.sessionId === undefined ||
            entry.source.sessionId === undefined ||
            entry.source.sessionId === props.sessionId)
        : entry.source.threadId === props.sourceId),
  );
  if (cards.length === 0) return null;
  const hasDirectMention = cards.some((card) => card.origin === "mention");
  return (
    <div className={hasDirectMention ? "w-full space-y-2" : "w-full max-w-2xl space-y-2"}>
      {cards.map((card) => {
        const target = bots.find((bot) => bot.id === card.botId);
        return (
          <BotDispatchCard
            key={card.id}
            card={card}
            environmentId={props.environmentId}
            target={target}
          />
        );
      })}
    </div>
  );
}

type Translator = ReturnType<typeof useGT>;

function formatDispatchFailureLabel(
  gt: Translator,
  failureReason?: BotDispatchRequest["failureReason"],
) {
  switch (failureReason) {
    case "server_restart":
      return gt("服务在执行期间重启");
    case "idle_timeout":
      return gt("长时间无响应");
    case "max_duration":
      return gt("已达单轮最长执行时限");
    default:
      return gt("执行失败");
  }
}

function formatDispatchAttemptStatus(
  gt: Translator,
  attempt: NonNullable<BotDispatchRequest["previousAttempts"]>[number],
) {
  return attempt.status === "cancelled"
    ? gt("已取消")
    : formatDispatchFailureLabel(gt, attempt.failureReason);
}

function PreviousAttemptsHistory({
  attempts,
  cwd,
  environmentId,
}: {
  readonly attempts: ReadonlyArray<NonNullable<BotDispatchRequest["previousAttempts"]>[number]>;
  readonly cwd?: string | undefined;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  if (attempts.length === 0) return null;
  return (
    <details className="mt-2 rounded-xl border border-border/60 bg-background/60 px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
        <T>
          历史执行记录（<Var>{attempts.length}</Var> 次）
        </T>
      </summary>
      <div className="mt-2 space-y-2">
        {attempts.map((attempt, index) => (
          <div
            key={`${attempt.settledAt}:${attempt.startedAt ?? ""}:${attempt.status}:${attempt.result?.slice(0, 24) ?? ""}`}
            className="rounded-lg border border-border/50 bg-background px-2.5 py-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground">
              <span className="font-medium text-foreground">
                #{index + 1} · {formatDispatchAttemptStatus(gt, attempt)}
              </span>
              <span>{attempt.settledAt}</span>
            </div>
            {attempt.result ? (
              <div className="mt-1.5 text-xs">
                <ChatMarkdown text={attempt.result} cwd={cwd} environmentId={environmentId} />
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </details>
  );
}

export function BotDispatchCard({
  card,
  environmentId,
  target,
  showConversation = false,
}: {
  readonly card: BotDispatchRequest;
  readonly environmentId: EnvironmentId;
  readonly target: BotRecord | undefined;
  readonly showConversation?: boolean;
}) {
  const gt = useGT();
  const dispatchAction = useAtomCommand(serverEnvironment.actOnBotDispatch);
  const canAct = useAtomValue(serverEnvironment.actOnBotDispatch.permissionAtom(environmentId));
  const isDirectMention = card.origin === "mention";
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(
    isDirectMention || showConversation || card.status === "failed",
  );
  const [closedExpanded, setClosedExpanded] = useState(false);

  const liveReplyText =
    card.status === "running"
      ? (card.streamingText ??
        (card.replyMessageId
          ? target?.messages.find((msg) => msg.id === card.replyMessageId)?.text
          : undefined))
      : undefined;
  const displayResult = card.result ?? (liveReplyText?.trim() ? liveReplyText : undefined);
  const liveWorkStatus =
    card.status === "running"
      ? deriveItemWorkStatus({
          status: card.status,
          startupPhase: card.startupPhase,
          turnItems: card.turnItems,
          streamingText: liveReplyText,
          startedAt: card.startedAt,
          updatedAt: card.updatedAt,
          createdAt: card.createdAt,
        })
      : null;
  const thinkingTick = useBotThinkingTick(liveWorkStatus?.phase === "thinking");
  const runningLabel = liveWorkStatus
    ? formatBotWorkStatusText({
        bot: target ?? { name: card.botName },
        workStatus: liveWorkStatus,
        rotationIndex: thinkingTick,
      })
    : gt("正在回复");
  const queuedLabel = card.held
    ? card.heldReason === "bot_paused"
      ? gt("排队中（Bot 已暂停）")
      : gt("排队中（待继续）")
    : (card.queueAheadCount ?? 0) > 0
      ? gt("排队中（前方还有 {count} 项）", { count: card.queueAheadCount! })
      : gt("排队中");
  const label = {
    queued: queuedLabel,
    running: runningLabel,
    paused: gt("已暂停"),
    needs_confirmation: gt("已达协作层数上限"),
    completed: gt("已回复"),
    failed: formatDispatchFailureLabel(gt, card.failureReason),
    cancelled: gt("已取消"),
  }[card.status];
  const awaitingAction = card.status === "paused" || card.status === "needs_confirmation";
  const isClosedCompact =
    !isDirectMention &&
    !showConversation &&
    (card.status === "completed" || card.status === "cancelled");
  const targetAccent = resolveBotAccentColor(target?.avatarColor);
  const canRetry = card.status === "failed" || card.status === "cancelled";
  const canResumeHeldQueue =
    card.status === "queued" && card.held === true && card.heldReason !== "bot_paused";

  const action = async (choice: "resume" | "confirm" | "cancel" | "retry") => {
    setError(null);
    setBusy(true);
    const result = await dispatchAction({ environmentId, input: { id: card.id, action: choice } });
    if (choice !== "cancel") {
      if (result._tag === "Failure") {
        setError(gt("操作失败，请刷新状态后重试。"));
      } else if (!result.value.accepted) {
        setError(gt("当前状态暂不可执行该操作，请刷新后重试。"));
      }
    }
    setBusy(false);
  };

  if (isClosedCompact) {
    return (
      <details
        open={closedExpanded}
        onToggle={(event) => setClosedExpanded(event.currentTarget.open)}
        className="group/closed space-y-1"
      >
        <summary className="inline-flex max-w-full cursor-pointer list-none items-center gap-2 rounded-full bg-bot-surface px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&::-webkit-details-marker]:hidden">
          {card.status === "completed" ? (
            <CheckIcon className="size-3.5 shrink-0 text-success" />
          ) : (
            <XIcon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate">
            {card.status === "completed" ? (
              <T>
                已完成协同 ·{" "}
                <strong className="font-medium text-foreground">@{card.botName}</strong>
              </T>
            ) : (
              <T>
                已取消协同 ·{" "}
                <strong className="font-medium text-foreground">@{card.botName}</strong>
              </T>
            )}
          </span>
          {card.summary ? (
            <span className="flex min-w-0 items-center gap-1 text-muted-foreground/80">
              <span aria-hidden="true">·</span>
              <span className="truncate">{card.summary}</span>
            </span>
          ) : null}
          {canAct && card.status === "cancelled" ? (
            <button
              type="button"
              disabled={busy || Boolean(target?.paused)}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                void action("retry");
              }}
              className="shrink-0 cursor-pointer rounded-full bg-background/80 px-2 py-0.5 text-2xs font-medium text-foreground transition-colors hover:bg-background disabled:cursor-not-allowed disabled:opacity-45"
            >
              <T>重新执行</T>
            </button>
          ) : null}
          <ChevronRightIcon
            className={cn("size-3.5 shrink-0 transition-transform", closedExpanded && "rotate-90")}
          />
        </summary>

        <section className="bot-bubble-in rounded-3xl rounded-tl-md bg-bot-surface px-4 py-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <BotAvatar {...target} size="xs" />
              <span className="truncate font-medium text-foreground">@{card.botName}</span>
              <span className="text-xs text-muted-foreground" role="status">
                {label}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {canAct && card.status === "cancelled" ? (
                <button
                  type="button"
                  disabled={busy || Boolean(target?.paused)}
                  onClick={() => void action("retry")}
                  className="cursor-pointer rounded-full bg-foreground px-2.5 py-0.5 text-2xs font-medium text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <T>重新执行</T>
                </button>
              ) : null}
              {target ? (
                <Link
                  to="/bots/$botId"
                  params={{ botId: card.botId }}
                  search={{ environmentId }}
                  className="shrink-0 text-xs text-muted-foreground underline hover:text-foreground"
                >
                  <T>打开 Bot</T>
                </Link>
              ) : null}
            </div>
          </div>
          {displayResult ? (
            <div className="mt-2 rounded-xl bg-background px-3 py-2">
              <ChatMarkdown
                text={displayResult}
                cwd={target?.workspaceDir}
                environmentId={environmentId}
              />
            </div>
          ) : null}
          {card.previousAttempts && card.previousAttempts.length > 0 ? (
            <PreviousAttemptsHistory
              attempts={card.previousAttempts}
              cwd={target?.workspaceDir}
              environmentId={environmentId}
            />
          ) : null}
          {error ? (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </section>
      </details>
    );
  }

  return (
    <section
      className={cn(
        "bot-bubble-in rounded-3xl bg-bot-surface px-4 py-3.5 text-sm transition-colors",
        awaitingAction && !isDirectMention && !showConversation && "max-w-md",
      )}
    >
      <div className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5 gap-y-2">
        <span
          aria-hidden
          style={!awaitingAction ? { color: targetAccent } : undefined}
          className={cn("mt-0.5 grid size-5 place-items-center", awaitingAction && "text-warning")}
        >
          {awaitingAction ? (
            <AlertTriangleIcon className="size-4" />
          ) : (
            <MessageSquareIcon className="size-4" />
          )}
        </span>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <BotAvatar {...target} size="xs" />
            <span className="min-w-0 flex-1 truncate font-semibold text-foreground">
              {card.mode === "ask" ? (
                <T>
                  已询问 <Var>{card.botName}</Var>
                </T>
              ) : (
                <T>
                  已转交 <Var>{card.botName}</Var>
                </T>
              )}
            </span>
            <span
              className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-2xs font-medium",
                card.status === "needs_confirmation"
                  ? "bg-warning/15 text-warning"
                  : card.status === "running"
                    ? "bg-info/15 text-info"
                    : card.status === "queued"
                      ? card.held
                        ? "bg-warning/15 text-warning"
                        : "bg-info/15 text-info"
                      : card.status === "completed"
                        ? "bg-success/15 text-success"
                        : card.status === "failed"
                          ? "bg-destructive/15 text-destructive"
                          : "bg-muted text-muted-foreground",
              )}
              role="status"
            >
              {label}
            </span>
            {(card.status === "running" || card.status === "queued") && canAct && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void action("cancel")}
                className="shrink-0 cursor-pointer rounded-full px-2 py-0.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground disabled:opacity-45"
              >
                <T>取消</T>
              </button>
            )}
            {canResumeHeldQueue && canAct && (
              <button
                type="button"
                disabled={busy || Boolean(target?.paused)}
                onClick={() => void action("resume")}
                className="shrink-0 cursor-pointer rounded-full bg-foreground px-2.5 py-0.5 text-2xs font-medium text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <T>继续执行</T>
              </button>
            )}
            {canRetry && canAct && (
              <button
                type="button"
                disabled={busy || Boolean(target?.paused)}
                onClick={() => void action("retry")}
                className="shrink-0 cursor-pointer rounded-full bg-foreground px-2.5 py-0.5 text-2xs font-medium text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <T>重新执行</T>
              </button>
            )}
            {target && !showConversation && (
              <Link
                to="/bots/$botId"
                params={{ botId: card.botId }}
                search={{ environmentId }}
                className="shrink-0 text-xs text-muted-foreground underline hover:text-foreground"
              >
                <T>打开 Bot</T>
              </Link>
            )}
          </div>

          {!showConversation && !isDirectMention && card.summary && (
            <Tooltip>
              <TooltipTrigger
                tabIndex={-1}
                render={<p className="mt-1.5 truncate text-xs text-muted-foreground" />}
              >
                {card.summary}
              </TooltipTrigger>
              <TooltipPopup>{card.summary}</TooltipPopup>
            </Tooltip>
          )}

          {awaitingAction && (card.request ?? card.summary) ? (
            <div className="mt-2 rounded-xl bg-background px-3 py-2 text-xs leading-relaxed text-foreground/90">
              {card.request ?? card.summary}
            </div>
          ) : null}

          {awaitingAction && canAct && (
            <div className="mt-2.5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void action("cancel")}
                className="h-7.5 cursor-pointer rounded-full px-3.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground disabled:opacity-45"
              >
                <T>取消</T>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void action(card.status === "paused" ? "resume" : "confirm")}
                className="h-7.5 cursor-pointer rounded-full bg-foreground px-3.5 text-xs font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-45"
              >
                {card.status === "paused" ? <T>恢复并执行</T> : <T>确认继续</T>}
              </button>
            </div>
          )}

          <div className="mt-1.5">
            <BotDispatchWorkLog
              card={card}
              environmentId={environmentId}
              cwd={target?.workspaceDir}
            />
          </div>

          {displayResult && (
            <details
              className="mt-2"
              open={expanded}
              onToggle={(event) => setExpanded(event.currentTarget.open)}
            >
              <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                <T>查看结果</T>
              </summary>
              <div className="mt-2">
                <ChatMarkdown
                  text={displayResult}
                  cwd={target?.workspaceDir}
                  environmentId={environmentId}
                />
              </div>
            </details>
          )}

          {card.previousAttempts && card.previousAttempts.length > 0 ? (
            <PreviousAttemptsHistory
              attempts={card.previousAttempts}
              cwd={target?.workspaceDir}
              environmentId={environmentId}
            />
          ) : null}

          {error && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
