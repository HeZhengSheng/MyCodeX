import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { parseBearerToken } from "../auth/EnvironmentAuth.ts";
import { BotToolRelay } from "./BotToolRelay.ts";

export const BOT_MCP_RELAY_ROUTE_PREFIX = "/api/bots/mcp-relay";

const JsonRpcRequestSchema = Schema.Struct({
  jsonrpc: Schema.optional(Schema.String),
  id: Schema.optional(Schema.Union([Schema.String, Schema.Number, Schema.Null])),
  method: Schema.String,
  params: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});

const decodeJsonRpc = Schema.decodeUnknownOption(JsonRpcRequestSchema);
const encodeUnknownJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const readUnknownJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

export const handleBotMcpRelayPost = Effect.fn("BotToolRelayHttp.handlePost")(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const originHeader = request.headers["origin"];
  if (originHeader && originHeader.length > 0) {
    return yield* HttpServerResponse.json(
      { error: "Origin header forbidden on loopback BotToolRelay." },
      { status: 403 },
    );
  }

  const token = parseBearerToken(request);
  if (!token) {
    return yield* HttpServerResponse.json(
      { error: "Missing Bearer token for BotToolRelay." },
      { status: 401 },
    );
  }

  const relay = yield* BotToolRelay;
  const httpClient = yield* HttpClient.HttpClient;

  const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
  const rpcOpt = decodeJsonRpc(rawBody);
  if (rpcOpt._tag === "None") {
    return yield* HttpServerResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } },
      { status: 400 },
    );
  }
  const rpc = rpcOpt.value;
  const target = yield* relay.resolveHttpTarget(token);
  if (!target) {
    return yield* HttpServerResponse.json(
      { error: "Invalid or revoked BotToolRelay token." },
      { status: 403 },
    );
  }
  const { localTools, upstreamUrl, upstreamHeaders, upstreamSession } = target;
  if (localTools) {
    const envelope = { jsonrpc: "2.0", id: rpc.id ?? null };
    switch (rpc.method) {
      case "initialize":
        return yield* HttpServerResponse.json({
          ...envelope,
          result: {
            protocolVersion: rpc.params?.["protocolVersion"] ?? "2024-11-05",
            capabilities: { tools: {} },
            serverInfo: { name: "mx-bot-collaboration", version: "1" },
          },
        });
      case "notifications/initialized":
        return HttpServerResponse.empty({ status: 202 });
      case "ping":
        return yield* HttpServerResponse.json({ ...envelope, result: {} });
      case "tools/list":
        return yield* HttpServerResponse.json({
          ...envelope,
          result: { tools: localTools.definitions },
        });
      case "tools/call": {
        const name = typeof rpc.params?.["name"] === "string" ? rpc.params["name"] : "";
        const result = yield* localTools
          .call(name, rpc.params?.["arguments"] ?? {})
          .pipe(Effect.result);
        const message =
          result._tag === "Success"
            ? yield* encodeUnknownJson(result.success).pipe(Effect.orElseSucceed(() => "{}"))
            : result.failure.message;
        return yield* HttpServerResponse.json({
          ...envelope,
          result: {
            content: [{ type: "text", text: message }],
            isError: result._tag === "Failure",
          },
        });
      }
      default:
        return yield* HttpServerResponse.json({
          ...envelope,
          error: { code: -32601, message: "Unknown method." },
        });
    }
  }

  if (!upstreamUrl) {
    return yield* HttpServerResponse.json({ error: "Missing upstream MCP URL." }, { status: 403 });
  }
  const upstream = yield* HttpClientRequest.post(upstreamUrl).pipe(
    HttpClientRequest.setHeaders({
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...upstreamHeaders,
      ...(upstreamSession.id ? { "mcp-session-id": upstreamSession.id } : {}),
      ...(upstreamSession.protocol ? { "mcp-protocol-version": upstreamSession.protocol } : {}),
    }),
    HttpClientRequest.bodyJsonUnsafe(rawBody),
    httpClient.execute,
    Effect.flatMap((res): Effect.Effect<unknown, HttpClientError.HttpClientError> => {
      const id = res.headers["mcp-session-id"];
      if (id) upstreamSession.id = id;
      if (res.status === 202 || res.status === 204) return Effect.undefined;
      if (!res.headers["content-type"]?.includes("text/event-stream")) return res.json;
      return res.text.pipe(
        Effect.map((body) => {
          for (const line of body.split(/\r?\n/)) {
            if (!line.startsWith("data:")) continue;
            const decoded = readUnknownJson(line.slice(5).trim());
            if (
              decoded._tag === "Some" &&
              typeof decoded.value === "object" &&
              decoded.value !== null &&
              "id" in decoded.value &&
              decoded.value.id === rpc.id
            )
              return decoded.value;
          }
          return {
            jsonrpc: "2.0",
            id: rpc.id ?? null,
            error: { code: -32000, message: "Missing MCP response." },
          };
        }),
      );
    }),
    Effect.timeout("60 seconds"),
    Effect.result,
  );

  if (upstream._tag === "Failure") {
    return yield* HttpServerResponse.json(
      {
        jsonrpc: "2.0",
        id: rpc.id ?? null,
        error: { code: -32000, message: `Upstream MCP error: ${String(upstream.failure)}` },
      },
      { status: 502 },
    );
  }

  if (upstream.success === undefined) return HttpServerResponse.empty({ status: 202 });
  if (
    rpc.method === "initialize" &&
    typeof upstream.success === "object" &&
    upstream.success !== null &&
    "result" in upstream.success
  ) {
    const result = upstream.success.result;
    if (
      result &&
      typeof result === "object" &&
      "protocolVersion" in result &&
      typeof result.protocolVersion === "string"
    )
      upstreamSession.protocol = result.protocolVersion;
  }
  return yield* HttpServerResponse.json(upstream.success, { status: 200 });
});

export const layer = HttpRouter.add(
  "POST",
  `${BOT_MCP_RELAY_ROUTE_PREFIX}/*`,
  handleBotMcpRelayPost,
);
