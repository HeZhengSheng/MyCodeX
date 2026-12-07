import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const ImChannelKind = Schema.Literals(["feishu", "wecom"]);
export type ImChannelKind = typeof ImChannelKind.Type;

export const WeComMode = Schema.Literals(["webhook", "mx_connect", "intranet_gateway"]);
export type WeComMode = typeof WeComMode.Type;

export const ImConnectionStatus = Schema.Literals([
  "disconnected",
  "connecting",
  "connected",
  "error",
]);
export type ImConnectionStatus = typeof ImConnectionStatus.Type;

export const FeishuChannelView = Schema.Struct({
  enabled: Schema.Boolean,
  appId: Schema.String,
  hasAppSecret: Schema.Boolean,
  openApiBaseUrl: Schema.optional(Schema.String),
  connectionMode: Schema.Literal("websocket"),
  status: ImConnectionStatus,
  lastError: Schema.optional(Schema.String),
  updatedAt: Schema.optional(IsoDateTime),
});
export type FeishuChannelView = typeof FeishuChannelView.Type;

export const WeComChannelView = Schema.Struct({
  enabled: Schema.Boolean,
  mode: WeComMode,
  webhookUrl: Schema.optional(Schema.String),
  corpId: Schema.optional(Schema.String),
  agentId: Schema.optional(Schema.String),
  hasSecret: Schema.Boolean,
  gatewayUrl: Schema.optional(Schema.String),
  mxConnectCallbackUrl: Schema.optional(Schema.String),
  status: ImConnectionStatus,
  lastError: Schema.optional(Schema.String),
  updatedAt: Schema.optional(IsoDateTime),
});
export type WeComChannelView = typeof WeComChannelView.Type;

export const ImChannelsState = Schema.Struct({
  feishu: FeishuChannelView,
  wecom: WeComChannelView,
});
export type ImChannelsState = typeof ImChannelsState.Type;

export const ImChannelsGetInput = Schema.Struct({});
export type ImChannelsGetInput = typeof ImChannelsGetInput.Type;

export const FeishuConfigUpsertInput = Schema.Struct({
  enabled: Schema.Boolean,
  appId: Schema.String,
  appSecret: Schema.optional(Schema.String),
  openApiBaseUrl: Schema.optional(Schema.String),
});
export type FeishuConfigUpsertInput = typeof FeishuConfigUpsertInput.Type;

export const WeComConfigUpsertInput = Schema.Struct({
  enabled: Schema.Boolean,
  mode: WeComMode,
  webhookUrl: Schema.optional(Schema.String),
  corpId: Schema.optional(Schema.String),
  agentId: Schema.optional(Schema.String),
  secret: Schema.optional(Schema.String),
  gatewayUrl: Schema.optional(Schema.String),
});
export type WeComConfigUpsertInput = typeof WeComConfigUpsertInput.Type;

export const ImTestConnectionInput = Schema.Struct({
  channel: ImChannelKind,
});
export type ImTestConnectionInput = typeof ImTestConnectionInput.Type;

export const ImTestConnectionResult = Schema.Struct({
  ok: Schema.Boolean,
  status: ImConnectionStatus,
  message: TrimmedNonEmptyString,
});
export type ImTestConnectionResult = typeof ImTestConnectionResult.Type;

export class ImConnectorError extends Schema.TaggedError<ImConnectorError>()("ImConnectorError", {
  message: Schema.String,
}) {}
