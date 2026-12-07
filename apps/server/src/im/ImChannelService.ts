import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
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

const WeComApiResponse = Schema.Struct({
  errcode: Schema.optional(Schema.Number),
  errmsg: Schema.optional(Schema.String),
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

export interface ImFeishuRuntimeConfig {
  readonly enabled: boolean;
  readonly appId: string;
  readonly appSecret?: string | undefined;
  readonly openApiBaseUrl?: string | undefined;
}

export interface ImChannelServiceShape {
  readonly getChannels: Effect.Effect<ImChannelsState, ImConnectorError>;
  readonly getFeishuRuntimeConfig: Effect.Effect<ImFeishuRuntimeConfig>;
  readonly subscribeFeishuRuntimeConfig: Stream.Stream<ImFeishuRuntimeConfig>;
  readonly updateFeishuStatus: (input: {
    readonly status: ImConnectionStatus;
    readonly lastError?: string;
  }) => Effect.Effect<void>;
  readonly sendWecomMarkdown: (content: string) => Effect.Effect<boolean>;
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
      const decodeWeComApi = Schema.decodeUnknownEffect(WeComApiResponse);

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

      const toFeishuRuntime = (stored: StoredImChannels): ImFeishuRuntimeConfig => ({
        enabled: stored.feishu.enabled,
        appId: stored.feishu.appId,
        ...(stored.feishu.appSecret !== undefined ? { appSecret: stored.feishu.appSecret } : {}),
        ...(stored.feishu.openApiBaseUrl !== undefined
          ? { openApiBaseUrl: stored.feishu.openApiBaseUrl }
          : {}),
      });

      const getFeishuRuntimeConfig: ImChannelServiceShape["getFeishuRuntimeConfig"] =
        SubscriptionRef.get(storedRef).pipe(Effect.map(toFeishuRuntime));

      const subscribeFeishuRuntimeConfig: ImChannelServiceShape["subscribeFeishuRuntimeConfig"] =
        Stream.concat(
          Stream.fromEffect(getFeishuRuntimeConfig),
          SubscriptionRef.changes(storedRef).pipe(Stream.map(toFeishuRuntime)),
        );

      const updateFeishuStatus: ImChannelServiceShape["updateFeishuStatus"] = Effect.fn(
        "ImChannelService.updateFeishuStatus",
      )(function* (input) {
        const current = yield* SubscriptionRef.get(storedRef);
        const now = yield* nowIso();
        const { lastError: _prevErr, ...restFeishu } = current.feishu;
        yield* saveStored({
          ...current,
          feishu: {
            ...restFeishu,
            status: input.status,
            ...(input.lastError !== undefined ? { lastError: input.lastError } : {}),
            updatedAt: now,
          },
        }).pipe(Effect.ignore);
      });

      const sendWecomMarkdown: ImChannelServiceShape["sendWecomMarkdown"] = Effect.fn(
        "ImChannelService.sendWecomMarkdown",
      )(function* (content) {
        const current = yield* SubscriptionRef.get(storedRef);
        if (!current.wecom.enabled || current.wecom.mode !== "webhook") return false;
        const url = current.wecom.webhookUrl?.trim();
        if (!url || !/^https?:\/\//i.test(url)) return false;
        const outcome = yield* HttpClientRequest.post(url).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            msgtype: "markdown",
            markdown: { content },
          }),
          httpClient.execute,
          Effect.flatMap((res) => res.json),
          Effect.flatMap((json) => decodeWeComApi(json)),
          Effect.timeout("8 seconds"),
          Effect.result,
        );
        return outcome._tag === "Success" && outcome.success.errcode === 0;
      });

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
          const webhookUrl = wc.webhookUrl?.trim() ?? "";
          if (!/^https?:\/\//i.test(webhookUrl)) {
            const msg = "请填入合法的企微群机器人 Webhook URL（https://...）。";
            yield* saveStored({
              ...current,
              wecom: { ...wc, enabled: false, status: "error", lastError: msg, updatedAt: now },
            }).pipe(Effect.ignore);
            return { ok: false, status: "error" as ImConnectionStatus, message: msg };
          }
          const verifyOutcome = yield* HttpClientRequest.post(webhookUrl).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              msgtype: "text",
              text: { content: "[MX Code] 企业微信群机器人连接测试成功。" },
            }),
            httpClient.execute,
            Effect.flatMap((res) => res.json),
            Effect.flatMap((json) => decodeWeComApi(json)),
            Effect.timeout("8 seconds"),
            Effect.result,
          );
          if (verifyOutcome._tag === "Success" && verifyOutcome.success.errcode === 0) {
            const okMsg = "企微群机器人测试消息发送成功，Webhook 已就绪。";
            yield* saveStored({
              ...current,
              wecom: { ...wc, enabled: true, status: "connected", updatedAt: now },
            }).pipe(Effect.ignore);
            return { ok: true, status: "connected" as ImConnectionStatus, message: okMsg };
          }
          const failReason =
            verifyOutcome._tag === "Failure"
              ? String(verifyOutcome.failure)
              : (verifyOutcome.success.errmsg ??
                `errcode=${verifyOutcome.success.errcode ?? "unknown"}`);
          const errMsg = `企微 Webhook 校验未通过：${failReason}`;
          yield* saveStored({
            ...current,
            wecom: { ...wc, enabled: false, status: "error", lastError: errMsg, updatedAt: now },
          }).pipe(Effect.ignore);
          return { ok: false, status: "error" as ImConnectionStatus, message: errMsg };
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

        if (!wc.corpId || !wc.agentId || !wc.secret) {
          const errMsg = "请先填写企业微信 CorpID、AgentID 与 Secret。";
          yield* saveStored({
            ...current,
            wecom: { ...wc, enabled: false, status: "error", lastError: errMsg, updatedAt: now },
          }).pipe(Effect.ignore);
          return { ok: false, status: "error" as ImConnectionStatus, message: errMsg };
        }
        const tokenUrl = `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${encodeURIComponent(wc.corpId)}&corpsecret=${encodeURIComponent(wc.secret)}`;
        const corpOutcome = yield* HttpClientRequest.get(tokenUrl).pipe(
          httpClient.execute,
          Effect.flatMap((res) => res.json),
          Effect.flatMap((json) => decodeWeComApi(json)),
          Effect.timeout("8 seconds"),
          Effect.result,
        );
        if (corpOutcome._tag === "Success" && corpOutcome.success.errcode === 0) {
          const okMsg = "企微 CorpID/Secret 鉴权通过，请将回调 URL 复制至企微后台完成绑定。";
          yield* saveStored({
            ...current,
            wecom: { ...wc, enabled: true, status: "connected", updatedAt: now },
          }).pipe(Effect.ignore);
          return { ok: true, status: "connected" as ImConnectionStatus, message: okMsg };
        }
        const corpFail =
          corpOutcome._tag === "Failure"
            ? String(corpOutcome.failure)
            : (corpOutcome.success.errmsg ?? `errcode=${corpOutcome.success.errcode ?? "unknown"}`);
        const corpErr = `企微应用凭证校验未通过：${corpFail}`;
        yield* saveStored({
          ...current,
          wecom: { ...wc, enabled: false, status: "error", lastError: corpErr, updatedAt: now },
        }).pipe(Effect.ignore);
        return { ok: false, status: "error" as ImConnectionStatus, message: corpErr };
      });

      return {
        getChannels,
        getFeishuRuntimeConfig,
        subscribeFeishuRuntimeConfig,
        updateFeishuStatus,
        sendWecomMarkdown,
        upsertFeishu,
        upsertWecom,
        testConnection,
      } satisfies ImChannelServiceShape;
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));
}
