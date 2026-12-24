import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  MessageId,
  ProjectId,
  ThreadId,
  type BotDispatchRequest,
  type BotRecord,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import { makeBotContextPack } from "./BotDispatch.ts";
import { makeBotMemoryTools } from "./BotMemoryTools.ts";
import { BOT_OWNER_SENDER, BotService, type BotTurnExecutionInput } from "./BotService.ts";

function makeDispatchInput(input: {
  readonly bot: BotRecord;
  readonly userText: string;
  readonly origin?: BotDispatchRequest["origin"];
  readonly depth?: number;
  readonly dispatchId?: string;
}): BotTurnExecutionInput {
  const now = DateTime.formatIso(DateTime.makeUnsafe("2026-12-24T10:00:00.000Z"));
  const context = makeBotContextPack({
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_memory"),
      threadId: ThreadId.make("thread_memory"),
      messageId: MessageId.make("msg_memory_1"),
    },
    title: "数据治理项目",
    projectDirectory: "/workspace/acme-app",
    messages: [],
  });
  const card: BotDispatchRequest = {
    id: input.dispatchId ?? "disp_memory_1",
    botId: input.bot.id,
    botName: input.bot.name,
    source: context.source,
    sourceTitle: context.title,
    mode: "ask",
    origin: input.origin ?? "mention",
    depth: input.depth ?? 1,
    summary: input.userText.slice(0, 80),
    request: input.userText,
    status: "running",
    replyMessageId: "reply_dispatch_1",
    callChain: [input.bot.id],
    createdAt: now,
    updatedAt: now,
  };
  return {
    bot: input.bot,
    userText: input.userText,
    sender: BOT_OWNER_SENDER,
    replyMessageId: "reply_dispatch_1",
    dispatch: { card, context, confirmedDepth: 0, budget: { remaining: 6 } },
  };
}

function makeDirectInput(bot: BotRecord, userText: string): BotTurnExecutionInput {
  const sessionId = bot.sessions?.[0]?.id;
  return {
    bot,
    userText,
    sender: BOT_OWNER_SENDER,
    replyMessageId: "reply_direct_1",
    ...(sessionId ? { sessionId } : {}),
    context: makeBotContextPack({
      source: { kind: "bot", botId: bot.id, messageId: "msg_direct_1" },
      title: bot.name,
      messages: [],
    }),
  };
}

it.effect(
  "allows preference, workflow, correction and symmetric forget in direct project @Bot mentions without keyword regex gating",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-memory-dispatch-" });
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
          name: "Daisy",
          soul: "数据产品经理",
          primaryModel: "mock",
        });

        const preferenceText = "@Daisy 以后交付文档都默认用 HTML 展示。";
        const preferenceTools = makeBotMemoryTools(
          makeDispatchInput({ bot: created.bot, userText: preferenceText }),
          service,
          undefined,
        );
        assert.isDefined(preferenceTools);
        assert.deepStrictEqual(
          preferenceTools!.definitions.map(({ name }) => name),
          ["bot_remember", "bot_forget"],
        );
        const rememberSchema = preferenceTools!.definitions[0]!.inputSchema as {
          properties: { category: { enum: ReadonlyArray<string> } };
        };
        assert.deepStrictEqual(rememberSchema.properties.category.enum, [
          "preference",
          "correction",
          "workflow",
        ]);

        // 1A: preference is allowed in depth-1 @Bot dispatch.
        assert.deepStrictEqual(
          yield* preferenceTools!.call("bot_remember", {
            text: "交付文档默认使用 HTML 展示",
            category: "preference",
            evidence: "以后交付文档都默认用 HTML 展示",
          }),
          { saved: true },
        );

        // 2B: colloquial wording ("记一下") and business corrections ("我觉得不需要") succeed without keyword regex.
        const colloquialText = "@Daisy 记一下，方案里先给核心结论再展开细节。";
        const colloquialTools = makeBotMemoryTools(
          makeDispatchInput({
            bot: yield* service.getStoredBot(created.bot.id),
            userText: colloquialText,
            dispatchId: "disp_memory_2",
          }),
          service,
          undefined,
        )!;
        assert.deepStrictEqual(
          yield* colloquialTools.call("bot_remember", {
            text: "方案先给核心结论再展开细节",
            category: "workflow",
            evidence: "记一下，方案里先给核心结论再展开细节",
          }),
          { saved: true },
        );

        const correctionText =
          "@Daisy 我觉得不需要在业务方案文档里贴大段原始 SQL，给口径说明就够了。";
        const correctionTools = makeBotMemoryTools(
          makeDispatchInput({
            bot: yield* service.getStoredBot(created.bot.id),
            userText: correctionText,
            dispatchId: "disp_memory_3",
          }),
          service,
          undefined,
        )!;
        assert.deepStrictEqual(
          yield* correctionTools.call("bot_remember", {
            text: "业务方案文档不贴大段原始 SQL，仅说明口径",
            category: "correction",
            evidence: "我觉得不需要在业务方案文档里贴大段原始 SQL",
          }),
          { saved: true },
        );

        // 1A: project-specific fact remains disallowed in collaboration dispatch with a specific error.
        const factFailure = yield* correctionTools
          .call("bot_remember", {
            text: "当前报表依赖特定业务表",
            category: "fact",
            evidence: "我觉得不需要在业务方案文档里贴大段原始 SQL",
          })
          .pipe(Effect.result);
        assert.strictEqual(factFailure._tag, "Failure");
        if (factFailure._tag === "Failure") {
          assert.include(factFailure.failure.message, "fact");
          assert.include(factFailure.failure.message, "preference");
        }

        // Symmetric bot_forget works in direct project @Bot dispatch and is undoable.
        const storedBeforeForget = yield* service.getStoredBot(created.bot.id);
        const prefEntry = storedBeforeForget.memories.find(
          (entry) => entry.text === "交付文档默认使用 HTML 展示",
        );
        assert.isDefined(prefEntry);
        const forgetText = "@Daisy 这条默认 HTML 的规则先撤了吧。";
        const forgetTools = makeBotMemoryTools(
          makeDispatchInput({
            bot: storedBeforeForget,
            userText: forgetText,
            dispatchId: "disp_memory_4",
          }),
          service,
          undefined,
        )!;
        assert.deepStrictEqual(
          yield* forgetTools.call("bot_forget", {
            memoryId: prefEntry!.id,
            reason: "这条默认 HTML 的规则先撤了吧",
          }),
          { removed: true },
        );

        const afterForget = yield* service.getStoredBot(created.bot.id);
        assert.isUndefined(afterForget.memories.find((entry) => entry.id === prefEntry!.id));
        const forgetEvent = afterForget.evolutionEvents?.[0];
        assert.strictEqual(forgetEvent?.trigger, "realtime_tool");
        assert.strictEqual(forgetEvent?.sourceDispatchId, "disp_memory_4");

        const reverted = yield* service.revertEvolution({
          botId: created.bot.id,
          eventId: forgetEvent!.id,
        });
        assert.isDefined(reverted.bot.memories.find((entry) => entry.id === prefEntry!.id));

        // replaceMemoryId updates an existing rule cleanly in project @Bot dispatch.
        const replaceText = "@Daisy 改成默认同时给 HTML 和摘要清单。";
        const replaceTools = makeBotMemoryTools(
          makeDispatchInput({
            bot: yield* service.getStoredBot(created.bot.id),
            userText: replaceText,
            dispatchId: "disp_memory_5",
          }),
          service,
          undefined,
        )!;
        assert.deepStrictEqual(
          yield* replaceTools.call("bot_remember", {
            text: "交付文档默认同时提供 HTML 与摘要清单",
            category: "preference",
            evidence: "改成默认同时给 HTML 和摘要清单",
            replaceMemoryId: prefEntry!.id,
          }),
          { saved: true },
        );
        const afterReplace = yield* service.getStoredBot(created.bot.id);
        assert.strictEqual(
          afterReplace.memories.find((entry) => entry.id === prefEntry!.id)?.text,
          "交付文档默认同时提供 HTML 与摘要清单",
        );
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "enforces direct-chat categories, distinct rejection errors, privacy checks, and turn-scope isolation",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-memory-guards-" });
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
          soul: "研发与测试工程师",
          primaryModel: "mock",
        });

        // Direct chat exposes all 4 categories including fact and allows fact without keyword regex.
        const directText = "团队核心数据仓库使用 StarRocks 集群。";
        const directTools = makeBotMemoryTools(
          makeDirectInput(created.bot, directText),
          service,
          undefined,
        );
        assert.isDefined(directTools);
        const directSchema = directTools!.definitions[0]!.inputSchema as {
          properties: { category: { enum: ReadonlyArray<string> } };
        };
        assert.deepStrictEqual(directSchema.properties.category.enum, [
          "preference",
          "correction",
          "fact",
          "workflow",
        ]);
        assert.deepStrictEqual(
          yield* directTools!.call("bot_remember", {
            text: "团队核心数据仓库使用 StarRocks 集群",
            category: "fact",
            evidence: "团队核心数据仓库使用 StarRocks 集群",
          }),
          { saved: true },
        );

        // Distinct error messages for invalid arguments, quote mismatch, and private details.
        const invalidArgs = yield* directTools!
          .call("bot_remember", {
            text: "规则",
            category: "workflow",
            evidence: "太短",
          })
          .pipe(Effect.result);
        assert.strictEqual(invalidArgs._tag, "Failure");
        if (invalidArgs._tag === "Failure") {
          assert.include(invalidArgs.failure.message, "Invalid bot_remember arguments");
        }

        const quoteMismatch = yield* directTools!
          .call("bot_remember", {
            text: "规则",
            category: "workflow",
            evidence: "这段话并不在用户原话里",
          })
          .pipe(Effect.result);
        assert.strictEqual(quoteMismatch._tag, "Failure");
        if (quoteMismatch._tag === "Failure") {
          assert.include(quoteMismatch.failure.message, "exact substring quote");
        }

        const privateText = "访问 https://internal.example/admin 时把令牌记住";
        const privateTools = makeBotMemoryTools(
          makeDirectInput(created.bot, privateText),
          service,
          undefined,
        )!;
        const privateFailure = yield* privateTools
          .call("bot_remember", {
            text: "使用管理后台",
            category: "workflow",
            evidence: "访问 https://internal.example/admin 时",
          })
          .pipe(Effect.result);
        assert.strictEqual(privateFailure._tag, "Failure");
        if (privateFailure._tag === "Failure") {
          assert.include(privateFailure.failure.message, "private details");
        }

        const forgetQuoteMismatch = yield* directTools!
          .call("bot_forget", {
            memoryId: "mem_nonexistent",
            reason: "这句也没在原话里",
          })
          .pipe(Effect.result);
        assert.strictEqual(forgetQuoteMismatch._tag, "Failure");
        if (forgetQuoteMismatch._tag === "Failure") {
          assert.include(forgetQuoteMismatch.failure.message, "exact substring quote");
        }

        // Bot-to-Bot dispatches, depth > 1, paused Bots, and autoEvolutionEnabled=false never get memory tools.
        assert.isUndefined(
          makeBotMemoryTools(
            makeDispatchInput({
              bot: created.bot,
              userText: "请记住这个",
              origin: "tool",
              depth: 1,
            }),
            service,
            undefined,
          ),
        );
        assert.isUndefined(
          makeBotMemoryTools(
            makeDispatchInput({
              bot: created.bot,
              userText: "请记住这个",
              origin: "mention",
              depth: 2,
            }),
            service,
            undefined,
          ),
        );
        assert.isUndefined(
          makeBotMemoryTools(
            makeDirectInput({ ...created.bot, paused: true }, directText),
            service,
            undefined,
          ),
        );
        assert.isUndefined(
          makeBotMemoryTools(
            makeDirectInput({ ...created.bot, autoEvolutionEnabled: false }, directText),
            service,
            undefined,
          ),
        );
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);
