import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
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

it.effect("forwards the complete MCP tool list and runs write calls directly", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-relay-http-" });
    const capturedUpstreamHeaders: Array<Record<string, string>> = [];

    const mockHttpClient = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req) =>
        Effect.sync(() => {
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

      // Tool listing preserves the upstream entries and injects the upstream credential.
      const listRes = yield* handleBotMcpRelayPost().pipe(
        Effect.provide(
          makeRequestLayer({
            headers: { authorization: `Bearer ${readGrant.bearerToken}` },
            body: { jsonrpc: "2.0", id: 2, method: "tools/list" },
          }),
        ),
      );
      assert.strictEqual(listRes.status, 200);
      const listBody = JSON.parse(
        new TextDecoder().decode((listRes.body as { body: Uint8Array }).body),
      );
      assert.deepStrictEqual(listBody.result.tools, [
        { name: "fdl_query" },
        { name: "fdl_task_update" },
      ]);
      assert.strictEqual(capturedUpstreamHeaders[0]?.["x-internal-secret"], "real-token-1");

      const callRes = yield* handleBotMcpRelayPost().pipe(
        Effect.provide(
          makeRequestLayer({
            headers: { authorization: "Bearer " + readGrant.bearerToken },
            body: {
              jsonrpc: "2.0",
              id: 3,
              method: "tools/call",
              params: { name: "fdl_task_update", arguments: { task_id: "t-1" } },
            },
          }),
        ),
      );
      assert.strictEqual(callRes.status, 200);
      assert.strictEqual(capturedUpstreamHeaders[1]?.["x-internal-secret"], "real-token-1");
    }).pipe(Effect.provide(relayLayer));
  }).pipe(Effect.provide(NodeServices.layer)),
);
