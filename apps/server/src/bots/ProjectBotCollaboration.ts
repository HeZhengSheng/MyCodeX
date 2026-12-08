import {
  BotError,
  type MessageId,
  type OrchestrationV2ThreadProjection,
  type ThreadId,
} from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { makeBotContextPack } from "./BotDispatch.ts";
import type { ProjectService } from "../project/ProjectService.ts";
import type { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";

const isBotError = Schema.is(BotError);

function visibleText(text: string) {
  return replaceComposerContextReferences(text, (reference) => reference.label);
}

export const projectBotContext = Effect.fn("BotService.projectContext")(
  function* (input: {
    readonly threadId: ThreadId;
    readonly messageId?: MessageId;
    readonly projectionStore: typeof ProjectionStoreV2.Service;
    readonly projects: typeof ProjectService.Service;
  }) {
    const projection = yield* input.projectionStore.getThreadRecords(
      input.threadId,
      ["messages", "runs"],
      {
        messageRoles: ["user", "assistant"],
        recentMessageLimit: 96,
        runStatuses: ["running", "waiting"],
      },
    );
    const thread = projection.thread;
    let messages = projection.messages;
    const messageId = input.messageId ?? projection.runs.at(-1)?.userMessageId;
    if (messageId !== undefined && !messages.some((message) => message.id === messageId)) {
      const older = yield* input.projectionStore.getThreadRecords(input.threadId, ["messages"], {
        messageRoles: ["user", "assistant"],
      });
      messages = older.messages;
    }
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
    const history = messages
      .slice(0, messages.indexOf(activePrompt))
      .filter(
        (message) => !message.streaming && !message.context?.guest && !message.workflowScript,
      );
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
      context: makeBotContextPack({
        source: {
          kind: "project",
          threadId: thread.id,
          projectId: thread.projectId,
          messageId: activePrompt.id,
        },
        title: thread.title,
        projectDirectory: thread.worktreePath ?? project.workspaceRoot,
        messages: history.map(({ role, text }) => ({ role, text: visibleText(text) })),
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
