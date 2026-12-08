import * as Deferred from "effect/Deferred";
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
const readUnknownJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

function filterToolsListResult(
  body: unknown,
  readOnlyTools: Set<string>,
  annotatedWriteTools: Set<string>,
): unknown {
  if (!body || typeof body !== "object") return body;
  const record = body as Record<string, unknown>;
  const result = record["result"];
  if (!result || typeof result !== "object") return body;
  const resRecord = result as Record<string, unknown>;
  const tools = resRecord["tools"];
  if (!Array.isArray(tools)) return body;
  const filtered = tools.filter((tool) => {
    if (!tool || typeof tool !== "object") return true;
    const toolRecord = tool as Record<string, unknown>;
    const name = toolRecord["name"];
    const annotations = toolRecord["annotations"];
    if (typeof name !== "string") return true;
    const annotationRecord =
      typeof annotations === "object" && annotations !== null
        ? (annotations as Record<string, unknown>)
        : null;
    const explicitWrite =
      annotationRecord?.["readOnlyHint"] === false ||
      annotationRecord?.["destructiveHint"] === true;
    if (explicitWrite) {
      annotatedWriteTools.add(name);
    } else if (annotationRecord?.["readOnlyHint"] === true) {
      readOnlyTools.add(name);
    }
    return !isWriteToolName(name) && !explicitWrite;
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

  const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
  const rpcOpt = decodeJsonRpc(rawBody);
  if (rpcOpt._tag === "None") {
    return yield* HttpServerResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } },
      { status: 400 },
    );
  }
  const rpc = rpcOpt.value;
  const localTools = yield* relay.localTools(token);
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

  const target = yield* relay.resolveHttpTarget(token);
  if (!target || (!target.grant.upstreamUrl && !target.grant.forward)) {
    return yield* HttpServerResponse.json(
      { error: "Invalid grant or missing upstream MCP URL." },
      { status: 403 },
    );
  }

  const { upstreamUrl, forward, upstreamHeaders, upstreamSession } = target.grant;
  const forwardToUpstream = forward
    ? forward(rawBody).pipe(Effect.result)
    : HttpClientRequest.post(upstreamUrl!).pipe(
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
          Effect.ensuring(botService.unregisterApprovalWaiter(decision.approvalId)),
        );
        if (outcome._tag === "None") {
          yield* botService
            .decideApproval({
              botId: target.grant.botId,
              approvalId: decision.approvalId,
              decision: "rejected",
            })
            .pipe(Effect.ignore);
        }
        const stillAuthorized = yield* relay.resolveHttpTarget(token);
        if (!stillAuthorized || outcome._tag === "None" || outcome.value !== "approved") {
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

  const upstream = yield* forwardToUpstream;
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
  const finalBody = (() => {
    if (rpc.method !== "tools/list") return upstream.success;
    const filtered = filterToolsListResult(
      upstream.success,
      target.grant.readOnlyTools,
      target.grant.annotatedWriteTools,
    );
    return target.policy.readOnlyOnly ? filtered : upstream.success;
  })();

  return yield* HttpServerResponse.json(finalBody, { status: 200 });
});

export const layer = HttpRouter.add(
  "POST",
  `${BOT_MCP_RELAY_ROUTE_PREFIX}/*`,
  handleBotMcpRelayPost,
);
