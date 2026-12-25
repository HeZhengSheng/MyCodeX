import {
  BotId,
  EnvironmentId,
  IsoDateTime,
  MessageId,
  ProjectId,
  ThreadId,
  type BotDispatchRequest,
  type BotRecord,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { PauseBotConfirmDialog, usePauseBotAction } from "./PauseBotConfirmDialog";

function makeBot(overrides: Partial<BotRecord> = {}): BotRecord {
  const now = IsoDateTime.make("2026-12-25T10:00:00.000Z");
  return {
    id: BotId.make("bot_ethan"),
    name: "Ethan",
    avatarColor: "#0f766e",
    soul: "Engineer",
    primaryModel: "mock",
    paused: false,
    workspaceDir: "/tmp/bot",
    knowledgeFiles: [],
    triggers: [],
    memories: [],
    messages: [
      {
        id: "msg_running_1",
        role: "bot",
        sender: "Ethan",
        text: "working...",
        status: "running",
        createdAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function PauseHarness({
  bot,
  dispatches,
  onSetPaused,
}: {
  readonly bot: BotRecord;
  readonly dispatches: ReadonlyArray<BotDispatchRequest>;
  readonly onSetPaused: (input: unknown) => Promise<unknown>;
}) {
  const envId = EnvironmentId.make("env-pause-test");
  const pauseAction = usePauseBotAction({
    environmentId: envId,
    dispatches,
    setPaused: onSetPaused,
  });

  return (
    <>
      <button type="button" onClick={() => void pauseAction.requestTogglePaused(bot, !bot.paused)}>
        切换暂停
      </button>
      <PauseBotConfirmDialog
        target={pauseAction.pendingTarget}
        busy={pauseAction.busy}
        onClose={pauseAction.closeDialog}
        onConfirm={pauseAction.confirmPause}
      />
    </>
  );
}

describe("PauseBotConfirmDialog", () => {
  it("prompts when pausing a bot with active work and forwards abortRunning choice", async () => {
    const onSetPaused = vi.fn(async () => ({}));
    const now = IsoDateTime.make("2026-12-25T10:00:00.000Z");
    const bot = makeBot();
    const dispatches: BotDispatchRequest[] = [
      {
        id: "disp_queued_1",
        source: {
          kind: "project",
          projectId: ProjectId.make("proj_1"),
          threadId: ThreadId.make("thread_1"),
          messageId: MessageId.make("msg_1"),
        },
        botId: bot.id,
        botName: bot.name,
        mode: "handoff",
        summary: "queued task",
        status: "queued",
        depth: 0,
        callChain: [bot.id],
        createdAt: now,
      },
    ];

    await using screen = await render(
      <PauseHarness bot={bot} dispatches={dispatches} onSetPaused={onSetPaused} />,
    );

    await screen.getByRole("button", { name: "切换暂停" }).click();
    await expect.element(screen.getByText("暂停 Ethan")).toBeVisible();
    await expect.element(screen.getByText(/另有 1 项排队任务将自动暂挂/)).toBeVisible();

    await screen.getByRole("button", { name: "仅暂停（等当前任务跑完）" }).click();
    expect(onSetPaused).toHaveBeenCalledWith({
      environmentId: EnvironmentId.make("env-pause-test"),
      input: { id: bot.id, paused: true, abortRunning: false },
    });

    onSetPaused.mockClear();
    await screen.getByRole("button", { name: "切换暂停" }).click();
    await screen.getByRole("button", { name: "暂停并中止当前任务" }).click();
    expect(onSetPaused).toHaveBeenCalledWith({
      environmentId: EnvironmentId.make("env-pause-test"),
      input: { id: bot.id, paused: true, abortRunning: true },
    });
  });
});
