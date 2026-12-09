import {
  BotError,
  type MessageId,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  type ThreadId,
} from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { makeBotContextPack } from "./BotDispatch.ts";
import type { ProjectService } from "../project/ProjectService.ts";
import {
  readForkHistoryItems,
  readInheritedHandoffItems,
} from "../orchestration-v2/ContextHandoffService.ts";
import { contextBoundaryOrdinal } from "../orchestration-v2/contextBoundary.ts";
import type { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";

const isBotError = Schema.is(BotError);

function visibleText(text: string) {
  return replaceComposerContextReferences(text, (reference) => reference.label);
}

function messagesFromInheritedTurnItems(
  items: ReadonlyArray<OrchestrationV2TurnItem>,
): Array<{ readonly role: string; readonly text: string }> {
  const result: Array<{ readonly role: string; readonly text: string }> = [];
  for (const item of items) {
    if (item.type === "user_message") {
      if (item.workflowScript) continue;
      const text = visibleText(item.text);
      if (text.trim() !== "") result.push({ role: "user", text });
    } else if (item.type === "assistant_message") {
      const text = visibleText(item.text);
      if (text.trim() !== "") result.push({ role: "assistant", text });
    }
  }
  return result;
}

const loadInheritedMessages = Effect.fn("BotService.loadInheritedMessages")(function* (
  projectionStore: typeof ProjectionStoreV2.Service,
  thread: OrchestrationV2ThreadProjection["thread"],
) {
  const forkedFrom = thread.forkedFrom;
  if (forkedFrom?.type !== "run") return [];
  const items =
    thread.lineage.sideChat !== true
      ? yield* readInheritedHandoffItems(projectionStore, thread)
      : yield* Effect.gen(function* () {
          const { threadId, runId } = forkedFrom;
          const source = yield* projectionStore
            .getThreadRecords(threadId, ["runs", "attempts"])
            .pipe(
              Effect.catchTags({ ProjectionStoreThreadNotFoundError: () => Effect.succeed(null) }),
            );
          const forkRun = source?.runs.find((run) => run.id === runId);
          if (source === null || forkRun === undefined) return [];
          return yield* readForkHistoryItems(projectionStore, source, forkRun, thread);
        });
  return messagesFromInheritedTurnItems(items);
});

export const readProjectConversationMessages = Effect.fn("BotService.readConversationMessages")(
  function* (input: {
    readonly threadId: ThreadId;
    readonly upToMessageId?: MessageId;
    readonly projectionStore: typeof ProjectionStoreV2.Service;
  }) {
    const projection = yield* input.projectionStore.getThreadRecords(
      input.threadId,
      ["messages", "runs", "turnItems", "contextHandoffs"],
      {
        messageRoles: ["user", "assistant"],
        recentMessageLimit: 96,
      },
    );
    const thread = projection.thread;
    let messages = projection.messages;
    if (
      input.upToMessageId !== undefined &&
      !messages.some((message) => message.id === input.upToMessageId)
    ) {
      const older = yield* input.projectionStore.getThreadRecords(input.threadId, ["messages"], {
        messageRoles: ["user", "assistant"],
      });
      messages = older.messages;
    }
    const boundary = contextBoundaryOrdinal({
      runs: projection.runs,
      turnItems: projection.turnItems,
    });
    const keptRunIds =
      boundary === 0
        ? null
        : new Set(projection.runs.filter((run) => run.ordinal >= boundary).map((run) => run.id));
    const cutoffIndex =
      input.upToMessageId === undefined
        ? messages.length
        : messages.findIndex((message) => message.id === input.upToMessageId);
    const ownSlice = cutoffIndex < 0 ? messages : messages.slice(0, cutoffIndex);
    const botMentionRepliesByMessageId = new Map<
      string,
      Array<{ readonly role: string; readonly text: string }>
    >();
    for (const handoff of projection.contextHandoffs) {
      if (
        handoff.status !== "ready" ||
        handoff.summaryMessageId === null ||
        !handoff.history?.messages.length
      ) {
        continue;
      }
      const replies = handoff.history.messages.filter(
        (entry) => entry.kind === "bot_mention_reply" && entry.text.trim() !== "",
      );
      if (replies.length === 0) continue;
      botMentionRepliesByMessageId.set(
        handoff.summaryMessageId,
        replies.map((entry) => ({ role: "assistant", text: entry.text })),
      );
    }
    const ownHistory: Array<{ readonly role: string; readonly text: string }> = [];
    for (const message of ownSlice) {
      if (
        message.streaming ||
        message.context?.guest ||
        message.workflowScript ||
        (keptRunIds !== null && (message.runId === null || !keptRunIds.has(message.runId)))
      ) {
        continue;
      }
      ownHistory.push({ role: message.role, text: visibleText(message.text) });
      if (message.role === "user") {
        for (const reply of botMentionRepliesByMessageId.get(message.id) ?? []) {
          ownHistory.push(reply);
        }
      }
    }
    const inheritedMessages =
      boundary === 0 ? yield* loadInheritedMessages(input.projectionStore, thread) : [];
    const fallbackHandoffMessages =
      inheritedMessages.length === 0 && ownHistory.length === 0
        ? projection.contextHandoffs
            .filter(
              (handoff) =>
                handoff.status === "ready" &&
                handoff.summaryText.trim() !== "" &&
                handoff.transferId == null,
            )
            .slice(-1)
            .map((handoff) => ({ role: "system", text: handoff.summaryText.trim() }))
        : [];
    return {
      thread,
      messages,
      runs: projection.runs,
      history: [...fallbackHandoffMessages, ...inheritedMessages, ...ownHistory],
    };
  },
);

export const projectBotContext = Effect.fn("BotService.projectContext")(
  function* (input: {
    readonly threadId: ThreadId;
    readonly messageId?: MessageId;
    readonly projectionStore: typeof ProjectionStoreV2.Service;
    readonly projects: typeof ProjectService.Service;
  }) {
    const messageId =
      input.messageId ??
      (yield* input.projectionStore.getThreadRecords(input.threadId, ["runs"], {
        runStatuses: ["running", "waiting"],
      })).runs.at(-1)?.userMessageId;
    const { thread, messages, history } = yield* readProjectConversationMessages({
      threadId: input.threadId,
      ...(messageId === undefined ? {} : { upToMessageId: messageId }),
      projectionStore: input.projectionStore,
    });
    const activePrompt =
      messageId === undefined ? undefined : messages.find((message) => message.id === messageId);
    if (
      !activePrompt ||
      activePrompt.role !== "user" ||
      activePrompt.context?.guest ||
      thread.deletedAt !== null
    ) {
      return yield* new BotError({ message: "The source conversation is no longer available." });
    }
    const project = Option.getOrUndefined(yield* input.projects.getById(thread.projectId));
    if (!project)
      return yield* new BotError({ message: "The source project is no longer available." });
    return {
      request: [
        visibleText(activePrompt.text),
        ...(activePrompt.attachments.length === 0
          ? []
          : [
              `Referenced attachments: ${activePrompt.attachments
                .slice(0, 20)
                .map(({ name }) => name)
                .join(", ")}`,
            ]),
      ].join("\n"),
      attachments: activePrompt.attachments,
      context: makeBotContextPack({
        source: {
          kind: "project",
          threadId: thread.id,
          projectId: thread.projectId,
          messageId: activePrompt.id,
        },
        title: thread.title,
        sourceName: project.title,
        projectDirectory: thread.worktreePath ?? project.workspaceRoot,
        messages: history,
      }),
    };
  },
  Effect.mapError((cause) =>
    isBotError(cause)
      ? cause
      : new BotError({ message: "Couldn't read the source project conversation." }),
  ),
);

export function canDispatchProjectMentions(
  message: OrchestrationV2ThreadProjection["messages"][number],
) {
  return (
    message.role === "user" &&
    message.createdBy === "user" &&
    message.context?.guest === undefined &&
    !!message.context?.botMentions?.length
  );
}
