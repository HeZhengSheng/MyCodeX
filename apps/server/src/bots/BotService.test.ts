import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  BotSessionId,
  ChatAttachmentId,
  IsoDateTime,
  MessageId,
  ProjectId,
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
import { makeBotCollaborationTools } from "./BotCollaborationTools.ts";
import { makeBotContextPack } from "./BotDispatch.ts";
import { botSessionConversationHistory, BotService } from "./BotService.ts";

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

        // Under per-bot serial queueing, sending to a side session while main session is running
        // queues on the side session instead of running concurrently, while another bot runs in parallel.
        const otherCreated = yield* service.upsert({
          name: "Daisy",
          soul: "产品经理",
          primaryModel: "mock",
        });
        const otherSessionId = otherCreated.bot.sessions![0]!.id;
        const otherRes = yield* service.sendMessage({
          botId: otherCreated.bot.id,
          sessionId: otherSessionId,
          text: "其他Bot并行任务",
        });
        assert.strictEqual(
          otherRes.bot.sessions?.find((s) => s.id === otherSessionId)?.messages.at(-1)?.text,
          "完成：其他Bot并行任务",
        );

        const sideQueuedRes = yield* service.sendMessage({
          botId: created.bot.id,
          sessionId: sideSessionId,
          text: "支线独立任务",
          waitForCompletion: false,
        });
        const sideQueuedSession = sideQueuedRes.bot.sessions?.find((s) => s.id === sideSessionId);
        assert.strictEqual(sideQueuedSession?.queuedMessages?.length, 1);
        const queuedArchiveBlocked = yield* Effect.result(
          service.setConversationArchived({
            botId: created.bot.id,
            conversation: { kind: "direct", sessionId: sideSessionId },
            archived: true,
          }),
        );
        assert.strictEqual(queuedArchiveBlocked._tag, "Failure");
        const listed = (yield* service.list).bots.find((b) => b.id === created.bot.id);
        assert.strictEqual(
          listed?.sessions?.find((s) => s.id === sideSessionId)?.queuedMessages?.[0]
            ?.queueAheadCount,
          3,
        );
        assert.deepStrictEqual(promptsSeen, ["第一轮任务", "其他Bot并行任务"]);

        // Stop main session: partial text + settled interrupted turnItem remain, main queued items become held,
        // and the unheld queued item in side session pumps cleanly once the bot slot is freed.
        const sideSettled = yield* service.subscribeList().pipe(
          Stream.filter(
            (list) =>
              list.bots
                .find((b) => b.id === created.bot.id)
                ?.sessions?.find((s) => s.id === sideSessionId)
                ?.messages.some((m) => m.role === "bot" && m.text === "完成：支线独立任务") ??
              false,
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        const stopRes = yield* service.interruptSession({
          botId: created.bot.id,
          sessionId: mainSessionId,
        });
        assert.strictEqual(stopRes.interrupted, true);
        yield* Fiber.join(sideSettled);
        assert.deepStrictEqual(promptsSeen, ["第一轮任务", "其他Bot并行任务", "支线独立任务"]);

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

        // Direct @otherBot while running bypasses the host Bot's turn/queue completely and dispatches immediately.
        const mentionDispatchWatch = yield* service.subscribeList().pipe(
          Stream.filter(
            (list) =>
              list.dispatches?.some(
                (card) => card.botId === otherBot.id && card.status === "completed",
              ) ?? false,
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        const mentionDirectRes = yield* service.sendMessage({
          botId: mainBot.id,
          sessionId,
          text: "@Daisy 请核对需求",
          mentions: [{ botId: otherBot.id, token: otherBot.mentionToken! }],
          dispatchMode: "steer",
          waitForCompletion: false,
        });
        assert.deepStrictEqual(nativeSteersSeen, ["请优先检查安全边界"]);
        assert.isUndefined(
          mentionDirectRes.bot.sessions?.find((s) => s.id === sessionId)?.queuedMessages,
        );
        const mentionCardList = yield* Fiber.join(mentionDispatchWatch);
        assert.strictEqual(mentionCardList._tag, "Some");
        if (mentionCardList._tag === "Some") {
          const daisyCard = mentionCardList.value.dispatches?.find((c) => c.botId === otherBot.id);
          assert.strictEqual(daisyCard?.origin, "mention");
        }
        // Complete native turn; host Bot's reply stays right after its own prompt and never wakes for @Daisy.
        yield* Deferred.succeed(nativeTurnRelease, undefined);
        const afterNative = yield* Fiber.join(nativeTurn);
        assert.isDefined(afterNative.bot.id);
        const afterNativeSession = (yield* service.getStoredBot(mainBot.id)).sessions?.find(
          (s) => s.id === sessionId,
        );
        assert.isUndefined(afterNativeSession?.queuedMessages);
        const nativeMsgOrder = (afterNativeSession?.messages ?? []).map((m) =>
          m.role === "user" ? `u:${m.text}` : `b:${m.status}`,
        );
        assert.deepStrictEqual(nativeMsgOrder, [
          "b:undefined",
          "u:原生引导主轮",
          "u:请优先检查安全边界",
          "b:completed",
          "u:@Daisy 请核对需求",
        ]);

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

it.effect(
  "dispatches Bot-to-Bot work asynchronously with deduplication, automatic completion/cancellation wakeup, and running cancellation",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-async-collab-" });
      const layer = BotService.layer.pipe(
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const alam = (yield* service.upsert({
          name: "Alam",
          soul: "产品经理",
          primaryModel: "mock",
        })).bot;
        const ethan = (yield* service.upsert({
          name: "Ethan",
          soul: "研发工程师",
          primaryModel: "mock",
        })).bot;
        const sessionId = alam.sessions![0]!.id;

        const ethanGate1 = yield* Deferred.make<void>();
        const ethanStarted1 = yield* Deferred.make<void>();
        const ethanStarted2 = yield* Deferred.make<void>();
        const ethanInterrupted2 = yield* Deferred.make<boolean>();
        const callbackPromptsSeen: string[] = [];
        let ethanRunCount = 0;

        yield* service.registerTurnExecutor((input) =>
          Effect.gen(function* () {
            if (input.bot.id === ethan.id && input.dispatch) {
              ethanRunCount += 1;
              if (ethanRunCount === 1) {
                if (input.onDispatchProgress) {
                  yield* input.onDispatchProgress("Ethan 正在编写代码...");
                }
                yield* Deferred.succeed(ethanStarted1, undefined);
                yield* Deferred.await(ethanGate1);
                return "Ethan 已完成代码开发与自测。";
              }
              const cancelGate = yield* Deferred.make<void>();
              if (input.onControllerReady) {
                yield* input.onControllerReady({
                  trySteer: () => Effect.succeed(false),
                  interrupt: () =>
                    Deferred.succeed(ethanInterrupted2, true).pipe(
                      Effect.andThen(Deferred.succeed(cancelGate, undefined)),
                      Effect.asVoid,
                    ),
                });
              }
              if (input.onDispatchProgress) {
                yield* input.onDispatchProgress("半截日志输出");
              }
              yield* Deferred.succeed(ethanStarted2, undefined);
              yield* Deferred.await(cancelGate);
              return "";
            }
            if (input.bot.id === alam.id) {
              callbackPromptsSeen.push(input.userText);
              const reply = `Alam 已收到回传并汇总：${input.userText.slice(0, 40)}`;
              yield* service.recordMessage({
                botId: alam.id,
                ...(input.sessionId ? { sessionId: input.sessionId } : {}),
                messageId: input.replyMessageId,
                role: "bot",
                sender: alam.name,
                text: reply,
              });
              return reply;
            }
            return "ok";
          }),
        );

        const userMsgRes = yield* service.recordMessage({
          botId: alam.id,
          sessionId,
          role: "user",
          sender: "老何",
          text: "请让 Ethan 实现防中断改造",
        });
        const userMsgId = userMsgRes.sessions!.find((s) => s.id === sessionId)!.messages.at(-1)!.id;

        const tools = makeBotCollaborationTools({
          execution: {
            bot: alam,
            sessionId,
            userText: "请让 Ethan 实现防中断改造",
            sender: "老何",
            replyMessageId: "reply_alam_1",
            context: makeBotContextPack({
              source: { kind: "bot", botId: alam.id, sessionId, messageId: userMsgId },
              title: "Alam · 主对话",
              messages: [{ role: "user", text: "请让 Ethan 实现防中断改造" }],
            }),
          },
          service,
          fs,
          path,
          privateBotsRoot: path.join(baseDir, "bots"),
        })!;

        // 1. Async dispatch with wakeOnSettle: true returns immediately while Ethan is still running and anchors to replyMessageId.
        const firstReceipt = (yield* tools.call("dispatch_bots", {
          botIds: [ethan.id],
          request: "实现防中断改造并自测",
          mode: "handoff",
          wakeOnSettle: true,
        })) as {
          readonly accepted: boolean;
          readonly async: boolean;
          readonly wakeOnSettle: boolean;
          readonly results: ReadonlyArray<{ readonly id: string; readonly status: string }>;
        };
        assert.isTrue(firstReceipt.accepted);
        assert.isTrue(firstReceipt.async);
        assert.isTrue(firstReceipt.wakeOnSettle);
        assert.strictEqual(firstReceipt.results.length, 1);
        assert.strictEqual(firstReceipt.results[0]?.status, "running");
        const firstCard = (yield* service.list).dispatches?.find(
          (d) => d.id === firstReceipt.results[0]?.id,
        );
        assert.strictEqual(
          firstCard?.source.kind === "bot" ? firstCard.source.messageId : undefined,
          "reply_alam_1",
        );

        // 2. Calling dispatch_bots again in the same turn with identical request deduplicates to the same card.
        const duplicateReceipt = (yield* tools.call("dispatch_bots", {
          botIds: [ethan.id],
          request: "实现防中断改造并自测",
          mode: "handoff",
          wakeOnSettle: true,
        })) as {
          readonly results: ReadonlyArray<{ readonly id: string }>;
        };
        assert.strictEqual(duplicateReceipt.results[0]?.id, firstReceipt.results[0]?.id);
        assert.strictEqual((yield* service.list).dispatches?.length, 1);

        yield* Deferred.await(ethanStarted1);

        // 3. Complete Ethan's background task -> Alam automatically wakes up with system callback.
        const wakeupDone = yield* service.subscribeList().pipe(
          Stream.filter(
            (list) =>
              list.bots
                .find((b) => b.id === alam.id)
                ?.sessions?.find((s) => s.id === sessionId)
                ?.messages.some(
                  (m) =>
                    m.role === "bot" &&
                    m.status === "completed" &&
                    m.text.includes("Alam 已收到回传"),
                ) ?? false,
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* Deferred.succeed(ethanGate1, undefined);
        yield* Fiber.join(wakeupDone);
        assert.strictEqual(ethanRunCount, 1);
        assert.isTrue(callbackPromptsSeen.some((p) => p.includes("Ethan 已完成代码开发与自测")));

        // 4. Running dispatch can be cancelled via dispatchAction, preserving partial output and waking Alam.
        const userMsg2Res = yield* service.recordMessage({
          botId: alam.id,
          sessionId,
          role: "user",
          sender: "老何",
          text: "再派一个任务然后中途取消",
        });
        const userMsg2Id = userMsg2Res
          .sessions!.find((s) => s.id === sessionId)!
          .messages.at(-1)!.id;
        const tools2 = makeBotCollaborationTools({
          execution: {
            bot: alam,
            sessionId,
            userText: "再派一个任务然后中途取消",
            sender: "老何",
            replyMessageId: "reply_alam_2",
            context: makeBotContextPack({
              source: { kind: "bot", botId: alam.id, sessionId, messageId: userMsg2Id },
              title: "Alam · 主对话",
              messages: [],
            }),
          },
          service,
          fs,
          path,
          privateBotsRoot: path.join(baseDir, "bots"),
        })!;
        const secondReceipt = (yield* tools2.call("dispatch_bots", {
          botIds: [ethan.id],
          request: "运行中可取消任务",
          mode: "ask",
          wakeOnSettle: true,
        })) as { readonly results: ReadonlyArray<{ readonly id: string }> };
        const secondCardId = secondReceipt.results[0]!.id;
        yield* Deferred.await(ethanStarted2);

        const cancelWakeDone = yield* service.subscribeList().pipe(
          Stream.filter((list) => {
            const card = list.dispatches?.find((d) => d.id === secondCardId);
            const alamMsgs =
              list.bots.find((b) => b.id === alam.id)?.sessions?.find((s) => s.id === sessionId)
                ?.messages ?? [];
            return (
              card?.status === "cancelled" &&
              alamMsgs.filter((m) => m.role === "bot" && m.status === "completed").length >= 2
            );
          }),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* service.dispatchAction({ id: secondCardId, action: "cancel" });
        assert.isTrue(yield* Deferred.await(ethanInterrupted2));
        const finalSnapshot = yield* Fiber.join(cancelWakeDone);
        if (finalSnapshot._tag === "None")
          return yield* Effect.die("Expected settled cancel wakeup");
        const cancelledCard = finalSnapshot.value.dispatches?.find((d) => d.id === secondCardId);
        assert.strictEqual(cancelledCard?.status, "cancelled");
        assert.strictEqual(cancelledCard?.result, "半截日志输出");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "classifies server_restart failures accurately on startup, settles running turnItems, and avoids false alerts on subsequent restarts",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-restart-recovery-" });
      const botsRoot = path.join(baseDir, "bots");
      const now = IsoDateTime.make("2026-12-25T03:00:00.000Z");
      const alamId = BotId.make("bot_alam_rec");
      const ethanId = BotId.make("bot_ethan_rec");
      const mainSessionId = BotSessionId.make("sess_alam_main");
      const idleSessionId = BotSessionId.make("sess_alam_idle");

      yield* fs.makeDirectory(path.join(botsRoot, alamId), { recursive: true });
      yield* fs.makeDirectory(path.join(botsRoot, ethanId), { recursive: true });

      yield* fs.writeFileString(
        path.join(botsRoot, alamId, "bot.json"),
        JSON.stringify({
          id: alamId,
          name: "Alam",
          avatarColor: "#0f766e",
          soul: "PM",
          primaryModel: "mock",
          paused: false,
          workspaceDir: path.join(botsRoot, alamId),
          knowledgeFiles: [],
          triggers: [],
          memories: [],
          messages: [],
          sessions: [
            {
              id: mainSessionId,
              title: "主对话",
              messages: [
                {
                  id: "msg_running_direct",
                  role: "bot",
                  sender: "Alam",
                  text: "正在分析方案",
                  status: "running",
                  startedAt: now,
                  createdAt: now,
                },
              ],
              createdAt: now,
              updatedAt: now,
            },
            {
              id: idleSessionId,
              title: "空闲支线",
              messages: [
                {
                  id: "msg_idle_done",
                  role: "bot",
                  sender: "Alam",
                  text: "已完成旧问题",
                  status: "completed",
                  createdAt: now,
                },
              ],
              createdAt: now,
              updatedAt: now,
            },
          ],
          createdAt: now,
          updatedAt: now,
        }),
      );
      yield* fs.writeFileString(
        path.join(botsRoot, ethanId, "bot.json"),
        JSON.stringify({
          id: ethanId,
          name: "Ethan",
          avatarColor: "#0f766e",
          soul: "Dev",
          primaryModel: "mock",
          paused: false,
          workspaceDir: path.join(botsRoot, ethanId),
          knowledgeFiles: [],
          triggers: [],
          memories: [],
          messages: [],
          sessions: [
            {
              id: BotSessionId.make("sess_ethan_main"),
              title: "主对话",
              messages: [],
              createdAt: now,
              updatedAt: now,
            },
          ],
          createdAt: now,
          updatedAt: now,
        }),
      );
      yield* fs.writeFileString(
        path.join(botsRoot, "dispatches.json"),
        JSON.stringify([
          {
            id: "disp_running_tool",
            source: { kind: "bot", botId: alamId, sessionId: mainSessionId, messageId: "msg_u1" },
            botId: ethanId,
            botName: "Ethan",
            mode: "handoff",
            origin: "tool",
            wakeOnSettle: true,
            summary: "正在执行的任务",
            status: "running",
            streamingText: "半截代码分析",
            depth: 1,
            callChain: [alamId, ethanId],
            createdAt: now,
          },
          {
            id: "disp_paused_tool",
            source: { kind: "bot", botId: alamId, sessionId: idleSessionId, messageId: "msg_u2" },
            botId: ethanId,
            botName: "Ethan",
            mode: "ask",
            origin: "tool",
            summary: "等待确认的任务",
            status: "paused",
            depth: 1,
            callChain: [alamId, ethanId],
            createdAt: now,
          },
        ]),
      );

      const makeLayer = () =>
        BotService.layer.pipe(
          Layer.provide(
            ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
          ),
          Layer.provide(NodeCrypto.layer),
          Layer.provide(NodeServices.layer),
        );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const { bots, dispatches } = yield* service.list;
        const runningCard = dispatches?.find((d) => d.id === "disp_running_tool");
        const pausedCard = dispatches?.find((d) => d.id === "disp_paused_tool");
        assert.strictEqual(runningCard?.status, "failed");
        assert.strictEqual(runningCard?.failureReason, "server_restart");
        assert.include(runningCard?.result ?? "", "服务在执行期间重启");
        assert.include(runningCard?.result ?? "", "半截代码分析");
        assert.strictEqual(pausedCard?.status, "failed");
        assert.strictEqual(pausedCard?.failureReason, "server_restart");

        const alamBot = bots.find((b) => b.id === alamId)!;
        const mainSess = alamBot.sessions!.find((s) => s.id === mainSessionId)!;
        const idleSess = alamBot.sessions!.find((s) => s.id === idleSessionId)!;
        const recoveredDirectMsg = mainSess.messages.find((m) => m.id === "msg_running_direct");
        assert.strictEqual(recoveredDirectMsg?.status, "failed");
        assert.strictEqual(recoveredDirectMsg?.failureReason, "server_restart");
        assert.include(recoveredDirectMsg?.text ?? "", "正在分析方案");
        // Only the session with the genuinely interrupted running tool dispatch receives a system alert.
        assert.strictEqual(mainSess.messages.filter((m) => m.role === "system").length, 1);
        // Idle session / paused-only session must NOT receive false restart alerts.
        assert.strictEqual(idleSess.messages.filter((m) => m.role === "system").length, 0);
      }).pipe(Effect.provide(makeLayer()));

      // Rebooting a second time when everything is already settled must NOT emit duplicate restart alerts.
      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const { bots } = yield* service.list;
        const mainSess = bots
          .find((b) => b.id === alamId)!
          .sessions!.find((s) => s.id === mainSessionId)!;
        assert.strictEqual(mainSess.messages.filter((m) => m.role === "system").length, 1);
      }).pipe(Effect.provide(makeLayer()));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "serializes direct chat and dispatches per bot in FIFO order while running different bots in parallel",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-fifo-queue-" });
      const layer = BotService.layer.pipe(
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const botA = (yield* service.upsert({
          name: "Ethan",
          soul: "研发",
          primaryModel: "mock",
        })).bot;
        const botB = (yield* service.upsert({
          name: "Daisy",
          soul: "产品",
          primaryModel: "mock",
        })).bot;
        const sessionA = botA.sessions![0]!.id;

        const botATurn1Started = yield* Deferred.make<void>();
        const botATurn1Gate = yield* Deferred.make<void>();
        const orderA: string[] = [];
        const orderB: string[] = [];

        yield* service.registerTurnExecutor((input) =>
          Effect.gen(function* () {
            if (input.bot.id === botB.id) {
              orderB.push(input.userText);
              return { status: "completed", text: `B完成:${input.userText}` } as const;
            }
            orderA.push(input.userText);
            if (input.userText === "主对话任务1") {
              yield* Deferred.succeed(botATurn1Started, undefined);
              yield* Deferred.await(botATurn1Gate);
            }
            return { status: "completed", text: `A完成:${input.userText}` } as const;
          }),
        );

        // Start direct chat turn on Bot A and keep it busy.
        const directFiber = yield* service
          .sendMessage({
            botId: botA.id,
            sessionId: sessionA,
            text: "主对话任务1",
          })
          .pipe(Effect.forkChild);
        yield* Deferred.await(botATurn1Started);

        const projectContext = makeBotContextPack({
          source: {
            kind: "project",
            threadId: ThreadId.make("thread_fifo"),
            projectId: ProjectId.make("proj_fifo"),
            messageId: MessageId.make("msg_fifo"),
          },
          title: "FIFO 测试",
          messages: [],
        });

        // Enqueue two dispatches for busy Bot A; both wait in queued state with queueAheadCount.
        const disp1Fiber = yield* service
          .dispatch({
            context: projectContext,
            request: "协作任务2",
            botIds: [botA.id],
            sender: "老何",
          })
          .pipe(Effect.forkChild);
        const queued1List = yield* service.subscribeList().pipe(
          Stream.filter((list) =>
            (list.dispatches ?? []).some((c) => c.request === "协作任务2" && c.status === "queued"),
          ),
          Stream.runHead,
        );
        const card1 =
          queued1List._tag === "Some"
            ? queued1List.value.dispatches?.find((c) => c.request === "协作任务2")
            : undefined;
        assert.strictEqual(card1?.status, "queued");
        assert.strictEqual(card1?.queueAheadCount, 1);

        const disp2Fiber = yield* service
          .dispatch({
            context: projectContext,
            request: "协作任务3",
            botIds: [botA.id],
            sender: "老何",
          })
          .pipe(Effect.forkChild);
        const queued2List = yield* service.subscribeList().pipe(
          Stream.filter((list) =>
            (list.dispatches ?? []).some((c) => c.request === "协作任务3" && c.status === "queued"),
          ),
          Stream.runHead,
        );
        const card2 =
          queued2List._tag === "Some"
            ? queued2List.value.dispatches?.find((c) => c.request === "协作任务3")
            : undefined;
        assert.strictEqual(card2?.status, "queued");
        assert.strictEqual(card2?.queueAheadCount, 2);

        // Dispatch to Bot B while Bot A is busy -> runs immediately in parallel.
        const cardsB = yield* service.dispatch({
          context: projectContext,
          request: "并行给Daisy的任务",
          botIds: [botB.id],
          sender: "老何",
        });
        assert.strictEqual(cardsB[0]?.status, "completed");
        assert.deepStrictEqual(orderB, ["并行给Daisy的任务"]);
        assert.deepStrictEqual(orderA, ["主对话任务1"]);

        // Release Bot A turn 1 -> queued dispatches drain strictly in FIFO order.
        yield* Deferred.succeed(botATurn1Gate, undefined);
        yield* Fiber.join(directFiber);
        const [res1, res2] = yield* Effect.all([Fiber.join(disp1Fiber), Fiber.join(disp2Fiber)]);
        assert.strictEqual(res1[0]?.status, "completed");
        assert.strictEqual(res2[0]?.status, "completed");
        assert.deepStrictEqual(orderA, ["主对话任务1", "协作任务2", "协作任务3"]);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "preserves queued dispatches across restart as held and supports resume and silent cancel",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-queue-reboot-" });
      const botsDir = path.join(baseDir, "bots");
      const ethanId = BotId.make("bot_reboot_ethan");
      const ethanDir = path.join(botsDir, ethanId);
      yield* fs.makeDirectory(ethanDir, { recursive: true });
      const now = IsoDateTime.make("2026-12-25T10:00:00.000Z");
      const sessionId = BotSessionId.make("sess_reboot_1");

      yield* fs.writeFileString(
        path.join(ethanDir, "bot.json"),
        JSON.stringify({
          id: ethanId,
          name: "Ethan",
          avatarColor: "#0f766e",
          soul: "研发",
          primaryModel: "mock",
          paused: false,
          workspaceDir: ethanDir,
          knowledgeFiles: [],
          triggers: [],
          memories: [],
          messages: [],
          sessions: [
            {
              id: sessionId,
              title: "默认对话",
              createdAt: now,
              updatedAt: now,
              messages: [],
            },
          ],
          createdAt: now,
          updatedAt: now,
        }),
      );

      const context = makeBotContextPack({
        source: {
          kind: "project",
          threadId: ThreadId.make("thread_reboot_q"),
          projectId: ProjectId.make("proj_reboot_q"),
          messageId: MessageId.make("msg_reboot_q"),
        },
        title: "重启保留队列",
        messages: [],
      });

      yield* fs.writeFileString(
        path.join(botsDir, "dispatches.json"),
        JSON.stringify([
          {
            card: {
              id: "disp_queued_cancel",
              source: context.source,
              botId: ethanId,
              botName: "Ethan",
              mode: "handoff",
              summary: "排队项1_待取消",
              request: "排队项1_待取消",
              status: "queued",
              depth: 0,
              callChain: [ethanId],
              createdAt: now,
            },
            contextPack: context,
          },
          {
            card: {
              id: "disp_queued_resume",
              source: context.source,
              botId: ethanId,
              botName: "Ethan",
              mode: "handoff",
              summary: "排队项2_待恢复",
              request: "排队项2_待恢复",
              status: "queued",
              depth: 0,
              callChain: [ethanId],
              createdAt: now,
            },
            contextPack: context,
          },
        ]),
      );

      yield* fs.writeFileString(
        path.join(botsDir, "queue.json"),
        JSON.stringify([
          {
            id: "q_1",
            kind: "dispatch",
            botId: ethanId,
            dispatchId: "disp_queued_cancel",
            createdAt: now,
          },
          {
            id: "q_2",
            kind: "dispatch",
            botId: ethanId,
            dispatchId: "disp_queued_resume",
            createdAt: now,
          },
        ]),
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
        yield* service.registerTurnExecutor((input) =>
          Effect.succeed({ status: "completed", text: `恢复完成:${input.userText}` } as const),
        );

        const initial = yield* service.list;
        const card1 = initial.dispatches?.find((d) => d.id === "disp_queued_cancel");
        const card2 = initial.dispatches?.find((d) => d.id === "disp_queued_resume");
        assert.strictEqual(card1?.status, "queued");
        assert.strictEqual(card1?.held, true);
        assert.strictEqual(card1?.heldReason, "server_restart");
        assert.strictEqual(card2?.status, "queued");
        assert.strictEqual(card2?.held, true);
        assert.strictEqual(card2?.heldReason, "server_restart");

        // Cancel first held queued card.
        const cancelRes = yield* service.dispatchAction({
          id: "disp_queued_cancel",
          action: "cancel",
        });
        assert.strictEqual(cancelRes.accepted, true);
        const afterCancel = yield* service.list;
        assert.strictEqual(
          afterCancel.dispatches?.find((d) => d.id === "disp_queued_cancel")?.status,
          "cancelled",
        );

        // Cancelling an already settled card silently returns accepted: false without throwing.
        const repeatCancelRes = yield* service.dispatchAction({
          id: "disp_queued_cancel",
          action: "cancel",
        });
        assert.strictEqual(repeatCancelRes.accepted, false);

        // Resume second held queued card -> completes.
        const resumedWatch = yield* service.subscribeList().pipe(
          Stream.filter((list) =>
            (list.dispatches ?? []).some(
              (d) => d.id === "disp_queued_resume" && d.status === "completed",
            ),
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        const resumeRes = yield* service.dispatchAction({
          id: "disp_queued_resume",
          action: "resume",
        });
        assert.strictEqual(resumeRes.accepted, true);
        yield* Fiber.join(resumedWatch);
        const after = yield* service.list;
        const completedCard2 = after.dispatches?.find((d) => d.id === "disp_queued_resume");
        assert.strictEqual(completedCard2?.status, "completed");
        assert.include(completedCard2?.result ?? "", "恢复完成:排队项2_待恢复");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "retries failed dispatch card in-place with previousAttempts history and wakes bot sender on completion",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-retry-card-" });
      const layer = BotService.layer.pipe(
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const botA = (yield* service.upsert({
          name: "Alam",
          soul: "架构",
          primaryModel: "mock",
        })).bot;
        const botB = (yield* service.upsert({
          name: "Ethan",
          soul: "研发",
          primaryModel: "mock",
        })).bot;
        const sessionA = botA.sessions![0]!.id;

        let attemptCount = 0;
        let retriedHadHistory = false;
        const alamWakeupTexts: string[] = [];

        yield* service.registerTurnExecutor((input) =>
          Effect.sync(() => {
            if (input.bot.id === botA.id) {
              alamWakeupTexts.push(input.userText);
              return { status: "completed", text: "Alam已收口" } as const;
            }
            attemptCount += 1;
            if (attemptCount === 1) {
              return {
                status: "failed",
                text: "第一次尝试到一半失败",
                failureReason: "provider_error",
              } as const;
            }
            retriedHadHistory = (input.dispatch?.card.previousAttempts?.length ?? 0) === 1;
            return { status: "completed", text: "第二次接续完成" } as const;
          }),
        );

        const botSourceContext = makeBotContextPack({
          source: {
            kind: "bot",
            botId: botA.id,
            sessionId: sessionA,
            messageId: "msg_retry_source",
          },
          title: "Bot 协作重跑",
          messages: [],
        });

        const firstCards = yield* service.dispatch({
          context: botSourceContext,
          request: "修改订单接口",
          botIds: [botB.id],
          sender: "Alam",
          wakeOnSettle: true,
        });
        const cardId = firstCards[0]!.id;
        assert.strictEqual(firstCards[0]?.status, "failed");

        // While target bot is paused, retrying must be rejected.
        yield* service.setPaused({ id: botB.id, paused: true });
        const blockedErr = yield* service
          .dispatchAction({ id: cardId, action: "retry" })
          .pipe(Effect.flip);
        assert.include(blockedErr.message, "已暂停");

        // Unpause and retry in-place on the exact same card ID.
        yield* service.setPaused({ id: botB.id, paused: false });
        const retryDone = yield* service.subscribeList().pipe(
          Stream.filter(
            (list) =>
              (list.dispatches ?? []).some((d) => d.id === cardId && d.status === "completed") &&
              (list.bots
                .find((b) => b.id === botA.id)
                ?.sessions?.find((s) => s.id === sessionA)
                ?.messages.filter((m) => m.text === "Alam已收口").length ?? 0) >= 2,
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        const retryRes = yield* service.dispatchAction({ id: cardId, action: "retry" });
        assert.strictEqual(retryRes.accepted, true);
        yield* Fiber.join(retryDone);

        const finalList = yield* service.list;
        const matchingCards = (finalList.dispatches ?? []).filter((d) => d.id === cardId);
        assert.strictEqual(matchingCards.length, 1);
        const retriedCard = matchingCards[0]!;
        assert.strictEqual(retriedCard.status, "completed");
        assert.strictEqual(retriedCard.result, "第二次接续完成");
        assert.strictEqual(retriedCard.previousAttempts?.length, 1);
        assert.strictEqual(retriedCard.previousAttempts?.[0]?.status, "failed");
        assert.include(retriedCard.previousAttempts?.[0]?.result ?? "", "第一次尝试到一半失败");
        assert.isTrue(retriedHadHistory);
        assert.isTrue(alamWakeupTexts.some((t) => t.includes("已完成")));
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("links setPaused with abortRunning and holds/releases queued tasks on pause toggle", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-pause-abort-" });
    const layer = BotService.layer.pipe(
      Layer.provide(
        ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
      ),
      Layer.provide(NodeCrypto.layer),
      Layer.provide(NodeServices.layer),
    );

    yield* Effect.gen(function* () {
      const service = yield* BotService;
      const ethan = (yield* service.upsert({
        name: "Ethan",
        soul: "研发",
        primaryModel: "mock",
      })).bot;
      const sessionId = ethan.sessions![0]!.id;

      const runningStarted = yield* Deferred.make<void>();
      const completedPrompts: string[] = [];

      yield* service.registerTurnExecutor((input) =>
        Effect.gen(function* () {
          if (input.userText === "正在跑的长任务") {
            const abortGate = yield* Deferred.make<void>();
            if (input.onControllerReady) {
              yield* input.onControllerReady({
                trySteer: () => Effect.succeed(false),
                interrupt: () => Deferred.succeed(abortGate, undefined).pipe(Effect.asVoid),
              });
            }
            yield* Deferred.succeed(runningStarted, undefined);
            yield* Deferred.await(abortGate);
            return { status: "interrupted", text: "被暂停中止的半截结果" } as const;
          }
          completedPrompts.push(input.userText);
          return { status: "completed", text: `完成:${input.userText}` } as const;
        }),
      );

      const runningFiber = yield* service
        .sendMessage({
          botId: ethan.id,
          sessionId,
          text: "正在跑的长任务",
        })
        .pipe(Effect.forkChild);
      yield* Deferred.await(runningStarted);

      const projectCtx = makeBotContextPack({
        source: {
          kind: "project",
          threadId: ThreadId.make("thread_pause_abort"),
          projectId: ProjectId.make("proj_pause_abort"),
          messageId: MessageId.make("msg_pause_abort"),
        },
        title: "暂停联动",
        messages: [],
      });
      const queuedFiber = yield* service
        .dispatch({
          context: projectCtx,
          request: "排队中的协作单",
          botIds: [ethan.id],
          sender: "老何",
        })
        .pipe(Effect.forkChild);

      const waitQueued = yield* service.subscribeList().pipe(
        Stream.filter((list) =>
          (list.dispatches ?? []).some(
            (d) => d.request === "排队中的协作单" && d.status === "queued",
          ),
        ),
        Stream.runHead,
      );
      assert.strictEqual(waitQueued._tag, "Some");

      // Pause WITH abortRunning: aborts the active direct turn AND holds the queued dispatch.
      const pauseRes = yield* service.setPaused({
        id: ethan.id,
        paused: true,
        abortRunning: true,
      });
      assert.isTrue(pauseRes.bot.paused);
      yield* Fiber.join(runningFiber);

      const whilePaused = yield* service.list;
      const pausedBot = whilePaused.bots.find((b) => b.id === ethan.id)!;
      assert.strictEqual(
        pausedBot.sessions?.find((s) => s.id === sessionId)?.messages.at(-1)?.status,
        "interrupted",
      );
      const heldDispatch = (whilePaused.dispatches ?? []).find(
        (d) => d.request === "排队中的协作单",
      );
      assert.strictEqual(heldDispatch?.status, "queued");
      assert.strictEqual(heldDispatch?.held, true);
      assert.strictEqual(heldDispatch?.heldReason, "bot_paused");
      assert.deepStrictEqual(completedPrompts, []);

      // Unpause -> queued dispatch held for bot_paused releases and finishes.
      yield* service.setPaused({ id: ethan.id, paused: false });
      const finishedDispatches = yield* Fiber.join(queuedFiber);
      assert.strictEqual(finishedDispatches[0]?.status, "completed");
      assert.deepStrictEqual(completedPrompts, ["排队中的协作单"]);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "deserializes legacy bot.json with statusPhrases and preserves it on unrelated updates",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-legacy-phrases-" });
      const botDir = `${baseDir}/bots/bot_legacy_phrases`;
      const now = "2026-12-25T06:00:00.000Z";
      yield* fs.makeDirectory(botDir, { recursive: true });
      yield* fs.writeFileString(
        `${botDir}/bot.json`,
        JSON.stringify({
          id: "bot_legacy_phrases",
          name: "Ethan",
          roleTitle: "开发工程师",
          avatarColor: "#0f766e",
          soul: "先写复现再修问题。",
          statusPhrases: { thinking: ["旧词库…"] },
          primaryModel: "gemini-4-hydrogen",
          paused: false,
          workspaceDir: botDir,
          knowledgeFiles: [],
          triggers: [],
          memories: [],
          messages: [],
          createdAt: now,
          updatedAt: now,
        }),
      );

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
        const listed = yield* bots.list;
        const legacy = listed.bots.find((b) => b.id === "bot_legacy_phrases");
        assert.isDefined(legacy);
        assert.deepStrictEqual(legacy?.statusPhrases, { thinking: ["旧词库…"] });

        const updated = yield* bots.upsert({
          id: legacy!.id,
          name: "Ethan",
          roleTitle: "全栈开发工程师",
          soul: "先写复现再修问题。",
          primaryModel: "gemini-4-hydrogen",
        });
        assert.strictEqual(updated.bot.roleTitle, "全栈开发工程师");
        assert.deepStrictEqual(updated.bot.statusPhrases, { thinking: ["旧词库…"] });
      }).pipe(Effect.provide(botLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "rejects editing queued system callbacks and preserves role/promptText when promoted",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-callback-q-" });
      const layer = BotService.layer.pipe(
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );
      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const alamStarted = yield* Deferred.make<void>();
        const alamGate = yield* Deferred.make<void>();
        const ethanStarted = yield* Deferred.make<void>();
        const ethanGate = yield* Deferred.make<void>();
        const promptsSeen: Array<{ readonly botName: string; readonly userText: string }> = [];

        yield* service.registerTurnExecutor((input) =>
          Effect.gen(function* () {
            promptsSeen.push({ botName: input.bot.name, userText: input.userText });
            if (input.bot.name === "Ethan") {
              yield* Deferred.succeed(ethanStarted, undefined);
              yield* Deferred.await(ethanGate);
              return "Ethan 已完成核验";
            }
            if (input.userText === "主轮忙碌中") {
              yield* Deferred.succeed(alamStarted, undefined);
              yield* Deferred.await(alamGate);
              return "主轮结束";
            }
            return `已处理：${input.userText.slice(0, 20)}`;
          }),
        );

        const alam = (yield* service.upsert({
          name: "Alam",
          soul: "产品经理",
          primaryModel: "gemini-4-hydrogen",
        })).bot;
        const ethan = (yield* service.upsert({
          name: "Ethan",
          soul: "开发工程师",
          primaryModel: "gemini-4-hydrogen",
        })).bot;
        const sessionId = alam.sessions![0]!.id;

        const firstFiber = yield* service
          .sendMessage({ botId: alam.id, sessionId, text: "主轮忙碌中" })
          .pipe(Effect.forkChild);
        yield* Deferred.await(alamStarted);

        const userMsgId = (yield* service.getStoredBot(alam.id))
          .sessions!.find((s) => s.id === sessionId)!
          .messages.at(-1)!.id;

        const tools = makeBotCollaborationTools({
          execution: {
            bot: alam,
            sessionId,
            userText: "主轮忙碌中",
            sender: "老何",
            replyMessageId: "reply_alam_busy",
            context: makeBotContextPack({
              source: { kind: "bot", botId: alam.id, sessionId, messageId: userMsgId },
              title: "Alam · 主对话",
              messages: [],
            }),
          },
          service,
          fs,
          path: yield* Path.Path,
          privateBotsRoot: `${baseDir}/bots`,
        });

        assert.isDefined(tools);
        yield* tools!.call("dispatch_bots", {
          botIds: [ethan.id],
          request: "核验回传队列",
          mode: "handoff",
          wakeOnSettle: true,
        });
        yield* Deferred.await(ethanStarted);

        const callbackQueued = yield* service.subscribeList().pipe(
          Stream.filter((list) =>
            (
              list.bots.find((b) => b.id === alam.id)?.sessions?.find((s) => s.id === sessionId)
                ?.queuedMessages ?? []
            ).some((q) => q.role === "system"),
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* Deferred.succeed(ethanGate, undefined);
        yield* Fiber.join(callbackQueued);

        const queuedItem = (yield* service.getStoredBot(alam.id))
          .sessions!.find((s) => s.id === sessionId)!
          .queuedMessages!.find((q) => q.role === "system")!;

        // Editing a queued system callback must be rejected on the server.
        const editResult = yield* service
          .updateQueuedMessage({
            botId: alam.id,
            sessionId,
            queuedMessageId: queuedItem.id,
            text: "试图篡改系统回传",
          })
          .pipe(Effect.result);
        assert.strictEqual(editResult._tag, "Failure");
        if (editResult._tag === "Failure") {
          assert.include(editResult.failure.message, "System callback");
        }

        // Promote system callback while active turn is still running; wait for steer restart + finish.
        const callbackFinished = yield* service.subscribeList().pipe(
          Stream.filter((list) =>
            (
              list.bots.find((b) => b.id === alam.id)?.sessions?.find((s) => s.id === sessionId)
                ?.messages ?? []
            ).some(
              (m) => m.role === "bot" && m.status === "completed" && m.text.includes("已处理："),
            ),
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* service.promoteQueuedMessage({
          botId: alam.id,
          sessionId,
          queuedMessageId: queuedItem.id,
        });
        yield* Deferred.succeed(alamGate, undefined);
        yield* Fiber.join(firstFiber);
        yield* Fiber.join(callbackFinished);

        const finalAlam = yield* service.getStoredBot(alam.id);
        const finalSession = finalAlam.sessions!.find((s) => s.id === sessionId)!;
        assert.isTrue(
          finalSession.messages.some(
            (m) => m.role === "system" && m.text.includes("协作任务已完成"),
          ),
        );
        assert.isTrue(
          promptsSeen.some(
            (p) =>
              p.botName === "Alam" &&
              p.userText.includes("[系统协作回传]") &&
              p.userText.includes("Ethan 已完成核验"),
          ),
        );
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "treats non-user-initiated interruption outcomes and unexpected fiber interrupts as failed with reason",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-unexp-int-" });
      const layer = BotService.layer.pipe(
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );
      yield* Effect.gen(function* () {
        const service = yield* BotService;
        let mode: "outcome_interrupted" | "fiber_interrupt" = "outcome_interrupted";
        yield* service.registerTurnExecutor(() =>
          mode === "outcome_interrupted"
            ? Effect.succeed({
                status: "interrupted" as const,
                text: "",
              })
            : Effect.interrupt,
        );
        const bot = (yield* service.upsert({
          name: "Alam",
          soul: "产品经理",
          primaryModel: "gemini-4-hydrogen",
        })).bot;
        const sessionId = bot.sessions![0]!.id;

        const res1 = yield* service.sendMessage({
          botId: bot.id,
          sessionId,
          text: "测试意外中断返回",
        });
        const msg1 = res1.bot.sessions?.find((s) => s.id === sessionId)?.messages.at(-1);
        assert.strictEqual(msg1?.status, "failed");
        assert.strictEqual(msg1?.failureReason, "provider_error");
        assert.include(msg1?.text ?? "", "意外中断");

        mode = "fiber_interrupt";
        const res2 = yield* service
          .sendMessage({
            botId: bot.id,
            sessionId,
            text: "测试异常 Fiber 中断",
          })
          .pipe(Effect.result);
        assert.strictEqual(res2._tag, "Failure");
        if (res2._tag === "Failure") {
          assert.strictEqual(res2.failure.failureReason, "provider_error");
          assert.include(res2.failure.message, "意外中断");
        }
        const msg2 = (yield* service.getStoredBot(bot.id)).sessions
          ?.find((s) => s.id === sessionId)
          ?.messages.at(-1);
        assert.strictEqual(msg2?.status, "failed");
        assert.strictEqual(msg2?.failureReason, "provider_error");
        assert.include(msg2?.text ?? "", "意外中断");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "keeps delegated dispatch cards silent by default, reads both new bot-reply cards and legacy user-anchored cards in history, and wakes once after a multi-Bot wakeOnSettle batch settles",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-wake-batch-" });
      const layer = BotService.layer.pipe(
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const alam = (yield* service.upsert({
          name: "Alam",
          soul: "产品经理",
          primaryModel: "mock",
        })).bot;
        const ethan = (yield* service.upsert({
          name: "Ethan",
          soul: "研发工程师",
          primaryModel: "mock",
        })).bot;
        const daisy = (yield* service.upsert({
          name: "Daisy",
          soul: "数据产品",
          primaryModel: "mock",
        })).bot;
        const sessionId = alam.sessions![0]!.id;

        const ethanSilentGate = yield* Deferred.make<void>();
        const ethanBatchGate = yield* Deferred.make<void>();
        const daisyBatchGate = yield* Deferred.make<void>();
        const alamWakePrompts: string[] = [];
        let ethanCalls = 0;

        yield* service.registerTurnExecutor((input) =>
          Effect.gen(function* () {
            if (input.bot.id === ethan.id && input.dispatch) {
              ethanCalls += 1;
              if (ethanCalls === 1) {
                yield* Deferred.await(ethanSilentGate);
                return "Ethan 静默任务已完成";
              }
              yield* Deferred.await(ethanBatchGate);
              return "Ethan 批次任务结果";
            }
            if (input.bot.id === daisy.id && input.dispatch) {
              yield* Deferred.await(daisyBatchGate);
              return "Daisy 批次任务失败详情";
            }
            if (input.bot.id === alam.id) {
              alamWakePrompts.push(input.userText);
              const reply = `Alam 汇总回复 #${alamWakePrompts.length}`;
              yield* service.recordMessage({
                botId: alam.id,
                ...(input.sessionId ? { sessionId: input.sessionId } : {}),
                messageId: input.replyMessageId,
                role: "bot",
                sender: alam.name,
                text: reply,
              });
              return reply;
            }
            return "ok";
          }),
        );

        // 1. Default silent dispatch (wakeOnSettle omitted -> false): anchored to Bot replyMessageId and does NOT wake Alam.
        const u1Res = yield* service.recordMessage({
          botId: alam.id,
          sessionId,
          role: "user",
          sender: "老何",
          text: "请让 Ethan 静默处理",
        });
        const u1Id = u1Res.sessions!.find((s) => s.id === sessionId)!.messages.at(-1)!.id;
        const r1Res = yield* service.recordMessage({
          botId: alam.id,
          sessionId,
          messageId: "reply_alam_silent",
          role: "bot",
          sender: alam.name,
          text: "@Ethan 帮我处理一下",
        });
        assert.isDefined(r1Res.id);

        const silentTools = makeBotCollaborationTools({
          execution: {
            bot: alam,
            sessionId,
            userText: "请让 Ethan 静默处理",
            sender: "老何",
            replyMessageId: "reply_alam_silent",
            context: makeBotContextPack({
              source: { kind: "bot", botId: alam.id, sessionId, messageId: u1Id },
              title: "Alam · 主对话",
              messages: [],
            }),
          },
          service,
          fs,
          path,
          privateBotsRoot: path.join(baseDir, "bots"),
        })!;

        const silentReceipt = (yield* silentTools.call("dispatch_bots", {
          botIds: [ethan.id],
          request: "静默任务",
          mode: "handoff",
        })) as {
          readonly wakeOnSettle: boolean;
          readonly results: ReadonlyArray<{ readonly id: string }>;
        };
        assert.isFalse(silentReceipt.wakeOnSettle);
        const silentCardId = silentReceipt.results[0]!.id;

        const silentDoneWatch = yield* service.subscribeList().pipe(
          Stream.filter(
            (list) => list.dispatches?.find((d) => d.id === silentCardId)?.status === "completed",
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* Deferred.succeed(ethanSilentGate, undefined);
        const silentDoneSnap = yield* Fiber.join(silentDoneWatch);
        assert.strictEqual(silentDoneSnap._tag, "Some");
        if (silentDoneSnap._tag === "Some") {
          const silentCard = silentDoneSnap.value.dispatches?.find((d) => d.id === silentCardId);
          assert.strictEqual(
            silentCard?.source.kind === "bot" ? silentCard.source.messageId : undefined,
            "reply_alam_silent",
          );
          assert.isUndefined(silentCard?.wakeOnSettle);
        }
        assert.strictEqual(alamWakePrompts.length, 0);

        // 2. Context continuity: botSessionConversationHistory reads both the new Bot-reply-anchored card
        //    and a legacy user-message-anchored tool card.
        const latestAlam = (yield* service.list).bots.find((b) => b.id === alam.id)!;
        const latestSession = latestAlam.sessions!.find((s) => s.id === sessionId)!;
        const latestDispatches = (yield* service.list).dispatches ?? [];
        const legacyUserCard = {
          ...latestDispatches.find((d) => d.id === silentCardId)!,
          id: "legacy_tool_card",
          source: { kind: "bot" as const, botId: alam.id, sessionId, messageId: u1Id },
          botName: "Daisy",
          result: "Daisy 老历史卡片内容",
        };
        const history = botSessionConversationHistory(latestAlam, latestSession, [
          ...latestDispatches,
          legacyUserCard,
        ]);
        assert.isTrue(
          history.some(
            (entry) =>
              entry.fromDispatch === true &&
              entry.sender === "Ethan" &&
              entry.text.includes("Ethan 静默任务已完成"),
          ),
        );
        assert.isTrue(
          history.some(
            (entry) =>
              entry.fromDispatch === true &&
              entry.sender === "Daisy" &&
              entry.text.includes("Daisy 老历史卡片内容"),
          ),
        );

        // 3. Multi-Bot same-turn dispatch with wakeOnSettle: true waits for ALL siblings and wakes Alam ONCE.
        const u2Res = yield* service.recordMessage({
          botId: alam.id,
          sessionId,
          role: "user",
          sender: "老何",
          text: "让 Ethan 和 Daisy 并行做，做完你汇总",
        });
        const u2Id = u2Res.sessions!.find((s) => s.id === sessionId)!.messages.at(-1)!.id;
        yield* service.recordMessage({
          botId: alam.id,
          sessionId,
          messageId: "reply_alam_batch",
          role: "bot",
          sender: alam.name,
          text: "@Ethan @Daisy 并行核查",
        });
        const batchTools = makeBotCollaborationTools({
          execution: {
            bot: alam,
            sessionId,
            userText: "让 Ethan 和 Daisy 并行做，做完你汇总",
            sender: "老何",
            replyMessageId: "reply_alam_batch",
            context: makeBotContextPack({
              source: { kind: "bot", botId: alam.id, sessionId, messageId: u2Id },
              title: "Alam · 主对话",
              messages: [],
            }),
          },
          service,
          fs,
          path,
          privateBotsRoot: path.join(baseDir, "bots"),
        })!;

        const batchReceipt = (yield* batchTools.call("dispatch_bots", {
          botIds: [ethan.id, daisy.id],
          request: "并行核查后汇总",
          mode: "ask",
          wakeOnSettle: true,
        })) as {
          readonly wakeOnSettle: boolean;
          readonly results: ReadonlyArray<{ readonly id: string; readonly botId: string }>;
        };
        assert.isTrue(batchReceipt.wakeOnSettle);
        assert.strictEqual(batchReceipt.results.length, 2);
        const ethanBatchCardId = batchReceipt.results.find((r) => r.botId === ethan.id)!.id;
        const daisyBatchCardId = batchReceipt.results.find((r) => r.botId === daisy.id)!.id;

        const ethanBatchDoneWatch = yield* service.subscribeList().pipe(
          Stream.filter(
            (list) =>
              list.dispatches?.find((d) => d.id === ethanBatchCardId)?.status === "completed",
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* Deferred.succeed(ethanBatchGate, undefined);
        yield* Fiber.join(ethanBatchDoneWatch);
        // Only one of two siblings settled -> Alam must NOT wake yet.
        assert.strictEqual(alamWakePrompts.length, 0);

        const batchWakeWatch = yield* service.subscribeList().pipe(
          Stream.filter(
            (list) =>
              list.bots
                .find((b) => b.id === alam.id)
                ?.sessions?.find((s) => s.id === sessionId)
                ?.messages.some(
                  (m) =>
                    m.role === "bot" &&
                    m.status === "completed" &&
                    m.text.includes("Alam 汇总回复 #1"),
                ) ?? false,
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        // Finish second sibling -> wakes Alam ONCE with both results.
        const daisyDoneWatch = yield* service.subscribeList().pipe(
          Stream.filter(
            (list) =>
              list.dispatches?.find((d) => d.id === daisyBatchCardId)?.status === "completed",
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* Deferred.succeed(daisyBatchGate, undefined);
        yield* Fiber.join(daisyDoneWatch);
        yield* Fiber.join(batchWakeWatch);

        assert.strictEqual(alamWakePrompts.length, 1);
        assert.include(alamWakePrompts[0] ?? "", "Ethan 批次任务结果");
        assert.include(alamWakePrompts[0] ?? "", "Daisy 批次任务失败详情");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "avoids persisting historical main-chat title like 1+1 into sourceTitle for new dispatches while preserving side session titles",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "bot-main-source-title-" });
      const layer = BotService.layer.pipe(
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );
      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const { bot: alam } = yield* service.upsert({
          name: "Alam",
          roleTitle: "PM",
          soul: "Coordinate tasks",
          primaryModel: "mock",
        });
        const { bot: ethan } = yield* service.upsert({
          name: "Ethan",
          roleTitle: "Dev",
          soul: "Build features",
          primaryModel: "mock",
        });
        yield* service.setPaused({ id: alam.id, paused: true });
        yield* service.setPaused({ id: ethan.id, paused: true });

        const mainSessionId = alam.sessions![0]!.id;
        // Seed main chat with a historical first message "1+1" so its stored title becomes "1+1".
        yield* service.recordMessage({
          botId: alam.id,
          sessionId: mainSessionId,
          role: "user",
          sender: "我 (主人)",
          text: "1+1",
        });
        // Create a side session with an explicit descriptive title.
        const { sessionId: sideSessionId } = yield* service.createSession({
          botId: alam.id,
          title: "数仓建模讨论",
        });

        const sendMain = yield* service
          .sendMessage({
            botId: alam.id,
            sessionId: mainSessionId,
            text: "请修复协作会话标题问题",
            mentions: [{ botId: ethan.id, token: ethan.mentionToken! }],
          })
          .pipe(Effect.forkChild);
        const mainReady = yield* service.subscribeList().pipe(
          Stream.filter(
            ({ dispatches }) =>
              !!dispatches?.some(
                (card) =>
                  card.botId === ethan.id &&
                  card.source.kind === "bot" &&
                  card.source.sessionId === mainSessionId,
              ),
          ),
          Stream.runHead,
        );
        assert.strictEqual(mainReady._tag, "Some");
        if (mainReady._tag === "Some") {
          const card = mainReady.value.dispatches!.find(
            (d) =>
              d.botId === ethan.id &&
              d.source.kind === "bot" &&
              d.source.sessionId === mainSessionId,
          )!;
          assert.notStrictEqual(card.sourceTitle, "1+1");
          assert.include(card.sourceTitle ?? "", "请修复协作会话标题问题");
          yield* service.dispatchAction({ id: card.id, action: "cancel" });
        }
        yield* Fiber.join(sendMain);

        const sendSide = yield* service
          .sendMessage({
            botId: alam.id,
            sessionId: sideSessionId,
            text: "继续核对口径",
            mentions: [{ botId: ethan.id, token: ethan.mentionToken! }],
          })
          .pipe(Effect.forkChild);
        const sideReady = yield* service.subscribeList().pipe(
          Stream.filter(
            ({ dispatches }) =>
              !!dispatches?.some(
                (card) =>
                  card.botId === ethan.id &&
                  card.source.kind === "bot" &&
                  card.source.sessionId === sideSessionId,
              ),
          ),
          Stream.runHead,
        );
        assert.strictEqual(sideReady._tag, "Some");
        if (sideReady._tag === "Some") {
          const card = sideReady.value.dispatches!.find(
            (d) =>
              d.botId === ethan.id &&
              d.source.kind === "bot" &&
              d.source.sessionId === sideSessionId,
          )!;
          assert.strictEqual(card.sourceTitle, "数仓建模讨论");
          yield* service.dispatchAction({ id: card.id, action: "cancel" });
        }
        yield* Fiber.join(sendSide);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);
