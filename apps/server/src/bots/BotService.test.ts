import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { BotService } from "./BotService.ts";

it.effect("creates a non-git bot workspace with cold-start guardrails and toggles pause", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bots-test-" });
    const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
      Layer.provide(NodeServices.layer),
    );
    const botLayer = BotService.layer.pipe(
      Layer.provideMerge(serverConfigLayer),
      Layer.provideMerge(NodeCrypto.layer),
      Layer.provideMerge(NodeServices.layer),
    );

    yield* Effect.gen(function* () {
      const bots = yield* BotService;
      const created = yield* bots.upsert({
        name: "数据平台运维 Bot",
        soul: "协助团队审批 FineBI 角色与巡检 FDL 告警。",
        primaryModel: "claude-sonnet",
        fallbackModel: "deepseek-chat",
        permissionMode: "read_only",
        mcpPolicies: [
          {
            serverName: "finebi-roles",
            readOnlyOnly: false,
            requireApprovalTools: ["finebi_role_add_users"],
          },
        ],
        imChannels: ["feishu"],
      });

      assert.strictEqual(created.bot.name, "数据平台运维 Bot");
      assert.strictEqual(created.bot.paused, false);
      assert.strictEqual(created.bot.permissionMode, "read_only");
      assert.isTrue(yield* fs.exists(path.join(created.bot.workspaceDir, "SOUL.md")));
      assert.isTrue(yield* fs.exists(path.join(created.bot.workspaceDir, "knowledge")));
      assert.isTrue(yield* fs.exists(path.join(created.bot.workspaceDir, "MEMORY.md")));
      const soulContent = yield* fs.readFileString(path.join(created.bot.workspaceDir, "SOUL.md"));
      assert.include(soulContent, "## Never");

      const paused = yield* bots.setPaused({ id: created.bot.id, paused: true });
      assert.strictEqual(paused.bot.paused, true);

      const removed = yield* bots.remove({ id: created.bot.id });
      assert.strictEqual(removed.deleted, true);
      assert.isFalse(yield* fs.exists(created.bot.workspaceDir));
    }).pipe(Effect.provide(botLayer));
  }).pipe(Effect.provide(NodeServices.layer)),
);
