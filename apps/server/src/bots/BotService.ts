import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import {
  type BotAddKnowledgeInput,
  type BotChatMessage,
  type BotDeleteInput,
  type BotDeleteResult,
  type BotDispatchActionInput,
  type BotDispatchRequest,
  type BotContextPack,
  BotError,
  BotId,
  type BotListResult,
  type BotMentionReference,
  type BotMemoryEntry,
  BotMemoryId,
  type BotMutationResult,
  BotRecord,
  type BotSendMessageInput,
  type BotSetPausedInput,
  type BotUndoMemoryInput,
  type BotUpsertInput,
  type ChatAttachment,
  type IsoDateTime,
} from "@t3tools/contracts";

import { ServerConfig } from "../config.ts";
import {
  makeBotContextPack,
  makeBotDispatch,
  type BotDispatchExecution,
  type DispatchBotsInput,
} from "./BotDispatch.ts";

export const BOT_OWNER_SENDER = "我 (主人)";

const DEFAULT_AVATAR_COLOR = "#0f766e";
export interface BotTurnExecutionInput {
  readonly bot: BotRecord;
  readonly userText: string;
  readonly sender: string;
  readonly replyMessageId: string;
  readonly attachments?: ReadonlyArray<ChatAttachment>;
  readonly dispatch?: BotDispatchExecution;
  readonly context?: BotContextPack;
}

export function botConversationHistory(
  bot: BotRecord,
  dispatches: ReadonlyArray<BotDispatchRequest>,
): Array<{
  readonly role: "user" | "bot" | "system";
  readonly sender: string;
  readonly text: string;
  readonly fromDispatch?: boolean;
}> {
  const byMessage = new Map<string, Array<BotDispatchRequest>>();
  for (const card of dispatches) {
    if (
      card.source.kind === "bot" &&
      card.source.botId === bot.id &&
      card.origin === "mention" &&
      card.status === "completed" &&
      card.result?.trim()
    ) {
      const existing = byMessage.get(card.source.messageId);
      if (existing) existing.push(card);
      else byMessage.set(card.source.messageId, [card]);
    }
  }
  const result: Array<{
    readonly role: "user" | "bot" | "system";
    readonly sender: string;
    readonly text: string;
    readonly fromDispatch?: boolean;
  }> = [];
  for (const message of bot.messages) {
    if (message.dispatchId !== undefined || message.text.startsWith("⏳ ")) continue;
    result.push({
      role: message.role,
      sender: message.role === "user" ? message.sender : bot.name,
      text: message.text,
    });
    if (message.role === "user") {
      for (const card of byMessage.get(message.id) ?? []) {
        result.push({
          role: "bot",
          sender: card.botName,
          text: card.result!,
          fromDispatch: true,
        });
      }
    }
  }
  return result;
}

export type BotTurnExecutor = (input: BotTurnExecutionInput) => Effect.Effect<void, BotError>;

export interface BotServiceShape {
  readonly list: Effect.Effect<BotListResult, BotError>;
  readonly subscribeList: () => Stream.Stream<BotListResult, BotError>;
  readonly upsert: (input: BotUpsertInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly setPaused: (input: BotSetPausedInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly remove: (input: BotDeleteInput) => Effect.Effect<BotDeleteResult, BotError>;
  readonly undoMemory: (input: BotUndoMemoryInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly sendMessage: (input: BotSendMessageInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly dispatch: (
    input: DispatchBotsInput,
  ) => Effect.Effect<ReadonlyArray<BotDispatchRequest>, BotError>;
  readonly resolveMentions: (
    mentions: ReadonlyArray<BotMentionReference>,
  ) => Effect.Effect<ReadonlyArray<BotId>, BotError>;
  readonly dispatchAction: (
    input: BotDispatchActionInput,
  ) => Effect.Effect<{ readonly accepted: boolean }, BotError>;
  readonly addKnowledge: (
    input: BotAddKnowledgeInput,
  ) => Effect.Effect<BotMutationResult, BotError>;
  readonly recordMessage: (input: {
    readonly botId: BotId;
    readonly messageId?: string;
    readonly role: "user" | "bot";
    readonly sender: string;
    readonly text: string;
    readonly dispatchId?: string;
  }) => Effect.Effect<BotRecord, BotError>;
  readonly registerTurnExecutor: (executor: BotTurnExecutor) => Effect.Effect<void>;
}

export class BotService extends Context.Service<BotService, BotServiceShape>()(
  "t3/bots/BotService",
) {
  static readonly layer = Layer.effect(
    BotService,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const scope = yield* Effect.scope;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const random = yield* SecureRandom.SecureRandom;
      const botsRootDir = path.join(config.baseDir, "bots");

      yield* fs
        .makeDirectory(botsRootDir, { recursive: true })
        .pipe(Effect.mapError((cause) => new BotError({ message: String(cause) })));

      const decodeBotRecord = Schema.decodeUnknownEffect(Schema.fromJsonString(BotRecord));
      const encodeBotRecord = Schema.encodeEffect(Schema.fromJsonString(BotRecord));
      const newMentionToken = random.uuidV4().pipe(Effect.map((uuid) => `bmn_${uuid}`));
      const writeBotJson = Effect.fn("BotService.writeBotJson")(
        function* (file: string, bot: BotRecord) {
          const json = yield* encodeBotRecord(bot);
          yield* fs.writeFileString(`${file}.tmp`, json);
          yield* fs.rename(`${file}.tmp`, file);
        },
        Effect.mapError((cause) => new BotError({ message: String(cause) })),
      );

      const loadAllFromDisk = Effect.fn("BotService.loadAllFromDisk")(function* () {
        const entries = yield* fs
          .readDirectory(botsRootDir)
          .pipe(Effect.orElseSucceed(() => [] as string[]));
        const bots: BotRecord[] = [];
        for (const entry of entries) {
          const jsonPath = path.join(botsRootDir, entry, "bot.json");
          const exists = yield* fs.exists(jsonPath).pipe(Effect.orElseSucceed(() => false));
          if (!exists) continue;
          const raw = yield* fs.readFileString(jsonPath).pipe(Effect.orElseSucceed(() => ""));
          if (!raw) continue;
          const decoded = yield* decodeBotRecord(raw).pipe(Effect.option);
          if (decoded._tag === "Some") {
            const bot = {
              ...decoded.value,
              mentionToken: decoded.value.mentionToken ?? (yield* newMentionToken),
            };
            if (!decoded.value.mentionToken) yield* writeBotJson(jsonPath, bot);
            bots.push(bot);
          }
        }
        bots.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        return bots;
      });

      const initialBots = yield* loadAllFromDisk();
      const stateRef = yield* SubscriptionRef.make<ReadonlyArray<BotRecord>>(initialBots);
      const changesPubSub = yield* PubSub.sliding<void>(1);
      const stateLock = Semaphore.makeUnsafe(1);
      let registeredExecutor: BotTurnExecutor | null = null;

      const persistBot = Effect.fn("BotService.persistBot")(function* (bot: BotRecord) {
        const dir = bot.workspaceDir;
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.makeDirectory(path.join(dir, "knowledge"), { recursive: true });
        yield* fs.makeDirectory(path.join(dir, "artifacts"), { recursive: true });

        yield* fs.writeFileString(path.join(dir, "SOUL.md"), bot.soul);

        const memoryLines = bot.memories.map(
          (entry) => `- ${entry.createdAt.slice(0, 10)} ${entry.text} · from: ${entry.source}`,
        );
        yield* fs.writeFileString(
          path.join(dir, "MEMORY.md"),
          memoryLines.length > 0 ? `${memoryLines.join("\n")}\n` : "",
        );

        yield* writeBotJson(path.join(dir, "bot.json"), bot);
      });

      const updateAndBroadcast = Effect.fn("BotService.updateAndBroadcast")(function* (
        updater: (current: ReadonlyArray<BotRecord>) => BotRecord[],
      ) {
        const current = yield* SubscriptionRef.get(stateRef);
        const next = updater(current);
        yield* SubscriptionRef.set(stateRef, next);
        yield* PubSub.publish(changesPubSub, undefined);
        return next;
      });

      const nowIso = Effect.fn("BotService.nowIso")(function* () {
        const now = yield* DateTime.now;
        return DateTime.formatIso(now) as IsoDateTime;
      });

      const list: BotServiceShape["list"] = SubscriptionRef.get(stateRef).pipe(
        Effect.map((bots) => {
          const dispatches = collaboration.list();
          return { bots, ...(dispatches.length === 0 ? {} : { dispatches }) };
        }),
      );

      const subscribeList: BotServiceShape["subscribeList"] = () =>
        Stream.unwrap(
          Effect.gen(function* () {
            const subscription = yield* PubSub.subscribe(changesPubSub);
            return Stream.concat(
              Stream.fromEffect(list),
              Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => list)),
            );
          }),
        );

      const upsert: BotServiceShape["upsert"] = Effect.fn("BotService.upsert")(function* (input) {
        const now = yield* nowIso();
        const current = yield* SubscriptionRef.get(stateRef);
        const existing = input.id ? current.find((b) => b.id === input.id) : undefined;
        const rawUuid = yield* random.uuidV4();
        const id = existing ? existing.id : BotId.make(input.id ?? `bot_${rawUuid}`);
        const workspaceDir = existing ? existing.workspaceDir : path.join(botsRootDir, id);

        const memUuid = yield* random.uuidV4();
        const seedMemory: BotMemoryEntry | null = existing
          ? null
          : {
              id: BotMemoryId.make(`mem_${memUuid}`),
              text: "Bot 已创建，定时任务关闭",
              source: "系统冷启动写入",
              createdAt: now,
              undoable: false,
            };

        const avatar = input.avatar ?? existing?.avatar;
        const bot: BotRecord = {
          id,
          mentionToken: existing?.mentionToken ?? (yield* newMentionToken),
          name: input.name,
          avatarColor: input.avatarColor ?? existing?.avatarColor ?? DEFAULT_AVATAR_COLOR,
          ...(avatar === undefined ? {} : { avatar }),
          soul: input.soul,
          primaryModel: input.primaryModel,
          ...(input.fallbackModel !== undefined ? { fallbackModel: input.fallbackModel } : {}),
          paused: existing?.paused ?? false,
          workspaceDir,
          knowledgeFiles: existing?.knowledgeFiles ?? [],
          imChannels: input.imChannels,
          triggers: existing?.triggers ?? [
            {
              id: "manual",
              label: "手动 / @提及触发",
              kind: "manual",
              enabled: true,
            },
          ],
          memories: existing ? existing.memories : seedMemory ? [seedMemory] : [],
          messages: existing?.messages ?? [
            {
              id: `msg_${yield* random.uuidV4()}`,
              role: "bot",
              sender: input.name,
              text: `你好！我是 ${input.name}。`,
              createdAt: now,
            },
          ],
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };

        yield* persistBot(bot).pipe(
          Effect.mapError((cause) => new BotError({ message: String(cause) })),
        );
        yield* updateAndBroadcast((prev) =>
          existing ? prev.map((item) => (item.id === bot.id ? bot : item)) : [...prev, bot],
        );
        return { bot };
      }, stateLock.withPermit);

      const setPaused: BotServiceShape["setPaused"] = Effect.fn("BotService.setPaused")(function* (
        input,
      ) {
        const current = yield* SubscriptionRef.get(stateRef);
        const target = current.find((b) => b.id === input.id);
        if (!target) {
          return yield* new BotError({ message: `Bot not found: ${input.id}` });
        }
        const updated: BotRecord = {
          ...target,
          paused: input.paused,
          updatedAt: yield* nowIso(),
        };
        yield* persistBot(updated).pipe(
          Effect.mapError((cause) => new BotError({ message: String(cause) })),
        );
        yield* updateAndBroadcast((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item)),
        );
        return { bot: updated };
      }, stateLock.withPermit);

      const remove: BotServiceShape["remove"] = Effect.fn("BotService.remove")(function* (input) {
        return yield* stateLock.withPermit(
          Effect.gen(function* () {
            const current = yield* SubscriptionRef.get(stateRef);
            const target = current.find((b) => b.id === input.id);
            if (!target) {
              return { deleted: false };
            }
            yield* fs
              .remove(target.workspaceDir, { recursive: true })
              .pipe(Effect.mapError((cause) => new BotError({ message: String(cause) })));
            yield* updateAndBroadcast((prev) => prev.filter((item) => item.id !== input.id));
            return { deleted: true };
          }),
        );
      });

      const undoMemory: BotServiceShape["undoMemory"] = Effect.fn("BotService.undoMemory")(
        function* (input) {
          const current = yield* SubscriptionRef.get(stateRef);
          const target = current.find((b) => b.id === input.botId);
          if (!target) {
            return yield* new BotError({ message: `Bot not found: ${input.botId}` });
          }
          const mem = target.memories.find((m) => m.id === input.memoryId);
          if (!mem) {
            return yield* new BotError({
              message: `Memory entry not found: ${input.memoryId}`,
            });
          }
          if (!mem.undoable) {
            return yield* new BotError({
              message: "System seed memory entry cannot be undone.",
            });
          }
          const updated: BotRecord = {
            ...target,
            memories: target.memories.filter((m) => m.id !== input.memoryId),
            updatedAt: yield* nowIso(),
          };
          yield* persistBot(updated).pipe(
            Effect.mapError((cause) => new BotError({ message: String(cause) })),
          );
          yield* updateAndBroadcast((prev) =>
            prev.map((item) => (item.id === updated.id ? updated : item)),
          );
          return { bot: updated };
        },
        stateLock.withPermit,
      );

      const recordMessage: BotServiceShape["recordMessage"] = Effect.fn("BotService.recordMessage")(
        function* (input) {
          return yield* stateLock.withPermit(
            Effect.gen(function* () {
              const current = yield* SubscriptionRef.get(stateRef);
              const target = current.find((b) => b.id === input.botId);
              if (!target) {
                return yield* new BotError({ message: `Bot not found: ${input.botId}` });
              }
              const now = yield* nowIso();
              const messageId = input.messageId ?? `msg_${yield* random.uuidV4()}`;
              const existingIdx = target.messages.findIndex((m) => m.id === messageId);
              const dispatchId = input.dispatchId ?? target.messages[existingIdx]?.dispatchId;
              const entry: BotChatMessage = {
                ...(dispatchId === undefined ? {} : { dispatchId }),
                id: messageId,
                role: input.role,
                sender: input.sender,
                text: input.text,
                createdAt: existingIdx >= 0 ? target.messages[existingIdx]!.createdAt : now,
              };
              const nextMessages =
                existingIdx >= 0
                  ? target.messages.map((m, idx) => (idx === existingIdx ? entry : m))
                  : [...target.messages, entry];
              const updated: BotRecord = {
                ...target,
                messages: nextMessages,
                updatedAt: now,
              };
              yield* persistBot(updated).pipe(
                Effect.mapError((cause) => new BotError({ message: String(cause) })),
              );
              yield* updateAndBroadcast((prev) =>
                prev.map((item) => (item.id === updated.id ? updated : item)),
              );
              return updated;
            }),
          );
        },
      );

      const registerTurnExecutor: BotServiceShape["registerTurnExecutor"] = (executor) =>
        Effect.sync(() => {
          registeredExecutor = executor;
        });

      const resolveMentions: BotServiceShape["resolveMentions"] = Effect.fn(
        "BotService.resolveMentions",
      )(function* (mentions) {
        const bots = yield* SubscriptionRef.get(stateRef);
        const ids = new Set<BotId>();
        for (const mention of mentions) {
          if (!bots.some((bot) => bot.id === mention.botId && bot.mentionToken === mention.token)) {
            return yield* new BotError({
              message:
                "A Bot mention has expired or belongs to another environment. Select the Bot again.",
            });
          }
          ids.add(mention.botId);
        }
        return [...ids];
      });

      const collaboration = yield* makeBotDispatch({
        fs,
        file: path.join(botsRootDir, "dispatches.json"),
        scope,
        now: nowIso,
        uuid: () => random.uuidV4(),
        bots: () => SubscriptionRef.get(stateRef),
        resumeBot: (id) => setPaused({ id, paused: false }),
        notify: PubSub.publish(changesPubSub, undefined),
        run: Effect.fn("BotService.runDispatchedTurn")(function* (input) {
          if (!registeredExecutor || !input.dispatch) {
            return yield* new BotError({ message: "The Bot runner is unavailable." });
          }
          const dispatchId = input.dispatch.card.id;
          yield* recordMessage({
            botId: input.bot.id,
            role: "user",
            sender: input.sender,
            text: input.userText,
            dispatchId,
          });
          yield* recordMessage({
            botId: input.bot.id,
            messageId: input.replyMessageId,
            role: "bot",
            sender: input.bot.name,
            text: "",
            dispatchId,
          });
          yield* registeredExecutor(input);
          const { bots } = yield* list;
          const reply = bots
            .find((bot) => bot.id === input.bot.id)
            ?.messages.find((message) => message.id === input.replyMessageId)?.text;
          if (!reply?.trim()) return yield* new BotError({ message: "The Bot returned no reply." });
          return reply;
        }),
      });

      const sendMessage: BotServiceShape["sendMessage"] = Effect.fn("BotService.sendMessage")(
        function* (input) {
          const current = yield* SubscriptionRef.get(stateRef);
          const target = current.find((b) => b.id === input.botId);
          if (!target) {
            return yield* new BotError({ message: `Bot not found: ${input.botId}` });
          }
          const sender = input.sender ?? BOT_OWNER_SENDER;
          const mentionedBots = input.mentions?.length
            ? yield* resolveMentions(input.mentions)
            : [];
          const userMsgId = `msg_${yield* random.uuidV4()}`;
          yield* recordMessage({
            botId: target.id,
            messageId: userMsgId,
            role: "user",
            sender,
            text: input.text,
          });

          const context = makeBotContextPack({
            source: { kind: "bot", botId: target.id, messageId: userMsgId },
            title: target.name,
            messages: botConversationHistory(target, collaboration.list()).map((entry) => ({
              role: entry.role === "bot" ? "assistant" : entry.role,
              text: entry.fromDispatch ? `[${entry.sender}]: ${entry.text}` : entry.text,
            })),
          });

          if (mentionedBots.length > 0) {
            yield* collaboration.dispatch({
              context,
              request: input.text,
              botIds: mentionedBots,
              origin: "mention",
              sender,
              key: userMsgId,
            });
            const finalList = yield* SubscriptionRef.get(stateRef);
            const finalBot = finalList.find((b) => b.id === target.id) ?? target;
            return { bot: finalBot };
          }

          if (target.paused) {
            const updated = yield* recordMessage({
              botId: target.id,
              role: "bot",
              sender: target.name,
              text: "当前 Bot 处于暂停状态，请先恢复后再执行任务。",
            });
            return { bot: updated };
          }

          const replyMessageId = `msg_${yield* random.uuidV4()}`;
          if (!registeredExecutor) {
            const knowledgeHint =
              target.knowledgeFiles.length > 0
                ? `已关联知识文档（${target.knowledgeFiles.join("、")}）`
                : "当前未上传知识文档";
            const updated = yield* recordMessage({
              botId: target.id,
              messageId: replyMessageId,
              role: "bot",
              sender: target.name,
              text: `已收到指令：「${input.text}」。\n• ${knowledgeHint}`,
            });
            return { bot: updated };
          }

          yield* recordMessage({
            botId: target.id,
            messageId: replyMessageId,
            role: "bot",
            sender: target.name,
            text: "⏳ 正在结合知识库与模型进行推理...",
          });

          const refreshedList = yield* SubscriptionRef.get(stateRef);
          const refreshedTarget = refreshedList.find((b) => b.id === target.id) ?? target;
          yield* registeredExecutor({
            bot: refreshedTarget,
            userText: input.text,
            sender,
            replyMessageId,
            context,
          });

          const finalList = yield* SubscriptionRef.get(stateRef);
          const finalBot = finalList.find((b) => b.id === target.id) ?? refreshedTarget;
          return { bot: finalBot };
        },
      );

      const addKnowledge: BotServiceShape["addKnowledge"] = Effect.fn("BotService.addKnowledge")(
        function* (input) {
          const current = yield* SubscriptionRef.get(stateRef);
          const target = current.find((b) => b.id === input.botId);
          if (!target) {
            return yield* new BotError({ message: `Bot not found: ${input.botId}` });
          }
          const safeName = path.basename(input.fileName.trim());
          if (!safeName) {
            return yield* new BotError({ message: "Invalid knowledge file name." });
          }
          const filePath = path.join(target.workspaceDir, "knowledge", safeName);
          yield* fs
            .makeDirectory(path.join(target.workspaceDir, "knowledge"), { recursive: true })
            .pipe(Effect.mapError((cause) => new BotError({ message: String(cause) })));
          yield* fs
            .writeFileString(filePath, input.content)
            .pipe(Effect.mapError((cause) => new BotError({ message: String(cause) })));

          const nextFiles = target.knowledgeFiles.includes(safeName)
            ? target.knowledgeFiles
            : [...target.knowledgeFiles, safeName];
          const updated: BotRecord = {
            ...target,
            knowledgeFiles: nextFiles,
            updatedAt: yield* nowIso(),
          };
          yield* persistBot(updated).pipe(
            Effect.mapError((cause) => new BotError({ message: String(cause) })),
          );
          yield* updateAndBroadcast((prev) =>
            prev.map((item) => (item.id === updated.id ? updated : item)),
          );
          return { bot: updated };
        },
        stateLock.withPermit,
      );

      return {
        list,
        subscribeList,
        upsert,
        setPaused,
        remove,
        undoMemory,
        sendMessage,
        dispatch: collaboration.dispatch,
        resolveMentions,
        dispatchAction: collaboration.action,
        addKnowledge,
        recordMessage,
        registerTurnExecutor,
      } satisfies BotServiceShape;
    }),
  );
}
