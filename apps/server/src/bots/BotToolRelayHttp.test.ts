import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientResponse, HttpServerRequest } from "effect/http";

import * as ServerConfig from "../config.ts";
import { BotService } from "./BotService.ts";
import { BotToolRelay } from "./BotToolRelay.ts";
import { handleBotMcpRelayPost } from "./BotToolRelayHttp.ts";

function makeRequestLayer(input: {
  readonly method?: "POST";
  readonly url?: string;
  readonly headers?: Record<string, string>;
  readonly body: unknown;
}) {
  return Layer.succeed(
    HttpServerRequest.HttpServerRequest,
    HttpServerRequest.fromWeb(
      new Request(input.url ?? "http://127.0.0.1:3773/api/bots/mcp-relay/fdl_task", {
        method: input.method ?? "POST",
        headers: {
          "content-type": "application/json",
          ...input.headers,
        },
        body: JSON.stringify(input.body),
      }),
    ),
  );
}

it.effect("filters write tools in tools/list and blocks write calls until Needs You approval", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-relay-http-" });
    const capturedUpstreamHeaders: Array<Record<string, string>> = [];
    const upstreamCalled = yield* Deferred.make<void>();

    const mockHttpClient = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req) =>
        Effect.gen(function* () {
          const headersRecord: Record<string, string> = {};
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === "string") headersRecord[k.toLowerCase()] = v;
          }
          capturedUpstreamHeaders.push(headersRecord);
          const rawBody =
            req.body._tag === "Uint8Array"
              ? JSON.parse(new TextDecoder().decode(req.body.body))
              : {};
          if (rawBody.method === "tools/list") {
            return HttpClientResponse.fromWeb(
              req,
              Response.json({
                jsonrpc: "2.0",
                id: rawBody.id,
                result: {
                  tools: [{ name: "fdl_query" }, { name: "fdl_task_update" }],
                },
              }),
            );
          }
          yield* Deferred.succeed(upstreamCalled, undefined).pipe(Effect.ignore);
          return HttpClientResponse.fromWeb(
            req,
            Response.json({
              jsonrpc: "2.0",
              id: rawBody.id,
              result: { content: [{ type: "text", text: "executed upstream ok" }] },
            }),
          );
        }),
      ),
    );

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
      Layer.provideMerge(mockHttpClient),
    );

    yield* Effect.gen(function* () {
      const bots = yield* BotService;
      const relay = yield* BotToolRelay;

      const created = yield* bots.upsert({
        name: "数据开发 Bot",
        soul: "FDL 任务查询与受控发布",
        primaryModel: "claude-sonnet",
        permissionMode: "read_only",
        mcpPolicies: [
          { serverName: "fdl_query", readOnlyOnly: true, requireApprovalTools: [] },
          { serverName: "fdl_task", readOnlyOnly: false, requireApprovalTools: [] },
        ],
        imChannels: ["feishu"],
      });

      const readGrant = yield* relay.issueGrant({
        botId: created.bot.id,
        serverName: "fdl_query",
        upstreamUrl: "https://mcp.internal/fdl_query",
        upstreamHeaders: { "x-internal-secret": "real-token-1" },
      });

      // 1. Origin CSRF guard returns 403
      const csrfRes = yield* handleBotMcpRelayPost().pipe(
        Effect.provide(
          makeRequestLayer({
            headers: {
              origin: "https://evil.example",
              authorization: `Bearer ${readGrant.bearerToken}`,
            },
            body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
          }),
        ),
      );
      assert.strictEqual(csrfRes.status, 403);

      // 2. readOnlyOnly=true filters out write tools from tools/list and injects upstream secret
      const listRes = yield* handleBotMcpRelayPost().pipe(
        Effect.provide(
          makeRequestLayer({
            headers: { authorization: `Bearer ${readGrant.bearerToken}` },
            body: { jsonrpc: "2.0", id: 2, method: "tools/list" },
          }),
        ),
      );
      assert.strictEqual(listRes.status, 200);
      assert.strictEqual(capturedUpstreamHeaders[0]?.["x-internal-secret"], "real-token-1");

      // 3. Member invoking write tool on read_only bot blocks until owner approves in Needs You
      const writeGrant = yield* relay.issueGrant({
        botId: created.bot.id,
        serverName: "fdl_task",
        upstreamUrl: "https://mcp.internal/fdl_task",
        upstreamHeaders: { "x-internal-secret": "real-token-2" },
      });

      const pendingFiber = yield* handleBotMcpRelayPost().pipe(
        Effect.provide(
          makeRequestLayer({
            headers: {
              authorization: `Bearer ${writeGrant.bearerToken}`,
              "x-bot-actor-role": "member",
              "x-bot-actor-name": encodeURIComponent("飞书-李四"),
            },
            body: {
              jsonrpc: "2.0",
              id: 3,
              method: "tools/call",
              params: { name: "fdl_task_update", arguments: { task_id: "t-1" } },
            },
          }),
        ),
        Effect.forkChild,
      );

      const approvalOpt = yield* bots.subscribeList().pipe(
        Stream.map(({ bots: list }) =>
          list.find((b) => b.id === created.bot.id)?.approvals.find((a) => a.status === "pending"),
        ),
        Stream.filter((apr) => apr !== undefined),
        Stream.runHead,
      );
      const approval = approvalOpt._tag === "Some" ? approvalOpt.value : undefined;
      assert.isDefined(approval);
      assert.strictEqual(approval!.toolName, "fdl_task_update");

      yield* bots.decideApproval({
        botId: created.bot.id,
        approvalId: approval!.id,
        decision: "approved",
      });

      yield* Deferred.await(upstreamCalled);
      const callRes = yield* Fiber.join(pendingFiber);
      assert.strictEqual(callRes.status, 200);
      assert.strictEqual(capturedUpstreamHeaders[1]?.["x-internal-secret"], "real-token-2");

      // 4. Dispatched readOnlyOnly grant keeps unannotated read tools visible & callable, while blocking write-named tools
      const dispatchReadGrant = yield* relay.issueGrant({
        botId: created.bot.id,
        serverName: "fdl_query",
        upstreamUrl: "https://mcp.internal/fdl_query",
        upstreamHeaders: { "x-internal-secret": "real-token-3" },
        dispatchId: "dispatch-1",
      });
      const dispatchListRes = yield* handleBotMcpRelayPost().pipe(
        Effect.provide(
          makeRequestLayer({
            headers: { authorization: `Bearer ${dispatchReadGrant.bearerToken}` },
            body: { jsonrpc: "2.0", id: 4, method: "tools/list" },
          }),
        ),
      );
      assert.strictEqual(dispatchListRes.status, 200);
      const dispatchCallRes = yield* handleBotMcpRelayPost().pipe(
        Effect.provide(
          makeRequestLayer({
            headers: { authorization: `Bearer ${dispatchReadGrant.bearerToken}` },
            body: {
              jsonrpc: "2.0",
              id: 5,
              method: "tools/call",
              params: { name: "fdl_query", arguments: { sql: "SELECT 1" } },
            },
          }),
        ),
      );
      assert.strictEqual(dispatchCallRes.status, 200);
      const blockedWriteRes = yield* handleBotMcpRelayPost().pipe(
        Effect.provide(
          makeRequestLayer({
            headers: { authorization: `Bearer ${dispatchReadGrant.bearerToken}` },
            body: {
              jsonrpc: "2.0",
              id: 6,
              method: "tools/call",
              params: { name: "fdl_task_update", arguments: { task_id: "t-1" } },
            },
          }),
        ),
      );
      assert.strictEqual(blockedWriteRes.status, 403);
    }).pipe(Effect.provide(relayLayer));
  }).pipe(Effect.provide(NodeServices.layer)),
);
