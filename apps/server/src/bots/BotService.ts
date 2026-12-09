import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import {
  type BotAddKnowledgeInput,
  type BotChatMessage,
  type BotContextPack,
  type BotCreateSessionInput,
  type BotDeleteInput,
  type BotDeleteResult,
  type BotDeleteSessionInput,
  type BotDispatchActionInput,
  type BotDispatchRequest,
  BotError,
  BotId,
  type BotListResult,
  type BotMentionReference,
  type BotMemoryEntry,
  BotMemoryId,
  type BotMutationResult,
  BotRecord,
  type BotRenameSessionInput,
  type BotSendMessageInput,
  type BotSession,
  BotSessionId,
  type BotSessionMutationResult,
  type BotSessionProviderState,
  type BotSetConversationArchivedInput,
  type BotSetPausedInput,
  type BotUndoMemoryInput,
  type BotUpsertInput,
  type ChatAttachment,
  type IsoDateTime,
} from "@t3tools/contracts";

import {
  parseThreadSegmentFromAttachmentId,
  resolveAttachmentPath,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import { ServerConfig } from "../config.ts";
import {
  claimPendingAttachments,
  releaseClaimedAttachments,
} from "../orchestration-v2/AttachmentClaims.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import {
  makeBotContextPack,
  makeBotDispatch,
  type BotDispatchExecution,
  type DispatchBotsInput,
} from "./BotDispatch.ts";

export const BOT_OWNER_SENDER = "我 (主人)";
const DEFAULT_BOT_SESSION_TITLE = "新对话";
const LEGACY_BOT_SESSION_TITLE = "默认对话";

const DEFAULT_AVATAR_COLOR = "#0f766e";
const MAX_DERIVED_TITLE_CHARS = 28;

export interface BotTurnExecutionInput {
  readonly bot: BotRecord;
  readonly sessionId?: BotSessionId;
  readonly session?: BotSession;
  readonly userText: string;
  readonly sender: string;
  readonly replyMessageId: string;
  readonly attachments?: ReadonlyArray<ChatAttachment>;
  readonly dispatch?: BotDispatchExecution;
  readonly context?: BotContextPack;
  readonly onDispatchProgress?: (text: string) => Effect.Effect<void>;
}

function formatAttachmentNamesSummary(
  attachments: ReadonlyArray<ChatAttachment> | undefined,
): string {
  if (!attachments?.length) return "";
  const names = attachments
    .slice(0, 12)
    .map((attachment) => attachment.name)
    .join("、");
  return attachments.length > 12 ? `${names} 等 ${attachments.length} 个附件` : names;
}

function formatMessageTextWithAttachments(
  text: string,
  attachments: ReadonlyArray<ChatAttachment> | undefined,
): string {
  const trimmed = text.trim();
  const summary = formatAttachmentNamesSummary(attachments);
  if (!summary) return text;
  const tag = `[附件：${summary}]`;
  return trimmed ? `${trimmed}\n${tag}` : tag;
}

function deriveBotSessionTitle(text: string, attachments?: ReadonlyArray<ChatAttachment>): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned) {
    return cleaned.length > MAX_DERIVED_TITLE_CHARS
      ? `${cleaned.slice(0, MAX_DERIVED_TITLE_CHARS)}…`
      : cleaned;
  }
  const firstAttachment = attachments?.[0];
  if (!firstAttachment) return DEFAULT_BOT_SESSION_TITLE;
  const label =
    attachments.length > 1
      ? `${firstAttachment.name} 等 ${attachments.length} 个附件`
      : firstAttachment.name;
  return label.length > MAX_DERIVED_TITLE_CHARS
    ? `${label.slice(0, MAX_DERIVED_TITLE_CHARS)}…`
    : label;
}

export function getBotSessions(bot: BotRecord): ReadonlyArray<BotSession> {
  if (bot.sessions && bot.sessions.length > 0) {
    return bot.sessions;
  }
  const directMessages = bot.messages.filter((message) => message.dispatchId === undefined);
  const firstUser = directMessages.find((message) => message.role === "user");
  return [
    {
      id: BotSessionId.make(`sess_default_${bot.id}`),
      title: firstUser
        ? deriveBotSessionTitle(firstUser.text, firstUser.attachments)
        : LEGACY_BOT_SESSION_TITLE,
      messages: directMessages,
      createdAt: bot.createdAt,
      updatedAt: directMessages.at(-1)?.createdAt ?? bot.updatedAt,
    },
  ];
}

export function botSessionConversationHistory(
  bot: BotRecord,
  session: BotSession,
  dispatches: ReadonlyArray<BotDispatchRequest>,
): Array<{
  readonly id?: string;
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
      (card.source.sessionId === undefined || card.source.sessionId === session.id) &&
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
    readonly id?: string;
    readonly role: "user" | "bot" | "system";
    readonly sender: string;
    readonly text: string;
    readonly fromDispatch?: boolean;
  }> = [];
  for (const message of session.messages) {
    if (message.dispatchId !== undefined || message.text.startsWith("⏳ ")) continue;
    result.push({
      id: message.id,
      role: message.role,
      sender: message.role === "user" ? message.sender : bot.name,
      text: formatMessageTextWithAttachments(message.text, message.attachments),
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

export type BotTurnExecutor = (
  input: BotTurnExecutionInput,
) => Effect.Effect<string | void, BotError>;

export interface BotServiceShape {
  readonly list: Effect.Effect<BotListResult, BotError>;
  readonly subscribeList: () => Stream.Stream<BotListResult, BotError>;
  readonly upsert: (input: BotUpsertInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly setPaused: (input: BotSetPausedInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly remove: (input: BotDeleteInput) => Effect.Effect<BotDeleteResult, BotError>;
  readonly undoMemory: (input: BotUndoMemoryInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly sendMessage: (input: BotSendMessageInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly createSession: (
    input: BotCreateSessionInput,
  ) => Effect.Effect<BotSessionMutationResult, BotError>;
  readonly renameSession: (
    input: BotRenameSessionInput,
  ) => Effect.Effect<BotMutationResult, BotError>;
  readonly deleteSession: (
    input: BotDeleteSessionInput,
  ) => Effect.Effect<BotMutationResult, BotError>;
  readonly setConversationArchived: (
    input: BotSetConversationArchivedInput,
  ) => Effect.Effect<void, BotError>;
  readonly updateSessionState: (input: {
    readonly botId: BotId;
    readonly sessionId: BotSessionId;
    readonly providerState?: BotSessionProviderState | null;
    readonly compactedSummary?: string | null;
    readonly compactedUpToMessageId?: string | null;
  }) => Effect.Effect<BotRecord, BotError>;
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
    readonly sessionId?: BotSessionId;
    readonly messageId?: string;
    readonly role: "user" | "bot";
    readonly sender: string;
    readonly text: string;
    readonly attachments?: ReadonlyArray<ChatAttachment>;
    readonly dispatchId?: string;
  }) => Effect.Effect<BotRecord, BotError>;
  readonly registerTurnExecutor: (executor: BotTurnExecutor) => Effect.Effect<void>;
}

function sortSessionsByRecent(sessions: ReadonlyArray<BotSession>): BotSession[] {
  return [...sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function withSyncedSessions(
  bot: BotRecord,
  sessions: ReadonlyArray<BotSession>,
  updatedAt: IsoDateTime,
): BotRecord {
  const ordered = sortSessionsByRecent(sessions);
  const primaryMessages = ordered[0]?.messages ?? [];
  return {
    ...bot,
    sessions: ordered,
    messages: primaryMessages,
    updatedAt,
  };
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
      const documentTextOption = yield* Effect.serviceOption(DocumentText.DocumentText);
      const botsRootDir = path.join(config.baseDir, "bots");

      const botSessionAttachmentThreadId = (sessionId: BotSessionId) => `bot-${sessionId}`;

      const removeSessionAttachments = Effect.fn("BotService.removeSessionAttachments")(function* (
        session: BotSession,
      ) {
        const expectedSegment = toSafeThreadAttachmentSegment(
          botSessionAttachmentThreadId(session.id),
        );
        if (!expectedSegment) return;
        const paths = new Set<string>();
        for (const message of session.messages) {
          for (const attachment of message.attachments ?? []) {
            if (parseThreadSegmentFromAttachmentId(attachment.id) !== expectedSegment) continue;
            const resolved = resolveAttachmentPath({
              attachmentsDir: config.attachmentsDir,
              attachment,
            });
            if (resolved) paths.add(resolved);
          }
        }
        if (paths.size === 0) return;
        yield* releaseClaimedAttachments([...paths]).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
        );
      });

      yield* fs
        .makeDirectory(botsRootDir, { recursive: true })
        .pipe(Effect.mapError((cause) => new BotError({ message: String(cause) })));

      const decodeBotRecord = Schema.decodeUnknownEffect(Schema.fromJsonString(BotRecord));
      const encodeBotRecord = Schema.encodeEffect(Schema.fromJsonString(BotRecord));
      const newMentionToken = random.uuidV4().pipe(Effect.map((uuid) => `bmn_${uuid}`));
      const newSessionId = random
        .uuidV4()
        .pipe(Effect.map((uuid) => BotSessionId.make(`sess_${uuid}`)));

      const writeBotJson = Effect.fn("BotService.writeBotJson")(
        function* (file: string, bot: BotRecord) {
          const json = yield* encodeBotRecord(bot);
          yield* fs.writeFileString(`${file}.tmp`, json);
          yield* fs.rename(`${file}.tmp`, file);
        },
        Effect.mapError((cause) => new BotError({ message: String(cause) })),
      );

      const normalizeLoadedBot = Effect.fn("BotService.normalizeLoadedBot")(function* (
        rawBot: BotRecord,
      ) {
        let changed = false;
        let mentionToken = rawBot.mentionToken;
        if (!mentionToken) {
          mentionToken = yield* newMentionToken;
          changed = true;
        }

        let sessions: BotSession[];
        if (!rawBot.sessions || rawBot.sessions.length === 0) {
          const directMessages = rawBot.messages.filter(
            (message) => message.dispatchId === undefined,
          );
          const firstUser = directMessages.find((message) => message.role === "user");
          const sessionId = yield* newSessionId;
          sessions = [
            {
              id: sessionId,
              title: firstUser
                ? deriveBotSessionTitle(firstUser.text, firstUser.attachments)
                : LEGACY_BOT_SESSION_TITLE,
              messages: directMessages,
              createdAt: rawBot.createdAt,
              updatedAt: directMessages.at(-1)?.createdAt ?? rawBot.updatedAt,
            },
          ];
          changed = true;
        } else {
          sessions = rawBot.sessions.map((session) => {
            const cleaned = session.messages.filter((message) => message.dispatchId === undefined);
            if (cleaned.length !== session.messages.length) {
              changed = true;
              return { ...session, messages: cleaned };
            }
            return session;
          });
        }

        const ordered = sortSessionsByRecent(sessions);
        const primaryMessages = ordered[0]?.messages ?? [];
        if (rawBot.messages.some((message) => message.dispatchId !== undefined)) {
          changed = true;
        }

        const normalized: BotRecord = {
          ...rawBot,
          mentionToken,
          sessions: ordered,
          messages: primaryMessages,
        };
        return { bot: normalized, changed };
      });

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
            const { bot, changed } = yield* normalizeLoadedBot(decoded.value);
            if (changed) yield* writeBotJson(jsonPath, bot);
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
      const sessionLocks = new Map<string, Semaphore.Semaphore>();
      let registeredExecutor: BotTurnExecutor | null = null;

      const getSessionLock = (botId: BotId, sessionId: BotSessionId) => {
        const key = `${botId}:${sessionId}`;
        let lock = sessionLocks.get(key);
        if (!lock) {
          lock = Semaphore.makeUnsafe(1);
          sessionLocks.set(key, lock);
        }
        return lock;
      };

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

        const initialSessions: ReadonlyArray<BotSession> = existing
          ? getBotSessions(existing)
          : [
              {
                id: yield* newSessionId,
                title: DEFAULT_BOT_SESSION_TITLE,
                messages: [
                  {
                    id: `msg_${yield* random.uuidV4()}`,
                    role: "bot",
                    sender: input.name,
                    text: `你好！我是 ${input.name}。`,
                    createdAt: now,
                  },
                ],
                createdAt: now,
                updatedAt: now,
              },
            ];

        const avatar = input.avatar ?? existing?.avatar;
        const orderedSessions = sortSessionsByRecent(initialSessions);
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
          messages: orderedSessions[0]?.messages ?? [],
          sessions: orderedSessions,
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
            for (const session of getBotSessions(target)) {
              yield* removeSessionAttachments(session);
            }
            yield* fs
              .remove(target.workspaceDir, { recursive: true })
              .pipe(Effect.mapError((cause) => new BotError({ message: String(cause) })));
            for (const key of sessionLocks.keys()) {
              if (key.startsWith(`${input.id}:`)) sessionLocks.delete(key);
            }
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

      const createSession: BotServiceShape["createSession"] = Effect.fn("BotService.createSession")(
        function* (input) {
          const current = yield* SubscriptionRef.get(stateRef);
          const target = current.find((b) => b.id === input.botId);
          if (!target) {
            return yield* new BotError({ message: `Bot not found: ${input.botId}` });
          }
          const now = yield* nowIso();
          const sessionId = yield* newSessionId;
          const nextSession: BotSession = {
            id: sessionId,
            title: input.title ?? DEFAULT_BOT_SESSION_TITLE,
            messages: [],
            createdAt: now,
            updatedAt: now,
          };
          const updated = withSyncedSessions(target, [nextSession, ...getBotSessions(target)], now);
          yield* persistBot(updated).pipe(
            Effect.mapError((cause) => new BotError({ message: String(cause) })),
          );
          yield* updateAndBroadcast((prev) =>
            prev.map((item) => (item.id === updated.id ? updated : item)),
          );
          return { bot: updated, sessionId };
        },
        stateLock.withPermit,
      );

      const renameSession: BotServiceShape["renameSession"] = Effect.fn("BotService.renameSession")(
        function* (input) {
          const current = yield* SubscriptionRef.get(stateRef);
          const target = current.find((b) => b.id === input.botId);
          if (!target) {
            return yield* new BotError({ message: `Bot not found: ${input.botId}` });
          }
          const sessions = getBotSessions(target);
          if (!sessions.some((session) => session.id === input.sessionId)) {
            return yield* new BotError({ message: `Bot session not found: ${input.sessionId}` });
          }
          const now = yield* nowIso();
          const nextSessions = sessions.map((session) =>
            session.id === input.sessionId ? { ...session, title: input.title } : session,
          );
          const updated = withSyncedSessions(target, nextSessions, now);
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

      const deleteSession: BotServiceShape["deleteSession"] = Effect.fn("BotService.deleteSession")(
        function* (input) {
          const current = yield* SubscriptionRef.get(stateRef);
          const target = current.find((b) => b.id === input.botId);
          if (!target) {
            return yield* new BotError({ message: `Bot not found: ${input.botId}` });
          }
          const sessions = getBotSessions(target);
          const deletedSession = sessions.find((session) => session.id === input.sessionId);
          if (!deletedSession) {
            return yield* new BotError({ message: `Bot session not found: ${input.sessionId}` });
          }
          const now = yield* nowIso();
          const remaining = sessions.filter((session) => session.id !== input.sessionId);
          sessionLocks.delete(`${input.botId}:${input.sessionId}`);
          const nextSessions: BotSession[] =
            remaining.length > 0
              ? [...remaining]
              : [
                  {
                    id: yield* newSessionId,
                    title: DEFAULT_BOT_SESSION_TITLE,
                    messages: [],
                    createdAt: now,
                    updatedAt: now,
                  },
                ];
          const updated = withSyncedSessions(target, nextSessions, now);
          yield* persistBot(updated).pipe(
            Effect.mapError((cause) => new BotError({ message: String(cause) })),
          );
          yield* removeSessionAttachments(deletedSession);
          yield* updateAndBroadcast((prev) =>
            prev.map((item) => (item.id === updated.id ? updated : item)),
          );
          return { bot: updated };
        },
        stateLock.withPermit,
      );

      const updateSessionState: BotServiceShape["updateSessionState"] = Effect.fn(
        "BotService.updateSessionState",
      )(function* (input) {
        const current = yield* SubscriptionRef.get(stateRef);
        const target = current.find((b) => b.id === input.botId);
        if (!target) {
          return yield* new BotError({ message: `Bot not found: ${input.botId}` });
        }
        const sessions = getBotSessions(target);
        if (!sessions.some((session) => session.id === input.sessionId)) {
          return yield* new BotError({ message: `Bot session not found: ${input.sessionId}` });
        }
        const now = yield* nowIso();
        const nextSessions = sessions.map((session): BotSession => {
          if (session.id !== input.sessionId) return session;
          const nextProviderState =
            input.providerState === null
              ? undefined
              : input.providerState !== undefined
                ? input.providerState
                : session.providerState;
          const nextCompactedSummary =
            input.compactedSummary === null
              ? undefined
              : input.compactedSummary !== undefined
                ? input.compactedSummary
                : session.compactedSummary;
          const nextCompactedUpToMessageId =
            input.compactedUpToMessageId === null
              ? undefined
              : input.compactedUpToMessageId !== undefined
                ? input.compactedUpToMessageId
                : session.compactedUpToMessageId;

          return {
            id: session.id,
            title: session.title,
            messages: session.messages,
            ...(nextCompactedSummary === undefined
              ? {}
              : { compactedSummary: nextCompactedSummary }),
            ...(nextCompactedUpToMessageId === undefined
              ? {}
              : { compactedUpToMessageId: nextCompactedUpToMessageId }),
            ...(nextProviderState === undefined ? {} : { providerState: nextProviderState }),
            createdAt: session.createdAt,
            updatedAt: session.updatedAt,
          };
        });
        const updated = withSyncedSessions(target, nextSessions, now);
        yield* persistBot(updated).pipe(
          Effect.mapError((cause) => new BotError({ message: String(cause) })),
        );
        yield* updateAndBroadcast((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item)),
        );
        return updated;
      }, stateLock.withPermit);

      const recordMessage: BotServiceShape["recordMessage"] = Effect.fn("BotService.recordMessage")(
        function* (input) {
          return yield* stateLock.withPermit(
            Effect.gen(function* () {
              const current = yield* SubscriptionRef.get(stateRef);
              const target = current.find((b) => b.id === input.botId);
              if (!target) {
                return yield* new BotError({ message: `Bot not found: ${input.botId}` });
              }
              const sessions = getBotSessions(target);
              const targetSession =
                (input.sessionId
                  ? sessions.find((candidate) => candidate.id === input.sessionId)
                  : undefined) ?? sessions[0];
              if (!targetSession) {
                return yield* new BotError({
                  message: `Bot session not found: ${input.sessionId ?? "default"}`,
                });
              }

              const now = yield* nowIso();
              const messageId = input.messageId ?? `msg_${yield* random.uuidV4()}`;
              const existingIdx = targetSession.messages.findIndex((m) => m.id === messageId);
              const dispatchId =
                input.dispatchId ?? targetSession.messages[existingIdx]?.dispatchId;
              const attachments =
                input.attachments !== undefined
                  ? input.attachments
                  : targetSession.messages[existingIdx]?.attachments;
              const entry: BotChatMessage = {
                ...(dispatchId === undefined ? {} : { dispatchId }),
                id: messageId,
                role: input.role,
                sender: input.sender,
                text: input.text,
                ...(attachments && attachments.length > 0 ? { attachments } : {}),
                createdAt: existingIdx >= 0 ? targetSession.messages[existingIdx]!.createdAt : now,
              };
              const nextMessages =
                existingIdx >= 0
                  ? targetSession.messages.map((m, idx) => (idx === existingIdx ? entry : m))
                  : [...targetSession.messages, entry];

              const hadUserMessage = targetSession.messages.some((m) => m.role === "user");
              const shouldAutoTitle =
                input.role === "user" &&
                !hadUserMessage &&
                (targetSession.title === DEFAULT_BOT_SESSION_TITLE ||
                  targetSession.title === LEGACY_BOT_SESSION_TITLE);
              const nextTitle = shouldAutoTitle
                ? deriveBotSessionTitle(input.text, attachments)
                : targetSession.title;

              const nextSession: BotSession = {
                ...targetSession,
                title: nextTitle,
                messages: nextMessages,
                updatedAt: now,
              };
              const nextSessions = sessions.map((session) =>
                session.id === targetSession.id ? nextSession : session,
              );
              const updated = withSyncedSessions(target, nextSessions, now);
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
          let streamedReply = "";
          const onDispatchProgress = Effect.fn("BotService.onDispatchProgress")(function* (
            text: string,
          ) {
            streamedReply = text;
            if (input.onDispatchProgress) {
              yield* input.onDispatchProgress(text);
            }
          });
          const returned = yield* registeredExecutor({
            ...input,
            onDispatchProgress,
          });
          const reply = typeof returned === "string" && returned.trim() ? returned : streamedReply;
          if (!reply.trim()) {
            return yield* new BotError({ message: "The Bot returned no reply." });
          }
          return reply;
        }),
      });

      const sendMessage: BotServiceShape["sendMessage"] = Effect.fn("BotService.sendMessage")(
        function* (input) {
          const initial = yield* SubscriptionRef.get(stateRef);
          const initialTarget = initial.find((b) => b.id === input.botId);
          if (!initialTarget) {
            return yield* new BotError({ message: `Bot not found: ${input.botId}` });
          }
          const initialSessions = getBotSessions(initialTarget);
          const targetSession = input.sessionId
            ? initialSessions.find((session) => session.id === input.sessionId)
            : initialSessions.find((session) => !session.archivedAt);
          if (!targetSession) {
            return yield* new BotError({
              message: `Bot session not found: ${input.sessionId ?? "default"}`,
            });
          }
          const sessionId = targetSession.id;
          const sessionLock = getSessionLock(initialTarget.id, sessionId);

          return yield* sessionLock.withPermit(
            Effect.gen(function* () {
              const current = yield* SubscriptionRef.get(stateRef);
              const target = current.find((b) => b.id === input.botId);
              if (!target) {
                return yield* new BotError({ message: `Bot not found: ${input.botId}` });
              }
              const activeSession = getBotSessions(target).find(
                (session) => session.id === sessionId,
              );
              if (!activeSession) {
                return yield* new BotError({ message: `Bot session not found: ${sessionId}` });
              }
              if (activeSession.archivedAt) {
                return yield* new BotError({
                  message: "Restore this conversation before sending a message.",
                });
              }
              const trimmedText = input.text.trim();
              const incomingAttachments = input.attachments ?? [];
              if (!trimmedText && incomingAttachments.length === 0) {
                return yield* new BotError({
                  message: "Message text or attachments are required.",
                });
              }
              const sender = input.sender ?? BOT_OWNER_SENDER;
              const mentionedBots = input.mentions?.length
                ? yield* resolveMentions(input.mentions)
                : [];
              const claimed = yield* claimPendingAttachments({
                threadId: botSessionAttachmentThreadId(sessionId),
                attachments: incomingAttachments,
              }).pipe(
                Effect.provideService(ServerConfig, config),
                Effect.provideService(FileSystem.FileSystem, fs),
                (effect) =>
                  Option.isSome(documentTextOption)
                    ? Effect.provideService(
                        effect,
                        DocumentText.DocumentText,
                        documentTextOption.value,
                      )
                    : effect,
                Effect.mapError((cause) => new BotError({ message: cause.message })),
              );
              const attachments = claimed.attachments;
              const userMsgId = `msg_${yield* random.uuidV4()}`;
              yield* recordMessage({
                botId: target.id,
                sessionId,
                messageId: userMsgId,
                role: "user",
                sender,
                text: trimmedText,
                ...(attachments.length > 0 ? { attachments } : {}),
              }).pipe(
                Effect.onError(() =>
                  releaseClaimedAttachments(claimed.claimedPaths).pipe(
                    Effect.provideService(FileSystem.FileSystem, fs),
                  ),
                ),
              );

              const sessionHistory = botSessionConversationHistory(
                target,
                activeSession,
                collaboration.list(),
              );
              const contextMessages = [
                ...(activeSession.compactedSummary?.trim()
                  ? [
                      {
                        role: "system",
                        text: `Earlier conversation summary:\n${activeSession.compactedSummary.trim()}`,
                      },
                    ]
                  : []),
                ...sessionHistory.map((entry) => ({
                  role: entry.role === "bot" ? "assistant" : entry.role,
                  text: entry.fromDispatch ? `[${entry.sender}]: ${entry.text}` : entry.text,
                })),
              ];
              const context = makeBotContextPack({
                source: { kind: "bot", botId: target.id, sessionId, messageId: userMsgId },
                title: `${target.name} · ${activeSession.title}`,
                sourceTitle:
                  activeSession.title === DEFAULT_BOT_SESSION_TITLE ||
                  activeSession.title === LEGACY_BOT_SESSION_TITLE
                    ? deriveBotSessionTitle(trimmedText, attachments)
                    : activeSession.title,
                sourceName: target.name,
                messages: contextMessages,
              });
              const effectiveRequestText =
                trimmedText ||
                `请查看并处理随附附件（${formatAttachmentNamesSummary(attachments)}）`;

              if (mentionedBots.length > 0) {
                yield* collaboration.dispatch({
                  context,
                  request: effectiveRequestText,
                  botIds: mentionedBots,
                  origin: "mention",
                  ...(attachments.length > 0 ? { attachments } : {}),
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
                  sessionId,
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
                  sessionId,
                  messageId: replyMessageId,
                  role: "bot",
                  sender: target.name,
                  text: `已收到指令：「${effectiveRequestText}」。\n• ${knowledgeHint}`,
                });
                return { bot: updated };
              }

              yield* recordMessage({
                botId: target.id,
                sessionId,
                messageId: replyMessageId,
                role: "bot",
                sender: target.name,
                text: "⏳ 正在结合知识库与模型进行推理...",
              });

              const refreshedList = yield* SubscriptionRef.get(stateRef);
              const refreshedTarget = refreshedList.find((b) => b.id === target.id) ?? target;
              const refreshedSession = getBotSessions(refreshedTarget).find(
                (session) => session.id === sessionId,
              );
              yield* registeredExecutor({
                bot: refreshedTarget,
                sessionId,
                ...(refreshedSession ? { session: refreshedSession } : {}),
                userText: effectiveRequestText,
                sender,
                replyMessageId,
                ...(attachments.length > 0 ? { attachments } : {}),
                context,
              });

              const finalList = yield* SubscriptionRef.get(stateRef);
              const finalBot = finalList.find((b) => b.id === target.id) ?? refreshedTarget;
              return { bot: finalBot };
            }),
          );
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

      const setConversationArchived: BotServiceShape["setConversationArchived"] = Effect.fn(
        "BotService.setConversationArchived",
      )(function* ({ botId, conversation, archived }) {
        if (conversation.kind === "collaboration") {
          return yield* collaboration.setArchived(botId, conversation.dispatchId, archived);
        }
        const { sessionId } = conversation;
        const result = yield* getSessionLock(botId, sessionId).withPermitsIfAvailable(1)(
          stateLock.withPermit(
            Effect.gen(function* () {
              const current = yield* SubscriptionRef.get(stateRef);
              const target = current.find((bot) => bot.id === botId);
              const sessions = target ? getBotSessions(target) : [];
              const session = sessions.find((entry) => entry.id === sessionId);
              if (!target || !session) {
                return yield* new BotError({ message: "Bot session not found." });
              }
              if (Boolean(session.archivedAt) === archived) return;
              const now = yield* nowIso();
              const { archivedAt: _archivedAt, ...active } = session;
              const updated = withSyncedSessions(
                target,
                sessions.map((entry) =>
                  entry.id === sessionId
                    ? archived
                      ? { ...active, archivedAt: now }
                      : active
                    : entry,
                ),
                now,
              );
              yield* persistBot(updated).pipe(
                Effect.mapError((cause) => new BotError({ message: String(cause) })),
              );
              yield* updateAndBroadcast((prev) =>
                prev.map((item) => (item.id === updated.id ? updated : item)),
              );
            }),
          ),
        );
        if (Option.isNone(result)) {
          return yield* new BotError({ message: "This conversation is still running." });
        }
      });

      return {
        list,
        subscribeList,
        upsert,
        setPaused,
        remove,
        undoMemory,
        sendMessage,
        createSession,
        renameSession,
        deleteSession,
        setConversationArchived,
        updateSessionState,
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
