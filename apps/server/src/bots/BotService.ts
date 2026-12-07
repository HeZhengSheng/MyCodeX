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
  BotApprovalId,
  type BotApprovalRequest,
  type BotChatMessage,
  type BotDecideApprovalInput,
  type BotDeleteInput,
  type BotDeleteResult,
  BotError,
  BotId,
  type BotListResult,
  type BotMemoryEntry,
  BotMemoryId,
  type BotMutationResult,
  BotRecord,
  type BotSendMessageInput,
  type BotSetPausedInput,
  type BotUndoMemoryInput,
  type BotUpsertInput,
  type IsoDateTime,
} from "@t3tools/contracts";

import { ServerConfig } from "../config.ts";

const DEFAULT_AVATAR_COLOR = "#0f766e";
const COLD_START_NEVER_SECTION =
  "## Never (Default Guardrail)\n- 未经主人明确授权或审批，禁止修改外部系统配置、变更角色权限或对外群发正式通知。";

export interface BotRequestApprovalInput {
  readonly botId: BotId;
  readonly title: string;
  readonly summary: string;
  readonly toolName: string;
  readonly argumentsPreview: string;
  readonly requestedBy: string;
}

export interface BotTurnExecutionInput {
  readonly bot: BotRecord;
  readonly userText: string;
  readonly sender: string;
  readonly replyMessageId: string;
}

export type BotTurnExecutor = (input: BotTurnExecutionInput) => Effect.Effect<void, BotError>;

export type BotApprovalWaiter = (decision: "approved" | "rejected") => Effect.Effect<void>;

export interface BotServiceShape {
  readonly list: Effect.Effect<BotListResult, BotError>;
  readonly subscribeList: () => Stream.Stream<BotListResult, BotError>;
  readonly upsert: (input: BotUpsertInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly setPaused: (input: BotSetPausedInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly remove: (input: BotDeleteInput) => Effect.Effect<BotDeleteResult, BotError>;
  readonly requestApproval: (
    input: BotRequestApprovalInput,
  ) => Effect.Effect<BotApprovalRequest, BotError>;
  readonly decideApproval: (
    input: BotDecideApprovalInput,
  ) => Effect.Effect<BotMutationResult, BotError>;
  readonly undoMemory: (input: BotUndoMemoryInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly sendMessage: (input: BotSendMessageInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly addKnowledge: (
    input: BotAddKnowledgeInput,
  ) => Effect.Effect<BotMutationResult, BotError>;
  readonly recordMessage: (input: {
    readonly botId: BotId;
    readonly messageId?: string;
    readonly role: "user" | "bot";
    readonly sender: string;
    readonly text: string;
  }) => Effect.Effect<BotRecord, BotError>;
  readonly registerTurnExecutor: (executor: BotTurnExecutor) => Effect.Effect<void>;
  readonly registerApprovalWaiter: (
    approvalId: BotApprovalId,
    handler: BotApprovalWaiter,
  ) => Effect.Effect<void>;
}

export class BotService extends Context.Service<BotService, BotServiceShape>()(
  "t3/bots/BotService",
) {
  static readonly layer = Layer.effect(
    BotService,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const random = yield* SecureRandom.SecureRandom;
      const botsRootDir = path.join(config.baseDir, "bots");

      yield* fs
        .makeDirectory(botsRootDir, { recursive: true })
        .pipe(Effect.mapError((cause) => new BotError({ message: String(cause) })));

      const decodeBotRecord = Schema.decodeUnknownEffect(Schema.fromJsonString(BotRecord));
      const encodeBotRecord = Schema.encodeEffect(Schema.fromJsonString(BotRecord));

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
            bots.push(decoded.value);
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
      const approvalWaiters = new Map<BotApprovalId, BotApprovalWaiter>();

      const persistBot = Effect.fn("BotService.persistBot")(function* (bot: BotRecord) {
        const dir = bot.workspaceDir;
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.makeDirectory(path.join(dir, "knowledge"), { recursive: true });
        yield* fs.makeDirectory(path.join(dir, "artifacts"), { recursive: true });

        const soulBody = bot.soul.includes("## Never")
          ? bot.soul
          : `${bot.soul.trim()}\n\n${COLD_START_NEVER_SECTION}\n`;
        yield* fs.writeFileString(path.join(dir, "SOUL.md"), soulBody);

        const memoryLines = bot.memories.map(
          (entry) => `- ${entry.createdAt.slice(0, 10)} ${entry.text} · from: ${entry.source}`,
        );
        yield* fs.writeFileString(
          path.join(dir, "MEMORY.md"),
          memoryLines.length > 0 ? `${memoryLines.join("\n")}\n` : "",
        );

        const json = yield* encodeBotRecord(bot);
        yield* fs.writeFileString(path.join(dir, "bot.json"), json);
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
        Effect.map((bots) => ({ bots })),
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
              text: "Bot 已按冷启动规则创建，默认只读且定时任务关闭",
              source: "系统冷启动写入",
              createdAt: now,
              undoable: false,
            };

        const bot: BotRecord = {
          id,
          name: input.name,
          avatarColor: input.avatarColor ?? existing?.avatarColor ?? DEFAULT_AVATAR_COLOR,
          soul: input.soul,
          primaryModel: input.primaryModel,
          ...(input.fallbackModel !== undefined ? { fallbackModel: input.fallbackModel } : {}),
          permissionMode: input.permissionMode,
          paused: existing?.paused ?? false,
          workspaceDir,
          mcpPolicies: input.mcpPolicies,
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
          approvals: existing?.approvals ?? [],
          messages: existing?.messages ?? [
            {
              id: `msg_${yield* random.uuidV4()}`,
              role: "bot",
              sender: input.name,
              text: `你好！我是 ${input.name}。已写入只读安全护栏（## Never），默认不修改外部系统。`,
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
      });

      const setPaused: BotServiceShape["setPaused"] = Effect.fn("BotService.setPaused")(
        function* (input) {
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
        },
      );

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

      const decideApproval: BotServiceShape["decideApproval"] = Effect.fn(
        "BotService.decideApproval",
      )(function* (input) {
        const current = yield* SubscriptionRef.get(stateRef);
        const target = current.find((b) => b.id === input.botId);
        if (!target) {
          return yield* new BotError({ message: `Bot not found: ${input.botId}` });
        }
        const approval = target.approvals.find((a) => a.id === input.approvalId);
        if (!approval) {
          return yield* new BotError({
            message: `Approval request not found: ${input.approvalId}`,
          });
        }
        if (approval.status !== "pending") {
          return yield* new BotError({
            message: `Approval request already resolved as ${approval.status}`,
          });
        }
        const now = yield* nowIso();
        const nextApprovals: BotApprovalRequest[] = target.approvals.map((a) =>
          a.id === input.approvalId ? { ...a, status: input.decision, resolvedAt: now } : a,
        );
        const updated: BotRecord = {
          ...target,
          approvals: nextApprovals,
          updatedAt: now,
        };
        yield* persistBot(updated).pipe(
          Effect.mapError((cause) => new BotError({ message: String(cause) })),
        );
        yield* updateAndBroadcast((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item)),
        );
        const waiter = approvalWaiters.get(input.approvalId);
        if (waiter) {
          approvalWaiters.delete(input.approvalId);
          yield* waiter(input.decision).pipe(Effect.ignore);
        }
        return { bot: updated };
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
      );

      const requestApproval: BotServiceShape["requestApproval"] = Effect.fn(
        "BotService.requestApproval",
      )(function* (input) {
        const current = yield* SubscriptionRef.get(stateRef);
        const target = current.find((b) => b.id === input.botId);
        if (!target) {
          return yield* new BotError({ message: `Bot not found: ${input.botId}` });
        }
        const now = yield* nowIso();
        const approval: BotApprovalRequest = {
          id: BotApprovalId.make(`apr_${yield* random.uuidV4()}`),
          botId: target.id,
          title: input.title,
          summary: input.summary,
          toolName: input.toolName,
          argumentsPreview: input.argumentsPreview,
          status: "pending",
          requestedBy: input.requestedBy,
          createdAt: now,
        };
        const updated: BotRecord = {
          ...target,
          approvals: [...target.approvals, approval],
          updatedAt: now,
        };
        yield* persistBot(updated).pipe(
          Effect.mapError((cause) => new BotError({ message: String(cause) })),
        );
        yield* updateAndBroadcast((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item)),
        );
        return approval;
      });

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
              const entry: BotChatMessage = {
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

      const registerApprovalWaiter: BotServiceShape["registerApprovalWaiter"] = (
        approvalId,
        handler,
      ) =>
        Effect.sync(() => {
          approvalWaiters.set(approvalId, handler);
        });

      const sendMessage: BotServiceShape["sendMessage"] = Effect.fn("BotService.sendMessage")(
        function* (input) {
          const current = yield* SubscriptionRef.get(stateRef);
          const target = current.find((b) => b.id === input.botId);
          if (!target) {
            return yield* new BotError({ message: `Bot not found: ${input.botId}` });
          }
          const sender = input.sender ?? "我 (主人)";
          const userMsgId = `msg_${yield* random.uuidV4()}`;
          yield* recordMessage({
            botId: target.id,
            messageId: userMsgId,
            role: "user",
            sender,
            text: input.text,
          });

          const isOwner = sender === "我 (主人)";
          if (target.paused) {
            const updated = yield* recordMessage({
              botId: target.id,
              role: "bot",
              sender: target.name,
              text: "当前 Bot 处于暂停状态，请先恢复后再执行任务。",
            });
            return { bot: updated };
          }

          if (target.permissionMode === "owner_only" && !isOwner) {
            const updated = yield* recordMessage({
              botId: target.id,
              role: "bot",
              sender: target.name,
              text: `当前 Bot 权限为「仅主人可用」，暂不响应 ${sender} 的指令。`,
            });
            return { bot: updated };
          }

          const replyMessageId = `msg_${yield* random.uuidV4()}`;
          if (!registeredExecutor) {
            const knowledgeHint =
              target.knowledgeFiles.length > 0
                ? `已关联知识文档（${target.knowledgeFiles.join("、")}）`
                : "当前未上传知识文档";
            const mcpHint =
              target.mcpPolicies.length > 0
                ? `已挂载工具：${target.mcpPolicies.map((m) => m.serverName).join("、")}`
                : "纯知识库模式（无外部数据库 MCP）";
            const updated = yield* recordMessage({
              botId: target.id,
              messageId: replyMessageId,
              role: "bot",
              sender: target.name,
              text: `已收到指令：「${input.text}」。\n• 权限档位：${target.permissionMode}\n• ${mcpHint}\n• ${knowledgeHint}`,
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
      );

      return {
        list,
        subscribeList,
        upsert,
        setPaused,
        remove,
        requestApproval,
        decideApproval,
        undoMemory,
        sendMessage,
        addKnowledge,
        recordMessage,
        registerTurnExecutor,
        registerApprovalWaiter,
      } satisfies BotServiceShape;
    }),
  );
}
