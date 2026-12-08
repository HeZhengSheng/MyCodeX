import * as Schema from "effect/Schema";

import {
  BotApprovalId,
  BotId,
  BotMemoryId,
  IsoDateTime,
  MessageId,
  ThreadId,
  ProjectId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

export const BotPermissionMode = Schema.Literals(["owner_only", "read_only", "open"]);
export type BotPermissionMode = typeof BotPermissionMode.Type;

export const BotApprovalStatus = Schema.Literals(["pending", "approved", "rejected"]);
export type BotApprovalStatus = typeof BotApprovalStatus.Type;

export const BotTriggerKind = Schema.Literals(["manual", "cron", "im_mention", "webhook"]);
export type BotTriggerKind = typeof BotTriggerKind.Type;

export const BotMcpToolPolicy = Schema.Struct({
  serverName: TrimmedNonEmptyString,
  readOnlyOnly: Schema.Boolean,
  requireApprovalTools: Schema.Array(TrimmedNonEmptyString),
});
export type BotMcpToolPolicy = typeof BotMcpToolPolicy.Type;

export const BotApprovalRequest = Schema.Struct({
  id: BotApprovalId,
  botId: BotId,
  title: TrimmedNonEmptyString,
  summary: TrimmedNonEmptyString,
  toolName: TrimmedNonEmptyString,
  argumentsPreview: Schema.String,
  status: BotApprovalStatus,
  requestedBy: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
  resolvedAt: Schema.optional(IsoDateTime),
  dispatchId: Schema.optional(TrimmedNonEmptyString),
});
export type BotApprovalRequest = typeof BotApprovalRequest.Type;

export const BotMemoryEntry = Schema.Struct({
  id: BotMemoryId,
  text: TrimmedNonEmptyString,
  source: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
  undoable: Schema.Boolean,
});
export type BotMemoryEntry = typeof BotMemoryEntry.Type;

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

export const BotDispatchSource = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("bot"), botId: BotId, messageId: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("project"),
    projectId: ProjectId,
    threadId: ThreadId,
    messageId: MessageId,
  }),
]);
export type BotDispatchSource = typeof BotDispatchSource.Type;

export const BotDispatchRequest = Schema.Struct({
  id: TrimmedNonEmptyString,
  source: BotDispatchSource,
  botId: BotId,
  botName: TrimmedNonEmptyString,
  mode: BotDispatchMode,
  summary: Schema.String,
  status: Schema.Literals([
    "running",
    "paused",
    "needs_confirmation",
    "completed",
    "failed",
    "cancelled",
  ]),
  result: Schema.optional(Schema.String),
  parentId: Schema.optional(TrimmedNonEmptyString),
  depth: Schema.Number,
  callChain: Schema.Array(BotId),
  createdAt: IsoDateTime,
});
export type BotDispatchRequest = typeof BotDispatchRequest.Type;

export const BotContextPack = Schema.Struct({
  source: BotDispatchSource,
  title: Schema.String,
  projectDirectory: Schema.optional(Schema.String),
  olderSummary: Schema.String,
  recentMessages: Schema.Array(Schema.Struct({ role: Schema.String, text: Schema.String })),
});
export type BotContextPack = typeof BotContextPack.Type;

export const BotDispatchActionInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  action: Schema.Literals(["resume", "confirm", "cancel"]),
});
export type BotDispatchActionInput = typeof BotDispatchActionInput.Type;

export const BotChatMessage = Schema.Struct({
  id: TrimmedNonEmptyString,
  role: Schema.Literals(["user", "bot", "system"]),
  sender: TrimmedNonEmptyString,
  text: Schema.String,
  createdAt: IsoDateTime,
  dispatchId: Schema.optional(TrimmedNonEmptyString),
});
export type BotChatMessage = typeof BotChatMessage.Type;

export const BotMentionReference = Schema.Struct({
  botId: BotId,
  token: TrimmedNonEmptyString.check(Schema.isPattern(/^bmn_[0-9a-f-]{36}$/)),
});
export type BotMentionReference = typeof BotMentionReference.Type;

export const BotRecord = Schema.Struct({
  id: BotId,
  mentionToken: Schema.optional(BotMentionReference.fields.token),
  name: TrimmedNonEmptyString,
  avatarColor: TrimmedNonEmptyString,
  soul: Schema.String,
  primaryModel: TrimmedNonEmptyString,
  fallbackModel: Schema.optional(TrimmedNonEmptyString),
  permissionMode: BotPermissionMode,
  paused: Schema.Boolean,
  workspaceDir: TrimmedNonEmptyString,
  mcpPolicies: Schema.Array(BotMcpToolPolicy),
  knowledgeFiles: Schema.Array(TrimmedNonEmptyString),
  imChannels: Schema.Array(Schema.Literals(["feishu", "wecom"])),
  triggers: Schema.Array(BotTriggerSummary),
  memories: Schema.Array(BotMemoryEntry),
  approvals: Schema.Array(BotApprovalRequest),
  messages: Schema.Array(BotChatMessage),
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
  avatarColor: Schema.optional(TrimmedNonEmptyString),
  soul: Schema.String,
  primaryModel: TrimmedNonEmptyString,
  fallbackModel: Schema.optional(TrimmedNonEmptyString),
  permissionMode: BotPermissionMode,
  mcpPolicies: Schema.Array(BotMcpToolPolicy),
  imChannels: Schema.Array(Schema.Literals(["feishu", "wecom"])),
});
export type BotUpsertInput = typeof BotUpsertInput.Type;

export const BotMutationResult = Schema.Struct({
  bot: BotRecord,
});
export type BotMutationResult = typeof BotMutationResult.Type;

export const BotSetPausedInput = Schema.Struct({
  id: BotId,
  paused: Schema.Boolean,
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

export const BotDecideApprovalInput = Schema.Struct({
  botId: BotId,
  approvalId: BotApprovalId,
  decision: Schema.Literals(["approved", "rejected"]),
});
export type BotDecideApprovalInput = typeof BotDecideApprovalInput.Type;

export const BotUndoMemoryInput = Schema.Struct({
  botId: BotId,
  memoryId: BotMemoryId,
});
export type BotUndoMemoryInput = typeof BotUndoMemoryInput.Type;

export const BotSendMessageInput = Schema.Struct({
  botId: BotId,
  text: TrimmedNonEmptyString,
  sender: Schema.optional(TrimmedNonEmptyString),
  mentions: Schema.optional(Schema.Array(BotMentionReference).check(Schema.isMaxLength(8))),
});
export type BotSendMessageInput = typeof BotSendMessageInput.Type;

export const BotAddKnowledgeInput = Schema.Struct({
  botId: BotId,
  fileName: TrimmedNonEmptyString,
  content: Schema.String,
});
export type BotAddKnowledgeInput = typeof BotAddKnowledgeInput.Type;

export class BotError extends Schema.TaggedError<BotError>()("BotError", {
  message: Schema.String,
}) {}
