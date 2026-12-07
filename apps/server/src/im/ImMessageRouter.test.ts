import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import { BotService } from "../bots/BotService.ts";
import { decodeFeishuFrame, encodeFeishuFrame } from "./FeishuWsFrame.ts";
import { ImMessageRouter } from "./ImMessageRouter.ts";

it("round-trips Feishu pbbp2 binary WebSocket frames cleanly", () => {
  const payload = new TextEncoder().encode('{"type":"ping"}');
  const encoded = encodeFeishuFrame({
    seqId: 42n,
    logId: 99n,
    service: 1,
    method: 0,
    headers: [{ key: "type", value: "ping" }],
    payload,
  });
  const decoded = decodeFeishuFrame(encoded);
  assert.strictEqual(decoded.seqId, 42n);
  assert.strictEqual(decoded.logId, 99n);
  assert.strictEqual(decoded.service, 1);
  assert.strictEqual(decoded.method, 0);
  assert.strictEqual(decoded.headers[0]?.key, "type");
  assert.strictEqual(decoded.headers[0]?.value, "ping");
  assert.strictEqual(new TextDecoder().decode(decoded.payload), '{"type":"ping"}');
});

it.effect(
  "routes Feishu @mentions to active Bot and resolves card approval callbacks idempotently",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-router-test-" });
      const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
        Layer.provide(NodeServices.layer),
      );
      const botLayer = BotService.layer.pipe(
        Layer.provideMerge(serverConfigLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );
      const routerLayer = ImMessageRouter.layer.pipe(Layer.provideMerge(botLayer));

      yield* Effect.gen(function* () {
        const bots = yield* BotService;
        const router = yield* ImMessageRouter;

        const { bot } = yield* bots.upsert({
          name: "数据平台运维 Bot",
          soul: "处理 BI 权限",
          primaryModel: "claude-sonnet",
          permissionMode: "read_only",
          mcpPolicies: [],
          imChannels: ["feishu"],
        });

        const msgRes = yield* router.handleEvent({
          kind: "im.message.receive_v1",
          chatId: "oc_123",
          messageId: "om_456",
          senderName: "李四",
          text: "@_user_1 帮我查一下销售看板角色",
        });
        assert.strictEqual(msgRes.handled, true);
        assert.strictEqual(msgRes.botId, bot.id);
        assert.include(msgRes.replyText ?? "", "帮我查一下销售看板角色");

        const approval = yield* bots.requestApproval({
          botId: bot.id,
          title: "加人审批",
          summary: "加李四到销售看板",
          toolName: "finebi_role_add_users",
          argumentsPreview: "{}",
          requestedBy: "飞书-李四",
        });

        const cardRes = yield* router.handleEvent({
          kind: "card.action.trigger",
          operatorName: "管理员周工",
          actionValue: `approval_approve:${bot.id}:${approval.id}`,
        });
        assert.strictEqual(cardRes.handled, true);
        assert.include(cardRes.replyText ?? "", "确认批准");

        // Second click must be rejected idempotently
        const duplicateClick = yield* router.handleEvent({
          kind: "card.action.trigger",
          operatorName: "管理员周工",
          actionValue: `approval_approve:${bot.id}:${approval.id}`,
        });
        assert.strictEqual(duplicateClick.handled, false);
      }).pipe(Effect.provide(routerLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);
