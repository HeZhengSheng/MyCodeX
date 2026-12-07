import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import { BotService } from "./BotService.ts";
import { BotToolRelay } from "./BotToolRelay.ts";

it.effect(
  "isolates upstream secrets, blocks CSRF origin, and gates write tools behind approval",
  () =>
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

        const { bearerToken } = yield* relay.issueGrant({
          botId: bot.id,
          serverName: "finebi-roles",
          upstreamHeaders: { cookie: "FINEBI_SESSION=top_secret_cookie" },
        });

        // 1. Browser Origin header must be rejected
        const csrfBlocked = yield* relay.authorizeToolCall({
          token: bearerToken,
          originHeader: "https://evil.example",
          toolName: "finebi_roles_find",
          argumentsPreview: "{}",
          actorRole: "member",
          actorName: "飞书-李四",
        });
        assert.strictEqual(csrfBlocked.allowed, false);
        if (!csrfBlocked.allowed) assert.strictEqual(csrfBlocked.status, 403);

        // 2. Read-only tool allowed & injects secret header
        const readAllowed = yield* relay.authorizeToolCall({
          token: bearerToken,
          toolName: "finebi_roles_find",
          argumentsPreview: '{"keyword":"销售"}',
          actorRole: "member",
          actorName: "飞书-李四",
        });
        assert.strictEqual(readAllowed.allowed, true);
        if (readAllowed.allowed) {
          assert.strictEqual(
            readAllowed.injectedHeaders.cookie,
            "FINEBI_SESSION=top_secret_cookie",
          );
        }

        // 3. Write tool triggers 409 approval gate, then succeeds once approved
        const writePending = yield* relay.authorizeToolCall({
          token: bearerToken,
          toolName: "finebi_role_add_users",
          argumentsPreview: '{"users":["lisi"]}',
          actorRole: "member",
          actorName: "飞书-李四",
        });
        assert.strictEqual(writePending.allowed, false);
        if (!writePending.allowed) {
          assert.strictEqual(writePending.status, 409);
          assert.isDefined(writePending.approvalId);

          yield* bots.decideApproval({
            botId: bot.id,
            approvalId: writePending.approvalId!,
            decision: "approved",
          });

          const writeApproved = yield* relay.authorizeToolCall({
            token: bearerToken,
            toolName: "finebi_role_add_users",
            argumentsPreview: '{"users":["lisi"]}',
            actorRole: "member",
            actorName: "飞书-李四",
            approvalId: writePending.approvalId!,
          });
          assert.strictEqual(writeApproved.allowed, true);
        }
      }).pipe(Effect.provide(relayLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);
