import { useAtomValue } from "@effect/atom-react";
import type {
  BotDispatchRequest,
  BotRecord,
  BotSessionId,
  EnvironmentId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useBotDirectory } from "./botMentions";
import { BotAvatar } from "./BotAvatar";
import { BotDispatchWorkLog } from "./BotDispatchWorkLog";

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
  const [expanded, setExpanded] = useState(isDirectMention || showConversation);
  const liveReplyText =
    card.status === "running"
      ? (card.streamingText ??
        (card.replyMessageId
          ? target?.messages.find((msg) => msg.id === card.replyMessageId)?.text
          : undefined))
      : undefined;
  const displayResult = card.result ?? (liveReplyText?.trim() ? liveReplyText : undefined);
  const label = {
    running: gt("正在回复"),
    paused: gt("已暂停"),
    needs_confirmation: gt("已达协作层数上限"),
    completed: gt("已回复"),
    failed: gt("执行失败"),
    cancelled: gt("已取消"),
  }[card.status];
  const awaitingAction = card.status === "paused" || card.status === "needs_confirmation";

  const action = async (choice: "resume" | "confirm" | "cancel") => {
    setError(null);
    setBusy(true);
    const result = await dispatchAction({ environmentId, input: { id: card.id, action: choice } });
    if (result._tag === "Failure") setError(gt("操作失败，请刷新状态后重试。"));
    setBusy(false);
  };
  return (
    <section
      className={
        awaitingAction
          ? "rounded-2xl bg-warning/10 px-3.5 py-2.5 text-sm transition-colors"
          : "rounded-2xl bg-muted/55 px-3.5 py-2.5 text-sm transition-colors"
      }
    >
      <div className="flex items-center gap-2">
        <BotAvatar {...target} size="compact" />
        <span className="min-w-0 flex-1 truncate font-medium">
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
          className={
            card.status === "needs_confirmation"
              ? "shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-2xs font-medium text-warning"
              : card.status === "running"
                ? "shrink-0 rounded-full bg-info/15 px-2 py-0.5 text-2xs font-medium text-info"
                : card.status === "completed"
                  ? "shrink-0 rounded-full bg-success/15 px-2 py-0.5 text-2xs font-medium text-success"
                  : "shrink-0 rounded-full bg-muted px-2 py-0.5 text-2xs text-muted-foreground"
          }
          role="status"
        >
          {label}
        </span>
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
            render={<p className="mt-1 truncate text-xs text-muted-foreground" />}
          >
            {card.summary}
          </TooltipTrigger>
          <TooltipPopup>{card.summary}</TooltipPopup>
        </Tooltip>
      )}
      {awaitingAction && canAct && (
        <div className="mt-2 flex gap-2">
          <Button
            size="xs"
            disabled={busy}
            onClick={() => void action(card.status === "paused" ? "resume" : "confirm")}
          >
            {card.status === "paused" ? <T>恢复并执行</T> : <T>确认继续</T>}
          </Button>
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void action("cancel")}>
            <T>取消</T>
          </Button>
        </div>
      )}
      <BotDispatchWorkLog card={card} environmentId={environmentId} cwd={target?.workspaceDir} />
      {displayResult && (
        <details
          className="mt-2"
          open={expanded}
          onToggle={(event) => setExpanded(event.currentTarget.open)}
        >
          <summary className="cursor-pointer text-xs text-muted-foreground">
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
      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
