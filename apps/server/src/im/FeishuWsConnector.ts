import type { BotApprovalRequest } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";

import { decodeFeishuFrame, encodeFeishuFrame, type FeishuWsFrame } from "./FeishuWsFrame.ts";
import { ImChannelService, type ImFeishuRuntimeConfig } from "./ImChannelService.ts";
import { ImMessageRouter } from "./ImMessageRouter.ts";

const WsEndpointResponseSchema = Schema.Struct({
  code: Schema.optional(Schema.Number),
  msg: Schema.optional(Schema.String),
  data: Schema.optional(
    Schema.Struct({
      URL: Schema.String,
      ClientConfig: Schema.optional(
        Schema.Struct({
          ReconnectCount: Schema.optional(Schema.Number),
          ReconnectInterval: Schema.optional(Schema.Number),
          PingInterval: Schema.optional(Schema.Number),
        }),
      ),
    }),
  ),
});

const FeishuTenantTokenSchema = Schema.Struct({
  code: Schema.optional(Schema.Number),
  tenant_access_token: Schema.optional(Schema.String),
});

const UnknownJsonCodec = Schema.fromJsonString(Schema.Unknown);
const decodeUnknownJson = Schema.decodeEffect(UnknownJsonCodec);
const encodeUnknownJson = Schema.encodeEffect(UnknownJsonCodec);
const decodeEndpoint = Schema.decodeUnknownEffect(WsEndpointResponseSchema);
const decodeTenantToken = Schema.decodeUnknownEffect(FeishuTenantTokenSchema);

export interface FeishuSocketLike {
  readonly readyState: number;
  readonly send: (data: Uint8Array | string) => void;
  readonly close: () => void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { readonly data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
}

export type FeishuSocketFactory = (url: string) => FeishuSocketLike;

const defaultSocketFactory: FeishuSocketFactory = (url) =>
  new globalThis.WebSocket(url) as unknown as FeishuSocketLike;

export class FeishuSocketFactoryService extends Context.Service<
  FeishuSocketFactoryService,
  FeishuSocketFactory
>()("t3/im/FeishuWsConnector/FeishuSocketFactoryService") {
  static readonly layerDefault = Layer.succeed(FeishuSocketFactoryService, defaultSocketFactory);
}

export interface FeishuWsConnectorShape {
  readonly processInboundFrame: (
    frame: FeishuWsFrame,
    config: ImFeishuRuntimeConfig,
  ) => Effect.Effect<{
    readonly ackPayload: string;
    readonly replySent: boolean;
  }>;
}

function getHeader(frame: FeishuWsFrame, key: string): string | undefined {
  return frame.headers.find((h) => h.key === key)?.value;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function buildApprovalCardJson(approval: BotApprovalRequest): Record<string, unknown> {
  return {
    config: { wide_screen_mode: true },
    header: {
      template: "orange",
      title: { tag: "plain_text", content: `Needs You · ${approval.title}` },
    },
    elements: [
      {
        tag: "markdown",
        content: `**发起方**：${approval.requestedBy}\n**工具**：\`${approval.toolName}\`\n**说明**：${approval.summary}`,
      },
      {
        tag: "action",
        actions: [
          {
            tag: "button",
            text: { tag: "plain_text", content: "✓ 确认执行" },
            type: "primary",
            value: {
              actionValue: `approval_approve:${approval.botId}:${approval.id}`,
            },
          },
          {
            tag: "button",
            text: { tag: "plain_text", content: "✕ 拒绝" },
            type: "danger",
            value: {
              actionValue: `approval_reject:${approval.botId}:${approval.id}`,
            },
          },
        ],
      },
    ],
  };
}

export class FeishuWsConnector extends Context.Service<FeishuWsConnector, FeishuWsConnectorShape>()(
  "t3/im/FeishuWsConnector",
) {
  static readonly layer = Layer.effect(
    FeishuWsConnector,
    Effect.gen(function* () {
      const imChannels = yield* ImChannelService;
      const router = yield* ImMessageRouter;
      const httpClient = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
      const createSocket = yield* FeishuSocketFactoryService;
      const runtimeScope = yield* Scope.Scope;

      const seenEventIds = new Set<string>();
      const chunkCache = new Map<string, { total: number; parts: Array<Uint8Array | undefined> }>();
      let cachedToken: { appId: string; token: string; expiresAtMs: number } | null = null;

      const rememberSeen = (id: string): boolean => {
        if (seenEventIds.has(id)) return false;
        seenEventIds.add(id);
        if (seenEventIds.size > 500) {
          const first = seenEventIds.values().next().value;
          if (first) seenEventIds.delete(first);
        }
        return true;
      };

      const fetchTenantToken = Effect.fn("FeishuWsConnector.fetchTenantToken")(function* (
        cfg: ImFeishuRuntimeConfig,
      ) {
        if (!cfg.appId || !cfg.appSecret) return undefined;
        const now = yield* Clock.currentTimeMillis;
        if (
          cachedToken &&
          cachedToken.appId === cfg.appId &&
          cachedToken.expiresAtMs > now + 60_000
        ) {
          return cachedToken.token;
        }
        const base = (cfg.openApiBaseUrl ?? "https://open.feishu.cn").replace(/\/+$/, "");
        const res = yield* HttpClientRequest.post(
          `${base}/open-apis/auth/v3/tenant_access_token/internal`,
        ).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            app_id: cfg.appId,
            app_secret: cfg.appSecret,
          }),
          httpClient.execute,
          Effect.flatMap((r) => r.json),
          Effect.flatMap((j) => decodeTenantToken(j)),
          Effect.timeout("8 seconds"),
          Effect.result,
        );
        if (res._tag === "Success" && res.success.code === 0 && res.success.tenant_access_token) {
          cachedToken = {
            appId: cfg.appId,
            token: res.success.tenant_access_token,
            expiresAtMs: now + 90 * 60_000,
          };
          return cachedToken.token;
        }
        return undefined;
      });

      const sendFeishuMessageReply = Effect.fn("FeishuWsConnector.sendFeishuMessageReply")(
        function* (input: {
          readonly config: ImFeishuRuntimeConfig;
          readonly messageId: string;
          readonly replyText: string;
          readonly pendingApproval?: BotApprovalRequest;
        }) {
          const token = yield* fetchTenantToken(input.config);
          if (!token) return false;
          const base = (input.config.openApiBaseUrl ?? "https://open.feishu.cn").replace(
            /\/+$/,
            "",
          );

          const textContent = yield* encodeUnknownJson({ text: input.replyText }).pipe(
            Effect.orElseSucceed(() => "{}"),
          );
          const textOutcome = yield* HttpClientRequest.post(
            `${base}/open-apis/im/v1/messages/${encodeURIComponent(input.messageId)}/reply`,
          ).pipe(
            HttpClientRequest.setHeader("authorization", `Bearer ${token}`),
            HttpClientRequest.bodyJsonUnsafe({
              msg_type: "text",
              content: textContent,
            }),
            httpClient.execute,
            Effect.timeout("10 seconds"),
            Effect.result,
          );

          if (input.pendingApproval) {
            const cardContent = yield* encodeUnknownJson(
              buildApprovalCardJson(input.pendingApproval),
            ).pipe(Effect.orElseSucceed(() => "{}"));
            yield* HttpClientRequest.post(
              `${base}/open-apis/im/v1/messages/${encodeURIComponent(input.messageId)}/reply`,
            ).pipe(
              HttpClientRequest.setHeader("authorization", `Bearer ${token}`),
              HttpClientRequest.bodyJsonUnsafe({
                msg_type: "interactive",
                content: cardContent,
              }),
              httpClient.execute,
              Effect.timeout("10 seconds"),
              Effect.ignore,
            );
          }

          return textOutcome._tag === "Success";
        },
      );

      const processInboundFrame: FeishuWsConnectorShape["processInboundFrame"] = Effect.fn(
        "FeishuWsConnector.processInboundFrame",
      )(function* (frame, config) {
        if (!frame.payload || frame.payload.length === 0) {
          return { ackPayload: '{"code":200}', replySent: false };
        }
        const rawText = new TextDecoder().decode(frame.payload);
        const parsedOpt = yield* decodeUnknownJson(rawText).pipe(Effect.option);
        if (parsedOpt._tag === "None") {
          return { ackPayload: '{"code":200}', replySent: false };
        }
        const root = asRecord(parsedOpt.value);
        if (!root) {
          return { ackPayload: '{"code":200}', replySent: false };
        }

        const msgType = getHeader(frame, "type");
        if (msgType === "card") {
          const actionObj = asRecord(root["action"]);
          const actionValObj = asRecord(actionObj?.["value"]);
          const actionValue =
            asString(actionValObj?.["actionValue"]) ?? asString(actionObj?.["value"]) ?? "";
          const operatorObj = asRecord(root["operator"]);
          const operatorName =
            asString(operatorObj?.["open_id"]) ?? asString(operatorObj?.["user_id"]) ?? "飞书同事";
          if (!actionValue) {
            return { ackPayload: '{"code":200}', replySent: false };
          }
          const outcome = yield* router.handleEvent({
            kind: "card.action.trigger",
            operatorName,
            actionValue,
          });
          const ack = yield* encodeUnknownJson({
            toast: {
              type: outcome.handled ? "info" : "warning",
              content: outcome.replyText ?? "操作已处理",
            },
          }).pipe(Effect.orElseSucceed(() => '{"code":200}'));
          return { ackPayload: ack, replySent: outcome.handled };
        }

        const headerObj = asRecord(root["header"]);
        const eventType = asString(headerObj?.["event_type"]);
        const eventId = asString(headerObj?.["event_id"]);
        if (eventId && !rememberSeen(eventId)) {
          return { ackPayload: '{"code":200}', replySent: false };
        }

        if (eventType === "im.message.receive_v1") {
          const eventObj = asRecord(root["event"]);
          const messageObj = asRecord(eventObj?.["message"]);
          const senderObj = asRecord(eventObj?.["sender"]);
          const senderIdObj = asRecord(senderObj?.["sender_id"]);
          const chatId = asString(messageObj?.["chat_id"]) ?? "";
          const messageId = asString(messageObj?.["message_id"]) ?? "";
          const senderName =
            asString(senderIdObj?.["open_id"]) ?? asString(senderIdObj?.["user_id"]) ?? "飞书成员";
          const contentRaw = asString(messageObj?.["content"]) ?? "{}";
          const contentOpt = yield* decodeUnknownJson(contentRaw).pipe(Effect.option);
          const contentObj = contentOpt._tag === "Some" ? asRecord(contentOpt.value) : undefined;
          const text = asString(contentObj?.["text"]) ?? contentRaw;

          if (messageId && text) {
            const outcome = yield* router.handleEvent({
              kind: "im.message.receive_v1",
              chatId,
              messageId,
              senderName,
              text,
            });
            if (outcome.replyText) {
              const sent = yield* sendFeishuMessageReply({
                config,
                messageId,
                replyText: outcome.replyText,
                ...(outcome.pendingApproval ? { pendingApproval: outcome.pendingApproval } : {}),
              });
              return { ackPayload: '{"code":200}', replySent: sent };
            }
          }
        }

        return { ackPayload: '{"code":200}', replySent: false };
      });

      const reassemblePayload = (frame: FeishuWsFrame): Uint8Array | undefined => {
        if (!frame.payload) return undefined;
        const msgId = getHeader(frame, "message_id");
        const sum = Number(getHeader(frame, "sum") ?? "1");
        const seq = Number(getHeader(frame, "seq") ?? "0");
        if (!msgId || sum <= 1) return frame.payload;
        let bucket = chunkCache.get(msgId);
        if (!bucket) {
          bucket = { total: sum, parts: new Array<Uint8Array | undefined>(sum) };
          chunkCache.set(msgId, bucket);
        }
        bucket.parts[seq] = frame.payload;
        if (bucket.parts.some((p) => p === undefined)) {
          return undefined;
        }
        chunkCache.delete(msgId);
        const totalLength = bucket.parts.reduce((acc, p) => acc + (p?.length ?? 0), 0);
        const merged = new Uint8Array(totalLength);
        let offset = 0;
        for (const p of bucket.parts) {
          if (p) {
            merged.set(p, offset);
            offset += p.length;
          }
        }
        return merged;
      };

      const runSessionOnce = Effect.fn("FeishuWsConnector.runSessionOnce")(function* (
        cfg: ImFeishuRuntimeConfig,
      ) {
        const base = (cfg.openApiBaseUrl ?? "https://open.feishu.cn").replace(/\/+$/, "");
        const wsInfoOutcome = yield* HttpClientRequest.post(`${base}/callback/ws/endpoint`).pipe(
          HttpClientRequest.setHeader("locale", "zh"),
          HttpClientRequest.bodyJsonUnsafe({
            AppID: cfg.appId,
            AppSecret: cfg.appSecret,
          }),
          httpClient.execute,
          Effect.flatMap((res) => res.json),
          Effect.flatMap((json) => decodeEndpoint(json)),
          Effect.timeout("10 seconds"),
          Effect.result,
        );

        if (
          wsInfoOutcome._tag === "Failure" ||
          wsInfoOutcome.success.code !== 0 ||
          !wsInfoOutcome.success.data?.URL
        ) {
          const reason =
            wsInfoOutcome._tag === "Failure"
              ? String(wsInfoOutcome.failure)
              : (wsInfoOutcome.success.msg ?? "获取飞书长连接地址失败");
          yield* imChannels.updateFeishuStatus({ status: "error", lastError: reason });
          return;
        }

        const wsUrl = wsInfoOutcome.success.data.URL;
        const parsedUrl = new URL(wsUrl);
        const serviceId = Number(parsedUrl.searchParams.get("service_id") ?? "0");
        const pingSeconds = wsInfoOutcome.success.data.ClientConfig?.PingInterval ?? 120;

        type WsQueueItem =
          | { readonly _tag: "open" }
          | { readonly _tag: "message"; readonly data: unknown }
          | { readonly _tag: "error" }
          | { readonly _tag: "close" };

        const wsQueue = yield* Queue.unbounded<WsQueueItem>();
        const ws = createSocket(wsUrl);

        ws.onopen = () => {
          Queue.offerUnsafe(wsQueue, { _tag: "open" });
        };
        ws.onmessage = (ev) => {
          Queue.offerUnsafe(wsQueue, { _tag: "message", data: ev.data });
        };
        ws.onerror = () => {
          Queue.offerUnsafe(wsQueue, { _tag: "error" });
        };
        ws.onclose = () => {
          Queue.offerUnsafe(wsQueue, { _tag: "close" });
        };

        const cleanupSocket = Effect.sync(() => {
          ws.onopen = null;
          ws.onmessage = null;
          ws.onerror = null;
          ws.onclose = null;
          ws.close();
        });

        const pingFiber = yield* Effect.sync(() => {
          if (ws.readyState === 1) {
            ws.send(
              encodeFeishuFrame({
                seqId: 0n,
                logId: 0n,
                service: serviceId,
                method: 0,
                headers: [{ key: "type", value: "ping" }],
              }),
            );
          }
        }).pipe(
          Effect.repeat(Schedule.spaced(Duration.seconds(Math.max(10, pingSeconds)))),
          Effect.delay(Duration.seconds(Math.max(10, pingSeconds))),
          Effect.forkIn(runtimeScope),
        );

        yield* Effect.gen(function* () {
          while (true) {
            const ev = yield* Queue.take(wsQueue);
            if (ev._tag === "close") {
              break;
            }
            if (ev._tag === "open") {
              yield* imChannels.updateFeishuStatus({ status: "connected" });
              continue;
            }
            if (ev._tag === "error") {
              yield* imChannels.updateFeishuStatus({
                status: "error",
                lastError: "飞书 WebSocket 长连接异常断开",
              });
              continue;
            }
            const raw = ev.data;
            let bytes: Uint8Array | undefined;
            if (raw instanceof Uint8Array) {
              bytes = raw;
            } else if (raw instanceof ArrayBuffer) {
              bytes = new Uint8Array(raw);
            } else if (Buffer.isBuffer(raw)) {
              bytes = new Uint8Array(raw);
            }
            if (!bytes) continue;
            const frame = decodeFeishuFrame(bytes);
            if (frame.method !== 1) continue;
            const payload = reassemblePayload(frame);
            if (!payload) continue;
            const assembled: FeishuWsFrame = { ...frame, payload };
            const msgType = getHeader(assembled, "type");
            if (msgType !== "card" && ws.readyState === 1) {
              // Acknowledge Feishu event frames immediately within 3s so Feishu does not retry.
              ws.send(
                encodeFeishuFrame({
                  seqId: frame.seqId,
                  logId: frame.logId,
                  service: frame.service,
                  method: frame.method,
                  headers: [...frame.headers, { key: "biz_rt", value: "0" }],
                  payload: new TextEncoder().encode('{"code":200}'),
                }),
              );
            }
            const startedAt = yield* Clock.currentTimeMillis;
            yield* processInboundFrame(assembled, cfg).pipe(
              Effect.tap((res) =>
                Effect.gen(function* () {
                  const finishedAt = yield* Clock.currentTimeMillis;
                  if (msgType === "card" && ws.readyState === 1) {
                    const ackFrame = encodeFeishuFrame({
                      seqId: frame.seqId,
                      logId: frame.logId,
                      service: frame.service,
                      method: frame.method,
                      headers: [
                        ...frame.headers,
                        { key: "biz_rt", value: String(finishedAt - startedAt) },
                      ],
                      payload: new TextEncoder().encode(res.ackPayload),
                    });
                    ws.send(ackFrame);
                  }
                }),
              ),
              Effect.ignore,
              Effect.forkIn(runtimeScope),
            );
          }
        }).pipe(Effect.ensuring(Fiber.interrupt(pingFiber).pipe(Effect.andThen(cleanupSocket))));
      });

      let activeFiber: Fiber.Fiber<unknown, never> | null = null;
      let activeSignature = "";

      const stopActive = Effect.gen(function* () {
        if (activeFiber) {
          yield* Fiber.interrupt(activeFiber);
          activeFiber = null;
        }
        activeSignature = "";
      });

      yield* Effect.addFinalizer(() => stopActive);

      yield* imChannels.subscribeFeishuRuntimeConfig.pipe(
        Stream.runForEach((cfg) =>
          Effect.gen(function* () {
            const sig = `${String(cfg.enabled)}|${cfg.appId}|${cfg.appSecret ?? ""}|${cfg.openApiBaseUrl ?? ""}`;
            if (sig === activeSignature) return;
            yield* stopActive;
            activeSignature = sig;
            if (!cfg.enabled || !cfg.appId || !cfg.appSecret) {
              return;
            }
            activeFiber = yield* Effect.forever(
              runSessionOnce(cfg).pipe(
                Effect.andThen(Effect.sleep(Duration.seconds(5))),
                Effect.ignore,
              ),
            ).pipe(Effect.ignore, Effect.forkIn(runtimeScope));
          }),
        ),
        Effect.ignore,
        Effect.forkIn(runtimeScope),
      );

      return { processInboundFrame } satisfies FeishuWsConnectorShape;
    }),
  );
}
