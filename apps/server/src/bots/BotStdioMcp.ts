import { BotError, type McpStdioTransport } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const rpcId = Schema.Union([Schema.String, Schema.Number, Schema.Null]);
const rpcEnvelope = Schema.Struct({ id: Schema.optional(rpcId) });
const decodeEnvelope = Schema.decodeUnknownOption(rpcEnvelope);
const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodeLine = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export type ForwardBotMcpRequest = (body: unknown) => Effect.Effect<unknown, BotError>;

export const openBotStdioMcp = Effect.fn("BotToolRelay.openStdio")(
  function* (config: McpStdioTransport, cwd: string) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const outbound = yield* Queue.bounded<string>(64);
    const pending = new Map<
      Schema.Schema.Type<typeof rpcId>,
      Deferred.Deferred<unknown, BotError>
    >();
    const child = yield* spawner.spawn(
      ChildProcess.make(config.command, config.args, {
        cwd,
        env: Object.fromEntries(
          config.env.flatMap((entry) => (entry.valueRedacted ? [] : [[entry.name, entry.value]])),
        ),
        shell: false,
        stdout: "pipe",
        stderr: "ignore",
      }),
    );
    const closedError = new BotError({ message: "The Bot MCP process closed." });
    let closed = false;
    const close = Effect.sync(() => {
      closed = true;
    }).pipe(
      Effect.andThen(
        Effect.suspend(() =>
          Effect.forEach(pending.values(), (reply) => Deferred.fail(reply, closedError), {
            discard: true,
          }),
        ),
      ),
    );
    yield* Stream.fromQueue(outbound).pipe(
      Stream.encodeText,
      Stream.run(child.stdin),
      Effect.ensuring(close),
      Effect.ignore,
      Effect.forkScoped,
    );
    yield* child.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach((line) => {
        const decoded = decodeLine(line);
        if (decoded._tag === "None") return Effect.void;
        const message = decodeEnvelope(decoded.value);
        if (message._tag === "None" || message.value.id === undefined) return Effect.void;
        const waiter = pending.get(message.value.id);
        return waiter ? Deferred.succeed(waiter, decoded.value).pipe(Effect.asVoid) : Effect.void;
      }),
      Effect.ensuring(close),
      Effect.ignore,
      Effect.forkScoped,
    );
    const forward: ForwardBotMcpRequest = Effect.fn("BotToolRelay.forwardStdio")(
      function* (body) {
        const envelope = decodeEnvelope(body);
        if (closed) return yield* closedError;
        if (envelope._tag === "None")
          return yield* new BotError({ message: "Invalid MCP envelope." });
        const { id } = envelope.value;
        const line = (yield* encodeLine(body)) + "\n";
        if (id === undefined) {
          yield* Queue.offer(outbound, line);
          return undefined;
        }
        const reply = yield* Deferred.make<unknown, BotError>();
        if (pending.has(id)) return yield* new BotError({ message: "Duplicate MCP request ID." });
        pending.set(id, reply);
        return yield* Queue.offer(outbound, line).pipe(
          Effect.andThen(Deferred.await(reply)),
          Effect.timeout("60 seconds"),
          Effect.ensuring(
            Effect.sync(() => {
              pending.delete(id);
            }),
          ),
        );
      },
      Effect.mapError(
        () => new BotError({ message: "The Bot MCP process did not return a response." }),
      ),
    );
    return forward;
  },
  Effect.mapError(() => new BotError({ message: "Couldn't start the Bot MCP process." })),
);
