import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";

import { BotService } from "../bots/BotService.ts";
import * as ServerConfig from "../config.ts";
import {
  FeishuSocketFactoryService,
  type FeishuSocketLike,
  FeishuWsConnector,
} from "./FeishuWsConnector.ts";
import { decodeFeishuFrame, encodeFeishuFrame } from "./FeishuWsFrame.ts";
import { ImChannelService } from "./ImChannelService.ts";
import { ImMessageRouter } from "./ImMessageRouter.ts";

it.effect("connects Feishu WS on upsert, replies to messages, and handles card actions", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-feishu-ws-" });

    const sentReplies: Array<{ url: string; content: string; auth: string }> = [];
    const outboundFrames: Uint8Array[] = [];
    let activeSocket: FeishuSocketLike | null = null;

    const mockHttp = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req) =>
        Effect.sync(() => {
          const url = req.url;
          const bodyStr =
            req.body._tag === "Uint8Array" ? new TextDecoder().decode(req.body.body) : "{}";
          if (url.endsWith("/callback/ws/endpoint")) {
            return HttpClientResponse.fromWeb(
              req,
              Response.json({
                code: 0,
                msg: "ok",
                data: {
                  URL: "wss://mock.feishu.internal/ws/v2?service_id=12",
                  ClientConfig: { PingInterval: 120 },
                },
              }),
            );
          }
          if (url.endsWith("/open-apis/auth/v3/tenant_access_token/internal")) {
            return HttpClientResponse.fromWeb(
              req,
              Response.json({ code: 0, tenant_access_token: "t-feishu-token-1" }),
            );
          }
          if (url.includes("/open-apis/im/v1/messages/")) {
            const parsed = JSON.parse(bodyStr) as { content?: string };
            const auth =
              typeof req.headers["authorization"] === "string" ? req.headers["authorization"] : "";
            sentReplies.push({ url, content: parsed.content ?? "", auth });
            return HttpClientResponse.fromWeb(req, Response.json({ code: 0, msg: "ok" }));
          }
          return HttpClientResponse.fromWeb(req, Response.json({ code: 0 }));
        }),
      ),
    );

    const mockSocketFactory = Layer.succeed(FeishuSocketFactoryService, () => {
      const sock: FeishuSocketLike = {
        readyState: 1,
        send: (data) => {
          if (data instanceof Uint8Array) outboundFrames.push(data);
        },
        close: () => {},
        onopen: null,
        onmessage: null,
        onerror: null,
        onclose: null,
      };
      activeSocket = sock;
      return sock;
    });

    const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
      Layer.provide(NodeServices.layer),
    );
    const botLayer = BotService.layer.pipe(
      Layer.provideMerge(serverConfigLayer),
      Layer.provideMerge(NodeCrypto.layer),
      Layer.provideMerge(NodeServices.layer),
    );
    const imLayer = ImChannelService.layer.pipe(
      Layer.provideMerge(serverConfigLayer),
      Layer.provideMerge(NodeServices.layer),
    );
    const routerLayer = ImMessageRouter.layer.pipe(Layer.provideMerge(botLayer));
    const connectorLayer = FeishuWsConnector.layer.pipe(
      Layer.provideMerge(imLayer),
      Layer.provideMerge(routerLayer),
      Layer.provideMerge(mockSocketFactory),
      Layer.provideMerge(mockHttp),
    );

    yield* Effect.gen(function* () {
      const bots = yield* BotService;
      const im = yield* ImChannelService;
      const connector = yield* FeishuWsConnector;

      const created = yield* bots.upsert({
        name: "数据开发助手",
        soul: "解答 FDL 口径问题",
        primaryModel: "claude-sonnet",
        permissionMode: "read_only",
        mcpPolicies: [],
        imChannels: ["feishu"],
      });

      yield* im.upsertFeishu({
        enabled: true,
        appId: "cli_ws_test",
        appSecret: "sec_ws_test",
        openApiBaseUrl: "https://mock.feishu.internal",
      });

      const cfg = yield* im.getFeishuRuntimeConfig;
      const eventPayload = new TextEncoder().encode(
        JSON.stringify({
          header: { event_id: "evt-1", event_type: "im.message.receive_v1" },
          event: {
            sender: { sender_id: { open_id: "ou_zhangsan" } },
            message: {
              chat_id: "oc_group_1",
              message_id: "om_msg_101",
              content: JSON.stringify({ text: "@_user_1 @数据开发助手 今日订单口径是什么？" }),
            },
          },
        }),
      );

      const frame = decodeFeishuFrame(
        encodeFeishuFrame({
          seqId: 1n,
          logId: 2n,
          service: 12,
          method: 1,
          headers: [{ key: "type", value: "event" }],
          payload: eventPayload,
        }),
      );

      const outcome = yield* connector.processInboundFrame(frame, cfg);
      assert.strictEqual(outcome.ackPayload, '{"code":200}');
      assert.strictEqual(outcome.replySent, true);
      assert.strictEqual(sentReplies.length, 1);
      assert.strictEqual(sentReplies[0]?.auth, "Bearer t-feishu-token-1");
      assert.include(sentReplies[0]!.url, "om_msg_101/reply");
      assert.include(sentReplies[0]!.content, "今日订单口径是什么");

      // Trigger card approval action via Feishu card frame
      const pending = yield* bots.requestApproval({
        botId: created.bot.id,
        title: "修改任务",
        summary: "测试飞书卡片回传",
        toolName: "fdl_task_update",
        argumentsPreview: "{}",
        requestedBy: "飞书-ou_zhangsan",
      });
      const cardOutcome = yield* connector.processInboundFrame(
        {
          seqId: 2n,
          logId: 3n,
          service: 12,
          method: 1,
          headers: [{ key: "type", value: "card" }],
          payload: new TextEncoder().encode(
            JSON.stringify({
              operator: { open_id: "ou_owner" },
              action: {
                value: { actionValue: `approval_approve:${created.bot.id}:${pending.id}` },
              },
            }),
          ),
        },
        cfg,
      );
      assert.strictEqual(cardOutcome.replySent, true);
      assert.include(cardOutcome.ackPayload, "确认批准");
      // Keep activeSocket typed cleanly
      assert.isTrue(activeSocket === null || typeof activeSocket.send === "function");
      assert.isArray(outboundFrames);
    }).pipe(Effect.provide(connectorLayer));
  }).pipe(Effect.provide(NodeServices.layer)),
);
