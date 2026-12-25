import type {
  BotDispatchRequest,
  BotRecord,
  BotSetPausedInput,
  EnvironmentId,
} from "@t3tools/contracts";
import { T, Var } from "gt-react";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";

export interface BotRunningWorkSummary {
  readonly runningDirectCount: number;
  readonly runningDispatchCount: number;
  readonly queuedCount: number;
  readonly hasRunningWork: boolean;
}

export function summarizeBotRunningWork(
  bot: BotRecord,
  dispatches: ReadonlyArray<BotDispatchRequest>,
): BotRunningWorkSummary {
  const sessionList = bot.sessions && bot.sessions.length > 0 ? bot.sessions : null;
  const runningDirectCount = sessionList
    ? sessionList.filter((session) =>
        session.messages.some((message) => message.status === "running"),
      ).length
    : bot.messages.some((message) => message.status === "running")
      ? 1
      : 0;
  const runningDispatchCount = dispatches.filter(
    (entry) => entry.botId === bot.id && entry.status === "running",
  ).length;
  const queuedDirectCount = sessionList
    ? sessionList.reduce(
        (sum, session) =>
          sum + (session.queuedMessages ?? []).filter((item) => item.held !== true).length,
        0,
      )
    : 0;
  const queuedDispatchCount = dispatches.filter(
    (entry) => entry.botId === bot.id && entry.status === "queued" && entry.held !== true,
  ).length;
  return {
    runningDirectCount,
    runningDispatchCount,
    queuedCount: queuedDirectCount + queuedDispatchCount,
    hasRunningWork: runningDirectCount > 0 || runningDispatchCount > 0,
  };
}

export interface PendingPauseTarget {
  readonly bot: BotRecord;
  readonly summary: BotRunningWorkSummary;
}

export function PauseBotConfirmDialog({
  target,
  busy,
  onClose,
  onConfirm,
}: {
  readonly target: PendingPauseTarget | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (abortRunning: boolean) => Promise<void>;
}) {
  return (
    <AlertDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !busy) {
          onClose();
        }
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {target ? (
              <T>
                暂停 <Var>{target.bot.name}</Var>
              </T>
            ) : null}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {target ? (
              <span className="space-y-1.5 block">
                <span className="block">
                  {target.summary.queuedCount > 0 ? (
                    <T>
                      当前仍有{" "}
                      <Var>
                        {target.summary.runningDirectCount + target.summary.runningDispatchCount}
                      </Var>{" "}
                      项正在执行中的任务（另有 <Var>{target.summary.queuedCount}</Var>{" "}
                      项排队任务将自动暂挂）。
                    </T>
                  ) : (
                    <T>
                      当前仍有{" "}
                      <Var>
                        {target.summary.runningDirectCount + target.summary.runningDispatchCount}
                      </Var>{" "}
                      项正在执行中的任务。
                    </T>
                  )}
                </span>
                <span className="block">
                  <T>请选择如何处理正在运行的任务：</T>
                </span>
              </span>
            ) : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            <T>取消</T>
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => void onConfirm(false)}>
            <T>仅暂停（等当前任务跑完）</T>
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void onConfirm(true)}>
            <T>暂停并中止当前任务</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

export function usePauseBotAction({
  environmentId,
  dispatches,
  setPaused,
}: {
  readonly environmentId: EnvironmentId | null | undefined;
  readonly dispatches: ReadonlyArray<BotDispatchRequest>;
  readonly setPaused: (input: {
    readonly environmentId: EnvironmentId;
    readonly input: BotSetPausedInput;
  }) => Promise<unknown>;
}) {
  const [pendingTarget, setPendingTarget] = useState<PendingPauseTarget | null>(null);
  const [busy, setBusy] = useState(false);

  const requestTogglePaused = async (bot: BotRecord, paused: boolean) => {
    if (!environmentId) return;
    if (!paused) {
      await setPaused({
        environmentId,
        input: { id: bot.id, paused: false },
      });
      return;
    }
    const summary = summarizeBotRunningWork(bot, dispatches);
    if (!summary.hasRunningWork) {
      await setPaused({
        environmentId,
        input: { id: bot.id, paused: true },
      });
      return;
    }
    setPendingTarget({ bot, summary });
  };

  const handleConfirm = async (abortRunning: boolean) => {
    if (!pendingTarget || !environmentId || busy) return;
    setBusy(true);
    try {
      await setPaused({
        environmentId,
        input: {
          id: pendingTarget.bot.id,
          paused: true,
          abortRunning,
        },
      });
      setPendingTarget(null);
    } finally {
      setBusy(false);
    }
  };

  return {
    requestTogglePaused,
    pendingTarget,
    busy,
    closeDialog: () => {
      if (!busy) setPendingTarget(null);
    },
    confirmPause: handleConfirm,
  };
}
