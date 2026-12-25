import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ChatAttachmentId,
  RunId,
  ThreadId,
  TurnItemId,
  type ChatAttachment,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { createPendingAttachmentId, resolveAttachmentPath } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { BotService } from "./BotService.ts";

it.effect("creates a non-git bot workspace with the supplied instructions and toggles pause", () =>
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
        roleTitle: "数据平台运维",
        soul: "协助团队审批 FineBI 角色与巡检 FDL 告警。",
        primaryModel: "claude-sonnet",
        avatar: "mascot:E1",
        fallbackModel: "deepseek-chat",
      });

      assert.strictEqual(created.bot.name, "数据平台运维 Bot");
      assert.strictEqual(created.bot.roleTitle, "数据平台运维");
      assert.strictEqual(created.bot.paused, false);
      assert.isTrue(yield* fs.exists(path.join(created.bot.workspaceDir, "SOUL.md")));
      assert.isTrue(yield* fs.exists(path.join(created.bot.workspaceDir, "knowledge")));
      assert.isTrue(yield* fs.exists(path.join(created.bot.workspaceDir, "MEMORY.md")));
      const soulContent = yield* fs.readFileString(path.join(created.bot.workspaceDir, "SOUL.md"));
      assert.include(soulContent, created.bot.soul);
      assert.include(soulContent, "<!-- EVOLVED_SOUL: AUTO-MANAGED -->");
      assert.strictEqual(created.bot.avatar, "mascot:E1");
      const savedBot = JSON.parse(
        yield* fs.readFileString(path.join(created.bot.workspaceDir, "bot.json")),
      ) as { avatar?: unknown };
      assert.strictEqual(savedBot.avatar, "mascot:E1");

      const paused = yield* bots.setPaused({ id: created.bot.id, paused: true });
      assert.strictEqual(paused.bot.paused, true);
      assert.strictEqual(paused.bot.avatar, "mascot:E1");
      const updatedNoRole = yield* bots.upsert({
        id: created.bot.id,
        name: "数据平台运维 Bot",
        soul: created.bot.soul,
        primaryModel: created.bot.primaryModel,
        fallbackModel: created.bot.fallbackModel,
      });
      assert.strictEqual(updatedNoRole.bot.roleTitle, "数据平台运维");
      const clearedRole = yield* bots.upsert({
        id: created.bot.id,
        name: "数据平台运维 Bot",
        roleTitle: null,
        soul: created.bot.soul,
        primaryModel: created.bot.primaryModel,
        fallbackModel: created.bot.fallbackModel,
      });
      assert.isUndefined(clearedRole.bot.roleTitle);

      const second = yield* bots.upsert({
        name: "Second",
        soul: "Helper",
        primaryModel: "original",
      });
      const batch = yield* bots.bulkUpdateModels({
        botIds: [created.bot.id, second.bot.id],
        primaryModel: "new-model",
        reflectionModel: "review",
      });
      assert.strictEqual(batch.updatedCount, 2);
      assert.strictEqual((yield* bots.getStoredBot(created.bot.id)).fallbackModel, "deepseek-chat");
      yield* bots.bulkUpdateModels({
        botIds: [created.bot.id],
        fallbackModel: null,
        reflectionModel: null,
      });
      const changed = yield* bots.getStoredBot(created.bot.id);
      assert.strictEqual(changed.primaryModel, "new-model");
      assert.isTrue(changed.paused);
      assert.isUndefined(changed.fallbackModel);
      assert.isUndefined(changed.reflectionModel);
      assert.strictEqual((yield* bots.getStoredBot(second.bot.id)).reflectionModel, "review");
      yield* bots.remove({ id: second.bot.id });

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
  "fans out direct Bot mentions only to mentioned Bots, then carries replies into follow-up turns",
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
        yield* service.setPaused({ id: a.id, paused: true });
        yield* service.setPaused({ id: b.id, paused: true });

        let sourceTurns = 0;
        let seenFollowUpHistory: ReadonlyArray<string> = [];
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
                assert.strictEqual(loop[0]?.origin, "tool");
              }
            } else {
              sourceTurns += 1;
              seenFollowUpHistory =
                input.context?.recentMessages.map((message) => message.text) ?? [];
            }
            const reply = `${input.bot.name} result`;
            if (input.dispatch) {
              if (input.onDispatchProgress) {
                yield* input.onDispatchProgress(reply);
              }
              return reply;
            }
            yield* service.recordMessage({
              botId: input.bot.id,
              ...(input.sessionId ? { sessionId: input.sessionId } : {}),
              messageId: input.replyMessageId,
              role: "bot",
              sender: input.bot.name,
              text: reply,
            });
            return reply;
          }),
        );

        // Even while Source (a) is paused, direct @mentions dispatch to b and c without running a.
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
            ({ dispatches }) =>
              !!dispatches?.some((card) => card.botId === b.id && card.status === "paused"),
          ),
          Stream.runHead,
        );
        if (ready._tag === "None") return yield* Effect.die("Expected collaboration state");
        const paused = ready.value.dispatches!.find((card) => card.botId === b.id)!;
        assert.strictEqual(paused.origin, "mention");
        const collaboration = { kind: "collaboration", dispatchId: paused.id } as const;
        const prematureArchive = yield* Effect.result(
          service.setConversationArchived({
            botId: b.id,
            conversation: collaboration,
            archived: true,
          }),
        );
        assert.strictEqual(prematureArchive._tag, "Failure");
        yield* service.dispatchAction({ id: paused.id, action: "resume" });
        const { bot } = yield* Fiber.join(sending);
        assert.strictEqual(sourceTurns, 0);
        assert.strictEqual(bot.messages.at(-1)?.text, "Check the constraint");
        const { dispatches, bots: latestBots } = yield* service.list;
        const completed = dispatches?.filter((card) => card.status === "completed") ?? [];
        assert.strictEqual(completed.length, 2);
        assert.isTrue(
          completed.every((card) => card.origin === "mention" && !!card.replyMessageId),
        );
        // Dispatched replies must NOT pollute the target bots' direct chat sessions.
        const latestB = latestBots.find((candidate) => candidate.id === b.id)!;
        const latestC = latestBots.find((candidate) => candidate.id === c.id)!;
        assert.isFalse(
          latestB.sessions!.some((s) =>
            s.messages.some((m) => m.text.includes("Check the constraint") || m.dispatchId),
          ),
        );
        assert.isFalse(
          latestC.sessions!.some((s) =>
            s.messages.some((m) => m.text.includes("Check the constraint") || m.dispatchId),
          ),
        );

        yield* service.setConversationArchived({
          botId: b.id,
          conversation: collaboration,
          archived: true,
        });
        const archived = (yield* service.list).dispatches?.find(({ id }) => id === paused.id);
        assert.isString(archived?.archivedAt);

        // Follow-up normal message to Source (a) carries the earlier @Bot replies in context.
        yield* service.setPaused({ id: a.id, paused: false });
        const followUp = yield* service.sendMessage({
          botId: a.id,
          text: "Summarize their findings",
        });
        assert.strictEqual(sourceTurns, 1);
        assert.strictEqual(followUp.bot.messages.at(-1)?.text, "Source result");
        assert.include(seenFollowUpHistory, "[Paused reviewer]: Paused reviewer result");
        assert.include(seenFollowUpHistory, "[Active reviewer]: Active reviewer result");

        const request = "Follow up on the constraint. ".repeat(15);
        yield* service.sendMessage({
          botId: a.id,
          mentions: [{ botId: b.id, token: b.mentionToken! }],
          text: request,
        });
        const latest = (yield* service.list).dispatches
          ?.filter((card) => card.botId === b.id)
          .at(-1);
        assert.notStrictEqual(latest?.id, paused.id);
        assert.strictEqual(latest?.request, request.trim());
        assert.strictEqual(latest?.archivedAt, undefined);
        assert.deepInclude(latest?.source, { kind: "bot", botId: a.id });
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "manages multiple isolated sessions per bot and migrates legacy bot.json without dispatch messages",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-sessions-test-" });
      const legacyBotDir = path.join(baseDir, "bots", "bot_legacy");
      yield* fs.makeDirectory(legacyBotDir, { recursive: true });
      yield* fs.writeFileString(
        path.join(legacyBotDir, "bot.json"),
        JSON.stringify({
          id: "bot_legacy",
          name: "Legacy Bot",
          avatarColor: "#0f766e",
          soul: "Legacy soul",
          primaryModel: "mock",
          paused: false,
          workspaceDir: legacyBotDir,
          knowledgeFiles: [],
          triggers: [],
          imChannels: ["feishu", "wecom"],
          memories: [],
          messages: [
            {
              id: "msg_legacy_1",
              role: "user",
              sender: "Owner",
              text: "Legacy direct question",
              createdAt: "2026-12-01T00:00:00.000Z",
            },
            {
              id: "msg_legacy_dispatch",
              role: "bot",
              sender: "Legacy Bot",
              text: "Old dispatch noise",
              createdAt: "2026-12-01T00:01:00.000Z",
              dispatchId: "disp_old",
            },
          ],
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:01:00.000Z",
        }),
      );

      const layer = BotService.layer.pipe(
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const { bots } = yield* service.list;
        const migrated = bots.find((b) => b.id === "bot_legacy")!;
        assert.strictEqual(migrated.sessions?.length, 1);
        assert.strictEqual(migrated.sessions![0]!.title, "Legacy direct question");
        assert.strictEqual(migrated.sessions![0]!.messages.length, 1);
        assert.strictEqual(migrated.sessions![0]!.messages[0]!.text, "Legacy direct question");

        const seenBySession = new Map<string, ReadonlyArray<string>>();
        yield* service.registerTurnExecutor((input) =>
          Effect.gen(function* () {
            seenBySession.set(
              input.sessionId!,
              input.context?.recentMessages.map((m) => m.text) ?? [],
            );
            const reply = `reply:${input.userText}`;
            yield* service.recordMessage({
              botId: input.bot.id,
              ...(input.sessionId ? { sessionId: input.sessionId } : {}),
              messageId: input.replyMessageId,
              role: "bot",
              sender: input.bot.name,
              text: reply,
            });
            return reply;
          }),
        );

        const createdSession = yield* service.createSession({ botId: migrated.id });
        const secondSessionId = createdSession.sessionId;
        assert.strictEqual(createdSession.bot.sessions?.length, 2);

        const sentSecond = yield* service.sendMessage({
          botId: migrated.id,
          sessionId: secondSessionId,
          text: "Brand new topic in session two",
        });
        const secondSession = sentSecond.bot.sessions!.find((s) => s.id === secondSessionId)!;
        assert.strictEqual(secondSession.title, "Brand new topic in session t…");
        assert.notInclude(seenBySession.get(secondSessionId) ?? [], "Legacy direct question");

        const renamed = yield* service.renameSession({
          botId: migrated.id,
          sessionId: secondSessionId,
          title: "Custom Title",
        });
        assert.strictEqual(
          renamed.bot.sessions!.find((s) => s.id === secondSessionId)?.title,
          "Custom Title",
        );

        const afterDeleteFirst = yield* service.deleteSession({
          botId: migrated.id,
          sessionId: migrated.sessions![0]!.id,
        });
        assert.strictEqual(afterDeleteFirst.bot.sessions?.length, 1);

        const conversation = { kind: "direct", sessionId: secondSessionId } as const;
        yield* service.setConversationArchived({
          botId: migrated.id,
          conversation,
          archived: true,
        });
        const savedArchived = JSON.parse(
          yield* fs.readFileString(path.join(migrated.workspaceDir, "bot.json")),
        ) as { sessions: Array<{ id: string; archivedAt?: string }> };
        assert.notProperty(savedArchived, "imChannels");
        assert.strictEqual(savedArchived.sessions.length, 1);
        assert.strictEqual(savedArchived.sessions[0]?.id, secondSessionId);
        assert.isString(savedArchived.sessions[0]?.archivedAt);
        const blocked = yield* Effect.result(
          service.sendMessage({ botId: migrated.id, sessionId: secondSessionId, text: "Archived" }),
        );
        assert.strictEqual(blocked._tag, "Failure");
        yield* service.setConversationArchived({
          botId: migrated.id,
          conversation,
          archived: false,
        });
        const restored = yield* service.sendMessage({ botId: migrated.id, text: "Restored" });
        assert.strictEqual(restored.bot.sessions?.[0]?.id, secondSessionId);
        assert.strictEqual(restored.bot.sessions?.[0]?.archivedAt, undefined);

        // Deleting the last remaining session automatically creates a fresh empty session.
        const afterDeleteLast = yield* service.deleteSession({
          botId: migrated.id,
          sessionId: secondSessionId,
        });
        assert.strictEqual(afterDeleteLast.bot.sessions?.length, 1);
        assert.notStrictEqual(afterDeleteLast.bot.sessions![0]!.id, secondSessionId);
        assert.strictEqual(afterDeleteLast.bot.sessions![0]!.messages.length, 0);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "claims, persists, forwards, and cleans up image and file attachments in bot sessions",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-attachments-" });
      const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
        Layer.provide(NodeServices.layer),
      );
      const layer = BotService.layer.pipe(
        Layer.provideMerge(serverConfigLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const service = yield* BotService;
        yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });

        const mainBot = (yield* service.upsert({
          name: "文档助手",
          soul: "分析用户上传的图片和文件。",
          primaryModel: "mock",
        })).bot;
        const reviewerBot = (yield* service.upsert({
          name: "审核助手",
          soul: "复核文档与截图。",
          primaryModel: "mock",
        })).bot;

        const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
        const csvBytes = new TextEncoder().encode("metric,value\ngmv,12345\n");
        const pendingImageId = ChatAttachmentId.make(createPendingAttachmentId());
        const pendingFileId = ChatAttachmentId.make(createPendingAttachmentId(".csv"));
        yield* fs.writeFile(path.join(config.attachmentsDir, `${pendingImageId}.png`), pngBytes);
        yield* fs.writeFile(path.join(config.attachmentsDir, `${pendingFileId}.csv`), csvBytes);

        const directSeenAttachments: Array<ReadonlyArray<ChatAttachment>> = [];
        const dispatchSeenAttachments: Array<ReadonlyArray<ChatAttachment>> = [];
        yield* service.registerTurnExecutor((input) =>
          Effect.gen(function* () {
            if (input.dispatch) {
              dispatchSeenAttachments.push(input.attachments ?? []);
              return "已收到转交的附件";
            }
            directSeenAttachments.push(input.attachments ?? []);
            const reply = "已分析随附图片与 CSV";
            yield* service.recordMessage({
              botId: input.bot.id,
              ...(input.sessionId ? { sessionId: input.sessionId } : {}),
              messageId: input.replyMessageId,
              role: "bot",
              sender: input.bot.name,
              text: reply,
            });
            return reply;
          }),
        );

        // Reject empty message without text or attachments.
        const emptyResult = yield* service
          .sendMessage({ botId: mainBot.id, text: "   " })
          .pipe(Effect.result);
        assert.strictEqual(emptyResult._tag, "Failure");

        // Send attachment-only message (empty text) and verify claiming + auto-title.
        const sessionId = mainBot.sessions![0]!.id;
        const sent = yield* service.sendMessage({
          botId: mainBot.id,
          sessionId,
          text: "",
          attachments: [
            {
              type: "image",
              id: pendingImageId,
              name: "chart.png",
              mimeType: "image/png",
              sizeBytes: pngBytes.byteLength,
            },
            {
              type: "file",
              id: pendingFileId,
              name: "metrics.csv",
              mimeType: "text/csv",
              sizeBytes: csvBytes.byteLength,
            },
          ],
        });

        const updatedSession = sent.bot.sessions!.find((s) => s.id === sessionId)!;
        assert.strictEqual(updatedSession.title, "chart.png 等 2 个附件");
        const userMessage = updatedSession.messages.find((m) => m.role === "user")!;
        assert.strictEqual(userMessage.text, "");
        assert.strictEqual(userMessage.attachments?.length, 2);
        const claimedImage = userMessage.attachments![0]!;
        const claimedFile = userMessage.attachments![1]!;
        assert.notStrictEqual(claimedImage.id, pendingImageId);
        assert.notStrictEqual(claimedFile.id, pendingFileId);
        assert.strictEqual(directSeenAttachments[0]?.length, 2);
        assert.strictEqual(directSeenAttachments[0]?.[0]?.id, claimedImage.id);

        const claimedImagePath = resolveAttachmentPath({
          attachmentsDir: config.attachmentsDir,
          attachment: claimedImage,
        })!;
        const claimedFilePath = resolveAttachmentPath({
          attachmentsDir: config.attachmentsDir,
          attachment: claimedFile,
        })!;
        assert.isTrue(yield* fs.exists(claimedImagePath));
        assert.isTrue(yield* fs.exists(claimedFilePath));

        // Mentioning another Bot forwards claimed attachments to the dispatched Bot.
        const pendingMentionFileId = ChatAttachmentId.make(createPendingAttachmentId(".txt"));
        const noteBytes = new TextEncoder().encode("review note");
        yield* fs.writeFile(
          path.join(config.attachmentsDir, `${pendingMentionFileId}.txt`),
          noteBytes,
        );
        yield* service.sendMessage({
          botId: mainBot.id,
          sessionId,
          text: "请帮我核对附件",
          mentions: [{ botId: reviewerBot.id, token: reviewerBot.mentionToken! }],
          attachments: [
            {
              type: "file",
              id: pendingMentionFileId,
              name: "note.txt",
              mimeType: "text/plain",
              sizeBytes: noteBytes.byteLength,
            },
          ],
        });
        assert.strictEqual(dispatchSeenAttachments[0]?.length, 1);
        assert.strictEqual(dispatchSeenAttachments[0]?.[0]?.name, "note.txt");

        // Deleting the session cleans up its claimed attachment files on disk.
        yield* service.deleteSession({ botId: mainBot.id, sessionId });
        assert.isFalse(yield* fs.exists(claimedImagePath));
        assert.isFalse(yield* fs.exists(claimedFilePath));
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "persists primaryModelOptions, preserves them on unrelated edits, and clears them when primaryModel changes",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({
        prefix: "mxcode-bot-model-options-test-",
      });
      const layer = BotService.layer.pipe(
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const created = yield* service.upsert({
          name: "Alam",
          soul: "产品经理",
          primaryModel: "antigravity::gemini-4-hydrogen",
          primaryModelOptions: [{ id: "effort", value: "high" }],
        });
        assert.deepStrictEqual(created.bot.primaryModelOptions, [{ id: "effort", value: "high" }]);

        // Updating unrelated fields without passing primaryModelOptions preserves the saved effort.
        const renamed = yield* service.upsert({
          id: created.bot.id,
          name: "Alam Pro",
          soul: "资深产品经理",
          primaryModel: "antigravity::gemini-4-hydrogen",
        });
        assert.deepStrictEqual(renamed.bot.primaryModelOptions, [{ id: "effort", value: "high" }]);

        // Switching primaryModel clears stale options from the previous model.
        const switched = yield* service.upsert({
          id: created.bot.id,
          name: "Alam Pro",
          soul: "资深产品经理",
          primaryModel: "codex::gpt-5",
        });
        assert.isUndefined(switched.bot.primaryModelOptions);

        // Explicitly setting then clearing with null works as expected.
        const withCodexEffort = yield* service.upsert({
          id: created.bot.id,
          name: "Alam Pro",
          soul: "资深产品经理",
          primaryModel: "codex::gpt-5",
          primaryModelOptions: [{ id: "reasoningEffort", value: "xhigh" }],
        });
        assert.deepStrictEqual(withCodexEffort.bot.primaryModelOptions, [
          { id: "reasoningEffort", value: "xhigh" },
        ]);
        const cleared = yield* service.upsert({
          id: created.bot.id,
          name: "Alam Pro",
          soul: "资深产品经理",
          primaryModel: "codex::gpt-5",
          primaryModelOptions: null,
        });
        assert.isUndefined(cleared.bot.primaryModelOptions);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "interrupts an active session preserving partial text/items, holds queued messages, and supports promote/update/cancel",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-stop-queue-test-" });
      const layer = BotService.layer.pipe(
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const created = yield* service.upsert({
          name: "Ethan",
          soul: "研发工程师",
          primaryModel: "mock",
        });
        const mainSessionId = created.bot.sessions![0]!.id;
        const sideCreated = yield* service.createSession({
          botId: created.bot.id,
          title: "支线 A",
        });
        const sideSessionId = sideCreated.sessionId;

        const turn1Started = yield* Deferred.make<void>();
        const turn1Gate = yield* Deferred.make<void>();
        const promptsSeen: string[] = [];

        yield* service.registerTurnExecutor((execInput) =>
          Effect.gen(function* () {
            promptsSeen.push(execInput.userText);
            if (execInput.userText === "第一轮任务") {
              const interruptGate = yield* Deferred.make<void>();
              if (execInput.onControllerReady) {
                yield* execInput.onControllerReady({
                  trySteer: () => Effect.succeed(false),
                  interrupt: () => Deferred.succeed(interruptGate, undefined).pipe(Effect.asVoid),
                });
              }
              const startedAt = yield* DateTime.now;
              if (execInput.onActivity) {
                yield* execInput.onActivity({
                  kind: "turn_item",
                  turnItem: {
                    id: TurnItemId.make("item_partial_1"),
                    threadId: ThreadId.make("bot:test:1"),
                    runId: RunId.make("run_1"),
                    nodeId: null,
                    providerThreadId: null,
                    providerTurnId: null,
                    nativeItemRef: null,
                    parentItemId: null,
                    ordinal: 1,
                    status: "running",
                    title: null,
                    startedAt,
                    completedAt: null,
                    updatedAt: startedAt,
                    type: "reasoning",
                    text: "正在分析源码",
                    streaming: true,
                  },
                });
              }
              if (execInput.onProgress) {
                yield* execInput.onProgress("已经写了一半的方案");
              }
              yield* Deferred.succeed(turn1Started, undefined);
              const raced = yield* Effect.raceFirst(
                Deferred.await(turn1Gate).pipe(Effect.as("completed" as const)),
                Deferred.await(interruptGate).pipe(Effect.as("interrupted" as const)),
              );
              if (raced === "interrupted") {
                return { status: "interrupted", text: "已经写了一半的方案" } as const;
              }
              return { status: "completed", text: "完整回复" } as const;
            }
            return { status: "completed", text: `完成：${execInput.userText}` } as const;
          }),
        );

        // Start turn 1 on main session without blocking.
        yield* service.sendMessage({
          botId: created.bot.id,
          sessionId: mainSessionId,
          text: "第一轮任务",
          waitForCompletion: false,
        });
        yield* Deferred.await(turn1Started);

        // Queue two follow-ups on main session while turn 1 is running.
        const queued1 = yield* service.sendMessage({
          botId: created.bot.id,
          sessionId: mainSessionId,
          text: "排队的第二条",
          dispatchMode: "queue",
          waitForCompletion: false,
        });
        const queued2 = yield* service.sendMessage({
          botId: created.bot.id,
          sessionId: mainSessionId,
          text: "排队的第三条",
          dispatchMode: "queue",
          waitForCompletion: false,
        });
        const mainBeforeStop = queued2.bot.sessions?.find((s) => s.id === mainSessionId);
        assert.strictEqual(mainBeforeStop?.queuedMessages?.length, 2);
        assert.isUndefined(mainBeforeStop?.queuedMessages?.[0]?.held);

        // Running a turn in side session remains completely isolated from main session.
        const sideRes = yield* service.sendMessage({
          botId: created.bot.id,
          sessionId: sideSessionId,
          text: "支线独立任务",
        });
        const sideSession = sideRes.bot.sessions?.find((s) => s.id === sideSessionId);
        assert.strictEqual(sideSession?.messages.at(-1)?.text, "完成：支线独立任务");
        assert.isUndefined(sideSession?.queuedMessages);

        // Stop main session: partial text + settled interrupted turnItem remain, queued items become held and do NOT auto-run.
        const stopRes = yield* service.interruptSession({
          botId: created.bot.id,
          sessionId: mainSessionId,
        });
        assert.strictEqual(stopRes.interrupted, true);
        assert.deepStrictEqual(promptsSeen, ["第一轮任务", "支线独立任务"]);

        const afterStopBot = yield* service.getStoredBot(created.bot.id);
        assert.isFalse(afterStopBot.paused);
        const afterStopMain = afterStopBot.sessions?.find((s) => s.id === mainSessionId);
        const stoppedMsg = afterStopMain?.messages.at(-1);
        assert.strictEqual(stoppedMsg?.status, "interrupted");
        assert.strictEqual(stoppedMsg?.text, "已经写了一半的方案");
        assert.strictEqual(stoppedMsg?.turnItems?.[0]?.status, "interrupted");
        assert.strictEqual(afterStopMain?.queuedMessages?.length, 2);
        assert.isTrue(afterStopMain?.queuedMessages?.every((q) => q.held === true));

        // Sending a new idle message runs that message while keeping held queued items paused.
        const idleFollowUp = yield* service.sendMessage({
          botId: created.bot.id,
          sessionId: mainSessionId,
          text: "先只回答这个新问题",
        });
        const afterIdleFollowUp = idleFollowUp.bot.sessions?.find((s) => s.id === mainSessionId);
        assert.strictEqual(afterIdleFollowUp?.messages.at(-1)?.text, "完成：先只回答这个新问题");
        assert.strictEqual(afterIdleFollowUp?.queuedMessages?.length, 2);
        assert.isTrue(afterIdleFollowUp?.queuedMessages?.every((q) => q.held === true));

        // Update first held queued message, cancel second, then manually promote first.
        const q1Id = afterStopMain!.queuedMessages![0]!.id;
        const q2Id = afterStopMain!.queuedMessages![1]!.id;
        const updatedQueueRes = yield* service.updateQueuedMessage({
          botId: created.bot.id,
          sessionId: mainSessionId,
          queuedMessageId: q1Id,
          text: "修改后的第二条",
        });
        assert.strictEqual(
          updatedQueueRes.bot.sessions?.find((s) => s.id === mainSessionId)?.queuedMessages?.[0]
            ?.text,
          "修改后的第二条",
        );

        const cancelledQueueRes = yield* service.cancelQueuedMessage({
          botId: created.bot.id,
          sessionId: mainSessionId,
          queuedMessageId: q2Id,
        });
        assert.strictEqual(
          cancelledQueueRes.bot.sessions?.find((s) => s.id === mainSessionId)?.queuedMessages
            ?.length,
          1,
        );

        const promotedSettled = yield* service.subscribeList().pipe(
          Stream.filter(
            (list) =>
              list.bots
                .find((b) => b.id === created.bot.id)
                ?.sessions?.find((s) => s.id === mainSessionId)
                ?.messages.some((m) => m.role === "bot" && m.text === "完成：修改后的第二条") ??
              false,
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* service.promoteQueuedMessage({
          botId: created.bot.id,
          sessionId: mainSessionId,
          queuedMessageId: q1Id,
        });
        yield* Fiber.join(promotedSettled);
        const finalBot = yield* service.getStoredBot(created.bot.id);
        const finalMain = finalBot.sessions?.find((s) => s.id === mainSessionId);
        assert.isUndefined(finalMain?.queuedMessages);
        assert.strictEqual(finalMain?.messages.at(-1)?.text, "完成：修改后的第二条");
        assert.strictEqual(queued1.bot.id, created.bot.id);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "supports native steer, fallback graceful-interrupt-then-steer, failure queue hold, and @mention forced queue",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-steer-test-" });
      const layer = BotService.layer.pipe(
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const mainBot = (yield* service.upsert({
          name: "Ethan",
          soul: "研发",
          primaryModel: "mock",
        })).bot;
        const otherBot = (yield* service.upsert({
          name: "Daisy",
          soul: "产品",
          primaryModel: "mock",
        })).bot;
        const sessionId = mainBot.sessions![0]!.id;

        const nativeTurnStarted = yield* Deferred.make<void>();
        const nativeTurnRelease = yield* Deferred.make<void>();
        const fallbackTurnStarted = yield* Deferred.make<void>();
        const failTurnStarted = yield* Deferred.make<void>();
        const failTurnRelease = yield* Deferred.make<void>();
        const nativeSteersSeen: string[] = [];

        yield* service.registerTurnExecutor((execInput) =>
          Effect.gen(function* () {
            if (execInput.userText === "原生引导主轮") {
              if (execInput.onControllerReady) {
                yield* execInput.onControllerReady({
                  trySteer: (steerInput) =>
                    Effect.sync(() => {
                      nativeSteersSeen.push(steerInput.text);
                      return true;
                    }),
                  interrupt: () => Effect.void,
                });
              }
              yield* Deferred.succeed(nativeTurnStarted, undefined);
              yield* Deferred.await(nativeTurnRelease);
              return { status: "completed", text: "已结合原生引导完成" } as const;
            }
            if (execInput.userText === "不支持原生引导的轮次") {
              const interruptGate = yield* Deferred.make<void>();
              if (execInput.onControllerReady) {
                yield* execInput.onControllerReady({
                  trySteer: () => Effect.succeed(false),
                  interrupt: () => Deferred.succeed(interruptGate, undefined).pipe(Effect.asVoid),
                });
              }
              if (execInput.onProgress) {
                yield* execInput.onProgress("旧方向的半截输出");
              }
              yield* Deferred.succeed(fallbackTurnStarted, undefined);
              yield* Deferred.await(interruptGate);
              return { status: "interrupted", text: "旧方向的半截输出" } as const;
            }
            if (execInput.userText === "触发失败保底的轮次") {
              if (execInput.onControllerReady) {
                yield* execInput.onControllerReady({
                  trySteer: () => Effect.succeed(false),
                  interrupt: () => Effect.void,
                });
              }
              yield* Deferred.succeed(failTurnStarted, undefined);
              yield* Deferred.await(failTurnRelease);
              return "⚠️ 模拟模型失败";
            }
            return { status: "completed", text: `新轮完成：${execInput.userText}` } as const;
          }),
        );

        // 1. Native steer + @mention forced queue while running.
        const nativeTurn = yield* service
          .sendMessage({
            botId: mainBot.id,
            sessionId,
            text: "原生引导主轮",
          })
          .pipe(Effect.forkChild);
        yield* Deferred.await(nativeTurnStarted);

        yield* service.sendMessage({
          botId: mainBot.id,
          sessionId,
          text: "请优先检查安全边界",
          dispatchMode: "steer",
          waitForCompletion: false,
        });
        assert.deepStrictEqual(nativeSteersSeen, ["请优先检查安全边界"]);

        // @otherBot even with dispatchMode="steer" MUST queue instead of steering!
        const mentionQueuedRes = yield* service.sendMessage({
          botId: mainBot.id,
          sessionId,
          text: "@Daisy 请核对需求",
          mentions: [{ botId: otherBot.id, token: otherBot.mentionToken! }],
          dispatchMode: "steer",
          waitForCompletion: false,
        });
        assert.deepStrictEqual(nativeSteersSeen, ["请优先检查安全边界"]);
        const queuedMentionId = mentionQueuedRes.bot.sessions?.find((s) => s.id === sessionId)
          ?.queuedMessages?.[0]?.id;
        assert.isDefined(queuedMentionId);

        // Promoting an @mention queued item while a turn is running is rejected.
        const promoteMentionErr = yield* service
          .promoteQueuedMessage({
            botId: mainBot.id,
            sessionId,
            queuedMessageId: queuedMentionId!,
          })
          .pipe(Effect.flip);
        assert.include(promoteMentionErr.message, "Cannot steer");

        // Complete native turn; queued @mention item drains after turn settles.
        yield* Deferred.succeed(nativeTurnRelease, undefined);
        const afterNative = yield* Fiber.join(nativeTurn);
        const afterNativeSession = afterNative.bot.sessions?.find((s) => s.id === sessionId);
        assert.isUndefined(afterNativeSession?.queuedMessages);

        // 2. Fallback steer (trySteer=false) interrupts current turn preserving partial text, then runs steer prompt.
        yield* service.sendMessage({
          botId: mainBot.id,
          sessionId,
          text: "不支持原生引导的轮次",
          waitForCompletion: false,
        });
        yield* Deferred.await(fallbackTurnStarted);

        const fallbackSteerRes = yield* service.sendMessage({
          botId: mainBot.id,
          sessionId,
          text: "改用方案 B",
          dispatchMode: "steer",
          waitForCompletion: true,
        });
        const fallbackMessages =
          fallbackSteerRes.bot.sessions?.find((s) => s.id === sessionId)?.messages ?? [];
        const interruptedMsg = fallbackMessages.find(
          (m) => m.role === "bot" && m.text === "旧方向的半截输出",
        );
        assert.strictEqual(interruptedMsg?.status, "interrupted");
        assert.strictEqual(fallbackMessages.at(-1)?.text, "新轮完成：改用方案 B");
        assert.strictEqual(fallbackMessages.at(-1)?.status, "completed");

        // 3. Failed turn automatically holds queued items instead of auto-sending them.
        const failTurn = yield* service
          .sendMessage({
            botId: mainBot.id,
            sessionId,
            text: "触发失败保底的轮次",
          })
          .pipe(Effect.forkChild);
        yield* Deferred.await(failTurnStarted);
        yield* service.sendMessage({
          botId: mainBot.id,
          sessionId,
          text: "失败后不应自动发出的消息",
          dispatchMode: "queue",
          waitForCompletion: false,
        });
        yield* Deferred.succeed(failTurnRelease, undefined);
        const failedRes = yield* Fiber.join(failTurn);
        const failedSession = failedRes.bot.sessions?.find((s) => s.id === sessionId);
        assert.strictEqual(failedSession?.messages.at(-1)?.status, "failed");
        assert.strictEqual(failedSession?.queuedMessages?.length, 1);
        assert.isTrue(failedSession?.queuedMessages?.[0]?.held);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);
