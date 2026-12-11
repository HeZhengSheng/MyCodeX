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
      "Ask or hand off work to Bots for the current user request. Replies return here. Use only when the user asked for collaboration. Pass specific instructions and IDs from list_bots.",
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

  let sequence = 0;
  const call: BotLocalTools["call"] = Effect.fn("BotCollaborationTools.call")(
    function* (name, args) {
      const { bots } = yield* service.list;
      if (!bots.some((bot) => bot.id === execution.bot.id && !bot.paused)) {
        return yield* new BotError({ message: "This Bot is paused or unavailable." });
      }
      if (name === listBots) return { bots: botDirectoryEntries(bots) };
      if (name === dispatchBots) {
        const request = yield* decodeDispatch(args);
        const cards = yield* service.dispatch({
          ...request,
          context,
          sender: execution.sender,
          ...(execution.dispatch === undefined ? {} : { parent: execution.dispatch }),
          key: `bot:${execution.replyMessageId}:${++sequence}`,
        });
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
