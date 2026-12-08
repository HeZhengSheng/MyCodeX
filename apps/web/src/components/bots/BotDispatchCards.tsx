import { useAtomValue } from "@effect/atom-react";
import type { BotApprovalRequest, BotDispatchRequest, EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { BotIcon } from "lucide-react";
import { useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useBotDirectory } from "./botMentions";

export function BotDispatchCards(props: {
  readonly environmentId: EnvironmentId;
  readonly sourceKind: BotDispatchRequest["source"]["kind"];
  readonly messageId: string;
  readonly sourceId: string;
}) {
  const { bots, dispatches } = useBotDirectory(props.environmentId);
  const cards = (dispatches ?? []).filter(
    (entry) =>
      entry.source.kind === props.sourceKind &&
      entry.source.messageId === props.messageId &&
      (entry.source.kind === "bot" ? entry.source.botId : entry.source.threadId) === props.sourceId,
  );
  if (cards.length === 0) return null;
  return (
    <div className="w-full max-w-2xl space-y-2">
      {cards.map((card) => {
        const target = bots.find((bot) => bot.id === card.botId);
        return (
          <BotDispatchCard
            key={card.id}
            card={card}
            approvals={
              target?.approvals.filter((approval) => approval.dispatchId === card.id) ?? []
            }
            environmentId={props.environmentId}
            targetExists={target !== undefined}
          />
        );
      })}
    </div>
  );
}

function BotDispatchCard({
  card,
  approvals,
  environmentId,
  targetExists,
}: {
  readonly card: BotDispatchRequest;
  readonly approvals: ReadonlyArray<BotApprovalRequest>;
  readonly environmentId: EnvironmentId;
  readonly targetExists: boolean;
}) {
  const gt = useGT();
  const dispatchAction = useAtomCommand(serverEnvironment.actOnBotDispatch);
  const decide = useAtomCommand(serverEnvironment.decideBotApproval);
  const canAct = useAtomValue(serverEnvironment.actOnBotDispatch.permissionAtom(environmentId));
  const canApprove = useAtomValue(
    serverEnvironment.decideBotApproval.permissionAtom(environmentId),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const awaitingApproval =
    card.status === "running" && approvals.some((item) => item.status === "pending");
  const label = {
    running: awaitingApproval ? gt("待审批") : gt("正在回复"),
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
  const approvalAction = async (
    approval: BotApprovalRequest,
    decision: "approved" | "rejected",
  ) => {
    setError(null);
    setBusy(true);
    const result = await decide({
      environmentId,
      input: { botId: card.botId, approvalId: approval.id, decision },
    });
    if (result._tag === "Failure") setError(gt("审批未能保存，请刷新状态后重试。"));
    setBusy(false);
  };

  return (
    <section className="rounded-lg border bg-card px-3 py-2 text-sm">
      <div className="flex items-center gap-2">
        <BotIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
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
        <span className="shrink-0 text-xs text-muted-foreground" role="status">
          {label}
        </span>
        {targetExists && (
          <Link
            to="/bots/$botId"
            params={{ botId: card.botId }}
            search={{ environmentId }}
            className="shrink-0 text-xs underline"
          >
            <T>打开 Bot</T>
          </Link>
        )}
      </div>
      {card.summary && (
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
      {approvals.map((approval) => (
        <div key={approval.id} className="mt-2 space-y-2 rounded-md border p-2">
          <p className="font-medium">{approval.title}</p>
          <p className="text-xs text-muted-foreground">{approval.summary}</p>
          <pre className="max-h-36 overflow-auto whitespace-pre-wrap text-xs">
            {approval.argumentsPreview}
          </pre>
          {approval.status === "pending" && card.status === "running" ? (
            <div className="flex gap-2">
              <Button
                size="xs"
                disabled={busy || !canApprove}
                onClick={() => void approvalAction(approval, "approved")}
              >
                <T>批准</T>
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={busy || !canApprove}
                onClick={() => void approvalAction(approval, "rejected")}
              >
                <T>拒绝</T>
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {approval.status === "approved" ? (
                <T>已批准</T>
              ) : approval.status === "rejected" ? (
                <T>已拒绝</T>
              ) : (
                <T>已失效</T>
              )}
            </p>
          )}
        </div>
      ))}
      {card.result && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs">
            <T>查看结果</T>
          </summary>
          <ChatMarkdown text={card.result} cwd={undefined} environmentId={environmentId} />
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
