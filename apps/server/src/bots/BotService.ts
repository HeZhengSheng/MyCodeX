import * as NodeUtil from "node:util";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import {
  type BotAddKnowledgeInput,
  type BotCancelQueuedMessageInput,
  type BotChatMessage,
  type BotChatMessageStatus,
  type BotContextPack,
  type BotCreateSessionInput,
  type BotDeleteInput,
  type BotDeleteResult,
  type BotDeleteSessionInput,
  type BotDispatchActionInput,
  type BotDispatchRequest,
  BotError,
  BotId,
  type BotInterruptSessionInput,
  type BotInterruptSessionResult,
  type BotListResult,
  type BotMentionReference,
  type BotMemoryEntry,
  BotMemoryId,
  type BotMutationResult,
  type BotPromoteQueuedMessageInput,
  type BotQueuedMessage,
  type BotRecord,
  type BotRenameSessionInput,
  type BotSendMessageInput,
  type BotSession,
  BotSessionId,
  type BotSessionMutationResult,
  type BotSessionProviderState,
  type BotSetConversationArchivedInput,
  type BotBulkUpdateModelsInput,
  type BotBulkUpdateModelsResult,
  type BotSetPausedInput,
  type BotUndoMemoryInput,
  type BotUpdateQueuedMessageInput,
  type BotUpsertMemoryInput,
  type BotClearEvolvedSoulInput,
  type BotEvolutionChange,
  type BotEvolutionEvent,
  type BotEvolutionEventInput,
  type BotReflectionResult,
  type BotTriggerReflectionInput,
  type BotUpsertInput,
  type ChatAttachment,
  type IsoDateTime,
  type OrchestrationV2TurnItem,
  type ProviderDriverKind,
} from "@t3tools/contracts";

import {
  parseThreadSegmentFromAttachmentId,
  resolveAttachmentPath,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import { ServerConfig } from "../config.ts";
import {
  attachmentIsPendingUpload,
  claimPendingAttachments,
  releaseClaimedAttachments,
} from "../orchestration-v2/AttachmentClaims.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import {
  appendCommandOutputDelta,
  compactDispatchTurnItem,
  makeBotContextPack,
  makeBotDispatch,
  settleDispatchTurnItems,
  upsertDispatchTurnItem,
  type BotDispatchActivityUpdate,
  type BotDispatchExecution,
  type DispatchBotsInput,
} from "./BotDispatch.ts";

import {
  applyEvolutionChanges,
  isLearnableText,
  MAX_ACTIVE_MEMORIES,
  planReflectionChanges,
  recentEvolutionEvents,
  renderBotMemory,
  renderBotSoul,
  StoredBotRecord,
  type EvolutionSource,
  type ReflectionBatch,
  type ReflectionPlan,
} from "./BotEvolution.ts";

export const BOT_OWNER_SENDER = "我 (主人)";
const DEFAULT_BOT_SESSION_TITLE = "新对话";
const LEGACY_BOT_SESSION_TITLE = "默认对话";

const DEFAULT_AVATAR_COLOR = "#0f766e";
const MAX_DERIVED_TITLE_CHARS = 28;
const LIVE_BROADCAST_INTERVAL_MS = 100;

export interface BotTurnSteerInput {
  readonly text: string;
  readonly sender: string;
  readonly attachments?: ReadonlyArray<ChatAttachment>;
}

export interface BotTurnRuntimeController {
  readonly trySteer: (input: BotTurnSteerInput) => Effect.Effect<boolean>;
  readonly interrupt: () => Effect.Effect<void>;
}

export interface BotTurnExecutionOutcome {
  readonly status: "completed" | "interrupted" | "failed";
  readonly text: string;
}

export type BotTurnExecutorResult = string | void | BotTurnExecutionOutcome;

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
  readonly onProgress?: (text: string) => Effect.Effect<void>;
  readonly onActivity?: (activity: BotDispatchActivityUpdate) => Effect.Effect<void>;
  readonly onDispatchProgress?: (text: string) => Effect.Effect<void>;
  readonly onDispatchActivity?: (activity: BotDispatchActivityUpdate) => Effect.Effect<void>;
  readonly onControllerReady?: (controller: BotTurnRuntimeController) => Effect.Effect<void>;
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
    if (
      message.dispatchId !== undefined ||
      message.status === "running" ||
      message.text.startsWith("⏳ ")
    )
      continue;
    if (message.status === "interrupted" && !message.text.trim()) continue;
    const formatted = formatMessageTextWithAttachments(message.text, message.attachments);
    result.push({
      id: message.id,
      role: message.role,
      sender: message.role === "user" ? message.sender : bot.name,
      text: message.status === "interrupted" ? `${formatted}\n[回复已被用户中断]` : formatted,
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
) => Effect.Effect<BotTurnExecutorResult, BotError>;

export interface BotReflectionRunner {
  readonly run: (input: BotTriggerReflectionInput) => Effect.Effect<BotReflectionResult, BotError>;
  readonly notify: (input: BotTriggerReflectionInput, urgent?: boolean) => Effect.Effect<void>;
}

export interface BotServiceShape {
  readonly list: Effect.Effect<BotListResult, BotError>;
  readonly subscribeList: () => Stream.Stream<BotListResult, BotError>;
  readonly upsert: (input: BotUpsertInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly bulkUpdateModels: (
    input: BotBulkUpdateModelsInput,
  ) => Effect.Effect<BotBulkUpdateModelsResult, BotError>;
  readonly setPaused: (input: BotSetPausedInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly remove: (input: BotDeleteInput) => Effect.Effect<BotDeleteResult, BotError>;
  readonly undoMemory: (input: BotUndoMemoryInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly upsertMemory: (
    input: BotUpsertMemoryInput,
    source?: EvolutionSource & { readonly evidenceId: string },
  ) => Effect.Effect<BotMutationResult, BotError>;
  readonly forgetMemory: (
    input: BotUndoMemoryInput,
    source?: EvolutionSource,
  ) => Effect.Effect<BotMutationResult, BotError>;
  readonly getEvolutionEvent: (
    input: BotEvolutionEventInput,
  ) => Effect.Effect<BotEvolutionEvent, BotError>;
  readonly revertEvolution: (
    input: BotEvolutionEventInput,
  ) => Effect.Effect<BotMutationResult, BotError>;
  readonly clearEvolvedSoul: (
    input: BotClearEvolvedSoulInput,
  ) => Effect.Effect<BotMutationResult, BotError>;
  readonly triggerReflection: BotReflectionRunner["run"];
  readonly registerReflection: (runner: BotReflectionRunner) => Effect.Effect<void>;
  readonly getStoredBot: (id: BotId) => Effect.Effect<StoredBotRecord, BotError>;
  readonly commitReflection: (
    snapshot: StoredBotRecord,
    batch: ReflectionBatch,
    plan: ReflectionPlan,
    manual: boolean,
  ) => Effect.Effect<BotReflectionResult, BotError>;
  readonly sendMessage: (input: BotSendMessageInput) => Effect.Effect<BotMutationResult, BotError>;
  readonly interruptSession: (
    input: BotInterruptSessionInput,
  ) => Effect.Effect<BotInterruptSessionResult, BotError>;
  readonly promoteQueuedMessage: (
    input: BotPromoteQueuedMessageInput,
  ) => Effect.Effect<BotMutationResult, BotError>;
  readonly updateQueuedMessage: (
    input: BotUpdateQueuedMessageInput,
  ) => Effect.Effect<BotMutationResult, BotError>;
  readonly cancelQueuedMessage: (
    input: BotCancelQueuedMessageInput,
  ) => Effect.Effect<BotMutationResult, BotError>;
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
    readonly status?: BotChatMessageStatus;
    readonly providerDriver?: ProviderDriverKind;
    readonly startedAt?: IsoDateTime;
    readonly completedAt?: IsoDateTime;
    readonly turnItems?: ReadonlyArray<OrchestrationV2TurnItem>;
  }) => Effect.Effect<BotRecord, BotError>;
  readonly registerTurnExecutor: (executor: BotTurnExecutor) => Effect.Effect<void>;
}

function sortSessionsByRecent(sessions: ReadonlyArray<BotSession>): BotSession[] {
  return [...sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function withSyncedSessions(
  bot: StoredBotRecord,
  sessions: ReadonlyArray<BotSession>,
  updatedAt: IsoDateTime,
): StoredBotRecord {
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

      const collectSessionAttachmentPaths = (
        sessionId: BotSessionId,
        items: ReadonlyArray<{ readonly attachments?: ReadonlyArray<ChatAttachment> | undefined }>,
      ) => {
        const expectedSegment = toSafeThreadAttachmentSegment(
          botSessionAttachmentThreadId(sessionId),
        );
        if (!expectedSegment) return new Set<string>();
        const paths = new Set<string>();
        for (const item of items) {
          for (const attachment of item.attachments ?? []) {
            if (parseThreadSegmentFromAttachmentId(attachment.id) !== expectedSegment) continue;
            const resolved = resolveAttachmentPath({
              attachmentsDir: config.attachmentsDir,
              attachment,
            });
            if (resolved) paths.add(resolved);
          }
        }
        return paths;
      };

      const removeSessionAttachments = Effect.fn("BotService.removeSessionAttachments")(function* (
        session: BotSession,
      ) {
        const paths = collectSessionAttachmentPaths(session.id, [
          ...session.messages,
          ...(session.queuedMessages ?? []),
        ]);
        if (paths.size === 0) return;
        yield* releaseClaimedAttachments([...paths]).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
        );
      });

      const releaseRemovedQueuedAttachments = Effect.fn(
        "BotService.releaseRemovedQueuedAttachments",
      )(function* (
        session: BotSession,
        removedAttachments: ReadonlyArray<ChatAttachment> | undefined,
      ) {
        if (!removedAttachments?.length) return;
        const candidatePaths = collectSessionAttachmentPaths(session.id, [
          { attachments: removedAttachments },
        ]);
        if (candidatePaths.size === 0) return;
        const retainedPaths = collectSessionAttachmentPaths(session.id, [
          ...session.messages,
          ...(session.queuedMessages ?? []),
        ]);
        const unused = [...candidatePaths].filter((candidate) => !retainedPaths.has(candidate));
        if (unused.length === 0) return;
        yield* releaseClaimedAttachments(unused).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
        );
      });

      yield* fs
        .makeDirectory(botsRootDir, { recursive: true })
        .pipe(Effect.mapError((cause) => new BotError({ message: String(cause) })));

      const decodeBotRecord = Schema.decodeUnknownEffect(Schema.fromJsonString(StoredBotRecord));
      const encodeBotRecord = Schema.encodeEffect(Schema.fromJsonString(StoredBotRecord));
      const encodeHistory = Schema.encodeEffect(
        Schema.fromJsonString(StoredBotRecord.fields.evolutionHistory.schema),
      );
      const isBotError = Schema.is(BotError);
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

      const writeProjection = Effect.fn("BotService.writeProjection")(function* (
        file: string,
        content: string,
      ) {
        if (
          (yield* fs.readFileString(file).pipe(Effect.option)).pipe(Option.getOrUndefined) ===
          content
        )
          return;
        yield* fs.writeFileString(`${file}.tmp`, content);
        yield* fs.rename(`${file}.tmp`, file);
      });

      const projectEvolution = Effect.fn("BotService.projectEvolution")(function* (
        bot: StoredBotRecord,
      ) {
        const dir = bot.workspaceDir;
        yield* writeProjection(path.join(dir, "SOUL.md"), renderBotSoul(bot));
        yield* writeProjection(path.join(dir, "MEMORY.md"), renderBotMemory(bot));
        for (const [name, content] of Object.entries(bot.managedKnowledge ?? {})) {
          const file = path.join(dir, "knowledge", name);
          if (content === null) yield* fs.remove(file, { force: true });
          else yield* writeProjection(file, content);
        }
        if (bot.evolutionHistory !== undefined) {
          yield* writeProjection(
            path.join(dir, "evolution.json"),
            yield* encodeHistory(bot.evolutionHistory),
          );
        }
      });

      const projectSafely = (bot: StoredBotRecord) =>
        projectEvolution(bot).pipe(
          Effect.tapError((error) =>
            Effect.logWarning("Could not refresh Bot workspace projections", {
              botId: bot.id,
              error,
            }),
          ),
          Effect.option,
        );

      const normalizeLoadedBot = Effect.fn("BotService.normalizeLoadedBot")(function* (
        rawBot: StoredBotRecord,
      ) {
        let changed = false;
        const growthStartedAt = rawBot.growthStartedAt ?? DateTime.formatIso(yield* DateTime.now);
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
          const settledAt = yield* DateTime.now;
          const settledIso = DateTime.formatIso(settledAt) as IsoDateTime;
          sessions = rawBot.sessions.map((session) => {
            let sessionChanged = false;
            const cleaned = session.messages
              .filter((message) => message.dispatchId === undefined)
              .map((message): BotChatMessage => {
                if (message.status !== "running") return message;
                sessionChanged = true;
                const { startupPhase: _startupPhase, ...rest } = message;
                const settledItems = settleDispatchTurnItems(rest.turnItems, "failed", settledAt);
                return {
                  ...rest,
                  status: "failed",
                  completedAt: rest.completedAt ?? settledIso,
                  ...(settledItems ? { turnItems: settledItems } : {}),
                };
              });
            const heldUnheldQueue = (session.queuedMessages ?? []).some(
              (item) => item.held !== true,
            );
            if (cleaned.length !== session.messages.length || sessionChanged || heldUnheldQueue) {
              changed = true;
              const nextQueuedMessages = heldUnheldQueue
                ? session.queuedMessages?.map((item) =>
                    item.held === true ? item : { ...item, held: true },
                  )
                : session.queuedMessages;
              return {
                ...session,
                messages: cleaned,
                ...(nextQueuedMessages ? { queuedMessages: nextQueuedMessages } : {}),
              };
            }
            return session;
          });
        }

        if (!rawBot.growthStartedAt) {
          changed = true;
          sessions = sessions.map((session) => {
            const last = session.messages.at(-1);
            return last ? { ...session, lastReflectedMessageId: last.id } : session;
          });
        }
        const ordered = sortSessionsByRecent(sessions);
        const primaryMessages = ordered[0]?.messages ?? [];
        if (rawBot.messages.some((message) => message.dispatchId !== undefined)) {
          changed = true;
        }

        const normalized: StoredBotRecord = {
          ...rawBot,
          growthStartedAt,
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
        const bots: StoredBotRecord[] = [];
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
            if (bot.evolutionHistory !== undefined) yield* projectSafely(bot);
            bots.push(bot);
          }
        }
        bots.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        return bots;
      });

      const initialBots = yield* loadAllFromDisk();
      const stateRef = yield* SubscriptionRef.make<ReadonlyArray<StoredBotRecord>>(initialBots);
      const changesPubSub = yield* PubSub.sliding<void>(1);
      const stateLock = Semaphore.makeUnsafe(1);
      const liveReplies = new Map<
        string,
        {
          readonly botId: BotId;
          readonly sessionId: BotSessionId;
          readonly message: BotChatMessage;
        }
      >();
      interface QueuedTurnPayload {
        readonly rawText: string;
        readonly text: string;
        readonly sender: string;
        readonly attachments: ReadonlyArray<ChatAttachment>;
        readonly mentions: ReadonlyArray<BotMentionReference>;
        readonly userMessageId?: string;
        readonly turnDone?: Deferred.Deferred<BotRecord, BotError>;
      }
      interface ActiveSessionRunHandle {
        readonly botId: BotId;
        readonly sessionId: BotSessionId;
        readonly done: Deferred.Deferred<void>;
        replyMessageId: string;
        startedAt: IsoDateTime;
        controller?: BotTurnRuntimeController | undefined;
        turnFiber?: Fiber.Fiber<BotTurnExecutorResult, BotError> | undefined;
        interruptRequested: boolean;
        userStopRequested: boolean;
        readonly pendingSteerRestarts: QueuedTurnPayload[];
      }
      const activeSessionRuns = new Map<string, ActiveSessionRunHandle>();
      let registeredExecutor: BotTurnExecutor | null = null;
      let reflectionRunner: BotReflectionRunner | undefined;
      const lastProjection = new Map<BotId, StoredBotRecord>();

      let lastLiveBroadcastAt = -LIVE_BROADCAST_INTERVAL_MS;
      let liveBroadcastFiber: Fiber.Fiber<void, never> | null = null;
      const cancelPendingLiveBroadcast = Effect.suspend(() => {
        const fiber = liveBroadcastFiber;
        if (fiber === null) return Effect.void;
        liveBroadcastFiber = null;
        return Fiber.interrupt(fiber);
      });
      yield* Scope.addFinalizer(scope, cancelPendingLiveBroadcast);

      const publishNow = Effect.gen(function* () {
        yield* cancelPendingLiveBroadcast;
        lastLiveBroadcastAt = yield* Clock.currentTimeMillis;
        yield* PubSub.publish(changesPubSub, undefined);
      });

      const publishLiveThrottled = Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        const elapsed = nowMs - lastLiveBroadcastAt;
        // Under an unadvanced TestClock (epoch 0), publish immediately so deterministic tests do not stall on sleep.
        if (nowMs === 0 || elapsed >= LIVE_BROADCAST_INTERVAL_MS) {
          yield* publishNow;
          return;
        }
        if (liveBroadcastFiber !== null) return;
        const waitMs = Math.max(10, LIVE_BROADCAST_INTERVAL_MS - elapsed);
        liveBroadcastFiber = yield* Effect.sleep(Duration.millis(waitMs)).pipe(
          Effect.andThen(
            Effect.gen(function* () {
              liveBroadcastFiber = null;
              lastLiveBroadcastAt = yield* Clock.currentTimeMillis;
              yield* PubSub.publish(changesPubSub, undefined);
            }),
          ),
          Effect.forkIn(scope),
        );
      });

      const failPendingSteerRestarts = Effect.fn("BotService.failPendingSteerRestarts")(function* (
        handle: ActiveSessionRunHandle,
        message: string,
      ) {
        const items = handle.pendingSteerRestarts.splice(0);
        for (const item of items) {
          if (item.turnDone) {
            yield* Deferred.fail(item.turnDone, new BotError({ message })).pipe(Effect.ignore);
          }
        }
      });

      const interruptHandleExecution = (handle: ActiveSessionRunHandle) =>
        Effect.suspend(() => {
          const controller = handle.controller;
          if (controller) {
            return controller.interrupt().pipe(Effect.ignore);
          }
          const turnFiber = handle.turnFiber;
          if (turnFiber) {
            return Fiber.interrupt(turnFiber).pipe(Effect.ignore);
          }
          return Effect.void;
        });

      const stopActiveRunHandle = Effect.fn("BotService.stopActiveRunHandle")(function* (
        handle: ActiveSessionRunHandle,
      ) {
        handle.interruptRequested = true;
        handle.userStopRequested = true;
        yield* failPendingSteerRestarts(handle, "The conversation was stopped.");
        yield* interruptHandleExecution(handle);
      });

      const persistBot = Effect.fn("BotService.persistBot")(function* (bot: StoredBotRecord) {
        const dir = bot.workspaceDir;
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.makeDirectory(path.join(dir, "knowledge"), { recursive: true });
        yield* fs.makeDirectory(path.join(dir, "artifacts"), { recursive: true });
        yield* writeBotJson(path.join(dir, "bot.json"), bot);
        const previous = lastProjection.get(bot.id);
        if (
          previous?.soul === bot.soul &&
          previous.evolvedSoul === bot.evolvedSoul &&
          previous.memories === bot.memories &&
          previous.managedKnowledge === bot.managedKnowledge &&
          previous.evolutionHistory === bot.evolutionHistory
        )
          return;
        if (Option.isSome(yield* projectSafely(bot))) lastProjection.set(bot.id, bot);
        else lastProjection.delete(bot.id);
      });

      const updateAndBroadcast = Effect.fn("BotService.updateAndBroadcast")(function* (
        updater: (current: ReadonlyArray<StoredBotRecord>) => StoredBotRecord[],
      ) {
        const current = yield* SubscriptionRef.get(stateRef);
        const next = updater(current);
        yield* SubscriptionRef.set(stateRef, next);
        yield* publishNow;
        return next;
      });

      const nowIso = Effect.fn("BotService.nowIso")(function* () {
        const now = yield* DateTime.now;
        return DateTime.formatIso(now) as IsoDateTime;
      });

      const mergeLiveReplies = (bot: BotRecord): BotRecord => {
        if (liveReplies.size === 0) return bot;
        const matching: Array<{
          readonly sessionId: BotSessionId;
          readonly message: BotChatMessage;
        }> = [];
        for (const entry of liveReplies.values()) {
          if (entry.botId === bot.id) {
            matching.push({ sessionId: entry.sessionId, message: entry.message });
          }
        }
        if (matching.length === 0) return bot;
        const sessions = getBotSessions(bot).map((session) => {
          const forSession = matching.filter((entry) => entry.sessionId === session.id);
          if (forSession.length === 0) return session;
          let messages = session.messages;
          for (const { message } of forSession) {
            const idx = messages.findIndex((existing) => existing.id === message.id);
            messages =
              idx >= 0
                ? messages.map((existing, i) => (i === idx ? message : existing))
                : [...messages, message];
          }
          return { ...session, messages };
        });
        return {
          ...bot,
          sessions,
          messages: sessions[0]?.messages ?? bot.messages,
        };
      };

      const list: BotServiceShape["list"] = SubscriptionRef.get(stateRef).pipe(
        Effect.map((bots) => {
          const dispatches = collaboration.list();
          return {
            bots: bots.map(
              ({
                evolutionHistory: _history,
                managedKnowledge: _knowledge,
                reflectedDispatchIds: _dispatch,
                growthStartedAt: _startedAt,
                ...bot
              }) => mergeLiveReplies(bot),
            ),
            ...(dispatches.length === 0 ? {} : { dispatches }),
          };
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
              origin: "seed",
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
        const {
          fallbackModel: _previousFallback,
          primaryModelOptions: previousPrimaryModelOptions,
          reflectionModel: previousReflectionModel,
          roleTitle: previousRoleTitle,
          ...preserved
        } = existing ?? {};
        const primaryModelOptions =
          input.primaryModelOptions !== undefined
            ? input.primaryModelOptions && input.primaryModelOptions.length > 0
              ? input.primaryModelOptions
              : undefined
            : existing && input.primaryModel === existing.primaryModel
              ? previousPrimaryModelOptions
              : undefined;
        const reflectionModel =
          input.reflectionModel === undefined ? previousReflectionModel : input.reflectionModel;
        const roleTitle = input.roleTitle === undefined ? previousRoleTitle : input.roleTitle;
        const bot: StoredBotRecord = {
          ...preserved,
          growthStartedAt: existing?.growthStartedAt ?? now,
          ...(reflectionModel ? { reflectionModel } : {}),
          autoEvolutionEnabled:
            input.autoEvolutionEnabled ?? existing?.autoEvolutionEnabled ?? true,
          id,
          mentionToken: existing?.mentionToken ?? (yield* newMentionToken),
          name: input.name,
          ...(roleTitle ? { roleTitle } : {}),
          avatarColor: input.avatarColor ?? existing?.avatarColor ?? DEFAULT_AVATAR_COLOR,
          ...(avatar === undefined ? {} : { avatar }),
          soul: input.soul,
          primaryModel: input.primaryModel,
          ...(primaryModelOptions ? { primaryModelOptions } : {}),
          ...(input.fallbackModel !== undefined ? { fallbackModel: input.fallbackModel } : {}),
          paused: existing?.paused ?? false,
          workspaceDir,
          knowledgeFiles: existing?.knowledgeFiles ?? [],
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

      const bulkUpdateModels: BotServiceShape["bulkUpdateModels"] = Effect.fn(
        "BotService.bulkUpdateModels",
      )(function* (input) {
        const ids = new Set(input.botIds);
        if (
          !ids.size ||
          (input.primaryModel === undefined &&
            input.fallbackModel === undefined &&
            input.reflectionModel === undefined)
        ) {
          return yield* new BotError({ message: "Select bots and at least one model change." });
        }
        const current = yield* SubscriptionRef.get(stateRef);
        const targets = current.filter((bot) => ids.has(bot.id));
        if (targets.length !== ids.size) {
          return yield* new BotError({
            message: "Bot list changed. Check your selection and retry.",
          });
        }
        const updatedAt = yield* nowIso();
        const saved = new Map<BotRecord["id"], StoredBotRecord>();
        for (const bot of targets) {
          const { fallbackModel, primaryModelOptions, reflectionModel, ...rest } = bot;
          const fallback = input.fallbackModel === undefined ? fallbackModel : input.fallbackModel;
          const reflection =
            input.reflectionModel === undefined ? reflectionModel : input.reflectionModel;
          const nextPrimaryModel = input.primaryModel ?? bot.primaryModel;
          const nextPrimaryModelOptions =
            nextPrimaryModel === bot.primaryModel ? primaryModelOptions : undefined;
          const updated = {
            ...rest,
            updatedAt,
            primaryModel: nextPrimaryModel,
            ...(nextPrimaryModelOptions?.length
              ? { primaryModelOptions: nextPrimaryModelOptions }
              : {}),
            ...(fallback ? { fallbackModel: fallback } : {}),
            ...(reflection ? { reflectionModel: reflection } : {}),
          };
          const result = yield* Effect.result(persistBot(updated));
          if (result._tag === "Failure") {
            if (saved.size)
              yield* updateAndBroadcast((prev) => prev.map((item) => saved.get(item.id) ?? item));
            return yield* new BotError({
              message: `Saved ${saved.size}/${ids.size} bots. ${String(result.failure)}`,
            });
          }
          saved.set(bot.id, updated);
        }
        yield* updateAndBroadcast((prev) => prev.map((item) => saved.get(item.id) ?? item));
        return { updatedCount: saved.size };
      }, stateLock.withPermit);

      const setPaused: BotServiceShape["setPaused"] = Effect.fn("BotService.setPaused")(function* (
        input,
      ) {
        const current = yield* SubscriptionRef.get(stateRef);
        const target = current.find((b) => b.id === input.id);
        if (!target) {
          return yield* new BotError({ message: `Bot not found: ${input.id}` });
        }
        const updated: StoredBotRecord = {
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
        const handlesToStop: ActiveSessionRunHandle[] = [];
        const deleted = yield* stateLock.withPermit(
          Effect.gen(function* () {
            const current = yield* SubscriptionRef.get(stateRef);
            const target = current.find((b) => b.id === input.id);
            if (!target) {
              return false;
            }
            for (const [key, handle] of activeSessionRuns.entries()) {
              if (key.startsWith(`${input.id}:`)) {
                handle.interruptRequested = true;
                handle.userStopRequested = true;
                yield* failPendingSteerRestarts(handle, `Bot deleted: ${input.id}`);
                handlesToStop.push(handle);
                activeSessionRuns.delete(key);
              }
            }
            for (const [liveKey, entry] of liveReplies.entries()) {
              if (entry.botId === input.id) liveReplies.delete(liveKey);
            }
            for (const session of getBotSessions(target)) {
              yield* removeSessionAttachments(session);
            }
            yield* fs
              .remove(target.workspaceDir, { recursive: true })
              .pipe(Effect.mapError((cause) => new BotError({ message: String(cause) })));
            yield* updateAndBroadcast((prev) => prev.filter((item) => item.id !== input.id));
            return true;
          }),
        );
        for (const handle of handlesToStop) {
          yield* stopActiveRunHandle(handle);
          yield* Deferred.await(handle.done).pipe(Effect.ignore);
        }
        return { deleted };
      });

      const getStoredBot: BotServiceShape["getStoredBot"] = Effect.fn("BotService.getStoredBot")(
        function* (id) {
          const target = (yield* SubscriptionRef.get(stateRef)).find((bot) => bot.id === id);
          if (!target) return yield* new BotError({ message: `Bot not found: ${id}` });
          return target;
        },
      );

      const saveGrowth = Effect.fn("BotService.saveGrowth")(function* (bot: StoredBotRecord) {
        yield* persistBot(bot).pipe(
          Effect.mapError((cause) => new BotError({ message: String(cause) })),
        );
        yield* updateAndBroadcast((prev) => prev.map((item) => (item.id === bot.id ? bot : item)));
        return { bot };
      }, Effect.uninterruptible);

      const applyEvolution = Effect.fn("BotService.applyEvolution")(function* (
        bot: StoredBotRecord,
        changes: ReadonlyArray<BotEvolutionChange>,
        source: EvolutionSource,
      ) {
        if (changes.length === 0) return yield* saveGrowth(bot);
        const next = yield* Effect.try({
          try: () => applyEvolutionChanges(bot, changes, { trim: true }),
          catch: (error) => (isBotError(error) ? error : new BotError({ message: String(error) })),
        });
        const evictions: BotEvolutionChange[] = bot.memories
          .filter(
            (entry) =>
              !next.memories.some((current) => current.id === entry.id) &&
              !changes.some((change) => change.target === "memory" && change.id === entry.id),
          )
          .map((entry) => ({ target: "memory", id: entry.id, before: entry, after: null }));
        const recorded = [...changes, ...evictions];
        const now = yield* nowIso();
        const event: BotEvolutionEvent = {
          ...source,
          id: yield* random.uuidV4(),
          createdAt: now,
          memoryChanges: recorded.filter((change) => change.target === "memory").length,
          knowledgeChanges: recorded.filter((change) => change.target === "knowledge").length,
          soulChanged: recorded.some((change) => change.target === "evolved_soul"),
          changes: recorded,
        };
        const evolutionHistory = [event, ...(bot.evolutionHistory ?? [])];
        return yield* saveGrowth({
          ...next,
          evolutionHistory,
          evolutionEvents: recentEvolutionEvents(evolutionHistory),
          updatedAt: now,
        });
      });

      const upsertMemory: BotServiceShape["upsertMemory"] = Effect.fn("BotService.upsertMemory")(
        function* (input, source) {
          const bot = yield* getStoredBot(input.botId);
          if (source && (bot.paused || bot.autoEvolutionEnabled === false)) {
            return yield* new BotError({ message: "Automatic growth is turned off for this Bot." });
          }
          const text = input.text.trim();
          if (!text || text.length > 500 || (source && !isLearnableText(text))) {
            return yield* new BotError({
              message: "Enter a memory of up to 500 characters without private details.",
            });
          }
          const before = input.memoryId
            ? bot.memories.find((entry) => entry.id === input.memoryId)
            : bot.memories.find((entry) => entry.text.trim().toLowerCase() === text.toLowerCase());
          if ((input.memoryId && !before) || before?.undoable === false) {
            return yield* new BotError({ message: "This memory cannot be edited." });
          }
          const evidenceIds = source
            ? [
                ...new Set([
                  ...(before?.text === text ? (before.evidenceIds ?? []) : []),
                  source.evidenceId,
                ]),
              ].slice(-12)
            : [];
          if (
            before?.text === text &&
            before.category === input.category &&
            (!source || NodeUtil.isDeepStrictEqual(before.evidenceIds ?? [], evidenceIds))
          )
            return { bot };
          const id = before?.id ?? BotMemoryId.make(`mem_${yield* random.uuidV4()}`);
          const after: BotMemoryEntry = {
            id,
            text,
            source: source ? "Conversation" : "Manual",
            category: input.category,
            origin: source ? "realtime_tool" : "manual",
            createdAt: before?.createdAt ?? (yield* nowIso()),
            undoable: true,
            ...(evidenceIds.length ? { evidenceIds } : {}),
            ...(source?.sourceSessionId ? { sourceSessionId: source.sourceSessionId } : {}),
            ...(source?.sourceMessageId ? { sourceMessageId: source.sourceMessageId } : {}),
            ...(source?.sourceDispatchId ? { sourceDispatchId: source.sourceDispatchId } : {}),
          };
          const meta: EvolutionSource = source
            ? {
                trigger: source.trigger,
                ...(source.sourceSessionId ? { sourceSessionId: source.sourceSessionId } : {}),
                ...(source.sourceMessageId ? { sourceMessageId: source.sourceMessageId } : {}),
                ...(source.sourceDispatchId ? { sourceDispatchId: source.sourceDispatchId } : {}),
              }
            : { trigger: "manual_edit" };
          return yield* applyEvolution(
            bot,
            [{ target: "memory", id, before: before ?? null, after }],
            meta,
          );
        },
        stateLock.withPermit,
      );

      const forgetMemory: BotServiceShape["forgetMemory"] = Effect.fn("BotService.forgetMemory")(
        function* ({ botId, memoryId }, source) {
          const bot = yield* getStoredBot(botId);
          if (source && (bot.paused || bot.autoEvolutionEnabled === false)) {
            return yield* new BotError({ message: "Automatic growth is turned off for this Bot." });
          }
          const before = bot.memories.find((entry) => entry.id === memoryId);
          if (!before?.undoable)
            return yield* new BotError({ message: "This memory cannot be removed." });
          return yield* applyEvolution(
            bot,
            [{ target: "memory", id: memoryId, before, after: null }],
            source ?? { trigger: "manual_edit" },
          );
        },
        stateLock.withPermit,
      );

      const getEvolutionEvent: BotServiceShape["getEvolutionEvent"] = Effect.fn(
        "BotService.getEvolutionEvent",
      )(function* ({ botId, eventId }) {
        const bot = yield* getStoredBot(botId);
        const event = bot.evolutionHistory?.find((entry) => entry.id === eventId);
        if (!event) return yield* new BotError({ message: "Growth record not found." });
        return event;
      });

      const revertEvolution: BotServiceShape["revertEvolution"] = Effect.fn(
        "BotService.revertEvolution",
      )(function* (input) {
        const bot = yield* getStoredBot(input.botId);
        const event = yield* getEvolutionEvent(input);
        if (event.revertedAt) return { bot };
        const next = yield* Effect.try({
          try: () =>
            applyEvolutionChanges(
              bot,
              [...event.changes]
                .reverse()
                .map((change) =>
                  change.target === "memory"
                    ? { ...change, before: change.after, after: change.before }
                    : { ...change, before: change.after, after: change.before },
                ),
            ),
          catch: (error) => (isBotError(error) ? error : new BotError({ message: String(error) })),
        });
        if (
          next.memories.length > MAX_ACTIVE_MEMORIES &&
          next.memories.length > bot.memories.length
        ) {
          return yield* new BotError({
            message: "The memory limit is reached. Remove a memory before undoing this change.",
          });
        }
        const now = yield* nowIso();
        const evolutionHistory = (bot.evolutionHistory ?? []).map((entry) =>
          entry.id === event.id ? { ...entry, revertedAt: now } : entry,
        );
        return yield* saveGrowth({
          ...next,
          evolutionHistory,
          evolutionEvents: recentEvolutionEvents(evolutionHistory),
          updatedAt: now,
        });
      }, stateLock.withPermit);

      const clearEvolvedSoul: BotServiceShape["clearEvolvedSoul"] = Effect.fn(
        "BotService.clearEvolvedSoul",
      )(function* ({ botId }) {
        const bot = yield* getStoredBot(botId);
        if (!bot.evolvedSoul) return { bot };
        return yield* applyEvolution(
          bot,
          [{ target: "evolved_soul", id: "SOUL.md", before: bot.evolvedSoul, after: null }],
          { trigger: "manual_edit" },
        );
      }, stateLock.withPermit);

      const commitReflection: BotServiceShape["commitReflection"] = Effect.fn(
        "BotService.commitReflection",
      )(function* (snapshot, batch, plan, manual) {
        const bot = yield* getStoredBot(snapshot.id);
        if (!manual && (bot.paused || bot.autoEvolutionEnabled === false))
          return { changed: false };
        if (
          batch.checkpoint.dispatchId &&
          bot.reflectedDispatchIds?.includes(batch.checkpoint.dispatchId)
        ) {
          return { changed: false };
        }
        if (
          !NodeUtil.isDeepStrictEqual(bot.evolutionEvents, snapshot.evolutionEvents) ||
          bot.soul !== snapshot.soul ||
          !NodeUtil.isDeepStrictEqual(bot.reflectedDispatchIds, snapshot.reflectedDispatchIds)
        ) {
          return { changed: false };
        }
        const { checkpoint } = batch;
        const sessions = getBotSessions(bot);
        const session = sessions.find((entry) => entry.id === checkpoint.sessionId);
        if (
          checkpoint.sessionId &&
          (!session ||
            session.lastReflectedMessageId !== checkpoint.previousId ||
            !session.messages.some(({ id }) => id === checkpoint.messageId))
        )
          return { changed: false };
        const now = yield* nowIso();
        const ids = yield* Effect.forEach(plan.memoryOps, () => random.uuidV4());
        let nextId = 0;
        const proposed = planReflectionChanges(bot, plan, batch, now, () => ids[nextId++]!);
        const changes: BotEvolutionChange[] = [];
        const managed = bot.managedKnowledge ?? {};
        const existingNames = new Set(
          [
            ...bot.knowledgeFiles,
            ...(yield* fs
              .readDirectory(path.join(bot.workspaceDir, "knowledge"))
              .pipe(Effect.orElseSucceed(() => []))),
          ].map((name) => name.toLowerCase()),
        );
        let activeDocuments = Object.values(managed).filter((body) => body !== null).length;
        for (const change of proposed) {
          if (change.target === "knowledge" && change.before === null) {
            if (
              activeDocuments >= 20 ||
              (!Object.hasOwn(managed, change.id) && existingNames.has(change.id.toLowerCase()))
            )
              continue;
            activeDocuments++;
          }
          changes.push(change);
        }
        const advanced = withSyncedSessions(
          {
            ...bot,
            ...(checkpoint.dispatchId
              ? {
                  reflectedDispatchIds: [
                    ...(bot.reflectedDispatchIds ?? []),
                    checkpoint.dispatchId,
                  ],
                }
              : {}),
          },
          sessions.map((entry) =>
            entry.id === session?.id && checkpoint.messageId
              ? { ...entry, lastReflectedMessageId: checkpoint.messageId, lastReflectedAt: now }
              : entry,
          ),
          bot.updatedAt,
        );
        yield* applyEvolution(advanced, changes, {
          ...batch.source,
          trigger: manual ? "manual_reflection" : "auto_reflection",
        });
        return { changed: changes.length > 0 };
      }, stateLock.withPermit);

      const registerReflection: BotServiceShape["registerReflection"] = (runner) =>
        Effect.sync(() => {
          reflectionRunner = runner;
        });
      const triggerReflection: BotServiceShape["triggerReflection"] = (input) =>
        Effect.suspend(
          () =>
            reflectionRunner?.run(input) ??
            Effect.fail(new BotError({ message: "The reflection runner is unavailable." })),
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
          let handleToStop: ActiveSessionRunHandle | undefined;
          const result = yield* stateLock.withPermit(
            Effect.gen(function* () {
              const current = yield* SubscriptionRef.get(stateRef);
              const target = current.find((b) => b.id === input.botId);
              if (!target) {
                return yield* new BotError({ message: `Bot not found: ${input.botId}` });
              }
              const sessions = getBotSessions(target);
              const deletedSession = sessions.find((session) => session.id === input.sessionId);
              if (!deletedSession) {
                return yield* new BotError({
                  message: `Bot session not found: ${input.sessionId}`,
                });
              }
              const key = `${input.botId}:${input.sessionId}`;
              handleToStop = activeSessionRuns.get(key);
              if (handleToStop) {
                handleToStop.interruptRequested = true;
                handleToStop.userStopRequested = true;
                yield* failPendingSteerRestarts(
                  handleToStop,
                  `Bot session deleted: ${input.sessionId}`,
                );
                activeSessionRuns.delete(key);
              }
              for (const [liveKey, entry] of liveReplies.entries()) {
                if (entry.botId === input.botId && entry.sessionId === input.sessionId) {
                  liveReplies.delete(liveKey);
                }
              }
              const now = yield* nowIso();
              const remaining = sessions.filter((session) => session.id !== input.sessionId);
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
            }),
          );
          if (handleToStop) {
            yield* stopActiveRunHandle(handleToStop);
            yield* Deferred.await(handleToStop.done).pipe(Effect.ignore);
          }
          return result;
        },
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

          const {
            compactedSummary: _compactedSummary,
            compactedUpToMessageId: _compactedUpToMessageId,
            providerState: _providerState,
            ...preservedSession
          } = session;

          return {
            ...preservedSession,
            ...(nextCompactedSummary === undefined
              ? {}
              : { compactedSummary: nextCompactedSummary }),
            ...(nextCompactedUpToMessageId === undefined
              ? {}
              : { compactedUpToMessageId: nextCompactedUpToMessageId }),
            ...(nextProviderState === undefined ? {} : { providerState: nextProviderState }),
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
              const existing = existingIdx >= 0 ? targetSession.messages[existingIdx] : undefined;
              const dispatchId = input.dispatchId ?? existing?.dispatchId;
              const attachments =
                input.attachments !== undefined ? input.attachments : existing?.attachments;
              const status = input.status ?? existing?.status;
              const providerDriver = input.providerDriver ?? existing?.providerDriver;
              const startedAt = input.startedAt ?? existing?.startedAt;
              const completedAt = input.completedAt ?? existing?.completedAt;
              const turnItems =
                input.turnItems !== undefined
                  ? input.turnItems.map(compactDispatchTurnItem)
                  : existing?.turnItems;
              const entry: BotChatMessage = {
                ...(dispatchId === undefined ? {} : { dispatchId }),
                id: messageId,
                role: input.role,
                sender: input.sender,
                text: input.text,
                ...(attachments && attachments.length > 0 ? { attachments } : {}),
                ...(status === undefined ? {} : { status }),
                ...(providerDriver === undefined ? {} : { providerDriver }),
                ...(startedAt === undefined ? {} : { startedAt }),
                ...(completedAt === undefined ? {} : { completedAt }),
                ...(turnItems && turnItems.length > 0 ? { turnItems } : {}),
                createdAt: existing ? existing.createdAt : now,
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
        notify: publishNow,
        notifyLive: publishLiveThrottled,
        onCompleted: (card) => reflectionRunner?.notify({ botId: card.botId }) ?? Effect.void,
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
            ...(input.onDispatchActivity ? { onDispatchActivity: input.onDispatchActivity } : {}),
          });
          const reply = typeof returned === "string" && returned.trim() ? returned : streamedReply;
          if (!reply.trim()) {
            return yield* new BotError({ message: "The Bot returned no reply." });
          }
          return reply;
        }),
      });

      const buildDirectContextPack = (
        bot: BotRecord,
        session: BotSession,
        userMessageId: string,
        rawText: string,
        attachments: ReadonlyArray<ChatAttachment>,
      ): BotContextPack => {
        const sessionHistory = botSessionConversationHistory(bot, session, collaboration.list());
        const contextMessages = [
          ...(session.compactedSummary?.trim()
            ? [
                {
                  role: "system",
                  text: `Earlier conversation summary:\n${session.compactedSummary.trim()}`,
                },
              ]
            : []),
          ...sessionHistory.map((entry) => ({
            role: entry.role === "bot" ? "assistant" : entry.role,
            text: entry.fromDispatch ? `[${entry.sender}]: ${entry.text}` : entry.text,
          })),
        ];
        return makeBotContextPack({
          source: { kind: "bot", botId: bot.id, sessionId: session.id, messageId: userMessageId },
          title: `${bot.name} · ${session.title}`,
          sourceTitle:
            session.title === DEFAULT_BOT_SESSION_TITLE ||
            session.title === LEGACY_BOT_SESSION_TITLE
              ? deriveBotSessionTitle(rawText, attachments)
              : session.title,
          sourceName: bot.name,
          messages: contextMessages,
        });
      };

      const appendUserAndSessionUpdatesUnlocked = Effect.fn(
        "BotService.appendUserAndSessionUpdatesUnlocked",
      )(function* (input: {
        readonly bot: StoredBotRecord;
        readonly session: BotSession;
        readonly now: IsoDateTime;
        readonly userMessage?: {
          readonly id: string;
          readonly sender: string;
          readonly text: string;
          readonly attachments: ReadonlyArray<ChatAttachment>;
        };
        readonly queuedMessages?: ReadonlyArray<BotQueuedMessage>;
      }) {
        const { bot, session, now, userMessage, queuedMessages } = input;
        let nextMessages = session.messages;
        let nextTitle = session.title;
        if (userMessage) {
          const hadUserMessage = session.messages.some((m) => m.role === "user");
          const shouldAutoTitle =
            !hadUserMessage &&
            (session.title === DEFAULT_BOT_SESSION_TITLE ||
              session.title === LEGACY_BOT_SESSION_TITLE);
          if (shouldAutoTitle) {
            nextTitle = deriveBotSessionTitle(userMessage.text, userMessage.attachments);
          }
          nextMessages = [
            ...session.messages,
            {
              id: userMessage.id,
              role: "user",
              sender: userMessage.sender,
              text: userMessage.text,
              ...(userMessage.attachments.length > 0
                ? { attachments: userMessage.attachments }
                : {}),
              createdAt: now,
            },
          ];
        }
        const resolvedQueue = queuedMessages ?? session.queuedMessages;
        const { queuedMessages: _prevQueued, ...restSession } = session;
        const nextSession: BotSession = {
          ...restSession,
          title: nextTitle,
          messages: nextMessages,
          ...(resolvedQueue && resolvedQueue.length > 0 ? { queuedMessages: resolvedQueue } : {}),
          updatedAt: now,
        };
        const updated = withSyncedSessions(
          bot,
          getBotSessions(bot).map((entry) => (entry.id === session.id ? nextSession : entry)),
          now,
        );
        yield* persistBot(updated).pipe(
          Effect.mapError((cause) => new BotError({ message: String(cause) })),
        );
        yield* updateAndBroadcast((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item)),
        );
        return { bot: updated, session: nextSession };
      });

      const makeEffectiveRequestText = (
        trimmedText: string,
        attachments: ReadonlyArray<ChatAttachment>,
      ) => trimmedText || `请查看并处理随附附件（${formatAttachmentNamesSummary(attachments)}）`;

      const seedLiveReply = (
        bot: BotRecord,
        sessionId: BotSessionId,
        replyMessageId: string,
        startedAt: IsoDateTime,
      ) => {
        const liveKey = `${bot.id}:${sessionId}:${replyMessageId}`;
        if (!liveReplies.has(liveKey)) {
          liveReplies.set(liveKey, {
            botId: bot.id,
            sessionId,
            message: {
              id: replyMessageId,
              role: "bot",
              sender: bot.name,
              text: "",
              status: "running",
              startedAt,
              createdAt: startedAt,
            },
          });
        }
        return liveKey;
      };

      const createLiveReplyEntry = (
        bot: BotRecord,
        sessionId: BotSessionId,
        replyMessageId: string,
        startedAt: IsoDateTime,
      ) => {
        const liveKey = seedLiveReply(bot, sessionId, replyMessageId, startedAt);
        const onProgress = Effect.fn("BotService.onDirectProgress")(function* (text: string) {
          const currentLive = liveReplies.get(liveKey);
          if (!currentLive || currentLive.message.text === text) return;
          liveReplies.set(liveKey, {
            ...currentLive,
            message: { ...currentLive.message, text },
          });
          yield* publishLiveThrottled;
        });
        const onActivity = Effect.fn("BotService.onDirectActivity")(function* (
          activity: BotDispatchActivityUpdate,
        ) {
          const currentLive = liveReplies.get(liveKey);
          if (!currentLive) return;
          const existingMsg = currentLive.message;
          let nextMsg: BotChatMessage;
          if (activity.kind === "provider") {
            const { startupPhase: _prevPhase, ...withoutPhase } = existingMsg;
            nextMsg = {
              ...withoutPhase,
              providerDriver: activity.driver,
              ...(activity.startupPhase !== undefined
                ? { startupPhase: activity.startupPhase }
                : {}),
            };
          } else if (activity.kind === "turn_item") {
            const { startupPhase: _prevPhase, ...withoutPhase } = existingMsg;
            nextMsg = {
              ...withoutPhase,
              turnItems: upsertDispatchTurnItem(existingMsg.turnItems, activity.turnItem),
            };
          } else {
            const nextItems = appendCommandOutputDelta(
              existingMsg.turnItems,
              activity.itemId,
              activity.chunk,
            );
            if (nextItems === existingMsg.turnItems) return;
            nextMsg = { ...existingMsg, ...(nextItems ? { turnItems: nextItems } : {}) };
          }
          liveReplies.set(liveKey, { ...currentLive, message: nextMsg });
          yield* publishLiveThrottled;
        });
        return { liveKey, onProgress, onActivity };
      };

      const dispatchMentionsInSession = Effect.fn("BotService.dispatchMentionsInSession")(
        function* (input: {
          readonly bot: StoredBotRecord;
          readonly session: BotSession;
          readonly userMsgId: string;
          readonly rawText: string;
          readonly effectiveRequestText: string;
          readonly sender: string;
          readonly attachments: ReadonlyArray<ChatAttachment>;
          readonly mentions: ReadonlyArray<BotMentionReference>;
        }) {
          const mentionedBots = yield* resolveMentions(input.mentions);
          const context = buildDirectContextPack(
            input.bot,
            input.session,
            input.userMsgId,
            input.rawText,
            input.attachments,
          );
          yield* collaboration.dispatch({
            context,
            request: input.effectiveRequestText,
            botIds: mentionedBots,
            origin: "mention",
            ...(input.attachments.length > 0 ? { attachments: input.attachments } : {}),
            sender: input.sender,
            key: input.userMsgId,
          });
        },
      );

      const startSessionLoop = (handle: ActiveSessionRunHandle, initialTurn: QueuedTurnPayload) => {
        const key = `${handle.botId}:${handle.sessionId}`;
        const loop = Effect.gen(function* () {
          let currentTurn: QueuedTurnPayload | null = initialTurn;
          while (currentTurn !== null) {
            const replyMessageId = handle.replyMessageId;
            const startedAt = handle.startedAt;
            const { liveKey, onProgress, onActivity } = createLiveReplyEntry(
              (yield* SubscriptionRef.get(stateRef)).find((b) => b.id === handle.botId)!,
              handle.sessionId,
              replyMessageId,
              startedAt,
            );
            yield* publishNow;

            const snapshotList = yield* SubscriptionRef.get(stateRef);
            const snapshotBot = snapshotList.find((b) => b.id === handle.botId);
            const snapshotSession = snapshotBot
              ? getBotSessions(snapshotBot).find((s) => s.id === handle.sessionId)
              : undefined;
            if (!snapshotBot || !snapshotSession || !registeredExecutor) {
              liveReplies.delete(liveKey);
              if (currentTurn.turnDone) {
                yield* Deferred.fail(
                  currentTurn.turnDone,
                  new BotError({ message: "The Bot runner is unavailable." }),
                ).pipe(Effect.ignore);
              }
              break;
            }

            const userMsgId = currentTurn.userMessageId ?? `msg_${yield* random.uuidV4()}`;
            const context = buildDirectContextPack(
              snapshotBot,
              snapshotSession,
              userMsgId,
              currentTurn.rawText,
              currentTurn.attachments,
            );

            const turnFiber = yield* registeredExecutor({
              bot: snapshotBot,
              sessionId: handle.sessionId,
              session: snapshotSession,
              userText: currentTurn.text,
              sender: currentTurn.sender,
              replyMessageId,
              ...(currentTurn.attachments.length > 0
                ? { attachments: currentTurn.attachments }
                : {}),
              context,
              onProgress,
              onActivity,
              onControllerReady: (ctrl) =>
                Effect.suspend(() => {
                  handle.controller = ctrl;
                  return handle.interruptRequested
                    ? ctrl.interrupt().pipe(Effect.ignore)
                    : Effect.void;
                }),
            }).pipe(Effect.forkChild);
            handle.turnFiber = turnFiber;
            if (handle.interruptRequested && handle.controller === undefined) {
              // Give the forked executor one yield to register its controller before interrupting.
              yield* Effect.yieldNow;
              yield* interruptHandleExecution(handle);
            }
            const execExit = yield* Fiber.await(turnFiber);
            handle.turnFiber = undefined;

            const settledAt = yield* DateTime.now;
            const completedAt = DateTime.formatIso(settledAt) as IsoDateTime;

            let finalStatus: BotChatMessageStatus;
            let returnedText = "";
            if (execExit._tag === "Failure") {
              if (handle.interruptRequested || Cause.hasInterruptsOnly(execExit.cause)) {
                finalStatus = "interrupted";
              } else {
                finalStatus = "failed";
              }
            } else {
              const returned = execExit.value;
              if (typeof returned === "object" && returned !== null && "status" in returned) {
                finalStatus = handle.interruptRequested ? "interrupted" : returned.status;
                returnedText = returned.text;
              } else {
                returnedText = typeof returned === "string" ? returned : "";
                finalStatus = handle.interruptRequested
                  ? "interrupted"
                  : returnedText.startsWith("⚠️ ")
                    ? "failed"
                    : "completed";
              }
            }

            let nextLoopTurn: QueuedTurnPayload | null = null;
            let settledBotForTurn: StoredBotRecord | undefined;

            yield* stateLock.withPermit(
              Effect.gen(function* () {
                const liveSnapshot = liveReplies.get(liveKey)?.message;
                liveReplies.delete(liveKey);

                const currentList = yield* SubscriptionRef.get(stateRef);
                const latestBot = currentList.find((b) => b.id === handle.botId);
                const latestSession = latestBot
                  ? getBotSessions(latestBot).find((s) => s.id === handle.sessionId)
                  : undefined;
                if (!latestBot || !latestSession) {
                  activeSessionRuns.delete(key);
                  return;
                }

                const recordedByExecutor = latestSession.messages.find(
                  (m) => m.id === replyMessageId,
                );
                const resolvedText =
                  finalStatus === "interrupted"
                    ? returnedText || liveSnapshot?.text || recordedByExecutor?.text || ""
                    : returnedText.trim().length > 0
                      ? returnedText
                      : liveSnapshot?.text.trim().length
                        ? liveSnapshot.text
                        : (recordedByExecutor?.text ?? "");

                if (finalStatus !== "interrupted" && resolvedText.startsWith("⚠️ ")) {
                  finalStatus = "failed";
                }

                const settledItems = settleDispatchTurnItems(
                  liveSnapshot?.turnItems,
                  finalStatus === "interrupted"
                    ? "interrupted"
                    : finalStatus === "failed"
                      ? "failed"
                      : "completed",
                  settledAt,
                );

                let nextMessages = latestSession.messages;
                if (
                  finalStatus === "interrupted" ||
                  resolvedText.trim().length > 0 ||
                  (settledItems && settledItems.length > 0)
                ) {
                  const existingIdx = nextMessages.findIndex((m) => m.id === replyMessageId);
                  const existingMsg = existingIdx >= 0 ? nextMessages[existingIdx] : undefined;
                  const settledEntry: BotChatMessage = {
                    id: replyMessageId,
                    role: "bot",
                    sender: latestBot.name,
                    text: resolvedText,
                    status: finalStatus,
                    ...((liveSnapshot?.providerDriver ?? existingMsg?.providerDriver)
                      ? {
                          providerDriver:
                            liveSnapshot?.providerDriver ?? existingMsg?.providerDriver,
                        }
                      : {}),
                    startedAt: liveSnapshot?.startedAt ?? existingMsg?.startedAt ?? startedAt,
                    completedAt,
                    ...(settledItems && settledItems.length > 0 ? { turnItems: settledItems } : {}),
                    createdAt: existingMsg?.createdAt ?? startedAt,
                  };
                  nextMessages =
                    existingIdx >= 0
                      ? nextMessages.map((m, idx) => (idx === existingIdx ? settledEntry : m))
                      : [...nextMessages, settledEntry];
                }

                let nextQueuedMessages = latestSession.queuedMessages;
                let workingSession: BotSession = {
                  ...latestSession,
                  messages: nextMessages,
                  ...(finalStatus === "completed" ? { lastFinishedReplyId: replyMessageId } : {}),
                  updatedAt: completedAt,
                };
                let workingBot = latestBot;

                const steerRestart = !handle.userStopRequested
                  ? (handle.pendingSteerRestarts.shift() ?? null)
                  : null;
                if (steerRestart !== null) {
                  handle.controller = undefined;
                  handle.interruptRequested = false;
                  handle.userStopRequested = false;
                  const steerUserMsgId =
                    steerRestart.userMessageId ?? `msg_${yield* random.uuidV4()}`;
                  const steerReplyId = `msg_${yield* random.uuidV4()}`;
                  const steerStartedAt = yield* nowIso();
                  handle.replyMessageId = steerReplyId;
                  handle.startedAt = steerStartedAt;
                  nextLoopTurn = { ...steerRestart, userMessageId: steerUserMsgId };
                  const res = yield* appendUserAndSessionUpdatesUnlocked({
                    bot: workingBot,
                    session: workingSession,
                    now: steerStartedAt,
                    userMessage: {
                      id: steerUserMsgId,
                      sender: steerRestart.sender,
                      text: steerRestart.rawText,
                      attachments: steerRestart.attachments,
                    },
                  });
                  seedLiveReply(res.bot, handle.sessionId, steerReplyId, steerStartedAt);
                  yield* publishNow;
                  settledBotForTurn = res.bot;
                  return;
                }

                if (
                  handle.userStopRequested ||
                  handle.interruptRequested ||
                  finalStatus === "failed"
                ) {
                  const rescuedDeferreds: Array<Deferred.Deferred<BotRecord, BotError>> = [];
                  if (handle.pendingSteerRestarts.length > 0) {
                    const rescued: BotQueuedMessage[] = [];
                    for (const item of handle.pendingSteerRestarts.splice(0)) {
                      if (item.turnDone) rescuedDeferreds.push(item.turnDone);
                      rescued.push({
                        id: `qmsg_${yield* random.uuidV4()}`,
                        text: item.rawText,
                        ...(item.attachments.length > 0 ? { attachments: item.attachments } : {}),
                        sender: item.sender,
                        ...(item.mentions.length > 0 ? { mentions: item.mentions } : {}),
                        held: true,
                        createdAt: completedAt,
                      });
                    }
                    nextQueuedMessages = [
                      ...rescued,
                      ...(nextQueuedMessages ?? []).map((q) => ({ ...q, held: true as const })),
                    ];
                  } else if (nextQueuedMessages?.length) {
                    nextQueuedMessages = nextQueuedMessages.map((q) =>
                      q.held === true ? q : { ...q, held: true },
                    );
                  }
                  const { queuedMessages: _q, ...restSession } = workingSession;
                  workingSession = {
                    ...restSession,
                    ...(nextQueuedMessages?.length ? { queuedMessages: nextQueuedMessages } : {}),
                  };
                  const updated = withSyncedSessions(
                    workingBot,
                    getBotSessions(workingBot).map((s) =>
                      s.id === workingSession.id ? workingSession : s,
                    ),
                    completedAt,
                  );
                  yield* persistBot(updated).pipe(
                    Effect.mapError((cause) => new BotError({ message: String(cause) })),
                  );
                  yield* updateAndBroadcast((prev) =>
                    prev.map((item) => (item.id === updated.id ? updated : item)),
                  );
                  for (const deferred of rescuedDeferreds) {
                    yield* Deferred.succeed(deferred, updated).pipe(Effect.ignore);
                  }
                  settledBotForTurn = updated;
                  activeSessionRuns.delete(key);
                  return;
                }

                // Completed normally: look for the next non-held queued message.
                let nextCandidateIdx = (nextQueuedMessages ?? []).findIndex(
                  (item) => item.held !== true,
                );
                if (
                  nextCandidateIdx >= 0 &&
                  (workingBot.paused || workingSession.archivedAt !== undefined)
                ) {
                  nextQueuedMessages = (nextQueuedMessages ?? []).map((item) =>
                    item.held === true ? item : { ...item, held: true },
                  );
                  nextCandidateIdx = -1;
                }

                while (nextCandidateIdx >= 0 && nextQueuedMessages) {
                  const candidate = nextQueuedMessages[nextCandidateIdx]!;
                  const remainingQueue = nextQueuedMessages.filter(
                    (_, idx) => idx !== nextCandidateIdx,
                  );
                  const candidateUserMsgId = `msg_${yield* random.uuidV4()}`;
                  const candidateNow = yield* nowIso();
                  const candidateAttachments = candidate.attachments ?? [];
                  const candidateEffectiveText = makeEffectiveRequestText(
                    candidate.text.trim(),
                    candidateAttachments,
                  );
                  const res = yield* appendUserAndSessionUpdatesUnlocked({
                    bot: workingBot,
                    session: workingSession,
                    now: candidateNow,
                    userMessage: {
                      id: candidateUserMsgId,
                      sender: candidate.sender,
                      text: candidate.text.trim(),
                      attachments: candidateAttachments,
                    },
                    queuedMessages: remainingQueue,
                  });
                  workingBot = res.bot;
                  workingSession = res.session;
                  nextQueuedMessages = workingSession.queuedMessages;

                  if (candidate.mentions && candidate.mentions.length > 0) {
                    yield* dispatchMentionsInSession({
                      bot: workingBot,
                      session: workingSession,
                      userMsgId: candidateUserMsgId,
                      rawText: candidate.text.trim(),
                      effectiveRequestText: candidateEffectiveText,
                      sender: candidate.sender,
                      attachments: candidateAttachments,
                      mentions: candidate.mentions,
                    }).pipe(
                      Effect.catch((err) =>
                        Effect.logWarning("Failed to dispatch queued Bot mention", {
                          botId: workingBot.id,
                          sessionId: workingSession.id,
                          err,
                        }),
                      ),
                      Effect.forkIn(scope),
                    );
                    nextCandidateIdx = (nextQueuedMessages ?? []).findIndex(
                      (item) => item.held !== true,
                    );
                    continue;
                  }

                  handle.controller = undefined;
                  handle.interruptRequested = false;
                  handle.replyMessageId = `msg_${yield* random.uuidV4()}`;
                  handle.startedAt = candidateNow;
                  nextLoopTurn = {
                    rawText: candidate.text.trim(),
                    text: candidateEffectiveText,
                    sender: candidate.sender,
                    attachments: candidateAttachments,
                    mentions: [],
                    userMessageId: candidateUserMsgId,
                  };
                  settledBotForTurn = workingBot;
                  return;
                }

                // Queue is empty (or only held items remain).
                const { queuedMessages: _q, ...restSession } = workingSession;
                workingSession = {
                  ...restSession,
                  ...(nextQueuedMessages?.length ? { queuedMessages: nextQueuedMessages } : {}),
                };
                const updated = withSyncedSessions(
                  workingBot,
                  getBotSessions(workingBot).map((s) =>
                    s.id === workingSession.id ? workingSession : s,
                  ),
                  completedAt,
                );
                yield* persistBot(updated).pipe(
                  Effect.mapError((cause) => new BotError({ message: String(cause) })),
                );
                yield* updateAndBroadcast((prev) =>
                  prev.map((item) => (item.id === updated.id ? updated : item)),
                );
                settledBotForTurn = updated;
                activeSessionRuns.delete(key);
              }),
            );

            if (finalStatus === "completed" && reflectionRunner) {
              yield* reflectionRunner.notify({ botId: handle.botId, sessionId: handle.sessionId });
            }

            if (currentTurn.turnDone) {
              if (execExit._tag === "Failure" && !handle.interruptRequested) {
                yield* Deferred.failCause(currentTurn.turnDone, execExit.cause).pipe(Effect.ignore);
              } else if (settledBotForTurn) {
                yield* Deferred.succeed(currentTurn.turnDone, settledBotForTurn).pipe(
                  Effect.ignore,
                );
              } else {
                const latest = (yield* SubscriptionRef.get(stateRef)).find(
                  (b) => b.id === handle.botId,
                );
                if (latest) {
                  yield* Deferred.succeed(currentTurn.turnDone, latest).pipe(Effect.ignore);
                } else {
                  yield* Deferred.fail(
                    currentTurn.turnDone,
                    new BotError({ message: `Bot not found: ${handle.botId}` }),
                  ).pipe(Effect.ignore);
                }
              }
            }

            currentTurn = nextLoopTurn;
          }
        }).pipe(
          Effect.ensuring(
            Effect.gen(function* () {
              if (activeSessionRuns.get(key) === handle) {
                activeSessionRuns.delete(key);
              }
              yield* Deferred.succeed(handle.done, undefined).pipe(Effect.ignore);
            }),
          ),
        );
        return Effect.forkIn(loop, scope, { startImmediately: false });
      };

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
          const sessionKey = `${initialTarget.id}:${sessionId}`;
          const trimmedText = input.text.trim();
          const incomingAttachments = input.attachments ?? [];
          if (!trimmedText && incomingAttachments.length === 0) {
            return yield* new BotError({
              message: "Message text or attachments are required.",
            });
          }
          const sender = input.sender ?? BOT_OWNER_SENDER;
          const rawMentions = input.mentions ?? [];
          const mentionedBots = rawMentions.length > 0 ? yield* resolveMentions(rawMentions) : [];
          const claimed = yield* claimPendingAttachments({
            threadId: botSessionAttachmentThreadId(sessionId),
            attachments: incomingAttachments,
          }).pipe(
            Effect.provideService(ServerConfig, config),
            Effect.provideService(FileSystem.FileSystem, fs),
            (effect) =>
              Option.isSome(documentTextOption)
                ? Effect.provideService(effect, DocumentText.DocumentText, documentTextOption.value)
                : effect,
            Effect.mapError((cause) => new BotError({ message: cause.message })),
          );
          const attachments = claimed.attachments;
          const effectiveRequestText = makeEffectiveRequestText(trimmedText, attachments);

          // If a turn is currently running and caller requested steer (without @mentions), attempt native steer first outside stateLock.
          const initialRunning = activeSessionRuns.get(sessionKey);
          const effectiveMode = mentionedBots.length > 0 ? "queue" : (input.dispatchMode ?? "auto");

          let nativeSteerAttemptedAndSucceeded = false;
          if (
            initialRunning &&
            !initialRunning.userStopRequested &&
            effectiveMode === "steer" &&
            initialRunning.controller
          ) {
            nativeSteerAttemptedAndSucceeded = yield* initialRunning.controller
              .trySteer({
                text: effectiveRequestText,
                sender,
                attachments,
              })
              .pipe(Effect.orElseSucceed(() => false));
          }

          let interruptHandleToTrigger: ActiveSessionRunHandle | undefined;
          let waitForTurnDone: Deferred.Deferred<BotRecord, BotError> | undefined;
          let immediateResultBot: StoredBotRecord | undefined;

          yield* stateLock.withPermit(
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

              const now = yield* nowIso();
              const runningHandle = activeSessionRuns.get(sessionKey);

              if (runningHandle) {
                if (
                  effectiveMode === "steer" &&
                  mentionedBots.length === 0 &&
                  !runningHandle.userStopRequested
                ) {
                  if (nativeSteerAttemptedAndSucceeded && runningHandle === initialRunning) {
                    const userMsgId = `msg_${yield* random.uuidV4()}`;
                    const res = yield* appendUserAndSessionUpdatesUnlocked({
                      bot: target,
                      session: activeSession,
                      now,
                      userMessage: {
                        id: userMsgId,
                        sender,
                        text: trimmedText,
                        attachments,
                      },
                    });
                    immediateResultBot = res.bot;
                    return;
                  }
                  const turnDone =
                    input.waitForCompletion !== false
                      ? yield* Deferred.make<BotRecord, BotError>()
                      : undefined;
                  runningHandle.pendingSteerRestarts.push({
                    rawText: trimmedText,
                    text: effectiveRequestText,
                    sender,
                    attachments,
                    mentions: [],
                    ...(turnDone ? { turnDone } : {}),
                  });
                  runningHandle.interruptRequested = true;
                  interruptHandleToTrigger = runningHandle;
                  waitForTurnDone = turnDone;
                  immediateResultBot = target;
                  return;
                }

                // Queue behind active turn (explicit queue, @mentions while running, auto while running, or held while stopping).
                const queuedItem: BotQueuedMessage = {
                  id: `qmsg_${yield* random.uuidV4()}`,
                  text: trimmedText,
                  ...(attachments.length > 0 ? { attachments } : {}),
                  sender,
                  ...(rawMentions.length > 0 ? { mentions: rawMentions } : {}),
                  ...(runningHandle.userStopRequested ? { held: true } : {}),
                  createdAt: now,
                };
                const res = yield* appendUserAndSessionUpdatesUnlocked({
                  bot: target,
                  session: activeSession,
                  now,
                  queuedMessages: [...(activeSession.queuedMessages ?? []), queuedItem],
                });
                immediateResultBot = res.bot;
                return;
              }

              // Normal idle send. Held queued messages stay paused until the user acts on them.
              const userMsgId = `msg_${yield* random.uuidV4()}`;
              const appended = yield* appendUserAndSessionUpdatesUnlocked({
                bot: target,
                session: activeSession,
                now,
                userMessage: {
                  id: userMsgId,
                  sender,
                  text: trimmedText,
                  attachments,
                },
              }).pipe(
                Effect.onError(() =>
                  releaseClaimedAttachments(claimed.claimedPaths).pipe(
                    Effect.provideService(FileSystem.FileSystem, fs),
                  ),
                ),
              );

              if (mentionedBots.length > 0) {
                const dispatchEffect = dispatchMentionsInSession({
                  bot: appended.bot,
                  session: appended.session,
                  userMsgId,
                  rawText: trimmedText,
                  effectiveRequestText,
                  sender,
                  attachments,
                  mentions: rawMentions,
                });
                if (input.waitForCompletion === false) {
                  yield* dispatchEffect.pipe(Effect.forkIn(scope));
                  immediateResultBot = appended.bot;
                  return;
                }
                // Wait outside? We can fork and await a Deferred outside stateLock so stateLock is never held during dispatch.
                const dispatchDone = yield* Deferred.make<BotRecord, BotError>();
                yield* dispatchEffect.pipe(
                  Effect.flatMap(() => SubscriptionRef.get(stateRef)),
                  Effect.map((list) => list.find((b) => b.id === target.id) ?? appended.bot),
                  Effect.exit,
                  Effect.flatMap((exit) => Deferred.done(dispatchDone, exit)),
                  Effect.forkIn(scope),
                );
                waitForTurnDone = dispatchDone;
                immediateResultBot = appended.bot;
                return;
              }

              if (target.paused) {
                const pausedMsgId = `msg_${yield* random.uuidV4()}`;
                const pausedEntry: BotChatMessage = {
                  id: pausedMsgId,
                  role: "bot",
                  sender: target.name,
                  text: "当前 Bot 处于暂停状态，请先恢复后再执行任务。",
                  createdAt: now,
                };
                const pausedSession: BotSession = {
                  ...appended.session,
                  messages: [...appended.session.messages, pausedEntry],
                  updatedAt: now,
                };
                const pausedBot = withSyncedSessions(
                  appended.bot,
                  getBotSessions(appended.bot).map((s) =>
                    s.id === pausedSession.id ? pausedSession : s,
                  ),
                  now,
                );
                yield* persistBot(pausedBot).pipe(
                  Effect.mapError((cause) => new BotError({ message: String(cause) })),
                );
                yield* updateAndBroadcast((prev) =>
                  prev.map((item) => (item.id === pausedBot.id ? pausedBot : item)),
                );
                immediateResultBot = pausedBot;
                return;
              }

              const replyMessageId = `msg_${yield* random.uuidV4()}`;
              if (!registeredExecutor) {
                const knowledgeHint =
                  target.knowledgeFiles.length > 0
                    ? `已关联知识文档（${target.knowledgeFiles.join("、")}）`
                    : "当前未上传知识文档";
                const staticEntry: BotChatMessage = {
                  id: replyMessageId,
                  role: "bot",
                  sender: target.name,
                  text: `已收到指令：「${effectiveRequestText}」。\n• ${knowledgeHint}`,
                  createdAt: now,
                };
                const staticSession: BotSession = {
                  ...appended.session,
                  messages: [...appended.session.messages, staticEntry],
                  updatedAt: now,
                };
                const staticBot = withSyncedSessions(
                  appended.bot,
                  getBotSessions(appended.bot).map((s) =>
                    s.id === staticSession.id ? staticSession : s,
                  ),
                  now,
                );
                yield* persistBot(staticBot).pipe(
                  Effect.mapError((cause) => new BotError({ message: String(cause) })),
                );
                yield* updateAndBroadcast((prev) =>
                  prev.map((item) => (item.id === staticBot.id ? staticBot : item)),
                );
                immediateResultBot = staticBot;
                return;
              }

              const turnDone =
                input.waitForCompletion !== false
                  ? yield* Deferred.make<BotRecord, BotError>()
                  : undefined;
              const handle: ActiveSessionRunHandle = {
                botId: target.id,
                sessionId,
                done: yield* Deferred.make<void>(),
                replyMessageId,
                startedAt: now,
                interruptRequested: false,
                userStopRequested: false,
                pendingSteerRestarts: [],
              };
              activeSessionRuns.set(sessionKey, handle);
              seedLiveReply(appended.bot, sessionId, replyMessageId, now);
              yield* publishNow;
              yield* startSessionLoop(handle, {
                rawText: trimmedText,
                text: effectiveRequestText,
                sender,
                attachments,
                mentions: [],
                userMessageId: userMsgId,
                ...(turnDone ? { turnDone } : {}),
              });
              waitForTurnDone = turnDone;
              immediateResultBot = appended.bot;
            }),
          );

          if (interruptHandleToTrigger) {
            yield* interruptHandleExecution(interruptHandleToTrigger);
          }

          if (waitForTurnDone) {
            const completedBot = yield* Deferred.await(waitForTurnDone);
            return { bot: mergeLiveReplies(completedBot) };
          }

          const latestList = yield* SubscriptionRef.get(stateRef);
          const latestBot = latestList.find((b) => b.id === input.botId) ?? immediateResultBot!;
          return { bot: mergeLiveReplies(latestBot) };
        },
      );

      const interruptSession: BotServiceShape["interruptSession"] = Effect.fn(
        "BotService.interruptSession",
      )(function* (input) {
        const handle = yield* stateLock.withPermit(
          Effect.gen(function* () {
            const current = yield* SubscriptionRef.get(stateRef);
            const target = current.find((b) => b.id === input.botId);
            if (!target) {
              return yield* new BotError({ message: `Bot not found: ${input.botId}` });
            }
            const session = getBotSessions(target).find((s) => s.id === input.sessionId);
            if (!session) {
              return yield* new BotError({ message: `Bot session not found: ${input.sessionId}` });
            }
            const key = `${input.botId}:${input.sessionId}`;
            const active = activeSessionRuns.get(key);
            if (!active) return null;
            active.interruptRequested = true;
            active.userStopRequested = true;
            if (
              active.pendingSteerRestarts.length > 0 ||
              (session.queuedMessages ?? []).some((q) => q.held !== true)
            ) {
              const now = yield* nowIso();
              const rescued: BotQueuedMessage[] = [];
              const rescuedDeferreds: Array<Deferred.Deferred<BotRecord, BotError>> = [];
              for (const item of active.pendingSteerRestarts.splice(0)) {
                if (item.turnDone) rescuedDeferreds.push(item.turnDone);
                rescued.push({
                  id: `qmsg_${yield* random.uuidV4()}`,
                  text: item.rawText,
                  ...(item.attachments.length > 0 ? { attachments: item.attachments } : {}),
                  sender: item.sender,
                  ...(item.mentions.length > 0 ? { mentions: item.mentions } : {}),
                  held: true,
                  createdAt: now,
                });
              }
              const nextQueued = [
                ...rescued,
                ...(session.queuedMessages ?? []).map((q) =>
                  q.held === true ? q : { ...q, held: true },
                ),
              ];
              const nextSession: BotSession = {
                ...session,
                queuedMessages: nextQueued,
                updatedAt: now,
              };
              const updated = withSyncedSessions(
                target,
                getBotSessions(target).map((s) => (s.id === session.id ? nextSession : s)),
                now,
              );
              yield* persistBot(updated).pipe(
                Effect.mapError((cause) => new BotError({ message: String(cause) })),
              );
              yield* updateAndBroadcast((prev) =>
                prev.map((item) => (item.id === updated.id ? updated : item)),
              );
              for (const deferred of rescuedDeferreds) {
                yield* Deferred.succeed(deferred, updated).pipe(Effect.ignore);
              }
            }
            return active;
          }),
        );

        if (!handle) {
          return { interrupted: false };
        }
        yield* stopActiveRunHandle(handle);
        yield* Deferred.await(handle.done);
        return { interrupted: true };
      });

      const promoteQueuedMessage: BotServiceShape["promoteQueuedMessage"] = Effect.fn(
        "BotService.promoteQueuedMessage",
      )(function* (input) {
        const sessionKey = `${input.botId}:${input.sessionId}`;
        const preCheck = yield* stateLock.withPermit(
          Effect.gen(function* () {
            const current = yield* SubscriptionRef.get(stateRef);
            const target = current.find((b) => b.id === input.botId);
            if (!target) {
              return yield* new BotError({ message: `Bot not found: ${input.botId}` });
            }
            const session = getBotSessions(target).find((s) => s.id === input.sessionId);
            if (!session) {
              return yield* new BotError({ message: `Bot session not found: ${input.sessionId}` });
            }
            if (session.archivedAt) {
              return yield* new BotError({
                message: "Restore this conversation before sending a message.",
              });
            }
            const item = (session.queuedMessages ?? []).find(
              (candidate) => candidate.id === input.queuedMessageId,
            );
            if (!item) {
              return yield* new BotError({ message: "Queued message not found." });
            }
            const running = activeSessionRuns.get(sessionKey);
            if (running && item.mentions && item.mentions.length > 0) {
              return yield* new BotError({
                message: "Cannot steer a message that mentions another Bot into an active turn.",
              });
            }
            return { item, running };
          }),
        );

        let nativeSteered = false;
        if (
          preCheck.running?.controller &&
          !preCheck.running.userStopRequested &&
          !preCheck.item.mentions?.length
        ) {
          const itemAttachments = preCheck.item.attachments ?? [];
          nativeSteered = yield* preCheck.running.controller
            .trySteer({
              text: makeEffectiveRequestText(preCheck.item.text.trim(), itemAttachments),
              sender: preCheck.item.sender,
              attachments: itemAttachments,
            })
            .pipe(Effect.orElseSucceed(() => false));
        }

        let interruptHandleToTrigger: ActiveSessionRunHandle | undefined;
        let resultBot: StoredBotRecord | undefined;

        yield* stateLock.withPermit(
          Effect.gen(function* () {
            const current = yield* SubscriptionRef.get(stateRef);
            const target = current.find((b) => b.id === input.botId);
            if (!target) {
              return yield* new BotError({ message: `Bot not found: ${input.botId}` });
            }
            const session = getBotSessions(target).find((s) => s.id === input.sessionId);
            if (!session) {
              return yield* new BotError({ message: `Bot session not found: ${input.sessionId}` });
            }
            const item = (session.queuedMessages ?? []).find(
              (candidate) => candidate.id === input.queuedMessageId,
            );
            if (!item) {
              return yield* new BotError({ message: "Queued message not found." });
            }
            const remainingQueue = (session.queuedMessages ?? []).filter(
              (candidate) => candidate.id !== input.queuedMessageId,
            );
            const now = yield* nowIso();
            const itemAttachments = item.attachments ?? [];
            const trimmedText = item.text.trim();
            const effectiveRequestText = makeEffectiveRequestText(trimmedText, itemAttachments);
            const running = activeSessionRuns.get(sessionKey);

            if (running) {
              if (running.userStopRequested) {
                return yield* new BotError({
                  message: "This conversation is stopping.",
                });
              }
              if (item.mentions && item.mentions.length > 0) {
                return yield* new BotError({
                  message: "Cannot steer a message that mentions another Bot into an active turn.",
                });
              }
              if (nativeSteered && running === preCheck.running) {
                const res = yield* appendUserAndSessionUpdatesUnlocked({
                  bot: target,
                  session,
                  now,
                  userMessage: {
                    id: `msg_${yield* random.uuidV4()}`,
                    sender: item.sender,
                    text: trimmedText,
                    attachments: itemAttachments,
                  },
                  queuedMessages: remainingQueue,
                });
                resultBot = res.bot;
                return;
              }
              const { queuedMessages: _q, ...restSession } = session;
              const nextSession: BotSession = {
                ...restSession,
                ...(remainingQueue.length > 0 ? { queuedMessages: remainingQueue } : {}),
                updatedAt: now,
              };
              const updated = withSyncedSessions(
                target,
                getBotSessions(target).map((s) => (s.id === session.id ? nextSession : s)),
                now,
              );
              yield* persistBot(updated).pipe(
                Effect.mapError((cause) => new BotError({ message: String(cause) })),
              );
              yield* updateAndBroadcast((prev) =>
                prev.map((b) => (b.id === updated.id ? updated : b)),
              );
              running.pendingSteerRestarts.push({
                rawText: trimmedText,
                text: effectiveRequestText,
                sender: item.sender,
                attachments: itemAttachments,
                mentions: [],
              });
              running.interruptRequested = true;
              interruptHandleToTrigger = running;
              resultBot = updated;
              return;
            }

            if (target.paused && !(item.mentions && item.mentions.length > 0)) {
              return yield* new BotError({
                message: "Resume this Bot before sending a queued message.",
              });
            }

            const userMsgId = `msg_${yield* random.uuidV4()}`;
            const res = yield* appendUserAndSessionUpdatesUnlocked({
              bot: target,
              session,
              now,
              userMessage: {
                id: userMsgId,
                sender: item.sender,
                text: trimmedText,
                attachments: itemAttachments,
              },
              queuedMessages: remainingQueue,
            });
            if (item.mentions && item.mentions.length > 0) {
              yield* dispatchMentionsInSession({
                bot: res.bot,
                session: res.session,
                userMsgId,
                rawText: trimmedText,
                effectiveRequestText,
                sender: item.sender,
                attachments: itemAttachments,
                mentions: item.mentions,
              }).pipe(Effect.forkIn(scope));
              resultBot = res.bot;
              return;
            }
            if (!registeredExecutor) {
              resultBot = res.bot;
              return;
            }
            const replyMessageId = `msg_${yield* random.uuidV4()}`;
            const handle: ActiveSessionRunHandle = {
              botId: target.id,
              sessionId: session.id,
              done: yield* Deferred.make<void>(),
              replyMessageId,
              startedAt: now,
              interruptRequested: false,
              userStopRequested: false,
              pendingSteerRestarts: [],
            };
            activeSessionRuns.set(sessionKey, handle);
            seedLiveReply(res.bot, session.id, replyMessageId, now);
            yield* publishNow;
            yield* startSessionLoop(handle, {
              rawText: trimmedText,
              text: effectiveRequestText,
              sender: item.sender,
              attachments: itemAttachments,
              mentions: [],
              userMessageId: userMsgId,
            });
            resultBot = mergeLiveReplies(res.bot);
          }),
        );

        if (interruptHandleToTrigger) {
          yield* interruptHandleExecution(interruptHandleToTrigger);
        }
        return { bot: resultBot! };
      });

      const updateQueuedMessage: BotServiceShape["updateQueuedMessage"] = Effect.fn(
        "BotService.updateQueuedMessage",
      )(function* (input) {
        const trimmedText = input.text.trim();
        const incomingAttachments = input.attachments ?? [];
        if (!trimmedText && incomingAttachments.length === 0) {
          return yield* new BotError({
            message: "Message text or attachments are required.",
          });
        }
        const rawMentions = input.mentions ?? [];
        if (rawMentions.length > 0) {
          yield* resolveMentions(rawMentions);
        }

        // Validate existing non-pending attachments before claiming new pending uploads.
        yield* stateLock.withPermit(
          Effect.gen(function* () {
            const current = yield* SubscriptionRef.get(stateRef);
            const target = current.find((b) => b.id === input.botId);
            if (!target) {
              return yield* new BotError({ message: `Bot not found: ${input.botId}` });
            }
            const session = getBotSessions(target).find((s) => s.id === input.sessionId);
            if (!session) {
              return yield* new BotError({ message: `Bot session not found: ${input.sessionId}` });
            }
            const existingItem = (session.queuedMessages ?? []).find(
              (candidate) => candidate.id === input.queuedMessageId,
            );
            if (!existingItem) {
              return yield* new BotError({ message: "Queued message not found." });
            }
            const existingIds = new Set((existingItem.attachments ?? []).map((a) => a.id));
            for (const attachment of incomingAttachments) {
              if (!existingIds.has(attachment.id) && !attachmentIsPendingUpload(attachment)) {
                return yield* new BotError({
                  message: `Attachment '${attachment.name}' cannot be attached to this queued message.`,
                });
              }
            }
          }),
        );

        const claimed = yield* claimPendingAttachments({
          threadId: botSessionAttachmentThreadId(input.sessionId),
          attachments: incomingAttachments,
        }).pipe(
          Effect.provideService(ServerConfig, config),
          Effect.provideService(FileSystem.FileSystem, fs),
          (effect) =>
            Option.isSome(documentTextOption)
              ? Effect.provideService(effect, DocumentText.DocumentText, documentTextOption.value)
              : effect,
          Effect.mapError((cause) => new BotError({ message: cause.message })),
        );

        return yield* stateLock.withPermit(
          Effect.gen(function* () {
            const current = yield* SubscriptionRef.get(stateRef);
            const target = current.find((b) => b.id === input.botId);
            if (!target) {
              yield* releaseClaimedAttachments(claimed.claimedPaths).pipe(
                Effect.provideService(FileSystem.FileSystem, fs),
              );
              return yield* new BotError({ message: `Bot not found: ${input.botId}` });
            }
            const session = getBotSessions(target).find((s) => s.id === input.sessionId);
            if (!session) {
              yield* releaseClaimedAttachments(claimed.claimedPaths).pipe(
                Effect.provideService(FileSystem.FileSystem, fs),
              );
              return yield* new BotError({ message: `Bot session not found: ${input.sessionId}` });
            }
            const existingItem = (session.queuedMessages ?? []).find(
              (candidate) => candidate.id === input.queuedMessageId,
            );
            if (!existingItem) {
              yield* releaseClaimedAttachments(claimed.claimedPaths).pipe(
                Effect.provideService(FileSystem.FileSystem, fs),
              );
              return yield* new BotError({ message: "Queued message not found." });
            }
            const now = yield* nowIso();
            const updatedItem: BotQueuedMessage = {
              id: existingItem.id,
              text: trimmedText,
              ...(claimed.attachments.length > 0 ? { attachments: claimed.attachments } : {}),
              sender: existingItem.sender,
              ...(rawMentions.length > 0 ? { mentions: rawMentions } : {}),
              ...(existingItem.held ? { held: true } : {}),
              createdAt: existingItem.createdAt,
              updatedAt: now,
            };
            const nextQueued = (session.queuedMessages ?? []).map((candidate) =>
              candidate.id === input.queuedMessageId ? updatedItem : candidate,
            );
            const nextSession: BotSession = {
              ...session,
              queuedMessages: nextQueued,
              updatedAt: now,
            };
            const keptIds = new Set(claimed.attachments.map((a) => a.id));
            const removedAttachments = (existingItem.attachments ?? []).filter(
              (a) => !keptIds.has(a.id),
            );
            const updated = withSyncedSessions(
              target,
              getBotSessions(target).map((s) => (s.id === session.id ? nextSession : s)),
              now,
            );
            yield* persistBot(updated).pipe(
              Effect.mapError((cause) => new BotError({ message: String(cause) })),
            );
            yield* releaseRemovedQueuedAttachments(nextSession, removedAttachments);
            yield* updateAndBroadcast((prev) =>
              prev.map((item) => (item.id === updated.id ? updated : item)),
            );
            return { bot: updated };
          }),
        );
      });

      const cancelQueuedMessage: BotServiceShape["cancelQueuedMessage"] = Effect.fn(
        "BotService.cancelQueuedMessage",
      )(function* (input) {
        return yield* stateLock.withPermit(
          Effect.gen(function* () {
            const current = yield* SubscriptionRef.get(stateRef);
            const target = current.find((b) => b.id === input.botId);
            if (!target) {
              return yield* new BotError({ message: `Bot not found: ${input.botId}` });
            }
            const session = getBotSessions(target).find((s) => s.id === input.sessionId);
            if (!session) {
              return yield* new BotError({ message: `Bot session not found: ${input.sessionId}` });
            }
            const existingItem = (session.queuedMessages ?? []).find(
              (candidate) => candidate.id === input.queuedMessageId,
            );
            if (!existingItem) {
              return yield* new BotError({ message: "Queued message not found." });
            }
            const now = yield* nowIso();
            const remaining = (session.queuedMessages ?? []).filter(
              (candidate) => candidate.id !== input.queuedMessageId,
            );
            const { queuedMessages: _q, ...restSession } = session;
            const nextSession: BotSession = {
              ...restSession,
              ...(remaining.length > 0 ? { queuedMessages: remaining } : {}),
              updatedAt: now,
            };
            const updated = withSyncedSessions(
              target,
              getBotSessions(target).map((s) => (s.id === session.id ? nextSession : s)),
              now,
            );
            yield* persistBot(updated).pipe(
              Effect.mapError((cause) => new BotError({ message: String(cause) })),
            );
            yield* releaseRemovedQueuedAttachments(nextSession, existingItem.attachments);
            yield* updateAndBroadcast((prev) =>
              prev.map((item) => (item.id === updated.id ? updated : item)),
            );
            return { bot: updated };
          }),
        );
      });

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
          if (
            Object.keys(target.managedKnowledge ?? {}).some(
              (name) => name.toLowerCase() === safeName.toLowerCase(),
            )
          ) {
            return yield* new BotError({
              message:
                "Use the growth history to manage this document, or choose a different file name.",
            });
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
          const updated: StoredBotRecord = {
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
          yield* collaboration.setArchived(botId, conversation.dispatchId, archived);
          if (archived && reflectionRunner) yield* reflectionRunner.notify({ botId }, true);
          return;
        }
        const { sessionId } = conversation;
        yield* stateLock.withPermit(
          Effect.gen(function* () {
            if (activeSessionRuns.has(`${botId}:${sessionId}`)) {
              return yield* new BotError({ message: "This conversation is still running." });
            }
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
        );
        if (archived && reflectionRunner)
          yield* reflectionRunner.notify({ botId, sessionId }, true);
      });

      return {
        list,
        subscribeList,
        upsert,
        bulkUpdateModels,
        setPaused,
        remove,
        undoMemory: forgetMemory,
        upsertMemory,
        forgetMemory,
        getEvolutionEvent,
        revertEvolution,
        clearEvolvedSoul,
        triggerReflection,
        registerReflection,
        getStoredBot,
        commitReflection,
        sendMessage,
        interruptSession,
        promoteQueuedMessage,
        updateQueuedMessage,
        cancelQueuedMessage,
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
