import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";

import {
  type FeishuConfigUpsertInput,
  type ImChannelsState,
  ImConnectorError,
  type ImConnectionStatus,
  type ImTestConnectionInput,
  type ImTestConnectionResult,
  type IsoDateTime,
  type WeComConfigUpsertInput,
  WeComMode,
} from "@t3tools/contracts";

import { ServerConfig } from "../config.ts";

const StoredImChannels = Schema.Struct({
  feishu: Schema.Struct({
    enabled: Schema.Boolean,
    appId: Schema.String,
    appSecret: Schema.optional(Schema.String),
    openApiBaseUrl: Schema.optional(Schema.String),
    status: Schema.Literals(["disconnected", "connecting", "connected", "error"]),
    lastError: Schema.optional(Schema.String),
    updatedAt: Schema.optional(Schema.String),
  }),
  wecom: Schema.Struct({
    enabled: Schema.Boolean,
    mode: WeComMode,
    webhookUrl: Schema.optional(Schema.String),
    corpId: Schema.optional(Schema.String),
    agentId: Schema.optional(Schema.String),
    secret: Schema.optional(Schema.String),
    gatewayUrl: Schema.optional(Schema.String),
    status: Schema.Literals(["disconnected", "connecting", "connected", "error"]),
    lastError: Schema.optional(Schema.String),
    updatedAt: Schema.optional(Schema.String),
  }),
});
type StoredImChannels = typeof StoredImChannels.Type;

const FeishuTokenResponse = Schema.Struct({
  code: Schema.optional(Schema.Number),
  msg: Schema.optional(Schema.String),
});

const DEFAULT_STORED_CHANNELS: StoredImChannels = {
  feishu: {
    enabled: false,
    appId: "",
    status: "disconnected",
  },
  wecom: {
    enabled: false,
    mode: "webhook",
    status: "disconnected",
  },
};

function toPublicView(stored: StoredImChannels): ImChannelsState {
  return {
    feishu: {
      enabled: stored.feishu.enabled,
      appId: stored.feishu.appId,
      hasAppSecret: Boolean(stored.feishu.appSecret && stored.feishu.appSecret.length > 0),
      ...(stored.feishu.openApiBaseUrl !== undefined
        ? { openApiBaseUrl: stored.feishu.openApiBaseUrl }
        : {}),
      connectionMode: "websocket",
      status: stored.feishu.status,
      ...(stored.feishu.lastError !== undefined ? { lastError: stored.feishu.lastError } : {}),
      ...(stored.feishu.updatedAt !== undefined
        ? { updatedAt: stored.feishu.updatedAt as IsoDateTime }
        : {}),
    },
    wecom: {
      enabled: stored.wecom.enabled,
      mode: stored.wecom.mode,
      ...(stored.wecom.webhookUrl !== undefined ? { webhookUrl: stored.wecom.webhookUrl } : {}),
      ...(stored.wecom.corpId !== undefined ? { corpId: stored.wecom.corpId } : {}),
      ...(stored.wecom.agentId !== undefined ? { agentId: stored.wecom.agentId } : {}),
      hasSecret: Boolean(stored.wecom.secret && stored.wecom.secret.length > 0),
      ...(stored.wecom.gatewayUrl !== undefined ? { gatewayUrl: stored.wecom.gatewayUrl } : {}),
      ...(stored.wecom.mode === "mx_connect"
        ? { mxConnectCallbackUrl: "https://relay.mxcode.dev/im/wecom/default" }
        : {}),
      status: stored.wecom.status,
      ...(stored.wecom.lastError !== undefined ? { lastError: stored.wecom.lastError } : {}),
      ...(stored.wecom.updatedAt !== undefined
        ? { updatedAt: stored.wecom.updatedAt as IsoDateTime }
        : {}),
    },
  };
}

export interface ImChannelServiceShape {
  readonly getChannels: Effect.Effect<ImChannelsState, ImConnectorError>;
  readonly upsertFeishu: (
    input: FeishuConfigUpsertInput,
  ) => Effect.Effect<ImChannelsState, ImConnectorError>;
  readonly upsertWecom: (
    input: WeComConfigUpsertInput,
  ) => Effect.Effect<ImChannelsState, ImConnectorError>;
  readonly testConnection: (
    input: ImTestConnectionInput,
  ) => Effect.Effect<ImTestConnectionResult, ImConnectorError>;
}

export class ImChannelService extends Context.Service<ImChannelService, ImChannelServiceShape>()(
  "t3/im/ImChannelService",
) {
  static readonly layer = Layer.effect(
    ImChannelService,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const httpClient = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
      const channelsPath = path.join(config.stateDir, "im-channels.json");

      const decodeStored = Schema.decodeUnknownEffect(Schema.fromJsonString(StoredImChannels));
      const encodeStored = Schema.encodeEffect(Schema.fromJsonString(StoredImChannels));
      const decodeFeishuToken = Schema.decodeUnknownEffect(FeishuTokenResponse);

      const loadStored = Effect.gen(function* () {
        const exists = yield* fs.exists(channelsPath).pipe(Effect.orElseSucceed(() => false));
        if (!exists) return DEFAULT_STORED_CHANNELS;
        const raw = yield* fs.readFileString(channelsPath).pipe(Effect.orElseSucceed(() => ""));
        if (!raw) return DEFAULT_STORED_CHANNELS;
        const decoded = yield* decodeStored(raw).pipe(Effect.option);
        return decoded._tag === "Some" ? decoded.value : DEFAULT_STORED_CHANNELS;
      });

      const initial = yield* loadStored;
      const storedRef = yield* SubscriptionRef.make<StoredImChannels>(initial);

      const nowIso = Effect.fn("ImChannelService.nowIso")(function* () {
        const now = yield* DateTime.now;
        return DateTime.formatIso(now) as IsoDateTime;
      });

      const saveStored = Effect.fn("ImChannelService.saveStored")(function* (
        next: StoredImChannels,
      ) {
        yield* fs.makeDirectory(config.stateDir, { recursive: true });
        const json = yield* encodeStored(next);
        yield* fs.writeFileString(channelsPath, json);
        yield* SubscriptionRef.set(storedRef, next);
      });

      const getChannels: ImChannelServiceShape["getChannels"] = SubscriptionRef.get(storedRef).pipe(
        Effect.map(toPublicView),
      );

      const upsertFeishu: ImChannelServiceShape["upsertFeishu"] = Effect.fn(
        "ImChannelService.upsertFeishu",
      )(function* (input) {
        const current = yield* SubscriptionRef.get(storedRef);
        const now = yield* nowIso();
        const nextSecret =
          input.appSecret !== undefined && input.appSecret.length > 0
            ? input.appSecret
            : current.feishu.appSecret;
        const next: StoredImChannels = {
          ...current,
          feishu: {
            enabled: input.enabled,
            appId: input.appId.trim(),
            ...(nextSecret !== undefined ? { appSecret: nextSecret } : {}),
            ...(input.openApiBaseUrl?.trim()
              ? { openApiBaseUrl: input.openApiBaseUrl.trim() }
              : {}),
            status: input.enabled ? current.feishu.status : "disconnected",
            updatedAt: now,
          },
        };
        yield* saveStored(next).pipe(
          Effect.mapError((cause) => new ImConnectorError({ message: String(cause) })),
        );
        return toPublicView(next);
      });

      const upsertWecom: ImChannelServiceShape["upsertWecom"] = Effect.fn(
        "ImChannelService.upsertWecom",
      )(function* (input) {
        const current = yield* SubscriptionRef.get(storedRef);
        const now = yield* nowIso();
        const nextSecret =
          input.secret !== undefined && input.secret.length > 0
            ? input.secret
            : current.wecom.secret;
        const next: StoredImChannels = {
          ...current,
          wecom: {
            enabled: input.enabled,
            mode: input.mode,
            ...(input.webhookUrl?.trim() ? { webhookUrl: input.webhookUrl.trim() } : {}),
            ...(input.corpId?.trim() ? { corpId: input.corpId.trim() } : {}),
            ...(input.agentId?.trim() ? { agentId: input.agentId.trim() } : {}),
            ...(nextSecret !== undefined ? { secret: nextSecret } : {}),
            ...(input.gatewayUrl?.trim() ? { gatewayUrl: input.gatewayUrl.trim() } : {}),
            status: input.enabled ? current.wecom.status : "disconnected",
            updatedAt: now,
          },
        };
        yield* saveStored(next).pipe(
          Effect.mapError((cause) => new ImConnectorError({ message: String(cause) })),
        );
        return toPublicView(next);
      });

      const testConnection: ImChannelServiceShape["testConnection"] = Effect.fn(
        "ImChannelService.testConnection",
      )(function* (input) {
        const current = yield* SubscriptionRef.get(storedRef);
        const now = yield* nowIso();

        if (input.channel === "feishu") {
          const { appId, appSecret, openApiBaseUrl } = current.feishu;
          if (!appId || !appSecret) {
            const errMsg = "请先填写飞书 App ID 与 App Secret 后再测试连接。";
            yield* saveStored({
              ...current,
              feishu: { ...current.feishu, status: "error", lastError: errMsg, updatedAt: now },
            }).pipe(Effect.ignore);
            return {
              ok: false,
              status: "error" as ImConnectionStatus,
              message: errMsg,
            };
          }

          const base = (openApiBaseUrl ?? "https://open.feishu.cn").replace(/\/+$/, "");
          const verifyOutcome = yield* HttpClientRequest.post(
            `${base}/open-apis/auth/v3/tenant_access_token/internal`,
          ).pipe(
            HttpClientRequest.bodyJsonUnsafe({ app_id: appId, app_secret: appSecret }),
            httpClient.execute,
            Effect.flatMap((res) => res.json),
            Effect.flatMap((json) => decodeFeishuToken(json)),
            Effect.timeout("8 seconds"),
            Effect.result,
          );

          if (verifyOutcome._tag === "Success" && verifyOutcome.success.code === 0) {
            const okMsg = "飞书应用凭证校验通过，已就绪 WebSocket 长连接模式（免公网域名）。";
            yield* saveStored({
              ...current,
              feishu: { ...current.feishu, enabled: true, status: "connected", updatedAt: now },
            }).pipe(Effect.ignore);
            return {
              ok: true,
              status: "connected" as ImConnectionStatus,
              message: okMsg,
            };
          }

          const failReason =
            verifyOutcome._tag === "Failure"
              ? String(verifyOutcome.failure)
              : (verifyOutcome.success.msg ?? "未知响应");
          const errMsg = `飞书凭证校验未通过：${failReason}`;
          yield* saveStored({
            ...current,
            feishu: { ...current.feishu, status: "error", lastError: errMsg, updatedAt: now },
          }).pipe(Effect.ignore);
          return {
            ok: false,
            status: "error" as ImConnectionStatus,
            message: errMsg,
          };
        }

        const wc = current.wecom;
        if (wc.mode === "webhook") {
          const valid = Boolean(wc.webhookUrl && /^https?:\/\//i.test(wc.webhookUrl));
          const status: ImConnectionStatus = valid ? "connected" : "error";
          const msg = valid
            ? "企微群机器人 Webhook 格式校验通过，可用于单向巡检与日报推送。"
            : "请填入合法的企微群机器人 Webhook URL（https://...）。";
          yield* saveStored({
            ...current,
            wecom: {
              ...wc,
              enabled: valid,
              status,
              ...(valid ? {} : { lastError: msg }),
              updatedAt: now,
            },
          }).pipe(Effect.ignore);
          return { ok: valid, status, message: msg };
        }

        if (wc.mode === "intranet_gateway") {
          const valid = Boolean(wc.gatewayUrl && /^wss?:\/\//i.test(wc.gatewayUrl));
          const status: ImConnectionStatus = valid ? "connected" : "error";
          const msg = valid
            ? "内网自托管网关地址格式有效，支持纯内网双向回调。"
            : "请填入内网 mx-im-gateway 的 WebSocket 地址（ws:// 或 wss://）。";
          yield* saveStored({
            ...current,
            wecom: {
              ...wc,
              enabled: valid,
              status,
              ...(valid ? {} : { lastError: msg }),
              updatedAt: now,
            },
          }).pipe(Effect.ignore);
          return { ok: valid, status, message: msg };
        }

        const hasCorp = Boolean(wc.corpId && wc.agentId && wc.secret);
        const status: ImConnectionStatus = hasCorp ? "connected" : "error";
        const msg = hasCorp
          ? "企微 MX Connect 双向参数已就绪，请将回调 URL 复制至企微后台完成绑定。"
          : "请先填写企业微信 CorpID、AgentID 与 Secret。";
        yield* saveStored({
          ...current,
          wecom: {
            ...wc,
            enabled: hasCorp,
            status,
            ...(hasCorp ? {} : { lastError: msg }),
            updatedAt: now,
          },
        }).pipe(Effect.ignore);
        return { ok: hasCorp, status, message: msg };
      });

      return {
        getChannels,
        upsertFeishu,
        upsertWecom,
        testConnection,
      } satisfies ImChannelServiceShape;
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));
}
