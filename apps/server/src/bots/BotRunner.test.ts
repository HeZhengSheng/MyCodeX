import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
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
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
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
          imChannels: ["feishu"],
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
        imChannels: ["feishu"],
      });

      const sent = yield* bots.sendMessage({
        botId: created.bot.id,
        text: "请执行变更检查",
      });

      assert.deepStrictEqual(capturedMcpNames, ["fdl_query", "secret_admin"]);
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
          imChannels: [],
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
          imChannels: [],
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
