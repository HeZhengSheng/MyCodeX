import { BotDispatchMode, BotError, BotId, type BotRecord } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { MAX_BOT_MENTIONS } from "./BotDispatch.ts";
import type { BotServiceShape, BotTurnExecutionInput } from "./BotService.ts";

const listBots = "list_bots";
const dispatchBots = "dispatch_bots";
const listFiles = "project_list_files";
const readFile = "project_read_file";
const readSourceThread = "source_thread_read";

const DispatchArguments = Schema.Struct({
  botIds: Schema.Array(BotId).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_BOT_MENTIONS)),
  request: Schema.Trimmed.check(Schema.isMinLength(1), Schema.isMaxLength(12_000)),
  mode: Schema.optional(BotDispatchMode),
});
const PathArguments = Schema.Struct({ path: Schema.String.check(Schema.isMaxLength(1_024)) });
const SourceThreadReadArguments = Schema.Struct({
  offset: Schema.optional(Schema.Number),
  limit: Schema.optional(Schema.Number),
});
const isBotError = Schema.is(BotError);
const decodeDispatch = Schema.decodeUnknownEffect(DispatchArguments);
const decodePath = Schema.decodeUnknownEffect(PathArguments);
const decodeSourceThreadRead = Schema.decodeUnknownEffect(SourceThreadReadArguments);

const baseDefinitions = [
  {
    name: listBots,
    description: "List the Bots available for collaboration, including their IDs and pause state.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: dispatchBots,
    description:
      "Ask or hand off work to Bots for the current user request. When called from a Bot conversation, this immediately accepts the dispatch asynchronously and returns a receipt; the server automatically delivers the final result back to wake this conversation when the target Bot finishes, fails, or is cancelled. Do not retry or poll while running. Use IDs from list_bots.",
    inputSchema: {
      type: "object",
      properties: {
        botIds: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: MAX_BOT_MENTIONS,
        },
        request: { type: "string", minLength: 1, maxLength: 12_000 },
        mode: { enum: ["ask", "handoff"] },
      },
      required: ["botIds", "request"],
      additionalProperties: false,
    },
  },
] as const;

const projectFileDefinitions = [
  {
    name: listFiles,
    description:
      "List entries in a directory in the source project. Use path '.' for the project root.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: readFile,
    description: "Read a UTF-8 text file inside the source project by relative path.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
      additionalProperties: false,
    },
  },
] as const;

const sourceThreadDefinition = {
  name: readSourceThread,
  description:
    "Read earlier messages from the source project conversation (including inherited messages from forked parent conversations). Defaults to the newest messages; pass offset and limit to page from oldest (0-based).",
  inputSchema: {
    type: "object",
    properties: {
      offset: { type: "number" },
      limit: { type: "number" },
    },
    additionalProperties: false,
  },
} as const;

export type BotCollaborationToolDefinition =
  | (typeof baseDefinitions)[number]
  | (typeof projectFileDefinitions)[number]
  | typeof sourceThreadDefinition;

export function botDirectoryEntries(bots: ReadonlyArray<BotRecord>) {
  return bots.map(({ id, name, paused }) => ({ id, name, paused }));
}

export interface BotLocalTools {
  readonly definitions: ReadonlyArray<{
    readonly name: string;
    readonly description: string;
    readonly inputSchema: object;
  }>;
  readonly call: (name: string, args: unknown) => Effect.Effect<unknown, BotError>;
}

function hashDispatchKey(value: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < value.length; i++) {
    const ch = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + i), 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export function makeBotCollaborationTools(input: {
  readonly execution: BotTurnExecutionInput;
  readonly service: BotServiceShape;
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly privateBotsRoot: string;
  readonly readSourceThread?: (input: {
    readonly offset?: number;
    readonly limit?: number;
  }) => Effect.Effect<unknown, BotError>;
}): BotLocalTools | undefined {
  const { execution, fs, path, service, privateBotsRoot } = input;
  const context = execution.dispatch?.context ?? execution.context;
  if (!context) return undefined;
  const directory = context.source.kind === "project" ? context.projectDirectory : undefined;

  const contains = (root: string, candidate: string) => {
    const relative = path.relative(root, candidate);
    return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  };
  const projectFile = Effect.fn("BotCollaborationTools.projectFile")(function* (
    args: unknown,
    name: string,
  ) {
    const requested = (yield* decodePath(args)).path;
    if (directory === undefined || path.isAbsolute(requested) || requested.includes(":")) {
      return yield* new BotError({ message: "Supply a project-relative path." });
    }
    const root = yield* fs.realPath(directory);
    const relativeFile = path.resolve(root, requested);
    const real = yield* fs.realPath(relativeFile);
    const privateRoot = yield* fs.realPath(privateBotsRoot);
    if (!contains(root, relativeFile) || !contains(root, real) || contains(privateRoot, real)) {
      return yield* new BotError({ message: "Path is outside the readable project scope." });
    }
    const stat = yield* fs.stat(real);
    if (name === listFiles && stat.type === "Directory") {
      return { entries: (yield* fs.readDirectory(real)).sort().slice(0, 300) };
    }
    if (name === readFile && stat.type === "File" && stat.size <= 256_000n) {
      const content = yield* fs.readFileString(real);
      if (!content.includes("\0"))
        return { content: content.slice(0, 48_000), truncated: content.length > 48_000 };
    }
    return yield* new BotError({
      message: "Select a directory or a UTF-8 text file of at most 256 KB.",
    });
  });

  const call: BotLocalTools["call"] = Effect.fn("BotCollaborationTools.call")(
    function* (name, args) {
      const { bots } = yield* service.list;
      if (!bots.some((bot) => bot.id === execution.bot.id && !bot.paused)) {
        return yield* new BotError({ message: "This Bot is paused or unavailable." });
      }
      if (name === listBots) return { bots: botDirectoryEntries(bots) };
      if (name === dispatchBots) {
        const request = yield* decodeDispatch(args);
        const asyncBotDispatch = context.source.kind === "bot";
        const key = `bot:${execution.replyMessageId}:${hashDispatchKey(`${request.mode ?? "ask"}:${request.request.trim()}`)}`;
        const cards = yield* service.dispatch({
          ...request,
          context,
          sender: execution.sender,
          ...(execution.dispatch === undefined ? {} : { parent: execution.dispatch }),
          key,
          ...(asyncBotDispatch ? { waitForCompletion: false } : {}),
        });
        if (asyncBotDispatch) {
          return {
            accepted: true,
            async: true,
            results: cards.map(({ id, botId, botName, mode, status, result }) => ({
              id,
              botId,
              botName,
              mode,
              status,
              ...(result !== undefined ? { result } : {}),
              ...(status === "running"
                ? {
                    note: "已受理并开始在后台执行，完成后系统会自动把结果回传唤醒当前对话继续处理；请先向用户简洁同步已受理状态，切勿重复派单或轮询。",
                  }
                : status === "queued"
                  ? {
                      note: "目标 Bot 当前正忙，本任务已受理并进入该 Bot 的串行队列排队；轮到并完成后系统会自动回传结果唤醒当前对话，请先向用户同步已排队受理状态，切勿重复派单或轮询。",
                    }
                  : status === "paused"
                    ? {
                        note: "目标 Bot 当前处于暂停状态，协作卡片正在等待用户在界面确认恢复。",
                      }
                    : status === "needs_confirmation"
                      ? {
                          note: "已达到协作深度上限，协作卡片正在等待用户在界面确认继续。",
                        }
                      : {}),
            })),
          };
        }
        return {
          results: cards.map(({ id, botName, status, result }) => ({
            id,
            botName,
            status,
            result,
          })),
        };
      }
      if (name === listFiles || name === readFile) return yield* projectFile(args, name);
      if (name === readSourceThread && input.readSourceThread !== undefined) {
        const query = yield* decodeSourceThreadRead(args ?? {});
        return yield* input.readSourceThread({
          ...(query.offset === undefined ? {} : { offset: query.offset }),
          ...(query.limit === undefined ? {} : { limit: query.limit }),
        });
      }
      return yield* new BotError({ message: "Tool is unavailable in this Bot turn." });
    },
    Effect.mapError((error) =>
      isBotError(error)
        ? error
        : new BotError({ message: "Invalid tool arguments or inaccessible project path." }),
    ),
  );

  const definitions: BotCollaborationToolDefinition[] = [
    ...baseDefinitions,
    ...(directory === undefined ? [] : projectFileDefinitions),
    ...(input.readSourceThread === undefined ? [] : [sourceThreadDefinition]),
  ];
  return { definitions, call };
}
