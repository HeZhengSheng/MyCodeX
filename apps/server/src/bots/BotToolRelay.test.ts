import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import { BotService } from "./BotService.ts";
import { BotToolRelay } from "./BotToolRelay.ts";

it.effect("resolves MCP relay credentials only for active Bot sessions", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-relay-test-" });
    const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
      Layer.provide(NodeServices.layer),
    );
    const botLayer = BotService.layer.pipe(
      Layer.provideMerge(serverConfigLayer),
      Layer.provideMerge(NodeCrypto.layer),
      Layer.provideMerge(NodeServices.layer),
    );
    const relayLayer = BotToolRelay.layer.pipe(
      Layer.provideMerge(botLayer),
      Layer.provideMerge(NodeCrypto.layer),
    );

    yield* Effect.gen(function* () {
      const bots = yield* BotService;
      const relay = yield* BotToolRelay;

      const { bot } = yield* bots.upsert({
        name: "运维 Bot",
        soul: "处理 BI 权限。",
        primaryModel: "claude-sonnet",
        imChannels: ["feishu"],
      });

      const { grantId, bearerToken } = yield* relay.issueGrant({
        botId: bot.id,
        serverName: "finebi-roles",
        upstreamHeaders: { cookie: "FINEBI_SESSION=top_secret_cookie" },
      });

      assert.strictEqual(
        (yield* relay.resolveHttpTarget(bearerToken))?.upstreamHeaders.cookie,
        "FINEBI_SESSION=top_secret_cookie",
      );
      assert.isNull(yield* relay.resolveHttpTarget("invalid-token"));
      yield* bots.setPaused({ id: bot.id, paused: true });
      assert.isNull(yield* relay.resolveHttpTarget(bearerToken));
      yield* bots.setPaused({ id: bot.id, paused: false });
      yield* relay.revokeGrant(grantId);
      assert.isNull(yield* relay.resolveHttpTarget(bearerToken));
    }).pipe(Effect.provide(relayLayer));
  }).pipe(Effect.provide(NodeServices.layer)),
);
