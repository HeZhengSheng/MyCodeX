import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import { ImChannelService } from "./ImChannelService.ts";

it.effect("stores feishu/wecom configs with redacted secrets and validates connection inputs", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-im-test-" });
    const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
      Layer.provide(NodeServices.layer),
    );
    const imLayer = ImChannelService.layer.pipe(
      Layer.provideMerge(serverConfigLayer),
      Layer.provideMerge(NodeServices.layer),
    );

    yield* Effect.gen(function* () {
      const im = yield* ImChannelService;
      const initial = yield* im.getChannels;
      assert.strictEqual(initial.feishu.hasAppSecret, false);
      assert.strictEqual(initial.wecom.mode, "webhook");

      const afterFeishu = yield* im.upsertFeishu({
        enabled: true,
        appId: "cli_test_123",
        appSecret: "super_secret_value",
      });
      assert.strictEqual(afterFeishu.feishu.appId, "cli_test_123");
      assert.strictEqual(afterFeishu.feishu.hasAppSecret, true);
      assert.isFalse("appSecret" in afterFeishu.feishu);

      const afterWecom = yield* im.upsertWecom({
        enabled: true,
        mode: "intranet_gateway",
        gatewayUrl: "wss://im-gw.internal.corp/ws",
      });
      assert.strictEqual(afterWecom.wecom.mode, "intranet_gateway");
      const testRes = yield* im.testConnection({ channel: "wecom" });
      assert.strictEqual(testRes.ok, true);
      assert.strictEqual(testRes.status, "connected");
    }).pipe(Effect.provide(imLayer));
  }).pipe(Effect.provide(NodeServices.layer)),
);
