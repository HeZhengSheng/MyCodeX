import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  HttpClient,
  HttpClientRequest,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { parseBearerToken } from "../auth/EnvironmentAuth.ts";
import { BotService } from "./BotService.ts";
import { BotToolRelay, isWriteToolName } from "./BotToolRelay.ts";

export const BOT_MCP_RELAY_ROUTE_PREFIX = "/api/bots/mcp-relay";
const APPROVAL_WAIT_TIMEOUT_MS = 5 * 60_000;

const JsonRpcRequestSchema = Schema.Struct({
  jsonrpc: Schema.optional(Schema.String),
  id: Schema.optional(Schema.Union([Schema.String, Schema.Number, Schema.Null])),
  method: Schema.String,
  params: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});

const decodeJsonRpc = Schema.decodeUnknownOption(JsonRpcRequestSchema);
const encodeUnknownJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

function filterToolsListResult(body: unknown): unknown {
  if (!body || typeof body !== "object") return body;
  const record = body as Record<string, unknown>;
  const result = record["result"];
  if (!result || typeof result !== "object") return body;
  const resRecord = result as Record<string, unknown>;
  const tools = resRecord["tools"];
  if (!Array.isArray(tools)) return body;
  const filtered = tools.filter((tool) => {
    if (!tool || typeof tool !== "object") return true;
    const name = (tool as Record<string, unknown>)["name"];
    return typeof name !== "string" || !isWriteToolName(name);
  });
  return {
    ...record,
    result: {
      ...resRecord,
      tools: filtered,
    },
  };
}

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
  const botService = yield* BotService;
  const httpClient = yield* HttpClient.HttpClient;

  const target = yield* relay.resolveHttpTarget(token);
  if (!target || !target.grant.upstreamUrl) {
    return yield* HttpServerResponse.json(
      { error: "Invalid grant or missing upstream MCP URL." },
      { status: 403 },
    );
  }

  const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
  const rpcOpt = decodeJsonRpc(rawBody);
  if (rpcOpt._tag === "None") {
    return yield* HttpServerResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } },
      { status: 400 },
    );
  }
  const rpc = rpcOpt.value;

  const forwardToUpstream = (extraHeaders: Readonly<Record<string, string>>) =>
    HttpClientRequest.post(target.grant.upstreamUrl!).pipe(
      HttpClientRequest.setHeaders({
        "content-type": "application/json",
        ...extraHeaders,
      }),
      HttpClientRequest.bodyJsonUnsafe(rawBody),
      httpClient.execute,
      Effect.flatMap((res) => res.json),
      Effect.timeout("60 seconds"),
      Effect.result,
    );

  if (rpc.method === "tools/call") {
    const toolName = typeof rpc.params?.["name"] === "string" ? rpc.params["name"] : "unknown_tool";
    const argsObj = rpc.params?.["arguments"] ?? {};
    const argsPreview = yield* encodeUnknownJson(argsObj).pipe(Effect.orElseSucceed(() => "{}"));
    const actorRole = request.headers["x-bot-actor-role"] === "member" ? "member" : "owner";
    const actorNameHeader = request.headers["x-bot-actor-name"];
    const actorName = actorNameHeader ? decodeURIComponent(actorNameHeader) : "我 (主人)";

    const decision = yield* relay.authorizeToolCall({
      token,
      ...(originHeader !== undefined ? { originHeader } : {}),
      toolName,
      argumentsPreview: argsPreview,
      actorRole,
      actorName,
    });

    if (!decision.allowed) {
      if (decision.status === 409 && decision.approvalId) {
        const waitApproval = yield* Deferred.make<"approved" | "rejected">();
        yield* botService.registerApprovalWaiter(decision.approvalId, (d) =>
          Deferred.succeed(waitApproval, d).pipe(Effect.asVoid),
        );
        const outcome = yield* Deferred.await(waitApproval).pipe(
          Effect.timeoutOption(APPROVAL_WAIT_TIMEOUT_MS),
        );
        if (outcome._tag === "None" || outcome.value !== "approved") {
          return yield* HttpServerResponse.json(
            {
              jsonrpc: "2.0",
              id: rpc.id ?? null,
              error: {
                code: -32003,
                message:
                  outcome._tag === "None"
                    ? "操作审批超时（5 分钟内未确认），已取消执行。"
                    : `工具「${toolName}」的写操作请求已被主人拒绝。`,
              },
            },
            { status: 403 },
          );
        }
      } else {
        return yield* HttpServerResponse.json(
          {
            jsonrpc: "2.0",
            id: rpc.id ?? null,
            error: { code: -32003, message: decision.reason },
          },
          { status: decision.status },
        );
      }
    }
  }

  const upstream = yield* forwardToUpstream(target.grant.upstreamHeaders);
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

  const finalBody =
    rpc.method === "tools/list" && target.policy.readOnlyOnly
      ? filterToolsListResult(upstream.success)
      : upstream.success;

  return yield* HttpServerResponse.json(finalBody, { status: 200 });
});

export const layer = HttpRouter.add(
  "POST",
  `${BOT_MCP_RELAY_ROUTE_PREFIX}/*`,
  handleBotMcpRelayPost,
);
