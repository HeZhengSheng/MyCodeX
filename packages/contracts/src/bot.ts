import * as Schema from "effect/Schema";

import {
  BotId,
  BotMemoryId,
  BotMentionReference,
  BotSessionId,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  ProviderThreadId,
  ThreadId,
  ProjectId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ChatAttachment, PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "./chatAttachment.ts";
import { ProviderOptionSelection } from "./model.ts";
import { OrchestrationV2TurnItemJson } from "./orchestrationV2.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";

export const BotTriggerKind = Schema.Literals(["manual", "cron", "im_mention", "webhook"]);
export type BotTriggerKind = typeof BotTriggerKind.Type;

export const BotMemoryCategory = Schema.Literals(["preference", "correction", "fact", "workflow"]);
export type BotMemoryCategory = typeof BotMemoryCategory.Type;
export const BotMemoryText = TrimmedNonEmptyString.check(Schema.isMaxLength(500));

export const BotMemoryEntry = Schema.Struct({
  id: BotMemoryId,
  text: TrimmedNonEmptyString,
  source: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
  undoable: Schema.Boolean,
  category: Schema.optional(BotMemoryCategory),
  origin: Schema.optional(Schema.Literals(["realtime_tool", "reflection", "manual", "seed"])),
  evidenceIds: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  sourceSessionId: Schema.optional(BotSessionId),
  sourceMessageId: Schema.optional(TrimmedNonEmptyString),
  sourceDispatchId: Schema.optional(TrimmedNonEmptyString),
});
export type BotMemoryEntry = typeof BotMemoryEntry.Type;

export const BotEvolutionEventSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
  trigger: Schema.Literals([
    "realtime_tool",
    "auto_reflection",
    "manual_reflection",
    "manual_edit",
  ]),
  sourceSessionId: Schema.optional(BotSessionId),
  sourceMessageId: Schema.optional(TrimmedNonEmptyString),
  sourceDispatchId: Schema.optional(TrimmedNonEmptyString),
  memoryChanges: NonNegativeInt,
  knowledgeChanges: NonNegativeInt,
  soulChanged: Schema.Boolean,
  revertedAt: Schema.optional(IsoDateTime),
});
export type BotEvolutionEventSummary = typeof BotEvolutionEventSummary.Type;

export const BotEvolutionChange = Schema.Union([
  Schema.Struct({
    target: Schema.Literal("memory"),
    id: BotMemoryId,
    before: Schema.NullOr(BotMemoryEntry),
    after: Schema.NullOr(BotMemoryEntry),
  }),
  Schema.Struct({
    target: Schema.Literals(["knowledge", "evolved_soul"]),
    id: TrimmedNonEmptyString,
    before: Schema.NullOr(Schema.String),
    after: Schema.NullOr(Schema.String),
  }),
]);
export type BotEvolutionChange = typeof BotEvolutionChange.Type;

export const BotEvolutionEvent = Schema.Struct({
  ...BotEvolutionEventSummary.fields,
  changes: Schema.Array(BotEvolutionChange),
});
export type BotEvolutionEvent = typeof BotEvolutionEvent.Type;

export const BotTriggerSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  kind: BotTriggerKind,
  enabled: Schema.Boolean,
  cronExpr: Schema.optional(TrimmedNonEmptyString),
});
export type BotTriggerSummary = typeof BotTriggerSummary.Type;

export const BotDispatchMode = Schema.Literals(["ask", "handoff"]);
export type BotDispatchMode = typeof BotDispatchMode.Type;

export const BotDispatchOrigin = Schema.Literals(["mention", "tool"]);
export type BotDispatchOrigin = typeof BotDispatchOrigin.Type;

export const BotExecutionFailureReason = Schema.Literals([
  "server_restart",
  "idle_timeout",
  "max_duration",
  "provider_error",
]);
export type BotExecutionFailureReason = typeof BotExecutionFailureReason.Type;

export const BotDispatchSource = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("bot"),
    botId: BotId,
    sessionId: Schema.optional(BotSessionId),
    messageId: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("project"),
    projectId: ProjectId,
    threadId: ThreadId,
    messageId: MessageId,
  }),
]);
export type BotDispatchSource = typeof BotDispatchSource.Type;

export function botCollaborationKey(source: BotDispatchSource): string {
  return JSON.stringify(
    source.kind === "project"
      ? [source.kind, source.projectId, source.threadId]
      : [source.kind, source.botId, source.sessionId ?? null],
  );
}

export const BotQueueHeldReason = Schema.Literals(["bot_paused", "server_restart", "user_stop"]);
export type BotQueueHeldReason = typeof BotQueueHeldReason.Type;

export const BotDispatchAttemptRecord = Schema.Struct({
  status: Schema.Literals(["failed", "cancelled"]),
  failureReason: Schema.optional(BotExecutionFailureReason),
  result: Schema.optional(Schema.String),
  turnItems: Schema.optional(Schema.Array(OrchestrationV2TurnItemJson)),
  startedAt: Schema.optional(IsoDateTime),
  settledAt: IsoDateTime,
});
export type BotDispatchAttemptRecord = typeof BotDispatchAttemptRecord.Type;

export const BotDispatchRequest = Schema.Struct({
  id: TrimmedNonEmptyString,
  source: BotDispatchSource,
  botId: BotId,
  botName: TrimmedNonEmptyString,
  mode: BotDispatchMode,
  origin: Schema.optional(BotDispatchOrigin),
  replyMessageId: Schema.optional(TrimmedNonEmptyString),
  summary: Schema.String,
  request: Schema.optional(Schema.String),
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
  sourceTitle: Schema.optional(Schema.String),
  sourceName: Schema.optional(Schema.String),
  archivedAt: Schema.optional(IsoDateTime),
  updatedAt: Schema.optional(IsoDateTime),
  status: Schema.Literals([
    "queued",
    "running",
    "paused",
    "needs_confirmation",
    "completed",
    "failed",
    "cancelled",
  ]),
  held: Schema.optional(Schema.Boolean),
  heldReason: Schema.optional(BotQueueHeldReason),
  queueAheadCount: Schema.optional(NonNegativeInt),
  providerDriver: Schema.optional(ProviderDriverKind),
  startupPhase: Schema.optional(Schema.String),
  startedAt: Schema.optional(IsoDateTime),
  turnItems: Schema.optional(Schema.Array(OrchestrationV2TurnItemJson)),
  streamingText: Schema.optional(Schema.String),
  result: Schema.optional(Schema.String),
  failureReason: Schema.optional(BotExecutionFailureReason),
  previousAttempts: Schema.optional(Schema.Array(BotDispatchAttemptRecord)),
  parentId: Schema.optional(TrimmedNonEmptyString),
  depth: Schema.Number,
  callChain: Schema.Array(BotId),
  createdAt: IsoDateTime,
});
export type BotDispatchRequest = typeof BotDispatchRequest.Type;

export const BotContextPack = Schema.Struct({
  source: BotDispatchSource,
  title: Schema.String,
  sourceTitle: Schema.optional(Schema.String),
  sourceName: Schema.optional(Schema.String),
  projectDirectory: Schema.optional(Schema.String),
  olderSummary: Schema.String,
  recentMessages: Schema.Array(Schema.Struct({ role: Schema.String, text: Schema.String })),
});
export type BotContextPack = typeof BotContextPack.Type;

export const BotDispatchActionInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  action: Schema.Literals(["resume", "confirm", "cancel", "retry"]),
});
export type BotDispatchActionInput = typeof BotDispatchActionInput.Type;

export const BotChatMessageStatus = Schema.Literals([
  "running",
  "completed",
  "failed",
  "interrupted",
]);
export type BotChatMessageStatus = typeof BotChatMessageStatus.Type;

export const BotMessageDispatchMode = Schema.Literals(["auto", "queue", "steer"]);
export type BotMessageDispatchMode = typeof BotMessageDispatchMode.Type;

export const BotQueuedMessage = Schema.Struct({
  id: TrimmedNonEmptyString,
  text: Schema.String,
  promptText: Schema.optional(Schema.String),
  role: Schema.optional(Schema.Literals(["user", "system"])),
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
  sender: TrimmedNonEmptyString,
  mentions: Schema.optional(Schema.Array(BotMentionReference).check(Schema.isMaxLength(8))),
  held: Schema.optional(Schema.Boolean),
  heldReason: Schema.optional(BotQueueHeldReason),
  createdAt: IsoDateTime,
  updatedAt: Schema.optional(IsoDateTime),
});
export type BotQueuedMessage = typeof BotQueuedMessage.Type;

export const BotChatMessage = Schema.Struct({
  id: TrimmedNonEmptyString,
  role: Schema.Literals(["user", "bot", "system"]),
  sender: TrimmedNonEmptyString,
  text: Schema.String,
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
  createdAt: IsoDateTime,
  dispatchId: Schema.optional(TrimmedNonEmptyString),
  status: Schema.optional(BotChatMessageStatus),
  failureReason: Schema.optional(BotExecutionFailureReason),
  providerDriver: Schema.optional(ProviderDriverKind),
  startupPhase: Schema.optional(Schema.String),
  startedAt: Schema.optional(IsoDateTime),
  completedAt: Schema.optional(IsoDateTime),
  turnItems: Schema.optional(Schema.Array(OrchestrationV2TurnItemJson)),
});
export type BotChatMessage = typeof BotChatMessage.Type;

export const BotNativeThreadRef = Schema.Struct({
  driver: ProviderDriverKind,
  nativeId: Schema.NullOr(TrimmedNonEmptyString),
  strength: Schema.Literals(["none", "strong", "weak"]),
  fingerprint: Schema.optional(TrimmedNonEmptyString),
  ordinal: Schema.optional(NonNegativeInt),
});
export type BotNativeThreadRef = typeof BotNativeThreadRef.Type;

export const BotSessionProviderState = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  driver: ProviderDriverKind,
  threadId: ThreadId,
  providerThreadId: ProviderThreadId,
  nativeThreadRef: Schema.NullOr(BotNativeThreadRef),
  turnCount: Schema.Number,
  contextDigest: Schema.String,
});
export type BotSessionProviderState = typeof BotSessionProviderState.Type;

export const BotSession = Schema.Struct({
  id: BotSessionId,
  title: TrimmedNonEmptyString,
  messages: Schema.Array(BotChatMessage),
  queuedMessages: Schema.optional(Schema.Array(BotQueuedMessage)),
  compactedSummary: Schema.optional(Schema.String),
  lastReflectedMessageId: Schema.optional(TrimmedNonEmptyString),
  lastReflectedAt: Schema.optional(IsoDateTime),
  lastFinishedReplyId: Schema.optional(TrimmedNonEmptyString),
  compactedUpToMessageId: Schema.optional(TrimmedNonEmptyString),
  providerState: Schema.optional(BotSessionProviderState),
  archivedAt: Schema.optional(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotSession = typeof BotSession.Type;

export { BotMentionReference };

export const MAX_BOT_AVATAR_LENGTH = 300_000;

export const BotAvatarValue = TrimmedNonEmptyString.check(
  Schema.isMaxLength(MAX_BOT_AVATAR_LENGTH),
);
export type BotAvatarValue = typeof BotAvatarValue.Type;

export const BOT_WORK_PHASES = [
  "starting",
  "reading",
  "editing",
  "running_command",
  "thinking",
  "writing",
] as const;
export const BotWorkPhase = Schema.Literals(BOT_WORK_PHASES);
export type BotWorkPhase = typeof BotWorkPhase.Type;

export const MAX_BOT_STATUS_PHRASE_LENGTH = 20;
export const MAX_BOT_STATUS_PHRASES_PER_PHASE = 5;

export const BotStatusPhasePhrase = TrimmedNonEmptyString.check(
  Schema.isMaxLength(MAX_BOT_STATUS_PHRASE_LENGTH),
);
export const BotStatusPhasePhrases = Schema.Array(BotStatusPhasePhrase).check(
  Schema.isMaxLength(MAX_BOT_STATUS_PHRASES_PER_PHASE),
);

export const BotStatusPhrases = Schema.Struct({
  starting: Schema.optional(BotStatusPhasePhrases),
  reading: Schema.optional(BotStatusPhasePhrases),
  editing: Schema.optional(BotStatusPhasePhrases),
  running_command: Schema.optional(BotStatusPhasePhrases),
  thinking: Schema.optional(BotStatusPhasePhrases),
  writing: Schema.optional(BotStatusPhasePhrases),
});
export type BotStatusPhrases = typeof BotStatusPhrases.Type;

export const BotRecord = Schema.Struct({
  id: BotId,
  mentionToken: Schema.optional(BotMentionReference.fields.token),
  name: TrimmedNonEmptyString,
  roleTitle: Schema.optional(TrimmedNonEmptyString),
  avatarColor: TrimmedNonEmptyString,
  avatar: Schema.optional(BotAvatarValue),
  soul: Schema.String,
  statusPhrases: Schema.optional(BotStatusPhrases),
  primaryModel: TrimmedNonEmptyString,
  primaryModelOptions: Schema.optional(Schema.Array(ProviderOptionSelection)),
  fallbackModel: Schema.optional(TrimmedNonEmptyString),
  reflectionModel: Schema.optional(TrimmedNonEmptyString),
  autoEvolutionEnabled: Schema.optional(Schema.Boolean),
  evolvedSoul: Schema.optional(Schema.String),
  evolutionEvents: Schema.optional(Schema.Array(BotEvolutionEventSummary)),
  paused: Schema.Boolean,
  workspaceDir: TrimmedNonEmptyString,
  knowledgeFiles: Schema.Array(TrimmedNonEmptyString),
  triggers: Schema.Array(BotTriggerSummary),
  memories: Schema.Array(BotMemoryEntry),
  messages: Schema.Array(BotChatMessage),
  sessions: Schema.optional(Schema.Array(BotSession)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotRecord = typeof BotRecord.Type;

export const BotListInput = Schema.Struct({});
export type BotListInput = typeof BotListInput.Type;

export const BotListResult = Schema.Struct({
  bots: Schema.Array(BotRecord),
  dispatches: Schema.optional(Schema.Array(BotDispatchRequest)),
});
export type BotListResult = typeof BotListResult.Type;

export const BotUpsertInput = Schema.Struct({
  id: Schema.optional(BotId),
  name: TrimmedNonEmptyString,
  roleTitle: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  avatarColor: Schema.optional(TrimmedNonEmptyString),
  avatar: Schema.optional(BotAvatarValue),
  soul: Schema.String,
  statusPhrases: Schema.optional(Schema.NullOr(BotStatusPhrases)),
  primaryModel: TrimmedNonEmptyString,
  primaryModelOptions: Schema.optional(Schema.NullOr(Schema.Array(ProviderOptionSelection))),
  fallbackModel: Schema.optional(TrimmedNonEmptyString),
  reflectionModel: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  autoEvolutionEnabled: Schema.optional(Schema.Boolean),
});
export type BotUpsertInput = typeof BotUpsertInput.Type;

export const BotMutationResult = Schema.Struct({
  bot: BotRecord,
});
export type BotMutationResult = typeof BotMutationResult.Type;

export const BotBulkUpdateModelsInput = Schema.Struct({
  botIds: Schema.Array(BotId),
  primaryModel: Schema.optional(TrimmedNonEmptyString),
  fallbackModel: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  reflectionModel: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
});
export type BotBulkUpdateModelsInput = typeof BotBulkUpdateModelsInput.Type;

export const BotBulkUpdateModelsResult = Schema.Struct({ updatedCount: Schema.Number });
export type BotBulkUpdateModelsResult = typeof BotBulkUpdateModelsResult.Type;

export const BotSetPausedInput = Schema.Struct({
  id: BotId,
  paused: Schema.Boolean,
  abortRunning: Schema.optional(Schema.Boolean),
});
export type BotSetPausedInput = typeof BotSetPausedInput.Type;

export const BotDeleteInput = Schema.Struct({
  id: BotId,
});
export type BotDeleteInput = typeof BotDeleteInput.Type;

export const BotDeleteResult = Schema.Struct({
  deleted: Schema.Boolean,
});
export type BotDeleteResult = typeof BotDeleteResult.Type;

export const BotUndoMemoryInput = Schema.Struct({
  botId: BotId,
  memoryId: BotMemoryId,
});
export type BotUndoMemoryInput = typeof BotUndoMemoryInput.Type;

export const BotUpsertMemoryInput = Schema.Struct({
  botId: BotId,
  memoryId: Schema.optional(BotMemoryId),
  text: BotMemoryText,
  category: BotMemoryCategory,
});
export type BotUpsertMemoryInput = typeof BotUpsertMemoryInput.Type;

export const BotEvolutionEventInput = Schema.Struct({
  botId: BotId,
  eventId: TrimmedNonEmptyString,
});
export type BotEvolutionEventInput = typeof BotEvolutionEventInput.Type;

export const BotTriggerReflectionInput = Schema.Struct({
  botId: BotId,
  sessionId: Schema.optional(BotSessionId),
});
export type BotTriggerReflectionInput = typeof BotTriggerReflectionInput.Type;

export const BotReflectionResult = Schema.Struct({ changed: Schema.Boolean });
export type BotReflectionResult = typeof BotReflectionResult.Type;

export const BotClearEvolvedSoulInput = Schema.Struct({ botId: BotId });
export type BotClearEvolvedSoulInput = typeof BotClearEvolvedSoulInput.Type;

export const BotRegenerateStatusPhrasesInput = Schema.Struct({ botId: BotId });
export type BotRegenerateStatusPhrasesInput = typeof BotRegenerateStatusPhrasesInput.Type;

export const BotSendMessageInput = Schema.Struct({
  botId: BotId,
  sessionId: Schema.optional(BotSessionId),
  text: Schema.String,
  attachments: Schema.optional(
    Schema.Array(ChatAttachment).check(Schema.isMaxLength(PROVIDER_SEND_TURN_MAX_ATTACHMENTS)),
  ),
  sender: Schema.optional(TrimmedNonEmptyString),
  mentions: Schema.optional(Schema.Array(BotMentionReference).check(Schema.isMaxLength(8))),
  dispatchMode: Schema.optional(BotMessageDispatchMode),
  waitForCompletion: Schema.optional(Schema.Boolean),
});
export type BotSendMessageInput = typeof BotSendMessageInput.Type;

export const BotInterruptSessionInput = Schema.Struct({
  botId: BotId,
  sessionId: BotSessionId,
});
export type BotInterruptSessionInput = typeof BotInterruptSessionInput.Type;

export const BotInterruptSessionResult = Schema.Struct({
  interrupted: Schema.Boolean,
});
export type BotInterruptSessionResult = typeof BotInterruptSessionResult.Type;

export const BotPromoteQueuedMessageInput = Schema.Struct({
  botId: BotId,
  sessionId: BotSessionId,
  queuedMessageId: TrimmedNonEmptyString,
});
export type BotPromoteQueuedMessageInput = typeof BotPromoteQueuedMessageInput.Type;

export const BotUpdateQueuedMessageInput = Schema.Struct({
  botId: BotId,
  sessionId: BotSessionId,
  queuedMessageId: TrimmedNonEmptyString,
  text: Schema.String,
  attachments: Schema.optional(
    Schema.Array(ChatAttachment).check(Schema.isMaxLength(PROVIDER_SEND_TURN_MAX_ATTACHMENTS)),
  ),
  mentions: Schema.optional(Schema.Array(BotMentionReference).check(Schema.isMaxLength(8))),
});
export type BotUpdateQueuedMessageInput = typeof BotUpdateQueuedMessageInput.Type;

export const BotCancelQueuedMessageInput = Schema.Struct({
  botId: BotId,
  sessionId: BotSessionId,
  queuedMessageId: TrimmedNonEmptyString,
});
export type BotCancelQueuedMessageInput = typeof BotCancelQueuedMessageInput.Type;

export const BotCreateSessionInput = Schema.Struct({
  botId: BotId,
  title: Schema.optional(TrimmedNonEmptyString),
});
export type BotCreateSessionInput = typeof BotCreateSessionInput.Type;

export const BotSessionMutationResult = Schema.Struct({
  bot: BotRecord,
  sessionId: BotSessionId,
});
export type BotSessionMutationResult = typeof BotSessionMutationResult.Type;

export const BotRenameSessionInput = Schema.Struct({
  botId: BotId,
  sessionId: BotSessionId,
  title: TrimmedNonEmptyString,
});
export type BotRenameSessionInput = typeof BotRenameSessionInput.Type;

export const BotSetConversationArchivedInput = Schema.Struct({
  botId: BotId,
  conversation: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("direct"), sessionId: BotSessionId }),
    Schema.Struct({
      kind: Schema.Literal("collaboration"),
      dispatchId: BotDispatchRequest.fields.id,
    }),
  ]),
  archived: Schema.Boolean,
});
export type BotSetConversationArchivedInput = typeof BotSetConversationArchivedInput.Type;

export const BotDeleteSessionInput = Schema.Struct({
  botId: BotId,
  sessionId: BotSessionId,
});
export type BotDeleteSessionInput = typeof BotDeleteSessionInput.Type;

export const BotAddKnowledgeInput = Schema.Struct({
  botId: BotId,
  fileName: TrimmedNonEmptyString,
  content: Schema.String,
});
export type BotAddKnowledgeInput = typeof BotAddKnowledgeInput.Type;

export class BotError extends Schema.TaggedError<BotError>()("BotError", {
  message: Schema.String,
  failureReason: Schema.optional(BotExecutionFailureReason),
}) {}
