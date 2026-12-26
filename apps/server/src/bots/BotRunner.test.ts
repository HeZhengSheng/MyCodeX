import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ChatAttachmentId,
  MessageId,
  type ModelSelection,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RuntimeRequestId,
  RunId,
  SecretProviderId,
  SecretReference,
  TextGenerationError,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import { createPendingAttachmentId } from "../attachmentStore.ts";
import type { TextGeneratorImageInput } from "../textGeneration/textGeneratorDrivers.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGenerators from "../textGeneration/TextGenerators.ts";
import { BotRunner } from "./BotRunner.ts";
import { BOT_OWNER_SENDER, BotService } from "./BotService.ts";
import { makeBotContextPack } from "./BotDispatch.ts";
import { BotToolRelay } from "./BotToolRelay.ts";

it.effect(
  "executes bot turns via TextGenerators with knowledge injection and fallback failover",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-runner-tg-" });
      const promptsSeen: Array<{ id: string; model: string; prompt: string }> = [];

      const textGenId = ProviderInstanceId.make("tg-primary");
      const fallbackId = ProviderInstanceId.make("tg-fallback");

      const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
        Layer.provide(NodeServices.layer),
      );
      const botServiceLayer = BotService.layer.pipe(
        Layer.provideMerge(serverConfigLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );
      const settingsLayer = ServerSettings.layerTest({
        textGenerators: {
          [textGenId]: {
            enabled: true,
            kind: "openaiCompatible",
            baseUrl: "https://example.invalid/v1",
            apiKey: SecretReference.make({
              provider: SecretProviderId.make("env"),
              reference: "TEST_KEY_1",
            }),
          },
          [fallbackId]: {
            enabled: true,
            kind: "openaiCompatible",
            baseUrl: "https://example.invalid/v1",
            apiKey: SecretReference.make({
              provider: SecretProviderId.make("env"),
              reference: "TEST_KEY_2",
            }),
          },
        },
      });
      const textGeneratorsLayer = Layer.mock(TextGenerators.TextGenerators)({
        generatePrompt: (input) =>
          Effect.gen(function* () {
            promptsSeen.push({ id: input.id, model: input.model, prompt: input.prompt });
            if (input.id === textGenId) {
              return yield* new TextGenerationError({
                operation: "botTurn",
                detail: "Rate limit 429 simulated",
              });
            }
            if (input.prompt.startsWith("Analyze the supplied conversation")) {
              return JSON.stringify({
                memoryOps: [],
                knowledgeOps: [
                  {
                    slug: "sql-format",
                    content: "# SQL style\nUse a leading comma.",
                    evidence: ["以后每次 SQL 用逗号前置"],
                  },
                ],
                evolvedSoulUpdate: {
                  text: "Use a leading comma in SQL.",
                  evidence: ["以后每次 SQL 用逗号前置"],
                },
              });
            }
            if (
              input.prompt.includes("以后每次 SQL 用逗号前置") &&
              !input.prompt.includes("Tool result (data):")
            ) {
              return JSON.stringify({
                mxBotTool: "bot_remember",
                arguments: {
                  text: "SQL 使用逗号前置",
                  category: "preference",
                  evidence: "以后每次 SQL 用逗号前置",
                },
              });
            }
            return "基于《指标口径.md》，GMV 口径包含已付款订单。";
          }),
      });
      const providerLayer = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
        listInstances: Effect.succeed([]),
        getInstance: () => Effect.undefined,
      });

      const appLayer = BotRunner.layer.pipe(
        Layer.provideMerge(BotToolRelay.layer.pipe(Layer.provide(botServiceLayer))),
        Layer.provideMerge(botServiceLayer),
        Layer.provideMerge(providerLayer),
        Layer.provideMerge(textGeneratorsLayer),
        Layer.provideMerge(settingsLayer),
        Layer.provideMerge(McpProviderSessions.layer),
        Layer.provideMerge(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        yield* BotRunner;
        const bots = yield* BotService;
        const created = yield* bots.upsert({
          name: "AI 培训老师",
          soul: "负责解答公司指标口径与 AI 课程问题。",
          primaryModel: `${textGenId}::gpt-4o`,
          fallbackModel: `${fallbackId}::deepseek-chat`,
        });

        yield* bots.addKnowledge({
          botId: created.bot.id,
          fileName: "指标口径.md",
          content: "GMV 统计口径：仅计入已付款有效订单。",
        });

        const res = yield* bots.sendMessage({
          botId: created.bot.id,
          text: "请问 GMV 口径怎么算？",
        });

        assert.strictEqual(promptsSeen.length, 2);
        assert.strictEqual(promptsSeen[0]?.id, textGenId);
        assert.strictEqual(promptsSeen[1]?.id, fallbackId);
        assert.include(promptsSeen[1]!.prompt, "指标口径.md");
        assert.include(promptsSeen[1]!.prompt, "GMV 统计口径：仅计入已付款有效订单。");
        assert.strictEqual(
          res.bot.messages.at(-1)?.text,
          "基于《指标口径.md》，GMV 口径包含已付款订单。",
        );

        const remembered = yield* bots.sendMessage({
          botId: created.bot.id,
          text: "请记住，以后每次 SQL 用逗号前置。",
        });
        assert.include(
          remembered.bot.memories.map((entry) => entry.text),
          "SQL 使用逗号前置",
        );
        assert.strictEqual(remembered.bot.evolutionEvents?.[0]?.trigger, "realtime_tool");
        const memoryFile = path.join(created.bot.workspaceDir, "MEMORY.md");
        assert.include(yield* fs.readFileString(memoryFile), "SQL 使用逗号前置");

        assert.deepStrictEqual(yield* bots.triggerReflection({ botId: created.bot.id }), {
          changed: true,
        });
        const reflected = yield* bots.getStoredBot(created.bot.id);
        assert.equal(reflected.soul, created.bot.soul);
        assert.equal(reflected.evolvedSoul, "Use a leading comma in SQL.");
        assert.include(reflected.knowledgeFiles, "auto-sql-format.md");
        assert.deepStrictEqual(yield* bots.triggerReflection({ botId: created.bot.id }), {
          changed: false,
        });

        const event = reflected.evolutionEvents?.[0];
        assert.isDefined(event);
        const reverted = yield* bots.revertEvolution({ botId: created.bot.id, eventId: event!.id });
        assert.equal(reverted.bot.evolvedSoul, "");
        assert.notInclude(reverted.bot.knowledgeFiles, "auto-sql-format.md");
        assert.isFalse(
          yield* fs.exists(path.join(created.bot.workspaceDir, "knowledge", "auto-sql-format.md")),
        );
        assert.include(yield* fs.readFileString(memoryFile), "SQL 使用逗号前置");
        assert.include(
          reverted.bot.memories.map((entry) => entry.text),
          "SQL 使用逗号前置",
        );
        assert.equal(reverted.bot.soul, created.bot.soul);
      }).pipe(Effect.provide(appLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("loads enabled MCP servers and accepts native tool requests in direct chats", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-runner-agent-" });
    const instanceId = ProviderInstanceId.make("codex-test");
    const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
      Layer.provide(NodeServices.layer),
    );
    const botServiceLayer = BotService.layer.pipe(
      Layer.provideMerge(serverConfigLayer),
      Layer.provideMerge(NodeCrypto.layer),
      Layer.provideMerge(NodeServices.layer),
    );
    const settingsLayer = ServerSettings.layerTest({
      mcpServers: {
        fdl_query: {
          enabled: true,
          transport: { type: "stdio", command: "fdl-query", args: [], env: [] },
        },
        secret_admin: {
          enabled: true,
          transport: { type: "stdio", command: "secret-admin", args: [], env: [] },
        },
      },
    });
    const textGeneratorsLayer = Layer.mock(TextGenerators.TextGenerators)({});

    const pubsub = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
    const capturedDecisions: string[] = [];
    let capturedMcpNames: ReadonlyArray<string> = [];

    const mcpLayer = McpProviderSessions.layer;
    let mcpServiceRef: McpProviderSessions.McpProviderSessions["Service"] | undefined;

    const driver = ProviderDriverKind.make("codex");
    const mockAdapter = {
      instanceId,
      driver,
      openSession: (input: ProviderAdapter.ProviderAdapterV2OpenSessionInput) =>
        Effect.gen(function* () {
          const mcpConfig = mcpServiceRef ? yield* mcpServiceRef.read(input.threadId) : undefined;
          capturedMcpNames = mcpConfig?.tools?.servers.map((s) => s.name) ?? [];
          assert.strictEqual(input.runtimePolicy.runtimeMode, "full-access");
          const now = yield* DateTime.now;
          const providerThread = {
            id: ProviderThreadId.make("pt-1"),
            driver,
            providerInstanceId: instanceId,
            providerSessionId: input.providerSessionId,
            appThreadId: input.threadId,
            ownerNodeId: null,
            nativeThreadRef: null,
            nativeConversationHeadRef: null,
            status: "active" as const,
            firstRunOrdinal: null,
            lastRunOrdinal: null,
            handoffIds: [],
            forkedFrom: null,
            createdAt: now,
            updatedAt: now,
          };
          return {
            instanceId,
            driver,
            providerSessionId: input.providerSessionId,
            providerSession: {
              id: input.providerSessionId,
              driver,
              providerInstanceId: instanceId,
              status: "ready" as const,
              capabilities: {
                turns: { supportsNativeResume: false },
              } as never,
              createdAt: now,
              updatedAt: now,
            } as never,
            events: Stream.fromPubSub(pubsub),
            ensureThread: () => Effect.succeed(providerThread),
            resumeThread: () => Effect.succeed(providerThread),
            startTurn: (turn: ProviderAdapter.ProviderAdapterV2TurnInput) =>
              Effect.gen(function* () {
                const turnNow = yield* DateTime.now;
                yield* PubSub.publish(pubsub, {
                  type: "runtime_request.updated",
                  driver,
                  threadId: turn.threadId,
                  runtimeRequest: {
                    id: RuntimeRequestId.make("req-approval-1"),
                    nodeId: NodeId.make("node-1"),
                    providerTurnId: ProviderTurnId.make("pturn-1"),
                    nativeRequestRef: null,
                    kind: "command",
                    status: "pending",
                    responseCapability: {
                      type: "live",
                      providerSessionId: input.providerSessionId,
                    },
                    createdAt: turnNow,
                    resolvedAt: null,
                  },
                });
              }),
            steerTurn: () => Effect.void,
            interruptTurn: () => Effect.void,
            respondToRuntimeRequest: (
              resp: ProviderAdapter.ProviderAdapterV2RuntimeRequestResponseInput,
            ) =>
              Effect.gen(function* () {
                capturedDecisions.push(String(resp.decision));
                const tNow = yield* DateTime.now;
                yield* PubSub.publish(pubsub, {
                  type: "message.updated",
                  driver,
                  message: {
                    id: MessageId.make("msg-final-1"),
                    threadId: ThreadId.make("bot:test"),
                    role: "assistant",
                    text: "已执行完成。",
                    attachments: [],
                    createdBy: "assistant",
                    creationSource: "provider",
                    createdAt: tNow,
                    updatedAt: tNow,
                    providerTurnId: ProviderTurnId.make("pturn-1"),
                    runId: null,
                    runOrdinal: null,
                    providerThreadId: ProviderThreadId.make("pt-1"),
                    rawId: null,
                    scheduledTaskId: null,
                    senderThreadId: null,
                  } as never,
                });
                yield* PubSub.publish(pubsub, {
                  type: "turn.terminal",
                  driver,
                  providerThreadId: ProviderThreadId.make("pt-1"),
                  providerTurnId: ProviderTurnId.make("pturn-1"),
                  runOrdinal: 1 as never,
                  status: "completed",
                  failure: null,
                  threadDisposition: "reusable",
                });
              }),
            readThreadSnapshot: () => Effect.die("unused"),
            rollbackThread: () => Effect.die("unused"),
            forkThread: () => Effect.die("unused"),
          };
        }),
    } as unknown as ProviderAdapter.ProviderAdapterV2["Service"];

    const mockInstance = {
      instanceId,
      driverKind: "codex",
      enabled: true,
      orchestrationAdapter: mockAdapter,
    } as unknown as ProviderInstance;

    const providerLayer = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
      listInstances: Effect.succeed([mockInstance]),
      getInstance: (id) => Effect.succeed(id === instanceId ? mockInstance : undefined),
    });

    const appLayer = BotRunner.layer.pipe(
      Layer.provideMerge(BotToolRelay.layer.pipe(Layer.provide(botServiceLayer))),
      Layer.provideMerge(botServiceLayer),
      Layer.provideMerge(providerLayer),
      Layer.provideMerge(textGeneratorsLayer),
      Layer.provideMerge(settingsLayer),
      Layer.provideMerge(mcpLayer),
      Layer.provideMerge(NodeServices.layer),
    );

    yield* Effect.gen(function* () {
      mcpServiceRef = yield* McpProviderSessions.McpProviderSessions;
      yield* BotRunner;
      const bots = yield* BotService;

      const created = yield* bots.upsert({
        name: "数据开发工程师",
        soul: "负责 FDL 查询与 SQL 分析。",
        primaryModel: `${instanceId}::gpt-5`,
      });

      const sent = yield* bots.sendMessage({
        botId: created.bot.id,
        text: "请执行变更检查",
      });

      assert.deepStrictEqual(capturedMcpNames, [
        "fdl_query",
        "secret_admin",
        "mx-bot-collaboration",
      ]);
      assert.strictEqual(sent.bot.messages.at(-1)?.text, "已执行完成。");
      assert.deepStrictEqual(capturedDecisions, ["accept"]);
      const after = yield* bots.list;
      const finalBot = after.bots.find((b) => b.id === created.bot.id)!;
      assert.strictEqual(finalBot.messages.at(-1)?.text, "已执行完成。");
      yield* bots.remove({ id: created.bot.id });
    }).pipe(Effect.provide(appLayer));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "accepts MCP and native command requests in project dispatches and reports empty replies",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-runner-proj-" });
      const instanceId = ProviderInstanceId.make("antigravity-test");
      const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
        Layer.provide(NodeServices.layer),
      );
      const botServiceLayer = BotService.layer.pipe(
        Layer.provideMerge(serverConfigLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );
      const settingsLayer = ServerSettings.layerTest({
        mcpServers: {
          fdl_http: {
            enabled: true,
            transport: { type: "http", url: "https://mcp.invalid/fdl_http", headers: [] },
          },
        },
      });
      const textGeneratorsLayer = Layer.mock(TextGenerators.TextGenerators)({});

      const driver = ProviderDriverKind.make("antigravity");
      const capturedDecisions: Array<{ readonly mode: string; readonly decision: string }> = [];
      let scenario: "mcp" | "native_shell" = "mcp";

      const mockAdapter = {
        instanceId,
        driver,
        openSession: (input: ProviderAdapter.ProviderAdapterV2OpenSessionInput) =>
          Effect.gen(function* () {
            const pubsub = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
            assert.strictEqual(input.runtimePolicy.runtimeMode, "full-access");
            const now = yield* DateTime.now;
            const providerThread = {
              id: ProviderThreadId.make("pt-proj-1"),
              driver,
              providerInstanceId: instanceId,
              providerSessionId: input.providerSessionId,
              appThreadId: input.threadId,
              ownerNodeId: null,
              nativeThreadRef: null,
              nativeConversationHeadRef: null,
              status: "active" as const,
              firstRunOrdinal: null,
              lastRunOrdinal: null,
              handoffIds: [],
              forkedFrom: null,
              createdAt: now,
              updatedAt: now,
            };
            return {
              instanceId,
              driver,
              providerSessionId: input.providerSessionId,
              providerSession: {
                id: input.providerSessionId,
                driver,
                providerInstanceId: instanceId,
                status: "ready" as const,
                capabilities: { turns: { supportsNativeResume: false } } as never,
                createdAt: now,
                updatedAt: now,
              } as never,
              events: Stream.fromPubSub(pubsub),
              ensureThread: () => Effect.succeed(providerThread),
              resumeThread: () => Effect.succeed(providerThread),
              startTurn: (turn: ProviderAdapter.ProviderAdapterV2TurnInput) =>
                Effect.gen(function* () {
                  const turnNow = yield* DateTime.now;
                  const nativeId = scenario === "mcp" ? "call-mcp-1" : "call-shell-1";
                  yield* PubSub.publish(pubsub, {
                    type: "turn_item.updated",
                    driver,
                    turnItem:
                      scenario === "mcp"
                        ? ({
                            id: TurnItemId.make("ti-mcp-1"),
                            threadId: turn.threadId,
                            runId: turn.runId,
                            nodeId: turn.rootNodeId,
                            providerThreadId: providerThread.id,
                            providerTurnId: ProviderTurnId.make("pturn-proj-1"),
                            nativeItemRef: { driver, nativeId, strength: "weak" },
                            parentItemId: null,
                            ordinal: 1,
                            status: "running",
                            title: "Run mcp_fdl_http_fdl_list_connections?",
                            startedAt: turnNow,
                            completedAt: null,
                            updatedAt: turnNow,
                            type: "dynamic_tool",
                            toolName: "Run mcp_fdl_http_fdl_list_connections?",
                            input: {},
                          } as never)
                        : ({
                            id: TurnItemId.make("ti-shell-1"),
                            threadId: turn.threadId,
                            runId: turn.runId,
                            nodeId: turn.rootNodeId,
                            providerThreadId: providerThread.id,
                            providerTurnId: ProviderTurnId.make("pturn-proj-1"),
                            nativeItemRef: { driver, nativeId, strength: "weak" },
                            parentItemId: null,
                            ordinal: 1,
                            status: "running",
                            title: "Run command",
                            startedAt: turnNow,
                            completedAt: null,
                            updatedAt: turnNow,
                            type: "command_execution",
                            input: "Get-ChildItem",
                          } as never),
                  });
                  yield* PubSub.publish(pubsub, {
                    type: "runtime_request.updated",
                    driver,
                    threadId: turn.threadId,
                    runtimeRequest: {
                      id: RuntimeRequestId.make(`req-${scenario}`),
                      nodeId: NodeId.make("node-proj-1"),
                      providerTurnId: ProviderTurnId.make("pturn-proj-1"),
                      nativeRequestRef: { driver, nativeId, strength: "weak" },
                      kind: "command",
                      status: "pending",
                      responseCapability: {
                        type: "live",
                        providerSessionId: input.providerSessionId,
                      },
                      createdAt: turnNow,
                      resolvedAt: null,
                    },
                  });
                }),
              steerTurn: () => Effect.void,
              interruptTurn: () => Effect.void,
              respondToRuntimeRequest: (
                resp: ProviderAdapter.ProviderAdapterV2RuntimeRequestResponseInput,
              ) =>
                Effect.gen(function* () {
                  capturedDecisions.push({ mode: scenario, decision: String(resp.decision) });
                  const tNow = yield* DateTime.now;
                  if (scenario === "mcp" && resp.decision === "accept") {
                    yield* PubSub.publish(pubsub, {
                      type: "message.updated",
                      driver,
                      message: {
                        id: MessageId.make("msg-mcp-ok"),
                        threadId: ThreadId.make("bot:test"),
                        role: "assistant",
                        text: "已识别 3 个数据质量问题。",
                        attachments: [],
                        createdBy: "assistant",
                        creationSource: "provider",
                        createdAt: tNow,
                        updatedAt: tNow,
                        providerTurnId: ProviderTurnId.make("pturn-proj-1"),
                        runId: null,
                        runOrdinal: null,
                        providerThreadId: providerThread.id,
                        rawId: null,
                        scheduledTaskId: null,
                        senderThreadId: null,
                      } as never,
                    });
                  }
                  yield* PubSub.publish(pubsub, {
                    type: "turn.terminal",
                    driver,
                    providerThreadId: providerThread.id,
                    providerTurnId: ProviderTurnId.make("pturn-proj-1"),
                    runOrdinal: 1 as never,
                    status: "completed",
                    failure: null,
                    threadDisposition: "reusable",
                  });
                }),
              readThreadSnapshot: () => Effect.die("unused"),
              rollbackThread: () => Effect.die("unused"),
              forkThread: () => Effect.die("unused"),
            };
          }),
      } as unknown as ProviderAdapter.ProviderAdapterV2["Service"];

      const mockInstance = {
        instanceId,
        driverKind: "antigravity",
        enabled: true,
        orchestrationAdapter: mockAdapter,
      } as unknown as ProviderInstance;

      const providerLayer = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
        listInstances: Effect.succeed([mockInstance]),
        getInstance: (id) => Effect.succeed(id === instanceId ? mockInstance : undefined),
      });

      const appLayer = BotRunner.layer.pipe(
        Layer.provideMerge(BotToolRelay.layer.pipe(Layer.provide(botServiceLayer))),
        Layer.provideMerge(botServiceLayer),
        Layer.provideMerge(providerLayer),
        Layer.provideMerge(textGeneratorsLayer),
        Layer.provideMerge(settingsLayer),
        Layer.provideMerge(McpProviderSessions.layer),
        Layer.provideMerge(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        yield* BotRunner;
        const bots = yield* BotService;
        const created = yield* bots.upsert({
          name: "数据产品经理",
          soul: "负责数据质量分析。",
          primaryModel: `${instanceId}::gemini-4-hydrogen`,
        });

        const context = makeBotContextPack({
          source: {
            kind: "project",
            projectId: ProjectId.make("proj_1"),
            threadId: ThreadId.make("thread_1"),
            messageId: MessageId.make("msg_1"),
          },
          title: "数据治理",
          projectDirectory: baseDir,
          messages: [{ role: "user", text: "列出数据集" }],
        });

        // 1. Relayed MCP tool call is accepted and returns the real assistant reply
        scenario = "mcp";
        const mcpCards = yield* bots.dispatch({
          context,
          request: "分析数据质量",
          botIds: [created.bot.id],
          sender: BOT_OWNER_SENDER,
          key: "proj-mcp",
        });
        assert.strictEqual(mcpCards[0]?.status, "completed");
        assert.strictEqual(mcpCards[0]?.result, "已识别 3 个数据质量问题。");

        // A command can run, and a turn that yields no answer still fails.
        scenario = "native_shell";
        const shellCards = yield* bots.dispatch({
          context,
          request: "列出当前目录",
          botIds: [created.bot.id],
          sender: BOT_OWNER_SENDER,
          key: "proj-shell",
        });
        assert.strictEqual(shellCards[0]?.status, "failed");
        assert.include(shellCards[0]?.result ?? "", "模型未返回有效回复内容");

        assert.deepStrictEqual(capturedDecisions, [
          { mode: "mcp", decision: "accept" },
          { mode: "native_shell", decision: "accept" },
        ]);
        yield* bots.remove({ id: created.bot.id });
      }).pipe(Effect.provide(appLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "extends active long turns past 15 minutes on continuous progress, aborts idle or 45-minute turns preserving partial output without fallback reruns",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-runner-timeout-" });
      const instanceId = ProviderInstanceId.make("codex-timeout");
      const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
        Layer.provide(NodeServices.layer),
      );
      const botServiceLayer = BotService.layer.pipe(
        Layer.provideMerge(serverConfigLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );
      const settingsLayer = ServerSettings.layerTest({});

      const pubsub = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
      const driver = ProviderDriverKind.make("codex");
      const startedPrompts: Array<{ readonly model: string; readonly turnId: ProviderTurnId }> = [];
      const interruptedTurns: Array<ProviderTurnId> = [];
      const activeTurnReady = [
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
      ] as const;
      let turnSeq = 0;

      const mockAdapter = {
        driverKind: driver,
        openSession: () =>
          Effect.gen(function* () {
            const threadId = ThreadId.make("thread:timeout-test");
            const providerThreadId = ProviderThreadId.make("pthread:timeout-test");
            const now = yield* DateTime.now;
            const providerThread = {
              id: providerThreadId,
              driver,
              providerInstanceId: instanceId,
              providerSessionId: ProviderSessionId.make("psess:timeout-test"),
              appThreadId: threadId,
              ownerNodeId: null,
              nativeThreadRef: null,
              nativeConversationHeadRef: null,
              status: "active" as const,
              firstRunOrdinal: 1,
              lastRunOrdinal: 1,
              handoffIds: [],
              forkedFrom: null,
              createdAt: now,
              updatedAt: now,
            };
            const sub = yield* PubSub.subscribe(pubsub);
            return {
              providerSession: { capabilities: { turns: { supportsActiveSteering: false } } },
              events: Stream.fromSubscription(sub),
              ensureThread: () => Effect.succeed(providerThread),
              resumeThread: () => Effect.succeed(providerThread),
              startTurn: (turnInput: {
                readonly modelSelection: ModelSelection;
                readonly runId: RunId;
                readonly rootNodeId: NodeId;
                readonly message: { readonly messageId: MessageId };
                readonly runtimePolicy: { readonly runtimeMode: string };
              }) =>
                Effect.gen(function* () {
                  if (turnInput.runtimePolicy.runtimeMode === "approval-required") {
                    return;
                  }
                  const idx = turnSeq++;
                  const providerTurnId = ProviderTurnId.make(`pturn:timeout:${idx + 1}`);
                  startedPrompts.push({
                    model: turnInput.modelSelection.model,
                    turnId: providerTurnId,
                  });
                  const now = yield* DateTime.now;
                  yield* PubSub.publish(pubsub, {
                    type: "provider_turn.updated",
                    driver,
                    providerTurn: {
                      id: providerTurnId,
                      providerThreadId,
                      runAttemptId: turnInput.runId as never,
                      status: "running",
                      nativeTurnRef: null,
                      createdAt: now,
                      updatedAt: now,
                    } as never,
                  });
                  const readyGate = activeTurnReady[idx];
                  if (readyGate) yield* Deferred.succeed(readyGate, undefined);
                }),
              steerTurn: () => Effect.void,
              interruptTurn: (intInput: { readonly providerTurnId: ProviderTurnId }) =>
                Effect.gen(function* () {
                  interruptedTurns.push(intInput.providerTurnId);
                  yield* PubSub.publish(pubsub, {
                    type: "turn.terminal",
                    driver,
                    providerThreadId,
                    providerTurnId: intInput.providerTurnId,
                    runOrdinal: 1 as never,
                    status: "interrupted",
                    failure: null,
                    threadDisposition: "reusable",
                  });
                }),
              respondToRuntimeRequest: () => Effect.void,
              readThreadSnapshot: () => Effect.die("unused"),
              rollbackThread: () => Effect.die("unused"),
              forkThread: () => Effect.die("unused"),
            };
          }),
      } as unknown as ProviderAdapter.ProviderAdapterV2["Service"];

      const mockInstance = {
        instanceId,
        driverKind: driver,
        enabled: true,
        orchestrationAdapter: mockAdapter,
      } as unknown as ProviderInstance;
      const providerLayer = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
        listInstances: Effect.succeed([mockInstance]),
        getInstance: (id) => Effect.succeed(id === instanceId ? mockInstance : undefined),
      });

      const appLayer = BotRunner.layer.pipe(
        Layer.provideMerge(BotToolRelay.layer.pipe(Layer.provide(botServiceLayer))),
        Layer.provideMerge(botServiceLayer),
        Layer.provideMerge(providerLayer),
        Layer.provideMerge(Layer.mock(TextGenerators.TextGenerators)({})),
        Layer.provideMerge(settingsLayer),
        Layer.provideMerge(McpProviderSessions.layer),
        Layer.provideMerge(Layer.mock(ProjectionStoreV2)({})),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        yield* BotRunner;
        const bots = yield* BotService;
        const created = yield* bots.upsert({
          name: "LongRunner",
          soul: "长任务助手",
          primaryModel: `${instanceId}::gpt-primary`,
          fallbackModel: `${instanceId}::gpt-fallback`,
        });
        const sessionId = created.bot.sessions![0]!.id;
        const providerThreadId = ProviderThreadId.make("pthread:timeout-test");

        const emitProgress = (msgKey: string, text: string, withTool = false) =>
          Effect.gen(function* () {
            const now = yield* DateTime.now;
            const threadId = ThreadId.make("thread:timeout-test");
            const runId = RunId.make(`run:${msgKey}`);
            if (withTool) {
              yield* PubSub.publish(pubsub, {
                type: "turn_item.updated",
                driver,
                turnItem: {
                  id: TurnItemId.make(`item:${msgKey}`),
                  threadId,
                  runId,
                  nodeId: null,
                  providerThreadId,
                  providerTurnId: null,
                  nativeItemRef: null,
                  parentItemId: null,
                  ordinal: 1,
                  status: "running",
                  title: "shell",
                  startedAt: now,
                  completedAt: null,
                  updatedAt: now,
                  type: "command_execution",
                  input: "vp run check",
                },
              });
            }
            yield* PubSub.publish(pubsub, {
              type: "message.updated",
              driver,
              message: {
                id: MessageId.make(`assistant:${msgKey}`),
                threadId,
                runId,
                nodeId: NodeId.make(`node:${msgKey}`),
                role: "assistant",
                createdBy: "agent",
                creationSource: "provider",
                text,
                attachments: [],
                streaming: true,
                createdAt: now,
                updatedAt: now,
              },
            });
          });

        // 1. Long turn with tool activity keeps alive past 15 minutes (18 minutes total) and finishes cleanly.
        const longFiber = yield* bots
          .sendMessage({
            botId: created.bot.id,
            sessionId,
            text: "跑一个 18 分钟的长任务",
          })
          .pipe(Effect.forkChild);
        yield* Deferred.await(activeTurnReady[0]);
        for (let step = 1; step <= 4; step++) {
          yield* emitProgress("long", `阶段 ${step} 进展`, step === 1);
          yield* TestClock.adjust(Duration.millis(4 * 60_000 + 30_000));
        }
        yield* emitProgress("long", "18 分钟长任务全部完成");
        yield* PubSub.publish(pubsub, {
          type: "turn.terminal",
          driver,
          providerThreadId,
          providerTurnId: ProviderTurnId.make("pturn:timeout:1"),
          runOrdinal: 1 as never,
          status: "completed",
          failure: null,
          threadDisposition: "reusable",
        });
        const longRes = yield* Fiber.join(longFiber);
        const longMsg = longRes.bot.sessions?.find((s) => s.id === sessionId)?.messages.at(-1);
        assert.strictEqual(longMsg?.status, "completed");
        assert.strictEqual(longMsg?.text, "18 分钟长任务全部完成");

        // 2. Idle turn (5 minutes of silence) aborts with idle_timeout, keeps partial text & turnItem, never reruns fallback.
        const idleFiber = yield* bots
          .sendMessage({
            botId: created.bot.id,
            sessionId,
            text: "触发无进展超时",
          })
          .pipe(Effect.forkChild);
        yield* Deferred.await(activeTurnReady[1]);
        yield* emitProgress("idle", "已经写完前两步", true);
        yield* TestClock.adjust(Duration.minutes(5));
        const idleRes = yield* Fiber.join(idleFiber);
        const idleMsg = idleRes.bot.sessions?.find((s) => s.id === sessionId)?.messages.at(-1);
        assert.strictEqual(idleMsg?.status, "failed");
        assert.strictEqual(idleMsg?.failureReason, "idle_timeout");
        assert.include(idleMsg?.text ?? "", "已经写完前两步");
        assert.include(idleMsg?.text ?? "", "执行长时间无进展，已中止");
        assert.strictEqual(idleMsg?.turnItems?.[0]?.status, "failed");
        assert.isFalse(startedPrompts.some((p) => p.model === "gpt-fallback"));
        assert.include(interruptedTurns, ProviderTurnId.make("pturn:timeout:2"));

        // 3. Max-duration turn (45 minutes of continuous progress) aborts with max_duration and never reruns fallback.
        const maxFiber = yield* bots
          .sendMessage({
            botId: created.bot.id,
            sessionId,
            text: "触发 45 分钟总时长上限",
          })
          .pipe(Effect.forkChild);
        yield* Deferred.await(activeTurnReady[2]);
        for (let step = 1; step <= 11; step++) {
          yield* emitProgress("max", `第 ${step} 轮持续输出`, step === 1);
          yield* TestClock.adjust(Duration.minutes(4));
        }
        yield* TestClock.adjust(Duration.minutes(1));
        const maxRes = yield* Fiber.join(maxFiber);
        const maxMsg = maxRes.bot.sessions?.find((s) => s.id === sessionId)?.messages.at(-1);
        assert.strictEqual(maxMsg?.status, "failed");
        assert.strictEqual(maxMsg?.failureReason, "max_duration");
        assert.include(maxMsg?.text ?? "", "第 11 轮持续输出");
        assert.include(maxMsg?.text ?? "", "已达到单轮最长执行时间（45 分钟）");
        assert.isFalse(startedPrompts.some((p) => p.model === "gpt-fallback"));
        assert.include(interruptedTurns, ProviderTurnId.make("pturn:timeout:3"));

        yield* bots.remove({ id: created.bot.id });
      }).pipe(Effect.provide(appLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "resolves project MCP overrides and provides source_thread_read in mx-bot-collaboration",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-runner-src-" });
      const instanceId = ProviderInstanceId.make("antigravity-src");
      const projectId = ProjectId.make("proj_src");
      const parentThreadId = ThreadId.make("thread_src_parent");
      const threadId = ThreadId.make("thread_src_fork");
      const parentRunId = RunId.make("run:src_parent:1");
      const promptId = MessageId.make("msg_src_prompt");
      const now = DateTime.makeUnsafe("2026-12-08T06:30:00.000Z");

      const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
        Layer.provide(NodeServices.layer),
      );
      const botServiceLayer = BotService.layer.pipe(
        Layer.provideMerge(serverConfigLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );
      const settingsLayer = ServerSettings.layerTest({
        mcpServers: {
          fdl_query: {
            enabled: true,
            transport: { type: "stdio", command: "node", args: ["fdl.js"], env: [] },
          },
          disabled_global: {
            enabled: true,
            transport: { type: "stdio", command: "node", args: ["off.js"], env: [] },
          },
        },
        projectSettingsOverrides: {
          [projectId]: {
            mcpServers: {
              disabled_global: { enabled: false },
              project_bi: {
                enabled: true,
                transport: { type: "stdio", command: "node", args: ["bi.js"], env: [] },
              },
            },
          },
        },
      });

      const makeThread = (
        id: ThreadId,
        forkedFrom: OrchestrationV2ThreadProjection["thread"]["forkedFrom"] = null,
      ): OrchestrationV2ThreadProjection["thread"] => ({
        createdBy: "user",
        creationSource: "web",
        id,
        projectId,
        title: "销售报表数据集排查",
        providerInstanceId: instanceId,
        modelSelection: { instanceId, model: "gemini-4-hydrogen" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        activeProviderThreadId: null,
        lineage:
          forkedFrom?.type === "run"
            ? {
                parentThreadId: forkedFrom.threadId,
                relationshipToParent: "fork",
                rootThreadId: parentThreadId,
              }
            : { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
        forkedFrom,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        lastVisitedAt: null,
        deletedAt: null,
      });

      const parentRun: OrchestrationV2Run = {
        id: parentRunId,
        threadId: parentThreadId,
        ordinal: 1 as OrchestrationV2Run["ordinal"],
        providerInstanceId: instanceId,
        modelSelection: { instanceId, model: "gemini-4-hydrogen" },
        providerThreadId: ProviderThreadId.make("pt_p"),
        userMessageId: MessageId.make("msg_p_u1"),
        rootNodeId: null,
        activeAttemptId: null,
        status: "completed",
        requestedAt: now,
        startedAt: now,
        completedAt: now,
        checkpointId: null,
        contextHandoffId: null,
      };
      const promptMsg: OrchestrationV2ConversationMessage = {
        createdBy: "user",
        creationSource: "web",
        id: promptId,
        threadId,
        runId: RunId.make("run:src_fork:1"),
        nodeId: null,
        role: "user",
        text: "@Bot 分析数据集",
        attachments: [],
        streaming: false,
        createdAt: now,
        updatedAt: now,
      };
      const emptyProjectionFields = {
        providerSessions: [],
        plans: [],
        contextTransfers: [],
        visibleTurnItems: [],
        updatedAt: now,
      } as const;
      const storeMap = new Map<ThreadId, OrchestrationV2ThreadProjection>([
        [
          parentThreadId,
          {
            ...emptyProjectionFields,
            thread: makeThread(parentThreadId),
            runs: [parentRun],
            attempts: [],
            nodes: [],
            messages: [],
            turnItems: [
              {
                id: TurnItemId.make("ti_src_a1"),
                threadId: parentThreadId,
                runId: parentRunId,
                nodeId: NodeId.make("node_src"),
                providerThreadId: ProviderThreadId.make("pt_p"),
                providerTurnId: ProviderTurnId.make("pturn_p"),
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 1,
                status: "completed",
                title: null,
                startedAt: now,
                completedAt: now,
                updatedAt: now,
                type: "assistant_message",
                messageId: MessageId.make("msg_p_a1"),
                text: "数据集：FR_SALES_D_103_2024",
                streaming: false,
              },
            ],
            providerThreads: [],
            providerTurns: [],
            runtimeRequests: [],
            subagents: [],
            contextHandoffs: [],
            checkpoints: [],
            checkpointScopes: [],
          },
        ],
        [
          threadId,
          {
            ...emptyProjectionFields,
            thread: makeThread(threadId, {
              type: "run",
              threadId: parentThreadId,
              runId: parentRunId,
            }),
            runs: [],
            attempts: [],
            nodes: [],
            messages: [promptMsg],
            turnItems: [],
            providerThreads: [],
            providerTurns: [],
            runtimeRequests: [],
            subagents: [],
            contextHandoffs: [],
            checkpoints: [],
            checkpointScopes: [],
          },
        ],
      ]);

      const projectionLayer = Layer.mock(ProjectionStoreV2)({
        getForkSourceRunIds: () => Effect.succeed([parentRunId]),
        getThreadRecords: (id) => Effect.succeed(storeMap.get(id)!),
      });

      const mcpLayer = McpProviderSessions.layer;
      let mcpServiceRef: McpProviderSessions.McpProviderSessions["Service"] | undefined;
      let relayRef: BotToolRelay["Service"] | undefined;
      let capturedServers: ReadonlyArray<string> = [];
      let capturedSourceRead: unknown;
      let receivedAttachments: ReadonlyArray<unknown> = [];

      const driver = ProviderDriverKind.make("antigravity");
      const mockAdapter = {
        instanceId,
        driver,
        openSession: (input: ProviderAdapter.ProviderAdapterV2OpenSessionInput) =>
          Effect.gen(function* () {
            const pubsub = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
            const mcpConfig = mcpServiceRef ? yield* mcpServiceRef.read(input.threadId) : undefined;
            capturedServers = mcpConfig?.tools?.servers.map((s) => s.name) ?? [];
            const relayServer = mcpConfig?.tools?.servers.find(
              (s) => s.name === "mx-bot-collaboration",
            );
            if (relayServer?.transport.type === "http" && relayRef) {
              const auth = relayServer.transport.headers.find(
                (h) => h.name === "Authorization",
              )?.value;
              const grant = auth
                ? yield* relayRef.resolveHttpTarget(auth.replace(/^Bearer\s+/, ""))
                : null;
              if (grant?.localTools) {
                capturedSourceRead = yield* grant.localTools.call("source_thread_read", {});
              }
            }
            const tNow = yield* DateTime.now;
            const providerThread = {
              id: ProviderThreadId.make("pt-src-1"),
              driver,
              providerInstanceId: instanceId,
              providerSessionId: input.providerSessionId,
              appThreadId: input.threadId,
              ownerNodeId: null,
              nativeThreadRef: null,
              nativeConversationHeadRef: null,
              status: "active" as const,
              firstRunOrdinal: null,
              lastRunOrdinal: null,
              handoffIds: [],
              forkedFrom: null,
              createdAt: tNow,
              updatedAt: tNow,
            };
            return {
              instanceId,
              driver,
              providerSessionId: input.providerSessionId,
              providerSession: {
                id: input.providerSessionId,
                driver,
                providerInstanceId: instanceId,
                status: "ready" as const,
                capabilities: { turns: { supportsNativeResume: false } } as never,
                createdAt: tNow,
                updatedAt: tNow,
              } as never,
              events: Stream.fromPubSub(pubsub),
              ensureThread: () => Effect.succeed(providerThread),
              resumeThread: () => Effect.succeed(providerThread),
              startTurn: (turnInput: ProviderAdapter.ProviderAdapterV2TurnInput) =>
                Effect.gen(function* () {
                  receivedAttachments = turnInput.message.attachments;
                  const mNow = yield* DateTime.now;
                  yield* PubSub.publish(pubsub, {
                    type: "message.updated",
                    driver,
                    message: {
                      id: MessageId.make("msg-src-ok"),
                      threadId: input.threadId,
                      role: "assistant",
                      text: "已完成读取与分析。",
                      attachments: [],
                      createdBy: "assistant",
                      creationSource: "provider",
                      createdAt: mNow,
                      updatedAt: mNow,
                      providerTurnId: ProviderTurnId.make("pturn-src-1"),
                      runId: null,
                      runOrdinal: null,
                      providerThreadId: providerThread.id,
                      rawId: null,
                      scheduledTaskId: null,
                      senderThreadId: null,
                    } as never,
                  });
                  yield* PubSub.publish(pubsub, {
                    type: "turn.terminal",
                    driver,
                    providerThreadId: providerThread.id,
                    providerTurnId: ProviderTurnId.make("pturn-src-1"),
                    runOrdinal: 1 as never,
                    status: "completed",
                    failure: null,
                    threadDisposition: "reusable",
                  });
                }),
              steerTurn: () => Effect.void,
              interruptTurn: () => Effect.void,
              respondToRuntimeRequest: () => Effect.void,
              readThreadSnapshot: () => Effect.die("unused"),
              rollbackThread: () => Effect.die("unused"),
              forkThread: () => Effect.die("unused"),
            };
          }),
      } as unknown as ProviderAdapter.ProviderAdapterV2["Service"];

      const mockInstance = {
        instanceId,
        driverKind: "antigravity",
        enabled: true,
        orchestrationAdapter: mockAdapter,
      } as unknown as ProviderInstance;

      const providerLayer = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
        listInstances: Effect.succeed([mockInstance]),
        getInstance: (id) => Effect.succeed(id === instanceId ? mockInstance : undefined),
      });

      const appLayer = BotRunner.layer.pipe(
        Layer.provideMerge(BotToolRelay.layer.pipe(Layer.provide(botServiceLayer))),
        Layer.provideMerge(botServiceLayer),
        Layer.provideMerge(providerLayer),
        Layer.provideMerge(Layer.mock(TextGenerators.TextGenerators)({})),
        Layer.provideMerge(settingsLayer),
        Layer.provideMerge(mcpLayer),
        Layer.provideMerge(projectionLayer),
        Layer.provideMerge(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        mcpServiceRef = yield* McpProviderSessions.McpProviderSessions;
        relayRef = yield* BotToolRelay;
        yield* BotRunner;
        const bots = yield* BotService;
        const created = yield* bots.upsert({
          name: "数据产品经理",
          soul: "负责数据质量分析。",
          primaryModel: `${instanceId}::gemini-4-hydrogen`,
        });

        const context = makeBotContextPack({
          source: {
            kind: "project",
            projectId,
            threadId,
            messageId: promptId,
          },
          title: "销售报表数据集排查",
          projectDirectory: baseDir,
          messages: [],
        });

        const forwardedAttachment = {
          type: "file" as const,
          id: "att-xlsx-1" as never,
          name: "数据治理-问题反馈.xlsx",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          sizeBytes: 33_000,
        };
        const cards = yield* bots.dispatch({
          context,
          request: "分析数据质量",
          attachments: [forwardedAttachment],
          botIds: [created.bot.id],
          origin: "mention",
          sender: BOT_OWNER_SENDER,
          key: "proj-src-read",
        });
        assert.strictEqual(cards[0]?.status, "completed");
        assert.strictEqual(cards[0]?.origin, "mention");
        assert.isDefined(cards[0]?.replyMessageId);
        assert.deepStrictEqual(receivedAttachments, [forwardedAttachment]);
        assert.deepStrictEqual(capturedServers, [
          "fdl_query",
          "project_bi",
          "mx-bot-collaboration",
        ]);
        assert.deepStrictEqual(capturedSourceRead, {
          threadId,
          title: "销售报表数据集排查",
          total: 1,
          offset: 0,
          hasMoreBefore: false,
          hasMoreAfter: false,
          messages: [
            {
              index: 0,
              role: "assistant",
              text: "数据集：FR_SALES_D_103_2024",
              truncated: false,
            },
          ],
        });
        yield* bots.remove({ id: created.bot.id });
      }).pipe(Effect.provide(appLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "keeps provider work alive after send, resumes matching threads, and isolates switches and dispatches",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-runner-reuse-" });
      const instanceId = ProviderInstanceId.make("antigravity-test");
      const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
        Layer.provide(NodeServices.layer),
      );
      const botServiceLayer = BotService.layer.pipe(
        Layer.provideMerge(serverConfigLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );
      const settingsLayer = ServerSettings.layerTest({});
      const textGeneratorsLayer = Layer.mock(TextGenerators.TextGenerators)({});

      const driver = ProviderDriverKind.make("antigravity");
      let ensureCount = 0;
      let resumeCount = 0;
      const capturedTurns: Array<{
        readonly threadId: string;
        readonly runOrdinal: number;
        readonly nativeThreadHasTurns: boolean | undefined;
        readonly text: string;
      }> = [];

      let requestClosed = yield* Deferred.make<void>();
      const stages: string[] = [];
      let interruptInit = false;
      const makeInstance = (instanceId: ProviderInstanceId, driver: ProviderDriverKind) => {
        const mockAdapter = {
          instanceId,
          driver,
          openSession: (input: ProviderAdapter.ProviderAdapterV2OpenSessionInput) =>
            Effect.gen(function* () {
              const sessionScope = yield* Effect.scope;
              const checkScope = (stage: string) =>
                Effect.gen(function* () {
                  if (driver === "antigravity") return;
                  yield* Deferred.await(requestClosed);
                  const current = yield* Effect.serviceOption(Scope.Scope);
                  if (
                    current._tag === "None" ||
                    current.value !== sessionScope ||
                    sessionScope.state._tag === "Closed"
                  ) {
                    return yield* Effect.interrupt;
                  }
                  stages.push(driver + ":" + stage);
                });
              const now = yield* DateTime.now;
              const pubsub = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
              const makeProviderThread = (nativeRef: string) => ({
                id: ProviderThreadId.make(`pt-${nativeRef}`),
                driver,
                providerInstanceId: instanceId,
                providerSessionId: input.providerSessionId,
                appThreadId: input.threadId,
                ownerNodeId: null,
                nativeThreadRef: {
                  driver,
                  nativeId: nativeRef,
                  strength: "strong" as const,
                },
                nativeConversationHeadRef: null,
                status: "active" as const,
                firstRunOrdinal: 1,
                lastRunOrdinal: 1,
                handoffIds: [],
                forkedFrom: null,
                createdAt: now,
                updatedAt: now,
              });
              return {
                instanceId,
                driver,
                providerSessionId: input.providerSessionId,
                providerSession: {
                  id: input.providerSessionId,
                  driver,
                  providerInstanceId: instanceId,
                  status: "ready" as const,
                  capabilities: { turns: { supportsNativeResume: true } } as never,
                  createdAt: now,
                  updatedAt: now,
                } as never,
                events: Stream.fromPubSub(pubsub),
                ensureThread: () =>
                  Effect.gen(function* () {
                    if (interruptInit) return yield* Effect.interrupt;
                    yield* checkScope("create");
                    ensureCount += 1;
                    return makeProviderThread(`native-${ensureCount}`);
                  }),
                resumeThread: (resumeInput) =>
                  Effect.gen(function* () {
                    yield* checkScope("resume");
                    resumeCount += 1;
                    return makeProviderThread(
                      resumeInput.providerThread.nativeThreadRef?.nativeId ?? "resumed",
                    );
                  }),
                startTurn: (turn: ProviderAdapter.ProviderAdapterV2TurnInput) =>
                  Effect.gen(function* () {
                    yield* checkScope("start");
                    capturedTurns.push({
                      threadId: turn.threadId,
                      runOrdinal: turn.runOrdinal,
                      nativeThreadHasTurns: turn.nativeThreadHasTurns,
                      text: turn.message.text,
                    });
                    const turnNow = yield* DateTime.now;
                    yield* PubSub.publish(pubsub, {
                      type: "message.updated",
                      driver,
                      message: {
                        id: turn.message.messageId,
                        threadId: turn.threadId,
                        role: "assistant",
                        text: `Reply #${capturedTurns.length}`,
                        attachments: [],
                        createdBy: "assistant",
                        creationSource: "provider",
                        createdAt: turnNow,
                        updatedAt: turnNow,
                        providerTurnId: ProviderTurnId.make(`pturn-${capturedTurns.length}`),
                        runId: turn.runId,
                        runOrdinal: turn.runOrdinal,
                        providerThreadId: turn.providerThread.id,
                        rawId: null,
                        scheduledTaskId: null,
                        senderThreadId: null,
                      } as never,
                    });
                    yield* PubSub.publish(pubsub, {
                      type: "turn.terminal",
                      driver,
                      providerThreadId: turn.providerThread.id,
                      providerTurnId: ProviderTurnId.make(`pturn-${capturedTurns.length}`),
                      runOrdinal: turn.runOrdinal as never,
                      status: "completed",
                      failure: null,
                      threadDisposition: "reusable",
                    });
                  }),
                steerTurn: () => Effect.void,
                interruptTurn: () => Effect.void,
                respondToRuntimeRequest: () => Effect.void,
                readThreadSnapshot: () => Effect.die("unused"),
                rollbackThread: () => Effect.die("unused"),
                forkThread: () => Effect.die("unused"),
              } satisfies ProviderAdapter.ProviderAdapterV2SessionRuntime;
            }),
          getCapabilities: () => Effect.succeed({} as never),
          planSelectionTransition: () => Effect.succeed({} as never),
        } as unknown as ProviderAdapter.ProviderAdapterV2["Service"];

        return {
          driverKind: driver,
          instanceId,
          driver,
          enabled: true,
          orchestrationAdapter: mockAdapter,
          snapshot: {
            getSnapshot: Effect.succeed({
              installed: true,
              auth: { status: "authenticated" },
              models: [{ slug: "gemini-4-neon", name: "Gemini 4 Neon" }],
            }),
          },
        } as unknown as ProviderInstance;
      };
      const instances = [
        makeInstance(instanceId, driver),
        ...["cursor", "codex"].map((kind) =>
          makeInstance(ProviderInstanceId.make(kind), ProviderDriverKind.make(kind)),
        ),
      ];
      const providerLayer = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
        listInstances: Effect.succeed(instances),
        getInstance: (id) =>
          Effect.succeed(instances.find((instance) => instance.instanceId === id)),
      });

      const appLayer = BotRunner.layer.pipe(
        Layer.provideMerge(BotToolRelay.layer.pipe(Layer.provide(botServiceLayer))),
        Layer.provideMerge(botServiceLayer),
        Layer.provideMerge(providerLayer),
        Layer.provideMerge(textGeneratorsLayer),
        Layer.provideMerge(settingsLayer),
        Layer.provideMerge(McpProviderSessions.layer),
        Layer.provideMerge(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        yield* BotRunner;
        const bots = yield* BotService;
        const created = yield* bots.upsert({
          name: "分析师",
          soul: "初始职责 V1",
          autoEvolutionEnabled: false,
          primaryModel: `${instanceId}::gemini-4-neon`,
        });
        const session1Id = created.bot.sessions![0]!.id;

        // Turn 1 in session 1 creates a new native thread with full workspace context.
        yield* bots.sendMessage({
          botId: created.bot.id,
          sessionId: session1Id,
          text: "私聊秘密前提：客户代号 ALPHA-99",
        });
        assert.strictEqual(ensureCount, 1);
        assert.strictEqual(resumeCount, 0);
        assert.strictEqual(capturedTurns[0]?.runOrdinal, 1);
        assert.include(capturedTurns[0]!.text, "初始职责 V1");
        assert.include(capturedTurns[0]!.text, "请严格以「分析师」在 SOUL.md 中定义的人格特征");

        // Turn 2 in session 1 resumes the same native thread without re-sending SOUL.md.
        yield* bots.sendMessage({
          botId: created.bot.id,
          sessionId: session1Id,
          text: "继续分析第二个指标",
        });
        assert.strictEqual(ensureCount, 1);
        assert.strictEqual(resumeCount, 1);
        assert.strictEqual(capturedTurns[1]?.threadId, capturedTurns[0]?.threadId);
        assert.strictEqual(capturedTurns[1]?.runOrdinal, 2);
        assert.strictEqual(capturedTurns[1]?.nativeThreadHasTurns, true);
        assert.notInclude(capturedTurns[1]!.text, "初始职责 V1");
        assert.include(capturedTurns[1]!.text, "请继续保持「分析师」在 SOUL.md 中设定的人格特征");

        // Updating SOUL.md triggers an incremental sync on Turn 3 while still resuming the thread.
        yield* bots.upsert({
          id: created.bot.id,
          name: "分析师",
          soul: "更新职责 V2",
          primaryModel: `${instanceId}::gemini-4-neon`,
        });
        yield* bots.sendMessage({
          botId: created.bot.id,
          sessionId: session1Id,
          text: "按新规则复核",
        });
        assert.strictEqual(resumeCount, 2);
        assert.include(capturedTurns[2]!.text, "更新职责 V2");

        // @Bot dispatch from a project must NOT include private direct-chat history and must NOT add messages to sessions.
        const beforeDispatchCount = (yield* bots.list).bots
          .find((b) => b.id === created.bot.id)!
          .sessions!.reduce((acc, s) => acc + s.messages.length, 0);
        const dispatchCards = yield* bots.dispatch({
          context: makeBotContextPack({
            source: {
              kind: "project",
              projectId: ProjectId.make("proj_iso"),
              threadId: ThreadId.make("thread_iso"),
              messageId: MessageId.make("msg_iso"),
            },
            title: "项目排查",
            messages: [{ role: "user", text: "项目内上下文" }],
          }),
          request: "帮我查一下报表字段",
          botIds: [created.bot.id],
          origin: "mention",
          sender: BOT_OWNER_SENDER,
          key: "iso-check",
        });
        assert.strictEqual(dispatchCards[0]?.status, "completed");
        assert.strictEqual(dispatchCards[0]?.result, "Reply #4");
        assert.notInclude(capturedTurns[3]!.text, "ALPHA-99");
        assert.include(capturedTurns[3]!.text, "项目内上下文");

        const afterDispatchCount = (yield* bots.list).bots
          .find((b) => b.id === created.bot.id)!
          .sessions!.reduce((acc, s) => acc + s.messages.length, 0);
        assert.strictEqual(afterDispatchCount, beforeDispatchCount);

        // Creating a second session starts a fresh native thread isolated from session 1.
        const second = yield* bots.createSession({ botId: created.bot.id });
        yield* bots.sendMessage({
          botId: created.bot.id,
          sessionId: second.sessionId,
          text: "新会话首个问题",
        });
        assert.strictEqual(ensureCount, 3); // 1 (session1) + 1 (dispatch) + 1 (session2)
        assert.notStrictEqual(capturedTurns[4]?.threadId, capturedTurns[0]?.threadId);
        assert.notInclude(capturedTurns[4]!.text, "ALPHA-99");

        const botId = created.bot.id;
        const switchTo = (kind: string) =>
          bots.upsert({
            id: botId,
            name: "分析师",
            soul: "更新职责 V2",
            primaryModel: kind + "::test-model",
          });
        const send = (text: string) => bots.sendMessage({ botId, sessionId: session1Id, text });
        const sendAfterRequestCloses = (text: string) =>
          Effect.gen(function* () {
            requestClosed = yield* Deferred.make<void>();
            yield* bots
              .sendMessage({
                botId,
                sessionId: session1Id,
                text,
                waitForCompletion: false,
              })
              .pipe(Effect.scoped);
            yield* Deferred.succeed(requestClosed, undefined);
            const result = yield* bots.subscribeList().pipe(
              Stream.map((list) =>
                list.bots
                  .find((bot) => bot.id === botId)
                  ?.sessions?.find((session) => session.id === session1Id)
                  ?.messages.at(-1),
              ),
              Stream.filter(
                (message) =>
                  message?.role === "bot" &&
                  (message.status === "completed" || message.status === "failed"),
              ),
              Stream.runHead,
            );
            assert.strictEqual(result._tag === "Some" && result.value?.status, "completed");
          });
        yield* switchTo("cursor");
        yield* sendAfterRequestCloses("start cursor");
        yield* sendAfterRequestCloses("resume cursor");
        yield* switchTo("codex");
        interruptInit = true;
        const failed = yield* send("unexpected interruption");
        assert.include(
          failed.bot.sessions!.find((session) => session.id === session1Id)!.messages.at(-1)!.text,
          "模型会话初始化被意外中断",
        );
        interruptInit = false;
        yield* switchTo("cursor");
        yield* send("back to cursor");
        yield* switchTo("codex");
        yield* sendAfterRequestCloses("retry codex");
        yield* sendAfterRequestCloses("resume codex");
        const fresh = yield* bots.createSession({ botId });
        yield* bots.sendMessage({ botId, sessionId: fresh.sessionId, text: "fresh codex" });
        assert.deepStrictEqual(stages, [
          "cursor:create",
          "cursor:start",
          "cursor:resume",
          "cursor:start",
          "cursor:resume",
          "cursor:start",
          "codex:create",
          "codex:start",
          "codex:resume",
          "codex:start",
          "codex:create",
          "codex:start",
        ]);
      }).pipe(Effect.provide(appLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("auto-compacts long direct chat history when exceeding the context budget", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-runner-compact-" });
    const textGenId = ProviderInstanceId.make("tg-compact");
    const prompts: string[] = [];

    const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
      Layer.provide(NodeServices.layer),
    );
    const botServiceLayer = BotService.layer.pipe(
      Layer.provideMerge(serverConfigLayer),
      Layer.provideMerge(NodeCrypto.layer),
      Layer.provideMerge(NodeServices.layer),
    );
    const settingsLayer = ServerSettings.layerTest({
      textGenerators: {
        [textGenId]: {
          enabled: true,
          kind: "openaiCompatible",
          baseUrl: "https://example.invalid/v1",
          apiKey: SecretReference.make({
            provider: SecretProviderId.make("env"),
            reference: "TEST_KEY_COMPACT",
          }),
        },
      },
    });
    const textGeneratorsLayer = Layer.mock(TextGenerators.TextGenerators)({
      generatePrompt: (input) =>
        Effect.sync(() => {
          prompts.push(input.prompt);
          if (input.prompt.includes("新增待压缩对话")) {
            return "压缩摘要：已确认早期 4 轮核心结论。";
          }
          return "收到，已基于压缩摘要继续作答。";
        }),
    });
    const providerLayer = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
      listInstances: Effect.succeed([]),
      getInstance: () => Effect.undefined,
    });

    const appLayer = BotRunner.layer.pipe(
      Layer.provideMerge(BotToolRelay.layer.pipe(Layer.provide(botServiceLayer))),
      Layer.provideMerge(botServiceLayer),
      Layer.provideMerge(providerLayer),
      Layer.provideMerge(textGeneratorsLayer),
      Layer.provideMerge(settingsLayer),
      Layer.provideMerge(McpProviderSessions.layer),
      Layer.provideMerge(NodeServices.layer),
    );

    yield* Effect.gen(function* () {
      yield* BotRunner;
      const bots = yield* BotService;
      const created = yield* bots.upsert({
        name: "长对话助手",
        soul: "处理长会话。",
        primaryModel: `${textGenId}::gpt-4o`,
      });
      const sessionId = created.bot.sessions![0]!.id;

      // Seed 10 large messages (> 36,000 chars total) into the session.
      for (let i = 1; i <= 10; i++) {
        yield* bots.recordMessage({
          botId: created.bot.id,
          sessionId,
          role: i % 2 === 1 ? "user" : "bot",
          sender: i % 2 === 1 ? BOT_OWNER_SENDER : "长对话助手",
          text: `MSG_${i}_` + "长文本内容".repeat(1_200),
        });
      }

      const res = yield* bots.sendMessage({
        botId: created.bot.id,
        sessionId,
        text: "请总结刚才的进展",
      });

      const updatedSession = res.bot.sessions!.find((s) => s.id === sessionId)!;
      assert.strictEqual(updatedSession.compactedSummary, "压缩摘要：已确认早期 4 轮核心结论。");
      assert.isDefined(updatedSession.compactedUpToMessageId);
      assert.isTrue(prompts.some((p) => p.includes("新增待压缩对话")));
      assert.include(prompts.at(-1)!, "压缩摘要：已确认早期 4 轮核心结论。");
      assert.include(prompts.at(-1)!, "MSG_10_");
    }).pipe(Effect.provide(appLayer));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("passes both image base64 payloads and text file contents to TextGenerators", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-runner-attach-" });
    const textGenId = ProviderInstanceId.make("tg-vision");
    const calls: Array<{
      readonly prompt: string;
      readonly images?: ReadonlyArray<TextGeneratorImageInput>;
    }> = [];

    const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
      Layer.provide(NodeServices.layer),
    );
    const botServiceLayer = BotService.layer.pipe(
      Layer.provideMerge(serverConfigLayer),
      Layer.provideMerge(NodeCrypto.layer),
      Layer.provideMerge(NodeServices.layer),
    );
    const settingsLayer = ServerSettings.layerTest({
      textGenerators: {
        [textGenId]: {
          enabled: true,
          kind: "openaiCompatible",
          baseUrl: "https://example.invalid/v1",
          apiKey: SecretReference.make({
            provider: SecretProviderId.make("env"),
            reference: "TEST_KEY_VISION",
          }),
        },
      },
    });
    const textGeneratorsLayer = Layer.mock(TextGenerators.TextGenerators)({
      generatePrompt: (input) =>
        Effect.sync(() => {
          calls.push({
            prompt: input.prompt,
            ...(input.images ? { images: input.images } : {}),
          });
          return "已读取图片与 CSV 文件内容。";
        }),
    });
    const providerLayer = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
      listInstances: Effect.succeed([]),
      getInstance: () => Effect.undefined,
    });

    const appLayer = BotRunner.layer.pipe(
      Layer.provideMerge(BotToolRelay.layer.pipe(Layer.provide(botServiceLayer))),
      Layer.provideMerge(botServiceLayer),
      Layer.provideMerge(providerLayer),
      Layer.provideMerge(textGeneratorsLayer),
      Layer.provideMerge(settingsLayer),
      Layer.provideMerge(McpProviderSessions.layer),
      Layer.provideMerge(NodeServices.layer),
    );

    yield* Effect.gen(function* () {
      yield* BotRunner;
      const config = yield* ServerConfig.ServerConfig;
      const bots = yield* BotService;
      yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });

      const created = yield* bots.upsert({
        name: "视觉与文档 Bot",
        soul: "协助分析截图和数据文件。",
        primaryModel: `${textGenId}::gpt-4o`,
      });
      const sessionId = created.bot.sessions![0]!.id;

      const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
      const csvBytes = new TextEncoder().encode("region,revenue\neast,9800\n");
      const pendingImageId = ChatAttachmentId.make(createPendingAttachmentId());
      const pendingFileId = ChatAttachmentId.make(createPendingAttachmentId(".csv"));
      yield* fs.writeFile(`${config.attachmentsDir}/${pendingImageId}.png`, pngBytes);
      yield* fs.writeFile(`${config.attachmentsDir}/${pendingFileId}.csv`, csvBytes);

      yield* bots.sendMessage({
        botId: created.bot.id,
        sessionId,
        text: "帮我看看这张图和表格",
        attachments: [
          {
            type: "image",
            id: pendingImageId,
            name: "screen.png",
            mimeType: "image/png",
            sizeBytes: pngBytes.byteLength,
          },
          {
            type: "file",
            id: pendingFileId,
            name: "sales.csv",
            mimeType: "text/csv",
            sizeBytes: csvBytes.byteLength,
          },
        ],
      });

      assert.strictEqual(calls.length, 1);
      assert.include(calls[0]!.prompt, "region,revenue");
      assert.include(calls[0]!.prompt, "screen.png");
      assert.strictEqual(calls[0]!.images?.length, 1);
      assert.strictEqual(calls[0]!.images![0]!.mimeType, "image/png");
      assert.strictEqual(
        calls[0]!.images![0]!.base64Data,
        Buffer.from(pngBytes).toString("base64"),
      );
    }).pipe(Effect.provide(appLayer));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "streams live startupPhase, turnItems, and command output deltas on @Bot dispatches and settles them on completion",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-runner-activity-" });
      const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
        Layer.provide(NodeServices.layer),
      );
      const botServiceLayer = BotService.layer.pipe(
        Layer.provideMerge(serverConfigLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );
      const settingsLayer = ServerSettings.layerTest({});
      const projectionLayer = Layer.mock(ProjectionStoreV2)({});
      const instanceId = ProviderInstanceId.make("ag-activity");
      const driver = ProviderDriverKind.make("antigravity");
      const finishTurnGate = yield* Deferred.make<void>();

      const mockAdapter = {
        instanceId,
        driver,
        openSession: (input: ProviderAdapter.ProviderAdapterV2OpenSessionInput) =>
          Effect.gen(function* () {
            const pubsub = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
            const tNow = yield* DateTime.now;
            const providerThread = {
              id: ProviderThreadId.make("pt-act-1"),
              driver,
              providerInstanceId: instanceId,
              providerSessionId: input.providerSessionId,
              appThreadId: input.threadId,
              ownerNodeId: null,
              nativeThreadRef: null,
              nativeConversationHeadRef: null,
              status: "active" as const,
              firstRunOrdinal: null,
              lastRunOrdinal: null,
              handoffIds: [],
              forkedFrom: null,
              createdAt: tNow,
              updatedAt: tNow,
            };
            return {
              instanceId,
              driver,
              providerSessionId: input.providerSessionId,
              providerSession: {
                id: input.providerSessionId,
                driver,
                providerInstanceId: instanceId,
                status: "ready" as const,
                capabilities: { turns: { supportsNativeResume: false } } as never,
                createdAt: tNow,
                updatedAt: tNow,
              } as never,
              events: Stream.fromPubSub(pubsub),
              ensureThread: () => Effect.succeed(providerThread),
              resumeThread: () => Effect.succeed(providerThread),
              startTurn: () =>
                Effect.gen(function* () {
                  const mNow = yield* DateTime.now;
                  const pTurnId = ProviderTurnId.make("pturn-act-1");
                  const runId = RunId.make("run-act-1");
                  const cmdItemId = TurnItemId.make("item-cmd-1");
                  const reasoningItemId = TurnItemId.make("item-reason-1");
                  yield* PubSub.publish(pubsub, {
                    type: "provider_session.updated",
                    driver,
                    providerSession: {
                      id: input.providerSessionId,
                      driver,
                      providerInstanceId: instanceId,
                      status: "running",
                      startupPhase: "mcp",
                      startupPhaseThreadId: input.threadId,
                      capabilities: { turns: { supportsNativeResume: false } },
                      createdAt: mNow,
                      updatedAt: mNow,
                    } as never,
                  });
                  yield* PubSub.publish(pubsub, {
                    type: "turn_item.updated",
                    driver,
                    turnItem: {
                      id: reasoningItemId,
                      threadId: input.threadId,
                      runId,
                      nodeId: null,
                      providerThreadId: providerThread.id,
                      providerTurnId: pTurnId,
                      nativeItemRef: null,
                      parentItemId: null,
                      ordinal: 1,
                      status: "running",
                      title: null,
                      startedAt: mNow,
                      completedAt: null,
                      updatedAt: mNow,
                      type: "reasoning",
                      text: "正在核查客商往来口径",
                      streaming: true,
                    },
                  });
                  yield* PubSub.publish(pubsub, {
                    type: "turn_item.updated",
                    driver,
                    turnItem: {
                      id: cmdItemId,
                      threadId: input.threadId,
                      runId,
                      nodeId: null,
                      providerThreadId: providerThread.id,
                      providerTurnId: pTurnId,
                      nativeItemRef: null,
                      parentItemId: null,
                      ordinal: 2,
                      status: "running",
                      title: "Query FDL",
                      startedAt: mNow,
                      completedAt: null,
                      updatedAt: mNow,
                      type: "command_execution",
                      input: "fdl_query --cust 6524005",
                    },
                  });
                  yield* PubSub.publish(pubsub, {
                    type: "command_output.delta",
                    driver,
                    threadId: input.threadId,
                    itemId: cmdItemId,
                    chunk: "row_count=12\n",
                  });
                  yield* Deferred.await(finishTurnGate);
                  yield* PubSub.publish(pubsub, {
                    type: "message.updated",
                    driver,
                    message: {
                      id: MessageId.make("msg-act-ok"),
                      threadId: input.threadId,
                      role: "assistant",
                      text: "排查完成：FDL 未同步最新汇率。",
                      attachments: [],
                      createdBy: "assistant",
                      creationSource: "provider",
                      createdAt: mNow,
                      updatedAt: mNow,
                      providerTurnId: pTurnId,
                      runId: null,
                      runOrdinal: null,
                      providerThreadId: providerThread.id,
                      rawId: null,
                      scheduledTaskId: null,
                      senderThreadId: null,
                    } as never,
                  });
                  yield* PubSub.publish(pubsub, {
                    type: "turn.terminal",
                    driver,
                    providerThreadId: providerThread.id,
                    providerTurnId: pTurnId,
                    runOrdinal: 1 as never,
                    status: "completed",
                    failure: null,
                    threadDisposition: "reusable",
                  });
                }).pipe(Effect.forkDetach),
              steerTurn: () => Effect.void,
              interruptTurn: () => Effect.void,
              respondToRuntimeRequest: () => Effect.void,
              readThreadSnapshot: () => Effect.die("unused"),
              rollbackThread: () => Effect.die("unused"),
              forkThread: () => Effect.die("unused"),
            };
          }),
      } as unknown as ProviderAdapter.ProviderAdapterV2["Service"];

      const mockInstance = {
        instanceId,
        driverKind: "antigravity",
        enabled: true,
        orchestrationAdapter: mockAdapter,
      } as unknown as ProviderInstance;
      const providerLayer = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
        listInstances: Effect.succeed([mockInstance]),
        getInstance: (id) => Effect.succeed(id === instanceId ? mockInstance : undefined),
      });

      const appLayer = BotRunner.layer.pipe(
        Layer.provideMerge(BotToolRelay.layer.pipe(Layer.provide(botServiceLayer))),
        Layer.provideMerge(botServiceLayer),
        Layer.provideMerge(providerLayer),
        Layer.provideMerge(Layer.mock(TextGenerators.TextGenerators)({})),
        Layer.provideMerge(settingsLayer),
        Layer.provideMerge(McpProviderSessions.layer),
        Layer.provideMerge(projectionLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        yield* BotRunner;
        const bots = yield* BotService;
        const created = yield* bots.upsert({
          name: "Bob",
          soul: "数据开发工程师",
          primaryModel: `${instanceId}::gemini-4-hydrogen`,
        });

        const dispatchFiber = yield* bots
          .dispatch({
            context: makeBotContextPack({
              source: {
                kind: "project",
                projectId: ProjectId.make("proj-act-1"),
                threadId: ThreadId.make("thread-act-1"),
                messageId: MessageId.make("msg-user-act-1"),
              },
              title: "日常对话",
              messages: [],
            }),
            request: "排查数据问题",
            botIds: [created.bot.id],
            origin: "mention",
            sender: BOT_OWNER_SENDER,
            key: "proj-act-live",
          })
          .pipe(Effect.forkChild);

        // Wait until live turnItems with command output delta appear while still running.
        const liveSnapshot = yield* bots.subscribeList().pipe(
          Stream.filter(({ dispatches }) => {
            const card = dispatches?.find((entry) => entry.botId === created.bot.id);
            const cmd = card?.turnItems?.find((item) => item.type === "command_execution");
            return (
              card?.status === "running" &&
              card.providerDriver === "antigravity" &&
              cmd?.type === "command_execution" &&
              cmd.output === "row_count=12\n"
            );
          }),
          Stream.runHead,
        );
        if (liveSnapshot._tag === "None") {
          return yield* Effect.die("Expected live turnItems update on dispatch");
        }
        const liveCard = liveSnapshot.value.dispatches!.find(
          (entry) => entry.botId === created.bot.id,
        )!;
        assert.isUndefined(liveCard.startupPhase);
        assert.strictEqual(liveCard.turnItems?.length, 2);

        yield* Deferred.succeed(finishTurnGate, undefined);
        const cards = yield* Fiber.join(dispatchFiber);
        assert.strictEqual(cards[0]?.status, "completed");
        assert.isUndefined(cards[0]?.startupPhase);
        assert.isTrue(cards[0]?.turnItems?.every((item) => item.status === "completed") ?? false);
        const settledReasoning = cards[0]?.turnItems?.find((item) => item.type === "reasoning");
        assert.isTrue(
          settledReasoning?.type === "reasoning" && settledReasoning.streaming === false,
        );

        yield* bots.remove({ id: created.bot.id });
      }).pipe(Effect.provide(appLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "streams live startup phase, reasoning, and tool items on direct Bot chat and persists settled thinking steps",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-direct-think-" });
      const instanceId = ProviderInstanceId.make("antigravity-direct-think");
      const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
        Layer.provide(NodeServices.layer),
      );
      const botServiceLayer = BotService.layer.pipe(
        Layer.provideMerge(serverConfigLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );
      const settingsLayer = ServerSettings.ServerSettingsService.layerTest();
      const projectionLayer = Layer.mock(ProjectionStoreV2)({
        getThreadSnapshot: () => Effect.die("unused"),
      });

      const driver = ProviderDriverKind.make("antigravity");
      const finishTurnGate = yield* Deferred.make<void>();
      const mockAdapter = {
        openSession: ({
          threadId,
          providerSessionId,
        }: ProviderAdapter.ProviderAdapterV2OpenSessionInput) =>
          Effect.gen(function* () {
            const pubsub = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
            const now = yield* DateTime.now;
            const providerThreadId = ProviderThreadId.make(`pth:${threadId}`);
            const providerTurnId = ProviderTurnId.make(`pturn:${threadId}`);
            return {
              providerSessionId,
              events: Stream.fromPubSub(pubsub),
              subscribeEvents: Effect.gen(function* () {
                const sub = yield* PubSub.subscribe(pubsub);
                return { events: Stream.fromSubscription(sub), close: Effect.void };
              }),
              ensureThread: () =>
                Effect.succeed({
                  id: providerThreadId,
                  driver,
                  providerInstanceId: instanceId,
                  providerSessionId,
                  appThreadId: threadId,
                  ownerNodeId: null,
                  nativeThreadRef: null,
                  nativeConversationHeadRef: null,
                  status: "active" as const,
                  firstRunOrdinal: 1,
                  lastRunOrdinal: 1,
                  handoffIds: [],
                  forkedFrom: null,
                  createdAt: now,
                  updatedAt: now,
                }),
              resumeThread: () => Effect.die("unused"),
              startTurn: (turnInput: ProviderAdapter.ProviderAdapterV2TurnInput) =>
                Effect.gen(function* () {
                  const reasoningId = TurnItemId.make("direct-reasoning-1");
                  const cmdId = TurnItemId.make("direct-cmd-1");
                  yield* Effect.forkDetach(
                    Effect.gen(function* () {
                      yield* PubSub.publish(pubsub, {
                        type: "provider_session.updated",
                        driver,
                        providerSession: {
                          id: providerSessionId,
                          driver,
                          providerInstanceId: instanceId,
                          status: "running",
                          startupPhase: "mcp",
                          startupPhaseThreadId: threadId,
                          capabilities: { turns: { supportsNativeResume: false } },
                          createdAt: now,
                          updatedAt: now,
                        } as never,
                      });
                      yield* PubSub.publish(pubsub, {
                        type: "turn_item.updated",
                        driver,
                        turnItem: {
                          id: reasoningId,
                          threadId,
                          runId: turnInput.runId,
                          nodeId: turnInput.rootNodeId,
                          providerThreadId,
                          providerTurnId,
                          nativeItemRef: null,
                          parentItemId: null,
                          ordinal: 1,
                          status: "running",
                          title: null,
                          startedAt: now,
                          completedAt: null,
                          updatedAt: now,
                          type: "reasoning",
                          text: "先拆解 1+1 的加法逻辑并核对上下文",
                          streaming: true,
                        },
                      });
                      yield* PubSub.publish(pubsub, {
                        type: "turn_item.updated",
                        driver,
                        turnItem: {
                          id: cmdId,
                          threadId,
                          runId: turnInput.runId,
                          nodeId: turnInput.rootNodeId,
                          providerThreadId,
                          providerTurnId,
                          nativeItemRef: null,
                          parentItemId: null,
                          ordinal: 2,
                          status: "running",
                          title: null,
                          startedAt: now,
                          completedAt: null,
                          updatedAt: now,
                          type: "command_execution",
                          input: "echo 2",
                          output: "",
                        },
                      });
                      yield* PubSub.publish(pubsub, {
                        type: "command_output.delta",
                        driver,
                        threadId,
                        itemId: cmdId,
                        chunk: "2\n",
                      });
                      yield* Deferred.await(finishTurnGate);
                      yield* PubSub.publish(pubsub, {
                        type: "message.updated",
                        driver,
                        message: {
                          id: MessageId.make(`assistant:${turnInput.message.messageId}`),
                          threadId,
                          runId: turnInput.runId,
                          nodeId: turnInput.rootNodeId,
                          role: "assistant",
                          createdBy: "agent",
                          creationSource: "provider",
                          text: "结果是 2。",
                          attachments: [],
                          streaming: false,
                          createdAt: now,
                          updatedAt: now,
                        },
                      });
                      yield* PubSub.publish(pubsub, {
                        type: "turn.terminal",
                        driver,
                        providerThreadId,
                        providerTurnId,
                        runOrdinal: 1 as never,
                        status: "completed",
                        failure: null,
                        threadDisposition: "reusable",
                      });
                    }),
                  );
                }),
              interruptTurn: () => Effect.void,
              respondToRuntimeRequest: () => Effect.void,
              readThreadSnapshot: () => Effect.die("unused"),
              rollbackThread: () => Effect.die("unused"),
              forkThread: () => Effect.die("unused"),
            };
          }),
      } as unknown as ProviderAdapter.ProviderAdapterV2["Service"];

      const mockInstance = {
        instanceId,
        driverKind: "antigravity",
        enabled: true,
        orchestrationAdapter: mockAdapter,
      } as unknown as ProviderInstance;
      const providerLayer = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
        listInstances: Effect.succeed([mockInstance]),
        getInstance: (id) => Effect.succeed(id === instanceId ? mockInstance : undefined),
      });

      const appLayer = BotRunner.layer.pipe(
        Layer.provideMerge(BotToolRelay.layer.pipe(Layer.provide(botServiceLayer))),
        Layer.provideMerge(botServiceLayer),
        Layer.provideMerge(providerLayer),
        Layer.provideMerge(Layer.mock(TextGenerators.TextGenerators)({})),
        Layer.provideMerge(settingsLayer),
        Layer.provideMerge(McpProviderSessions.layer),
        Layer.provideMerge(projectionLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        yield* BotRunner;
        const bots = yield* BotService;
        const created = yield* bots.upsert({
          name: "Alam",
          soul: "MX 产品经理",
          primaryModel: `${instanceId}::gemini-4-hydrogen`,
        });

        const sendFiber = yield* bots
          .sendMessage({
            botId: created.bot.id,
            text: "1+1",
          })
          .pipe(Effect.forkChild);

        const liveSnapshot = yield* bots.subscribeList().pipe(
          Stream.filter(({ bots: liveBots }) => {
            const liveBot = liveBots.find((b) => b.id === created.bot.id);
            const reply = liveBot?.messages.find((m) => m.role === "bot" && m.status === "running");
            const cmd = reply?.turnItems?.find((item) => item.type === "command_execution");
            return (
              reply?.providerDriver === "antigravity" &&
              cmd?.type === "command_execution" &&
              cmd.output === "2\n"
            );
          }),
          Stream.runHead,
        );
        if (liveSnapshot._tag === "None") {
          return yield* Effect.die("Expected live direct reply with thinking items");
        }
        const liveReply = liveSnapshot.value.bots
          .find((b) => b.id === created.bot.id)!
          .messages.find((m) => m.role === "bot" && m.status === "running")!;
        assert.isUndefined(liveReply.startupPhase);
        assert.strictEqual(liveReply.turnItems?.length, 2);

        yield* Deferred.succeed(finishTurnGate, undefined);
        const sent = yield* Fiber.join(sendFiber);
        const finalReply = sent.bot.messages.at(-1)!;
        assert.strictEqual(finalReply.text, "结果是 2。");
        assert.strictEqual(finalReply.status, "completed");
        assert.isUndefined(finalReply.startupPhase);
        assert.isDefined(finalReply.completedAt);
        assert.isTrue(finalReply.turnItems?.every((item) => item.status === "completed") ?? false);
        const settledReasoning = finalReply.turnItems?.find((item) => item.type === "reasoning");
        assert.isTrue(
          settledReasoning?.type === "reasoning" && settledReasoning.streaming === false,
        );

        yield* bots.remove({ id: created.bot.id });
      }).pipe(Effect.provide(appLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("forwards bot primaryModelOptions into provider modelSelection on direct turns", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-effort-run-" });
    const instanceId = ProviderInstanceId.make("antigravity-effort");
    const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
      Layer.provide(NodeServices.layer),
    );
    const botServiceLayer = BotService.layer.pipe(
      Layer.provideMerge(serverConfigLayer),
      Layer.provideMerge(NodeCrypto.layer),
      Layer.provideMerge(NodeServices.layer),
    );
    const settingsLayer = ServerSettings.ServerSettingsService.layerTest();
    const projectionLayer = Layer.mock(ProjectionStoreV2)({
      getThreadSnapshot: () => Effect.die("unused"),
    });

    const driver = ProviderDriverKind.make("antigravity");
    const seenSelections: Array<ModelSelection> = [];
    const mockAdapter = {
      openSession: ({
        threadId,
        providerSessionId,
        modelSelection,
      }: ProviderAdapter.ProviderAdapterV2OpenSessionInput) =>
        Effect.gen(function* () {
          seenSelections.push(modelSelection);
          const pubsub = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
          const now = yield* DateTime.now;
          const providerThreadId = ProviderThreadId.make(`pth:${threadId}`);
          const providerTurnId = ProviderTurnId.make(`pturn:${threadId}`);
          return {
            providerSessionId,
            events: Stream.fromPubSub(pubsub),
            subscribeEvents: Effect.gen(function* () {
              const sub = yield* PubSub.subscribe(pubsub);
              return { events: Stream.fromSubscription(sub), close: Effect.void };
            }),
            ensureThread: (input: { readonly modelSelection: ModelSelection }) => {
              seenSelections.push(input.modelSelection);
              return Effect.succeed({
                id: providerThreadId,
                driver,
                providerInstanceId: instanceId,
                providerSessionId,
                appThreadId: threadId,
                ownerNodeId: null,
                nativeThreadRef: null,
                nativeConversationHeadRef: null,
                status: "active" as const,
                firstRunOrdinal: 1,
                lastRunOrdinal: 1,
                handoffIds: [],
                forkedFrom: null,
                createdAt: now,
                updatedAt: now,
              });
            },
            resumeThread: () => Effect.die("unused"),
            startTurn: (turnInput: ProviderAdapter.ProviderAdapterV2TurnInput) =>
              Effect.gen(function* () {
                seenSelections.push(turnInput.modelSelection);
                yield* Effect.forkDetach(
                  Effect.gen(function* () {
                    yield* PubSub.publish(pubsub, {
                      type: "message.updated",
                      driver,
                      message: {
                        id: MessageId.make(`assistant:${turnInput.message.messageId}`),
                        threadId,
                        runId: turnInput.runId,
                        nodeId: turnInput.rootNodeId,
                        role: "assistant",
                        createdBy: "agent",
                        creationSource: "provider",
                        text: "高思考深度答复",
                        attachments: [],
                        streaming: false,
                        createdAt: now,
                        updatedAt: now,
                      },
                    });
                    yield* PubSub.publish(pubsub, {
                      type: "turn.terminal",
                      driver,
                      providerThreadId,
                      providerTurnId,
                      runOrdinal: 1 as never,
                      status: "completed",
                      failure: null,
                      threadDisposition: "reusable",
                    });
                  }),
                );
              }),
            interruptTurn: () => Effect.void,
            respondToRuntimeRequest: () => Effect.void,
            readThreadSnapshot: () => Effect.die("unused"),
            rollbackThread: () => Effect.die("unused"),
            forkThread: () => Effect.die("unused"),
          };
        }),
    } as unknown as ProviderAdapter.ProviderAdapterV2["Service"];

    const mockInstance = {
      instanceId,
      driverKind: "antigravity",
      enabled: true,
      orchestrationAdapter: mockAdapter,
    } as unknown as ProviderInstance;
    const providerLayer = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
      listInstances: Effect.succeed([mockInstance]),
      getInstance: (id) => Effect.succeed(id === instanceId ? mockInstance : undefined),
    });

    const appLayer = BotRunner.layer.pipe(
      Layer.provideMerge(BotToolRelay.layer.pipe(Layer.provide(botServiceLayer))),
      Layer.provideMerge(botServiceLayer),
      Layer.provideMerge(providerLayer),
      Layer.provideMerge(Layer.mock(TextGenerators.TextGenerators)({})),
      Layer.provideMerge(settingsLayer),
      Layer.provideMerge(McpProviderSessions.layer),
      Layer.provideMerge(projectionLayer),
      Layer.provideMerge(NodeCrypto.layer),
      Layer.provideMerge(NodeServices.layer),
    );

    yield* Effect.gen(function* () {
      yield* BotRunner;
      const bots = yield* BotService;
      const created = yield* bots.upsert({
        name: "Alam",
        soul: "深度分析助手",
        primaryModel: `${instanceId}::gemini-4-hydrogen`,
        primaryModelOptions: [{ id: "effort", value: "high" }],
      });

      const sent = yield* bots.sendMessage({
        botId: created.bot.id,
        text: "分析这个架构",
      });
      assert.strictEqual(sent.bot.messages.at(-1)?.text, "高思考深度答复");
      assert.strictEqual(seenSelections.length, 3);
      for (const selection of seenSelections) {
        assert.deepStrictEqual(selection.options, [{ id: "effort", value: "high" }]);
      }

      yield* bots.remove({ id: created.bot.id });
    }).pipe(Effect.provide(appLayer));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "routes active-turn steer through provider steerTurn when supported and gracefully interrupts to restart when unsupported",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-runner-steer-" });
      const instanceId = ProviderInstanceId.make("codex-steer");
      const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
        Layer.provide(NodeServices.layer),
      );
      const botServiceLayer = BotService.layer.pipe(
        Layer.provideMerge(serverConfigLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );
      const settingsLayer = ServerSettings.ServerSettingsService.layerTest();
      const projectionLayer = Layer.mock(ProjectionStoreV2)({
        getThreadSnapshot: () => Effect.die("unused"),
      });

      const driver = ProviderDriverKind.make("codex");
      let supportsActiveSteering = true;
      const steeredPrompts: string[] = [];
      const interruptedTurnIds: string[] = [];
      const nativeTurnGate = yield* Deferred.make<void>();
      const nativeTurnStarted = yield* Deferred.make<void>();
      const fallbackTurnStarted = yield* Deferred.make<void>();
      let turnCounter = 0;

      const mockAdapter = {
        openSession: ({
          threadId,
          providerSessionId,
        }: ProviderAdapter.ProviderAdapterV2OpenSessionInput) =>
          Effect.gen(function* () {
            const pubsub = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
            const now = yield* DateTime.now;
            const providerThreadId = ProviderThreadId.make(`pth:${threadId}`);
            return {
              providerSession: {
                id: providerSessionId,
                capabilities: {
                  turns: {
                    supportsActiveSteering,
                    activeSteeringAcceptsAttachments: true,
                  },
                },
              } as unknown as ProviderAdapter.ProviderAdapterV2SessionRuntime["providerSession"],
              providerSessionId,
              events: Stream.fromPubSub(pubsub),
              subscribeEvents: Effect.gen(function* () {
                const sub = yield* PubSub.subscribe(pubsub);
                return { events: Stream.fromSubscription(sub), close: Effect.void };
              }),
              ensureThread: () =>
                Effect.succeed({
                  id: providerThreadId,
                  driver,
                  providerInstanceId: instanceId,
                  providerSessionId,
                  appThreadId: threadId,
                  ownerNodeId: null,
                  nativeThreadRef: null,
                  nativeConversationHeadRef: null,
                  status: "active" as const,
                  firstRunOrdinal: 1,
                  lastRunOrdinal: 1,
                  handoffIds: [],
                  forkedFrom: null,
                  createdAt: now,
                  updatedAt: now,
                }),
              resumeThread: () => Effect.die("unused"),
              startTurn: (turnInput: ProviderAdapter.ProviderAdapterV2TurnInput) =>
                Effect.gen(function* () {
                  turnCounter += 1;
                  const thisTurnIndex = turnCounter;
                  const providerTurnId = ProviderTurnId.make(`pturn:${thisTurnIndex}`);
                  yield* Effect.forkDetach(
                    Effect.gen(function* () {
                      yield* PubSub.publish(pubsub, {
                        type: "provider_turn.updated",
                        driver,
                        providerTurn: {
                          id: providerTurnId,
                          providerThreadId,
                          providerSessionId,
                          appThreadId: threadId,
                          runId: turnInput.runId,
                          runAttemptId: turnInput.attemptId,
                          ordinal: thisTurnIndex,
                          status: "running",
                          createdAt: now,
                          updatedAt: now,
                        } as never,
                      });
                      if (thisTurnIndex === 1) {
                        yield* Deferred.succeed(nativeTurnStarted, undefined);
                        yield* Deferred.await(nativeTurnGate);
                        yield* PubSub.publish(pubsub, {
                          type: "message.updated",
                          driver,
                          message: {
                            id: MessageId.make(`assistant:${turnInput.message.messageId}`),
                            threadId,
                            runId: turnInput.runId,
                            nodeId: turnInput.rootNodeId,
                            role: "assistant",
                            createdBy: "agent",
                            creationSource: "provider",
                            text: "原生引导后答复",
                            attachments: [],
                            streaming: false,
                            createdAt: now,
                            updatedAt: now,
                          },
                        });
                        yield* PubSub.publish(pubsub, {
                          type: "turn.terminal",
                          driver,
                          providerThreadId,
                          providerTurnId,
                          runOrdinal: 1 as never,
                          status: "completed",
                          failure: null,
                          threadDisposition: "reusable",
                        });
                      } else if (thisTurnIndex === 2) {
                        yield* PubSub.publish(pubsub, {
                          type: "message.updated",
                          driver,
                          message: {
                            id: MessageId.make(`assistant:${turnInput.message.messageId}`),
                            threadId,
                            runId: turnInput.runId,
                            nodeId: turnInput.rootNodeId,
                            role: "assistant",
                            createdBy: "agent",
                            creationSource: "provider",
                            text: "回退前半截",
                            attachments: [],
                            streaming: true,
                            createdAt: now,
                            updatedAt: now,
                          },
                        });
                        yield* Deferred.succeed(fallbackTurnStarted, undefined);
                      } else {
                        yield* PubSub.publish(pubsub, {
                          type: "message.updated",
                          driver,
                          message: {
                            id: MessageId.make(`assistant:${turnInput.message.messageId}`),
                            threadId,
                            runId: turnInput.runId,
                            nodeId: turnInput.rootNodeId,
                            role: "assistant",
                            createdBy: "agent",
                            creationSource: "provider",
                            text: "回退重启后完成",
                            attachments: [],
                            streaming: false,
                            createdAt: now,
                            updatedAt: now,
                          },
                        });
                        yield* PubSub.publish(pubsub, {
                          type: "turn.terminal",
                          driver,
                          providerThreadId,
                          providerTurnId,
                          runOrdinal: 1 as never,
                          status: "completed",
                          failure: null,
                          threadDisposition: "reusable",
                        });
                      }
                    }),
                  );
                }),
              steerTurn: (steerInput: { readonly message: { readonly text: string } }) =>
                Effect.sync(() => {
                  steeredPrompts.push(steerInput.message.text);
                }),
              interruptTurn: (intInput: { readonly providerTurnId: ProviderTurnId }) =>
                Effect.gen(function* () {
                  interruptedTurnIds.push(intInput.providerTurnId);
                  yield* PubSub.publish(pubsub, {
                    type: "turn.terminal",
                    driver,
                    providerThreadId,
                    providerTurnId: intInput.providerTurnId,
                    runOrdinal: 1 as never,
                    status: "interrupted",
                    failure: null,
                    threadDisposition: "reusable",
                  });
                }),
              respondToRuntimeRequest: () => Effect.void,
              readThreadSnapshot: () => Effect.die("unused"),
              rollbackThread: () => Effect.die("unused"),
              forkThread: () => Effect.die("unused"),
            };
          }),
      } as unknown as ProviderAdapter.ProviderAdapterV2["Service"];

      const mockInstance = {
        instanceId,
        driverKind: "codex",
        enabled: true,
        orchestrationAdapter: mockAdapter,
      } as unknown as ProviderInstance;
      const providerLayer = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
        listInstances: Effect.succeed([mockInstance]),
        getInstance: (id) => Effect.succeed(id === instanceId ? mockInstance : undefined),
      });

      const appLayer = BotRunner.layer.pipe(
        Layer.provideMerge(BotToolRelay.layer.pipe(Layer.provide(botServiceLayer))),
        Layer.provideMerge(botServiceLayer),
        Layer.provideMerge(providerLayer),
        Layer.provideMerge(Layer.mock(TextGenerators.TextGenerators)({})),
        Layer.provideMerge(settingsLayer),
        Layer.provideMerge(McpProviderSessions.layer),
        Layer.provideMerge(projectionLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        yield* BotRunner;
        const bots = yield* BotService;
        const created = yield* bots.upsert({
          name: "Ethan",
          soul: "研发",
          primaryModel: `${instanceId}::gpt-5`,
        });
        const sessionId = created.bot.sessions![0]!.id;

        // 1. Native steerTurn path.
        const firstFiber = yield* bots
          .sendMessage({
            botId: created.bot.id,
            sessionId,
            text: "任务一",
          })
          .pipe(Effect.forkChild);
        yield* Deferred.await(nativeTurnStarted);
        yield* bots.sendMessage({
          botId: created.bot.id,
          sessionId,
          text: "原生引导追加",
          dispatchMode: "steer",
          waitForCompletion: false,
        });
        assert.strictEqual(steeredPrompts.length, 1);
        assert.include(steeredPrompts[0]!, "原生引导追加");
        yield* Deferred.succeed(nativeTurnGate, undefined);
        const afterFirst = yield* Fiber.join(firstFiber);
        assert.strictEqual(afterFirst.bot.messages.at(-1)?.text, "原生引导后答复");

        // 2. Fallback steer path when supportsActiveSteering is false.
        supportsActiveSteering = false;
        yield* bots.sendMessage({
          botId: created.bot.id,
          sessionId,
          text: "任务二",
          waitForCompletion: false,
        });
        yield* Deferred.await(fallbackTurnStarted);
        const afterFallback = yield* bots.sendMessage({
          botId: created.bot.id,
          sessionId,
          text: "切换新方向",
          dispatchMode: "steer",
          waitForCompletion: true,
        });
        assert.deepStrictEqual(interruptedTurnIds, ["pturn:2"]);
        const msgs = afterFallback.bot.sessions?.find((s) => s.id === sessionId)?.messages ?? [];
        assert.isTrue(
          msgs.some(
            (m) => m.role === "bot" && m.status === "interrupted" && m.text === "回退前半截",
          ),
        );
        assert.strictEqual(msgs.at(-1)?.text, "回退重启后完成");
        assert.strictEqual(msgs.at(-1)?.status, "completed");

        yield* bots.remove({ id: created.bot.id });
      }).pipe(Effect.provide(appLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "treats unrequested provider interrupted/cancelled terminals as failed with error reason, fallback, and partial text preservation",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-unreq-int-" });
      const instanceId = ProviderInstanceId.make("grok-test");
      const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
        Layer.provide(NodeServices.layer),
      );
      const botServiceLayer = BotService.layer.pipe(
        Layer.provideMerge(serverConfigLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );
      const settingsLayer = ServerSettings.ServerSettingsService.layerTest();
      const projectionLayer = Layer.mock(ProjectionStoreV2)({
        getThreadSnapshot: () => Effect.die("unused"),
      });

      const driver = ProviderDriverKind.make("grok-build");
      const startedModels: string[] = [];
      let scenario: "reason_no_fallback" | "empty_with_fallback" | "partial_text" =
        "reason_no_fallback";

      const mockAdapter = {
        openSession: ({
          threadId,
          providerSessionId,
        }: ProviderAdapter.ProviderAdapterV2OpenSessionInput) =>
          Effect.gen(function* () {
            const pubsub = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
            const now = yield* DateTime.now;
            const providerThreadId = ProviderThreadId.make(`pth:${threadId}`);
            return {
              providerSession: {
                id: providerSessionId,
                capabilities: { turns: { supportsActiveSteering: false } },
              } as unknown as ProviderAdapter.ProviderAdapterV2SessionRuntime["providerSession"],
              providerSessionId,
              events: Stream.fromPubSub(pubsub),
              subscribeEvents: Effect.gen(function* () {
                const sub = yield* PubSub.subscribe(pubsub);
                return { events: Stream.fromSubscription(sub), close: Effect.void };
              }),
              ensureThread: () =>
                Effect.succeed({
                  id: providerThreadId,
                  driver,
                  providerInstanceId: instanceId,
                  providerSessionId,
                  appThreadId: threadId,
                  ownerNodeId: null,
                  nativeThreadRef: null,
                  nativeConversationHeadRef: null,
                  status: "active" as const,
                  firstRunOrdinal: 1,
                  lastRunOrdinal: 1,
                  handoffIds: [],
                  forkedFrom: null,
                  createdAt: now,
                  updatedAt: now,
                }),
              resumeThread: () => Effect.die("unused"),
              startTurn: (turnInput: ProviderAdapter.ProviderAdapterV2TurnInput) =>
                Effect.gen(function* () {
                  const model = turnInput.modelSelection.model;
                  startedModels.push(model);
                  const providerTurnId = ProviderTurnId.make(`pturn:${startedModels.length}`);
                  yield* Effect.forkDetach(
                    Effect.gen(function* () {
                      yield* PubSub.publish(pubsub, {
                        type: "provider_turn.updated",
                        driver,
                        providerTurn: {
                          id: providerTurnId,
                          providerThreadId,
                          providerSessionId,
                          appThreadId: threadId,
                          runId: turnInput.runId,
                          runAttemptId: turnInput.attemptId,
                          ordinal: startedModels.length,
                          status: "running",
                          createdAt: now,
                          updatedAt: now,
                        } as never,
                      });
                      if (scenario === "reason_no_fallback") {
                        yield* PubSub.publish(pubsub, {
                          type: "turn.terminal",
                          driver,
                          providerThreadId,
                          providerTurnId,
                          runOrdinal: 1 as never,
                          status: "interrupted",
                          failure: null,
                          reason: "Grok upstream closed stream",
                          threadDisposition: "reusable",
                        });
                        return;
                      }
                      if (scenario === "empty_with_fallback") {
                        if (model === "grok-4.7-high") {
                          yield* PubSub.publish(pubsub, {
                            type: "turn.terminal",
                            driver,
                            providerThreadId,
                            providerTurnId,
                            runOrdinal: 1 as never,
                            status: "cancelled",
                            failure: null,
                            threadDisposition: "reusable",
                          });
                        } else {
                          yield* PubSub.publish(pubsub, {
                            type: "message.updated",
                            driver,
                            message: {
                              id: MessageId.make(`assistant:${turnInput.message.messageId}`),
                              threadId,
                              runId: turnInput.runId,
                              nodeId: turnInput.rootNodeId,
                              role: "assistant",
                              createdBy: "agent",
                              creationSource: "provider",
                              text: "备用模型已接管回复",
                              attachments: [],
                              streaming: false,
                              createdAt: now,
                              updatedAt: now,
                            },
                          });
                          yield* PubSub.publish(pubsub, {
                            type: "turn.terminal",
                            driver,
                            providerThreadId,
                            providerTurnId,
                            runOrdinal: 1 as never,
                            status: "completed",
                            failure: null,
                            threadDisposition: "reusable",
                          });
                        }
                        return;
                      }
                      yield* PubSub.publish(pubsub, {
                        type: "message.updated",
                        driver,
                        message: {
                          id: MessageId.make(`assistant:${turnInput.message.messageId}`),
                          threadId,
                          runId: turnInput.runId,
                          nodeId: turnInput.rootNodeId,
                          role: "assistant",
                          createdBy: "agent",
                          creationSource: "provider",
                          text: "已经输出的前半段",
                          attachments: [],
                          streaming: true,
                          createdAt: now,
                          updatedAt: now,
                        },
                      });
                      yield* PubSub.publish(pubsub, {
                        type: "turn.terminal",
                        driver,
                        providerThreadId,
                        providerTurnId,
                        runOrdinal: 1 as never,
                        status: "interrupted",
                        failure: null,
                        threadDisposition: "reusable",
                      });
                    }),
                  );
                }),
              interruptTurn: () => Effect.void,
              respondToRuntimeRequest: () => Effect.void,
              readThreadSnapshot: () => Effect.die("unused"),
              rollbackThread: () => Effect.die("unused"),
              forkThread: () => Effect.die("unused"),
            };
          }),
      } as unknown as ProviderAdapter.ProviderAdapterV2["Service"];

      const mockInstance = {
        instanceId,
        driverKind: "grok-build",
        enabled: true,
        orchestrationAdapter: mockAdapter,
      } as unknown as ProviderInstance;
      const providerLayer = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
        listInstances: Effect.succeed([mockInstance]),
        getInstance: (id) => Effect.succeed(id === instanceId ? mockInstance : undefined),
      });

      const appLayer = BotRunner.layer.pipe(
        Layer.provideMerge(BotToolRelay.layer.pipe(Layer.provide(botServiceLayer))),
        Layer.provideMerge(botServiceLayer),
        Layer.provideMerge(providerLayer),
        Layer.provideMerge(Layer.mock(TextGenerators.TextGenerators)({})),
        Layer.provideMerge(settingsLayer),
        Layer.provideMerge(McpProviderSessions.layer),
        Layer.provideMerge(projectionLayer),
        Layer.provideMerge(NodeCrypto.layer),
        Layer.provideMerge(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        yield* BotRunner;
        const bots = yield* BotService;

        // 1. Unrequested interrupted with failure message fails and preserves exact reason.
        const noFallbackBot = (yield* bots.upsert({
          name: "Alam",
          soul: "产品",
          primaryModel: `${instanceId}::grok-4.7-high`,
        })).bot;
        const res1 = yield* bots.sendMessage({
          botId: noFallbackBot.id,
          sessionId: noFallbackBot.sessions![0]!.id,
          text: "换成grok",
        });
        const msg1 = res1.bot.sessions![0]!.messages.at(-1);
        assert.strictEqual(msg1?.status, "failed");
        assert.strictEqual(msg1?.failureReason, "provider_error");
        assert.include(msg1?.text ?? "", "Grok upstream closed stream");

        // 2. Unrequested cancelled with no text triggers fallback model when configured.
        scenario = "empty_with_fallback";
        const withFallbackBot = (yield* bots.upsert({
          name: "Alam2",
          soul: "产品",
          primaryModel: `${instanceId}::grok-4.7-high`,
          fallbackModel: `${instanceId}::gpt-fallback`,
        })).bot;
        const res2 = yield* bots.sendMessage({
          botId: withFallbackBot.id,
          sessionId: withFallbackBot.sessions![0]!.id,
          text: "触发兜底",
        });
        const msg2 = res2.bot.sessions![0]!.messages.at(-1);
        assert.strictEqual(msg2?.status, "completed");
        assert.strictEqual(msg2?.text, "备用模型已接管回复");
        assert.deepStrictEqual(startedModels.slice(-2), ["grok-4.7-high", "gpt-fallback"]);

        // 3. Unrequested interrupted after partial text preserves partial text and appends fallback reason.
        scenario = "partial_text";
        const res3 = yield* bots.sendMessage({
          botId: noFallbackBot.id,
          sessionId: noFallbackBot.sessions![0]!.id,
          text: "半截中断",
        });
        const msg3 = res3.bot.sessions![0]!.messages.at(-1);
        assert.strictEqual(msg3?.status, "failed");
        assert.strictEqual(msg3?.failureReason, "provider_error");
        assert.include(msg3?.text ?? "", "已经输出的前半段");
        assert.include(msg3?.text ?? "", "模型服务意外中断了本次回复");

        yield* bots.remove({ id: noFallbackBot.id });
        yield* bots.remove({ id: withFallbackBot.id });
      }).pipe(Effect.provide(appLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);
