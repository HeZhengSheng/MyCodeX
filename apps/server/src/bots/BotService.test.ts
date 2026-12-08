import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { BotService } from "./BotService.ts";
import { formatBotDispatchResults } from "./BotDispatch.ts";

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

      // Verify subscribeList emits initial snapshot + live changes
      const subscribed = yield* Deferred.make<void>();
      const collected = yield* bots.subscribeList().pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);
      const removed = yield* bots.remove({ id: created.bot.id });
      assert.strictEqual(removed.deleted, true);
      assert.isFalse(yield* fs.exists(created.bot.workspaceDir));

      const snapshots = Array.from(yield* Fiber.join(collected));
      assert.strictEqual(snapshots[0]?.bots.length, 1);
      assert.strictEqual(snapshots[1]?.bots.length, 0);
    }).pipe(Effect.provide(botLayer));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "fans out Bot mentions with inherited history, then returns replies to the source Bot",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-collaboration-test-" });
      const layer = BotService.layer.pipe(
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const create = (name: string) =>
          service
            .upsert({
              name,
              soul: "private source instructions",
              primaryModel: "mock",
              permissionMode: "read_only",
              mcpPolicies: [],
              imChannels: [],
            })
            .pipe(Effect.map(({ bot }) => bot));
        const a = yield* create("Source");
        const b = yield* create("Paused reviewer");
        const c = yield* create("Active reviewer");
        yield* service.recordMessage({
          botId: a.id,
          role: "user",
          sender: "Owner",
          text: "Prior constraint",
        });
        yield* service.setPaused({ id: b.id, paused: true });

        yield* service.registerTurnExecutor((input) =>
          Effect.gen(function* () {
            if (input.dispatch) {
              assert.include(
                input.dispatch.context.recentMessages.map((message) => message.text),
                "Prior constraint",
              );
              assert.notInclude(
                input.dispatch.context.recentMessages.map((message) => message.text),
                a.soul,
              );
              if (input.bot.id === c.id) {
                const loop = yield* service.dispatch({
                  context: input.dispatch.context,
                  parent: input.dispatch,
                  request: "Try a cycle",
                  botIds: [a.id],
                  sender: input.sender,
                });
                assert.strictEqual(loop[0]?.status, "failed");
                const decision = yield* Deferred.make<"approved" | "rejected">();
                const approval = yield* service.requestApproval({
                  botId: c.id,
                  title: "Approve",
                  summary: "Confirm a tool call",
                  requestedBy: "Owner",
                  argumentsPreview: "{}",
                  toolName: "mock_write",
                  dispatchId: input.dispatch.card.id,
                });
                yield* service.registerApprovalWaiter(approval.id, (value) =>
                  Deferred.succeed(decision, value).pipe(Effect.asVoid),
                );
                assert.strictEqual(yield* Deferred.await(decision), "approved");
              }
            } else {
              assert.include(
                input.userText,
                formatBotDispatchResults(
                  (yield* service.list).dispatches?.filter((card) => !card.parentId) ?? [],
                ),
              );
              assert.include(input.userText, "Paused reviewer result");
              assert.include(input.userText, "Active reviewer result");
            }
            yield* service.recordMessage({
              botId: input.bot.id,
              messageId: input.replyMessageId,
              role: "bot",
              sender: input.bot.name,
              text: `${input.bot.name} result`,
            });
          }),
        );

        const sending = yield* service
          .sendMessage({
            botId: a.id,
            mentions: [b, c, b].map(({ id, mentionToken }) => ({
              botId: id,
              token: mentionToken!,
            })),
            text: "Check the constraint",
          })
          .pipe(Effect.forkChild);
        const ready = yield* service.subscribeList().pipe(
          Stream.filter(
            ({ bots, dispatches }) =>
              !!dispatches?.some((card) => card.botId === b.id && card.status === "paused") &&
              !!bots
                .find((bot) => bot.id === c.id)
                ?.approvals.some((approval) => approval.status === "pending"),
          ),
          Stream.runHead,
        );
        if (ready._tag === "None") return yield* Effect.die("Expected collaboration state");
        const approval = ready.value.bots.find((bot) => bot.id === c.id)!.approvals[0]!;
        assert.isTrue(ready.value.dispatches?.some((card) => card.id === approval.dispatchId));
        yield* service.decideApproval({
          botId: c.id,
          approvalId: approval.id,
          decision: "approved",
        });
        const paused = ready.value.dispatches!.find((card) => card.botId === b.id)!;
        yield* service.dispatchAction({ id: paused.id, action: "resume" });
        const { bot } = yield* Fiber.join(sending);
        assert.strictEqual(bot.messages.at(-1)?.text, "Source result");
        const { dispatches } = yield* service.list;
        assert.strictEqual(dispatches?.filter((card) => card.status === "completed").length, 2);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);
