import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { BotId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { makeBotCollaborationTools } from "./BotCollaborationTools.ts";
import { makeBotContextPack } from "./BotDispatch.ts";
import { BotService } from "./BotService.ts";

it("builds hybrid context packs with recent messages and older excerpts", () => {
  const messages = Array.from({ length: 12 }, (_, idx) => ({
    role: idx % 2 === 0 ? "user" : "assistant",
    text: `message-${idx + 1}`,
  }));
  const pack = makeBotContextPack({
    source: {
      kind: "project",
      threadId: ThreadId.make("thread_1"),
      projectId: ProjectId.make("proj_1"),
      messageId: MessageId.make("msg_12"),
    },
    title: "Data governance",
    projectDirectory: "/repo/project",
    messages,
  });

  assert.strictEqual(pack.recentMessages.length, 8);
  assert.strictEqual(pack.recentMessages[0]?.text, "message-5");
  assert.include(pack.olderSummary, "message-1");
  assert.include(pack.olderSummary, "message-4");
  assert.notInclude(pack.olderSummary, "message-5");
  assert.strictEqual(pack.projectDirectory, "/repo/project");
});

it.effect(
  "scopes project file read tools to project dispatches and enforces depth confirmation at hop 4",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const rootDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-collab-" });
      const baseDir = path.join(rootDir, "bots-home");
      const projectDir = path.join(rootDir, "project-repo");
      const botsRoot = path.join(baseDir, "bots");
      const outsideFile = path.join(rootDir, "secret.txt");
      yield* fs.makeDirectory(projectDir, { recursive: true });
      yield* fs.makeDirectory(botsRoot, { recursive: true });
      yield* fs.writeFileString(path.join(projectDir, "README.md"), "project spec");
      yield* fs.writeFileString(outsideFile, "do not read");

      const layer = BotService.layer.pipe(
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const create = (name: string) =>
          service
            .upsert({
              name,
              soul: `SOUL for ${name}`,
              primaryModel: "mock",
              permissionMode: "read_only",
              mcpPolicies: [],
              imChannels: [],
            })
            .pipe(Effect.map(({ bot }) => bot));
        const b1 = yield* create("Bot1");
        const b2 = yield* create("Bot2");
        const b3 = yield* create("Bot3");
        const b4 = yield* create("Bot4");

        // Project-sourced tools can read project files, reject traversal, and reject private bot root.
        const projectTools = makeBotCollaborationTools({
          execution: {
            bot: b1,
            userText: "Inspect README",
            sender: "Owner",
            replyMessageId: "reply_1",
            context: makeBotContextPack({
              source: {
                kind: "project",
                threadId: ThreadId.make("thread_proj"),
                projectId: ProjectId.make("proj_1"),
                messageId: MessageId.make("msg_proj"),
              },
              title: "Project",
              projectDirectory: projectDir,
              messages: [],
            }),
          },
          service,
          fs,
          path,
          privateBotsRoot: botsRoot,
        });
        assert.isDefined(projectTools);
        const listing = yield* projectTools!.call("project_list_files", { path: "." });
        assert.deepStrictEqual(listing, { entries: ["README.md"] });
        const readme = yield* projectTools!.call("project_read_file", { path: "README.md" });
        assert.deepStrictEqual(readme, { content: "project spec", truncated: false });
        const traversal = yield* projectTools!
          .call("project_read_file", { path: "../secret.txt" })
          .pipe(Effect.result);
        assert.strictEqual(traversal._tag, "Failure");
        if (traversal._tag === "Failure") {
          assert.include(traversal.failure.message, "outside the readable project scope");
        }

        // Bot-sourced tools cannot read project files.
        const botTools = makeBotCollaborationTools({
          execution: {
            bot: b1,
            userText: "Check",
            sender: "Owner",
            replyMessageId: "reply_2",
            context: makeBotContextPack({
              source: { kind: "bot", botId: BotId.make("bot_origin"), messageId: "msg_origin" },
              title: "Origin",
              messages: [],
            }),
          },
          service,
          fs,
          path,
          privateBotsRoot: botsRoot,
        });
        const deniedRead = yield* botTools!
          .call("project_read_file", { path: "README.md" })
          .pipe(Effect.result);
        assert.strictEqual(deniedRead._tag, "Failure");
        if (deniedRead._tag === "Failure") {
          assert.include(deniedRead.failure.message, "project-relative");
        }

        // Chain b1 -> b2 -> b3 -> b4 pauses at hop 4 for confirmation, then succeeds after confirm.
        yield* service.registerTurnExecutor((input) =>
          Effect.gen(function* () {
            const nextBot =
              input.bot.id === b1.id
                ? b2
                : input.bot.id === b2.id
                  ? b3
                  : input.bot.id === b3.id
                    ? b4
                    : undefined;
            if (nextBot && input.dispatch) {
              const children = yield* service.dispatch({
                context: input.dispatch.context,
                parent: input.dispatch,
                request: `Forward to ${nextBot.name}`,
                botIds: [nextBot.id],
                sender: input.sender,
              });
              assert.strictEqual(children[0]?.status, "completed");
            }
            yield* service.recordMessage({
              botId: input.bot.id,
              messageId: input.replyMessageId,
              role: "bot",
              sender: input.bot.name,
              text: `done:${input.bot.name}`,
            });
          }),
        );

        const running = yield* service
          .dispatch({
            context: makeBotContextPack({
              source: {
                kind: "project",
                threadId: ThreadId.make("thread_chain"),
                projectId: ProjectId.make("proj_1"),
                messageId: MessageId.make("msg_chain"),
              },
              title: "Chain",
              projectDirectory: projectDir,
              messages: [],
            }),
            request: "Start chain",
            botIds: [b1.id],
            sender: "Owner",
          })
          .pipe(Effect.forkChild);

        const confirmHead = yield* service.subscribeList().pipe(
          Stream.map((list) =>
            list.dispatches?.find(
              (card) => card.botId === b4.id && card.status === "needs_confirmation",
            ),
          ),
          Stream.filter((card): card is NonNullable<typeof card> => card !== undefined),
          Stream.runHead,
        );
        if (confirmHead._tag === "None") {
          return yield* Effect.die("Expected hop-4 confirmation dispatch");
        }
        yield* service.dispatchAction({ id: confirmHead.value.id, action: "confirm" });
        const finalCards = yield* Fiber.join(running);
        assert.strictEqual(finalCards[0]?.status, "completed");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);
