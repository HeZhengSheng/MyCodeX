import type {
  DesktopAgentAppNotesMap,
  DesktopAgentAxElement,
  DesktopAgentBenchResult,
  DesktopAgentBenchRun,
  DesktopAgentCaptureScope,
  DesktopAgentCatalogModel,
  DesktopAgentConfirmationRequest,
  DesktopAgentDoctorCheck,
  DesktopAgentDoctorResult,
  DesktopAgentMode,
  DesktopAgentReplyCard,
  DesktopAgentSettings,
  DesktopAgentSpeechModelId,
  DesktopAgentSpeechModelInfo,
  DesktopAgentStateSnapshot,
  DesktopAgentStreamEvent,
  DesktopAgentTargetBinding,
  DesktopAgentTask,
  DesktopAgentTaskStep,
  DesktopAgentWindowSummary,
  DesktopToolActResult,
  DesktopToolObserveResult,
  DesktopToolPointResult,
} from "@t3tools/contracts";
import { DesktopAgentError } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AppNotesStore from "./appNotes.ts";
import { toActionTiming, type MutableTimingMark } from "./clocks.ts";
import { buildDrawingPrimitive, parseLine, type ParsedCommand } from "./commands.ts";
import { runDecision, type DecisionAnswer } from "./decider.ts";
import * as DesktopAgentClient from "./DesktopAgentClient.ts";
import { isBrowserProcess, matchInstantCommand } from "./instant.ts";
import { LiveRealtimeSession } from "./liveSession.ts";
import { queryPointerLane } from "./pointerLane.ts";
import { fetchOpenRouterCatalog, pingProviderSpec, runPlannerTurn } from "./providers.ts";
import { redactSecrets, SafetyGate } from "./safetyGate.ts";
import { SpeechModelManager, transcribeAudio } from "./speech.ts";

const CONFIRM_TIMEOUT = Duration.seconds(30);
const MAX_RETAINED_TASKS = 30;
const MAX_RETAINED_TIMINGS = 80;
const encodeJsonLine = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export class DesktopAgentService extends Context.Service<
  DesktopAgentService,
  {
    readonly getState: Effect.Effect<DesktopAgentStateSnapshot>;
    readonly subscribe: Stream.Stream<DesktopAgentStreamEvent>;
    readonly observe: (input?: {
      readonly displayId?: number;
      readonly includeElements?: boolean;
      readonly targetApp?: string;
    }) => Effect.Effect<DesktopToolObserveResult, DesktopAgentError>;
    readonly act: (input: {
      readonly lines: ReadonlyArray<string>;
      readonly mode?: DesktopAgentMode;
      readonly targetApp?: string;
    }) => Effect.Effect<DesktopToolActResult, DesktopAgentError>;
    readonly runTask: (input: {
      readonly text: string;
      readonly mode?: DesktopAgentMode;
      readonly targetApp?: string | null;
      readonly provider?: string;
      readonly decider?: string;
    }) => Effect.Effect<DesktopAgentTask, DesktopAgentError>;
    readonly stop: Effect.Effect<
      { readonly stopped: boolean; readonly released: ReadonlyArray<string> },
      DesktopAgentError
    >;
    readonly confirm: (input: {
      readonly confirmationId: string;
      readonly approved: boolean;
    }) => Effect.Effect<{ readonly ok: boolean }, DesktopAgentError>;
    readonly setMode: (input: {
      readonly mode: DesktopAgentMode;
      readonly targetApp?: string | null;
      readonly captureScope?: DesktopAgentCaptureScope;
    }) => Effect.Effect<
      {
        readonly mode: DesktopAgentMode;
        readonly targetApp: string | null;
        readonly captureScope: DesktopAgentCaptureScope;
      },
      DesktopAgentError
    >;
    readonly clearDrawings: Effect.Effect<{ readonly cleared: boolean }>;
    readonly listWindows: Effect.Effect<
      ReadonlyArray<DesktopAgentWindowSummary>,
      DesktopAgentError
    >;
    readonly decide: (input: {
      readonly question: string;
      readonly kind?: "predicate" | "choice";
      readonly choices?: ReadonlyArray<string>;
    }) => Effect.Effect<DecisionAnswer, DesktopAgentError>;
    readonly point: (input: {
      readonly instruction: string;
      readonly targetApp?: string;
    }) => Effect.Effect<DesktopToolPointResult, DesktopAgentError>;
    readonly listAppNotes: Effect.Effect<DesktopAgentAppNotesMap>;
    readonly addAppNote: (
      app: string,
      note: string,
    ) => Effect.Effect<DesktopAgentAppNotesMap, DesktopAgentError>;
    readonly removeAppNote: (app: string) => Effect.Effect<DesktopAgentAppNotesMap>;
    readonly clearAppNotes: Effect.Effect<DesktopAgentAppNotesMap>;
    readonly listModels: (refresh?: boolean) => Effect.Effect<{
      readonly models: ReadonlyArray<DesktopAgentCatalogModel>;
      readonly source: string;
    }>;
    readonly doctor: (input?: {
      readonly ping?: boolean;
      readonly pingSpec?: string;
    }) => Effect.Effect<DesktopAgentDoctorResult>;
    readonly bench: (input?: {
      readonly runs?: number;
      readonly includeLive?: boolean;
    }) => Effect.Effect<DesktopAgentBenchResult, DesktopAgentError>;
    readonly listSpeechModels: Effect.Effect<ReadonlyArray<DesktopAgentSpeechModelInfo>>;
    readonly installSpeechModel: (
      modelId: DesktopAgentSpeechModelId,
    ) => Effect.Effect<DesktopAgentSpeechModelInfo, DesktopAgentError>;
    readonly removeSpeechModel: (modelId: DesktopAgentSpeechModelId) => Effect.Effect<boolean>;
    readonly transcribe: (input: {
      readonly audioBase64: string;
      readonly mimeType?: string;
      readonly runTask?: boolean;
    }) => Effect.Effect<{ readonly text: string; readonly taskId?: number }, DesktopAgentError>;
    readonly startLive: (input?: {
      readonly mode?: DesktopAgentMode;
      readonly targetApp?: string | null;
      readonly provider?: string;
    }) => Effect.Effect<{ readonly active: boolean }, DesktopAgentError>;
    readonly stopLive: Effect.Effect<{ readonly active: boolean }>;
    readonly sendLiveAudio: (input: {
      readonly pcm16Base64: string;
      readonly sampleRate?: number;
    }) => Effect.Effect<{ readonly accepted: boolean }>;
  }
>()("t3/desktopAgent/DesktopAgentService") {}

function extractSecrets(settings: DesktopAgentSettings): string[] {
  const candidates = [
    settings.openaiApiKey,
    settings.anthropicApiKey,
    settings.geminiApiKey,
    settings.openrouterApiKey,
    settings.deepseekApiKey,
    settings.vercelApiKey,
    settings.dexterApiKey,
    process.env.OPENAI_API_KEY,
    process.env.ANTHROPIC_API_KEY,
    process.env.GEMINI_API_KEY,
    process.env.OPENROUTER_API_KEY,
    process.env.DEEPSEEK_API_KEY,
  ];
  return candidates.filter(
    (s): s is string => typeof s === "string" && s.length >= 6 && !s.includes("••"),
  );
}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const client = yield* DesktopAgentClient.DesktopAgentClient;
  const appNotesStore = yield* AppNotesStore.AppNotesStore;
  const serviceScope = yield* Effect.scope;

  const streamPubSub = yield* PubSub.unbounded<DesktopAgentStreamEvent>();
  const safetyGate = new SafetyGate();
  const speechManager = new SpeechModelManager(path.join(config.stateDir, "speech-models"));

  const initialSettings = yield* serverSettings.getSettings.pipe(
    Effect.map((s) => s.desktopAgent),
    Effect.orElseSucceed(() => undefined),
  );
  const initialAvailable = yield* client.isAvailable;

  const stateRef = yield* Ref.make<DesktopAgentStateSnapshot>({
    available: initialAvailable,
    ...(initialAvailable
      ? {}
      : { unavailableReason: "t3-desktop-agent.exe not found; run vp run build:desktop-agent." }),
    status: "idle",
    mode: initialSettings?.defaultMode ?? "background",
    captureScope: initialSettings?.captureScope ?? "screen",
    targetApp: initialSettings?.privateTargetApp ?? null,
    driveConsent: initialSettings?.allowDriveMode ?? false,
    confirmations: initialSettings?.confirmations ?? true,
    activeTask: null,
    tasks: [],
    pendingConfirmation: null,
    lastReplyCard: null,
    lastSay: null,
    drawings: [],
    companion: { state: "idle" },
    live: {
      active: false,
      state: "idle",
      provider: initialSettings?.liveProvider ?? "gemini-live:gemini-2.5-flash",
    },
    timings: [],
    frameSize: null,
    region: null,
  });

  let nextTaskId = 1;
  let lastFrameHash: string | null = null;
  let lastFrameBase64: string | null = null;
  let lastElements: DesktopAgentAxElement[] = [];
  let lastScroll: { dx: number; dy: number; atMs: number } | undefined;
  let activeTaskAbortController: AbortController | null = null;
  let pendingConfirm: {
    readonly id: string;
    readonly deferred: Deferred.Deferred<boolean>;
  } | null = null;
  let liveFrameFiber: Fiber.Fiber<void, unknown> | null = null;

  const publishSnapshot = (next: DesktopAgentStateSnapshot) =>
    PubSub.publish(streamPubSub, { type: "snapshot", snapshot: next });

  const updateState = (fn: (s: DesktopAgentStateSnapshot) => DesktopAgentStateSnapshot) =>
    Ref.updateAndGet(stateRef, fn).pipe(Effect.tap(publishSnapshot));

  const appendRunJsonl = Effect.fnUntraced(function* (taskId: number, record: unknown) {
    const dir = path.join(config.logsDir, "desktop-agent-runs");
    yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.ignore);
    const file = path.join(dir, `task-${taskId}.jsonl`);
    const encoded = yield* encodeJsonLine(record).pipe(Effect.orElseSucceed(() => ""));
    if (encoded) {
      yield* fs.writeFileString(file, `${encoded}\n`, { flag: "a" }).pipe(Effect.ignore);
    }
  });

  const getRuntimeSettings = Effect.gen(function* () {
    const all = yield* serverSettings.getSettings.pipe(Effect.orDie);
    return {
      settings: all.desktopAgent,
      secrets: extractSecrets(all.desktopAgent),
    };
  });

  const syncMonitor = Effect.fnUntraced(function* (busy: boolean) {
    const snap = yield* Ref.get(stateRef);
    const { settings } = yield* getRuntimeSettings;
    if (!snap.available) return;
    yield* client
      .setMonitorConfig({
        enabled: busy || snap.live.active,
        pointerTolerance: settings.pointerTolerance,
        mode: snap.mode,
        busy,
      })
      .pipe(Effect.ignore);
  });

  const stopLiveFrames = Effect.gen(function* () {
    if (liveFrameFiber) {
      yield* Fiber.interrupt(liveFrameFiber).pipe(Effect.ignore);
      liveFrameFiber = null;
    }
  });

  const stopInternal = Effect.fn("desktopAgent.stopInternal")(function* (reason?: string) {
    if (activeTaskAbortController) {
      activeTaskAbortController.abort();
      activeTaskAbortController = null;
    }
    if (pendingConfirm) {
      yield* Deferred.succeed(pendingConfirm.deferred, false).pipe(Effect.ignore);
      pendingConfirm = null;
    }
    safetyGate.resetAll();
    const released = yield* client.letGo.pipe(
      Effect.orElseSucceed(() => [] as ReadonlyArray<string>),
    );
    yield* syncMonitor(false);
    const nowMs = yield* Clock.currentTimeMillis;
    yield* updateState((s) => {
      const stoppedTask: DesktopAgentTask | null = s.activeTask
        ? {
            ...s.activeTask,
            state: "stopped",
            ...(reason ? { error: reason } : {}),
            updatedAt: nowMs,
          }
        : null;
      const tasks = stoppedTask
        ? [stoppedTask, ...s.tasks.filter((t) => t.id !== stoppedTask.id)].slice(
            0,
            MAX_RETAINED_TASKS,
          )
        : s.tasks;
      return {
        ...s,
        status: reason ? "paused" : "idle",
        activeTask: null,
        tasks,
        pendingConfirmation: null,
        companion: { state: reason ? "paused" : "idle", ...(reason ? { message: reason } : {}) },
      };
    });
    return { stopped: true, released };
  });

  const requestUserConfirmation = Effect.fn("desktopAgent.requestUserConfirmation")(function* (
    cmdLine: string,
    reason: string,
    risk: "low" | "medium" | "high",
  ) {
    const confirmationId = yield* random.uuidV4();
    const nowMs = yield* Clock.currentTimeMillis;
    const deferred = yield* Deferred.make<boolean>();
    pendingConfirm = { id: confirmationId, deferred };

    const req: DesktopAgentConfirmationRequest = {
      confirmationId,
      commandLine: cmdLine,
      description: cmdLine,
      reason,
      risk,
      expiresAt: nowMs + Duration.toMillis(CONFIRM_TIMEOUT),
    };
    yield* updateState((s) => ({
      ...s,
      status: "confirming",
      pendingConfirmation: req,
      companion: { state: "paused", label: "Confirm action", message: reason },
    }));

    const answerOpt = yield* Deferred.await(deferred).pipe(Effect.timeoutOption(CONFIRM_TIMEOUT));
    if (pendingConfirm?.id === confirmationId) {
      pendingConfirm = null;
    }
    yield* updateState((s) => ({
      ...s,
      status: "acting",
      pendingConfirmation: null,
    }));
    return Option.getOrElse(answerOpt, () => false);
  });

  const resolveTargetBinding = Effect.fn("desktopAgent.resolveTargetBinding")(function* (
    targetApp: string | null | undefined,
    required: boolean,
  ): Effect.fn.Return<DesktopAgentTargetBinding | null, DesktopAgentError> {
    if (!targetApp) {
      if (required) {
        return yield* new DesktopAgentError({
          code: "target_not_found",
          messageText: "Private/Background mode requires selecting a target window first.",
        });
      }
      return null;
    }
    const found = yield* client.findTarget(targetApp).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopAgentError({
            code: "target_not_found",
            messageText: cause.message,
            cause,
          }),
      ),
    );
    return found.binding;
  });

  const observeImpl = Effect.fn("desktopAgent.observe")(function* (input?: {
    readonly displayId?: number;
    readonly includeElements?: boolean;
    readonly targetApp?: string;
  }) {
    const snap = yield* Ref.get(stateRef);
    const { settings } = yield* getRuntimeSettings;
    if (!settings.enabled) {
      return yield* new DesktopAgentError({
        code: "disabled",
        messageText: "Desktop Agent is disabled in Settings > Desktop Agent.",
      });
    }
    const targetApp = input?.targetApp ?? snap.targetApp;
    const isPrivate = snap.captureScope === "app";
    const privateTarget = isPrivate ? yield* resolveTargetBinding(targetApp, true) : null;

    const frame = yield* client
      .captureFrame({
        displayId: input?.displayId ?? 1,
        privateTarget,
        excludedProcesses: settings.excludedApps,
        onlyIfChanged: false,
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new DesktopAgentError({
              code: "sidecar_error",
              messageText: cause.message,
              cause,
            }),
        ),
      );

    const width = frame.width ?? 1280;
    const height = frame.height ?? 720;
    const region: [number, number, number, number] = frame.region
      ? [frame.region[0], frame.region[1], frame.region[2], frame.region[3]]
      : [0, 0, width, height];
    if (frame.jpegBase64) lastFrameBase64 = frame.jpegBase64;
    if (frame.frameHash) lastFrameHash = frame.frameHash;

    let elements: ReadonlyArray<DesktopAgentAxElement> = [];
    if (input?.includeElements !== false) {
      const axRes = yield* client
        .axTree({
          target: privateTarget,
          targetApp,
          region,
          frameWidth: width,
          frameHeight: height,
        })
        .pipe(Effect.orElseSucceed(() => ({ elements: [], target: null })));
      elements = axRes.elements;
      lastElements = [...elements];
    }

    const windows = yield* client.listWindows.pipe(Effect.orElseSucceed(() => []));

    yield* updateState((s) => ({
      ...s,
      frameSize: [width, height],
      region,
    }));

    return {
      mode: snap.mode,
      status: snap.status,
      captureScope: snap.captureScope,
      targetApp,
      frame: frame.jpegBase64
        ? {
            mimeType: "image/jpeg" as const,
            data: frame.jpegBase64,
            width,
            height,
            region,
            frameHash: frame.frameHash ?? "",
          }
        : null,
      elements: [...elements],
      windows: [...windows],
      tasks: [...snap.tasks],
    };
  });

  const executeSingleParsedCommand = Effect.fn("desktopAgent.executeSingleParsedCommand")(
    function* (
      cmd: ParsedCommand,
      ctx: {
        readonly mode: DesktopAgentMode;
        readonly targetApp: string | null;
        readonly binding: DesktopAgentTargetBinding | null;
        readonly region: readonly [number, number, number, number];
        readonly frameWidth: number;
        readonly frameHeight: number;
        readonly settings: DesktopAgentSettings;
        readonly secrets: ReadonlyArray<string>;
        readonly deciderSpec: string;
      },
    ): Effect.fn.Return<{ readonly ok: boolean; readonly via: string; readonly error?: string }> {
      const elementId = cmd.args.elementId as number | undefined;
      const el = elementId !== undefined ? lastElements.find((e) => e.id === elementId) : undefined;
      const targetElementSummary = el
        ? [el.role, el.title, el.label, el.automationId].filter(Boolean).join(" ")
        : undefined;

      let verdict = safetyGate.assess(cmd, {
        mode: ctx.mode,
        confirmations: ctx.settings.confirmations,
        allowDriveMode: ctx.settings.allowDriveMode,
        targetElementSummary,
      });

      if (
        verdict.action === "allow" &&
        ctx.settings.confirmations &&
        ctx.mode !== "dry-run" &&
        ctx.mode !== "guide" &&
        (cmd.verb === "click" || cmd.verb === "el_press" || cmd.verb === "open") &&
        ctx.deciderSpec !== "local"
      ) {
        const d = yield* Effect.promise(() =>
          runDecision(
            ctx.deciderSpec,
            {
              question: `Is running '${cmd.raw}' (target: ${targetElementSummary ?? "screen"}) irreversible (sending, deleting, purchasing, credentials)?`,
              kind: "predicate",
              frameJpegBase64: lastFrameBase64,
            },
            ctx.settings,
            ctx.secrets,
          ),
        );
        if (d.answer === "yes" && (d.probability ?? 1) >= 0.7) {
          verdict = {
            action: "confirm",
            reason: `Decision model (${d.backend}) flagged action as irreversible`,
            risk: "high",
          };
        }
      }

      if (verdict.action === "deny") {
        return { ok: false, via: "safety-deny", error: verdict.reason };
      }
      if (verdict.action === "confirm") {
        const approved = yield* requestUserConfirmation(cmd.raw, verdict.reason, verdict.risk);
        if (!approved) {
          return {
            ok: false,
            via: "safety-confirm",
            error: `User did not confirm: ${verdict.reason}`,
          };
        }
      }

      const nowMs = yield* Clock.currentTimeMillis;

      if (cmd.verb === "say") {
        const text = String(cmd.args.text ?? "");
        yield* updateState((s) => ({
          ...s,
          lastSay: text,
          companion: { ...s.companion, label: text },
        }));
        yield* PubSub.publish(streamPubSub, {
          type: "say",
          text,
          speak: ctx.settings.ttsMode !== "off",
          at: nowMs,
        });
        return { ok: true, via: "say" };
      }

      if (cmd.verb === "done") {
        const summary = String(cmd.args.text ?? "Done");
        yield* updateState((s) => ({
          ...s,
          companion: { state: "done", message: summary },
        }));
        return { ok: true, via: "done" };
      }

      if (cmd.verb === "note" || cmd.verb === "task") {
        return { ok: true, via: cmd.verb };
      }

      if (cmd.verb === "clear") {
        yield* updateState((s) => ({
          ...s,
          drawings: [],
          lastReplyCard: null,
        }));
        return { ok: true, via: "overlay-clear" };
      }

      if (cmd.verb === "erase") {
        const id = cmd.args.id as string | undefined;
        yield* updateState((s) => ({
          ...s,
          drawings: id ? s.drawings.filter((d) => d.id !== id) : [],
        }));
        return { ok: true, via: "overlay-erase" };
      }

      if (cmd.verb === "point_at" || cmd.verb === "el_point") {
        const x = el ? el.x + Math.round(el.w / 2) : (cmd.args.x as number);
        const y = el ? el.y + Math.round(el.h / 2) : (cmd.args.y as number);
        const label = cmd.args.label as string | undefined;
        yield* updateState((s) => ({
          ...s,
          companion: { state: "working", x, y, ...(label ? { label } : {}) },
        }));
        return { ok: true, via: "guide-point" };
      }

      if (cmd.verb === "answer" || cmd.verb === "el_answer") {
        const text = String(cmd.args.text ?? "");
        const cardId = (cmd.args.id as string | undefined) ?? `answer-${yield* random.uuidV4()}`;
        const card: DesktopAgentReplyCard = {
          id: cardId,
          markdown: text,
          ...(el ? { x: el.x, y: el.y, elementId: el.id } : {}),
          createdAt: nowMs,
        };
        yield* updateState((s) => ({
          ...s,
          lastReplyCard: card,
        }));
        return { ok: true, via: "answer-card" };
      }

      if (cmd.args.kind) {
        const fallbackId = `draw-${yield* random.uuidV4()}`;
        const primitive = buildDrawingPrimitive(cmd, lastElements, nowMs, fallbackId);
        if (primitive) {
          yield* updateState((s) => ({
            ...s,
            drawings: [...s.drawings.filter((d) => d.id !== primitive.id), primitive],
          }));
          return { ok: true, via: "overlay-draw" };
        }
      }

      if (cmd.verb === "point") {
        const instruction = String(cmd.args.instruction ?? "");
        if (!lastFrameBase64) {
          return { ok: false, via: "dexter", error: "No frame available for pointer lane" };
        }
        const frameData = lastFrameBase64;
        const res = yield* Effect.promise(() =>
          queryPointerLane({
            instruction,
            frameJpegBase64: frameData,
            frameWidth: ctx.frameWidth,
            frameHeight: ctx.frameHeight,
            settings: ctx.settings,
          }),
        );
        if (!res.ok || !res.commandLine) {
          return {
            ok: false,
            via: "dexter",
            error: res.error ?? "Pointer lane returned no command",
          };
        }
        const subParsed = parseLine(res.commandLine, {
          elements: lastElements,
          width: ctx.frameWidth,
          height: ctx.frameHeight,
        });
        if (subParsed.kind !== "command") {
          return { ok: false, via: "dexter", error: "Invalid pointer lane output" };
        }
        return yield* executeSingleParsedCommand(subParsed.command, ctx);
      }

      if (cmd.verb === "inspect") {
        return { ok: true, via: "inspect" };
      }

      const targetX =
        el !== undefined ? el.x + Math.round(el.w / 2) : (cmd.args.x as number | undefined);
      const targetY =
        el !== undefined ? el.y + Math.round(el.h / 2) : (cmd.args.y as number | undefined);
      if (targetX !== undefined && targetY !== undefined) {
        yield* updateState((s) => ({
          ...s,
          companion: { state: "working", x: targetX, y: targetY, label: cmd.raw },
        }));
      }

      const nativeRes = yield* client
        .executeLines({
          mode: ctx.mode,
          driveConsent: ctx.settings.allowDriveMode,
          target: ctx.binding,
          targetApp: ctx.targetApp,
          region: ctx.region,
          frameWidth: ctx.frameWidth,
          frameHeight: ctx.frameHeight,
          lines: [cmd.raw],
        })
        .pipe(Effect.result);

      if (Result.isFailure(nativeRes)) {
        return { ok: false, via: "native", error: nativeRes.failure.message };
      }
      const first = nativeRes.success.results[0];
      if (first?.ok) {
        safetyGate.recordExecuted(cmd);
      }
      return {
        ok: first?.ok ?? false,
        via: first?.via ?? "native",
        ...(first?.error ? { error: first.error } : {}),
      };
    },
  );

  const actImpl = Effect.fn("desktopAgent.act")(function* (input: {
    readonly lines: ReadonlyArray<string>;
    readonly mode?: DesktopAgentMode;
    readonly targetApp?: string;
  }) {
    const snap = yield* Ref.get(stateRef);
    const { settings, secrets } = yield* getRuntimeSettings;
    if (!settings.enabled) {
      return yield* new DesktopAgentError({
        code: "disabled",
        messageText: "Desktop Agent is disabled in Settings > Desktop Agent.",
      });
    }
    const mode = input.mode ?? snap.mode;
    const targetApp = input.targetApp ?? snap.targetApp;
    const binding =
      mode === "background" || snap.captureScope === "app"
        ? yield* resolveTargetBinding(targetApp, false)
        : null;
    const frameWidth = snap.frameSize?.[0] ?? 1280;
    const frameHeight = snap.frameSize?.[1] ?? 720;
    const region = snap.region ?? ([0, 0, frameWidth, frameHeight] as const);

    const results: Array<{ line: string; ok: boolean; via: string; error?: string }> = [];
    for (const raw of input.lines) {
      const parsed = parseLine(raw, {
        elements: lastElements,
        width: frameWidth,
        height: frameHeight,
      });
      if (parsed.kind !== "command") {
        results.push({
          line: raw,
          ok: false,
          via: "parse",
          error: parsed.kind === "rejected" ? parsed.reason : "not a command",
        });
        continue;
      }
      const res = yield* executeSingleParsedCommand(parsed.command, {
        mode,
        targetApp,
        binding,
        region,
        frameWidth,
        frameHeight,
        settings,
        secrets,
        deciderSpec: settings.deciderModel,
      });
      results.push({ line: raw, ...res });
    }
    return {
      ok: results.every((r) => r.ok),
      results,
    };
  });

  const decideImpl = Effect.fn("desktopAgent.decide")(function* (input: {
    readonly question: string;
    readonly kind?: "predicate" | "choice";
    readonly choices?: ReadonlyArray<string>;
  }) {
    const { settings, secrets } = yield* getRuntimeSettings;
    return yield* Effect.promise(() =>
      runDecision(
        settings.deciderModel,
        {
          question: input.question,
          kind: input.kind ?? "predicate",
          ...(input.choices ? { choices: input.choices } : {}),
          frameJpegBase64: lastFrameBase64,
        },
        settings,
        secrets,
      ),
    );
  });

  const runServices = yield* Effect.context<
    | ServerConfig.ServerConfig
    | FileSystem.FileSystem
    | Path.Path
    | SecureRandom.SecureRandom
    | ServerSettings.ServerSettingsService
    | DesktopAgentClient.DesktopAgentClient
    | AppNotesStore.AppNotesStore
  >();
  const runEffect = Effect.runPromiseWith(runServices);

  const runTaskImpl = Effect.fn("desktopAgent.runTask")(function* (input: {
    readonly text: string;
    readonly mode?: DesktopAgentMode;
    readonly targetApp?: string | null;
    readonly provider?: string;
    readonly decider?: string;
  }): Effect.fn.Return<DesktopAgentTask, DesktopAgentError> {
    const snap = yield* Ref.get(stateRef);
    const { settings, secrets } = yield* getRuntimeSettings;
    if (!settings.enabled) {
      return yield* new DesktopAgentError({
        code: "disabled",
        messageText: "Desktop Agent is disabled in Settings > Desktop Agent.",
      });
    }
    if (snap.activeTask) {
      yield* stopInternal("Replaced by new task");
    }

    const mode = input.mode ?? snap.mode;
    const targetApp = input.targetApp !== undefined ? input.targetApp : snap.targetApp;
    const providerSpec = input.provider ?? settings.plannerModel;
    const deciderSpec = input.decider ?? settings.deciderModel;
    const taskId = nextTaskId++;
    const createdAt = yield* Clock.currentTimeMillis;

    const task: DesktopAgentTask = {
      id: taskId,
      text: input.text,
      state: "running",
      mode,
      provider: providerSpec,
      targetApp,
      steps: [],
      notes: [],
      createdAt,
      updatedAt: createdAt,
    };

    yield* updateState((s) => ({
      ...s,
      status: "thinking",
      activeTask: task,
      tasks: [task, ...s.tasks].slice(0, MAX_RETAINED_TASKS),
      companion: { state: "thinking", label: input.text.slice(0, 60) },
    }));
    yield* syncMonitor(true);
    safetyGate.resetTurn();

    const isPrivate = snap.captureScope === "app";
    const binding =
      mode === "background" || isPrivate ? yield* resolveTargetBinding(targetApp, isPrivate) : null;

    const displaysRes = yield* client.getDisplays.pipe(
      Effect.orElseSucceed(() => ({
        displays: [
          {
            id: 1,
            widthPt: 1280,
            heightPt: 720,
            scale: 1,
            origin: [0, 0] as [number, number],
            isPrimary: true,
          },
        ],
        cursor: { x: 640, y: 360 },
      })),
    );
    const primary = displaysRes.displays[0]!;
    const frameStartMs = performance.now();
    const captured = yield* client
      .captureFrame({
        displayId: primary.id,
        privateTarget: isPrivate ? binding : null,
        excludedProcesses: settings.excludedApps,
        onlyIfChanged: false,
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new DesktopAgentError({
              code: "sidecar_error",
              messageText: cause.message,
              cause,
            }),
        ),
      );

    const frameWidth = captured.width ?? Math.round(primary.widthPt);
    const frameHeight = captured.height ?? Math.round(primary.heightPt);
    const region =
      captured.region ??
      ([primary.origin[0], primary.origin[1], primary.widthPt, primary.heightPt] as const);
    if (captured.jpegBase64) lastFrameBase64 = captured.jpegBase64;
    if (captured.frameHash) lastFrameHash = captured.frameHash;

    const axRes = yield* client
      .axTree({
        target: binding,
        targetApp,
        region,
        frameWidth,
        frameHeight,
      })
      .pipe(Effect.orElseSucceed(() => ({ elements: [], target: binding })));
    lastElements = [...axRes.elements];

    const nowMs = yield* Clock.currentTimeMillis;
    const instant = matchInstantCommand(input.text, {
      frameWidth,
      frameHeight,
      pointerX: displaysRes.cursor.x,
      pointerY: displaysRes.cursor.y,
      isBrowser: isBrowserProcess(targetApp),
      lastScroll,
      nowMs,
    });

    const appNotes = settings.appNotesEnabled ? yield* appNotesStore.forApp(targetApp) : [];

    // @effect-diagnostics-next-line abortControllerInEffect:off -- Bridged to external streaming fetch calls.
    const controller = new AbortController();
    activeTaskAbortController = controller;

    const executeAndRecordLine = Effect.fn("desktopAgent.executeAndRecordLine")(function* (
      line: string,
      index: number,
      marks: {
        readonly frameMs: number;
        readonly requestMs?: number | undefined;
        readonly headersMs?: number | undefined;
        readonly lineStartMs?: number | undefined;
        readonly lineDoneMs?: number | undefined;
      },
    ) {
      const parsed = parseLine(line, {
        elements: lastElements,
        width: frameWidth,
        height: frameHeight,
      });
      if (parsed.kind !== "command") {
        return {
          ok: false,
          via: "parse",
          error: parsed.kind === "rejected" ? parsed.reason : "prose ignored",
        };
      }
      const stepNow = yield* Clock.currentTimeMillis;
      const step: DesktopAgentTaskStep = {
        index,
        line: parsed.command.raw,
        status: "running",
      };
      yield* updateState((s) =>
        s.activeTask?.id === taskId
          ? {
              ...s,
              status: "acting",
              activeTask: {
                ...s.activeTask,
                steps: [...s.activeTask.steps, step],
                updatedAt: stepNow,
              },
            }
          : s,
      );
      const res = yield* executeSingleParsedCommand(parsed.command, {
        mode,
        targetApp,
        binding: axRes.target ?? binding,
        region,
        frameWidth,
        frameHeight,
        settings,
        secrets,
        deciderSpec,
      });
      const dispatchedMs = performance.now();
      const timingMark: MutableTimingMark = {
        turn: 1,
        index,
        command: parsed.command.raw,
        frameMs: marks.frameMs,
        ...(marks.requestMs !== undefined ? { requestMs: marks.requestMs } : {}),
        ...(marks.headersMs !== undefined ? { headersMs: marks.headersMs } : {}),
        ...(marks.lineStartMs !== undefined ? { lineStartMs: marks.lineStartMs } : {}),
        ...(marks.lineDoneMs !== undefined ? { lineDoneMs: marks.lineDoneMs } : {}),
        dispatchedMs,
        ok: res.ok,
        via: res.via,
        ...(res.error ? { error: res.error } : {}),
      };
      const timing = toActionTiming(timingMark);
      yield* appendRunJsonl(taskId, timing);

      const doneNow = yield* Clock.currentTimeMillis;
      yield* updateState((s) => {
        const updatedSteps =
          s.activeTask?.id === taskId
            ? s.activeTask.steps.map((st) =>
                st.index === index
                  ? {
                      ...st,
                      status: (res.ok ? "done" : "failed") as "done" | "failed",
                      via: res.via,
                      ...(res.error ? { error: res.error } : {}),
                    }
                  : st,
              )
            : [];
        return {
          ...s,
          ...(s.activeTask?.id === taskId
            ? {
                activeTask: {
                  ...s.activeTask,
                  steps: updatedSteps,
                  updatedAt: doneNow,
                },
              }
            : {}),
          timings: [timing, ...s.timings].slice(0, MAX_RETAINED_TIMINGS),
        };
      });
      return res;
    });

    const runOutcome = yield* Effect.gen(function* () {
      if (instant) {
        if (instant.scrollDelta) {
          lastScroll = { ...instant.scrollDelta, atMs: nowMs };
        }
        let idx = 0;
        for (const line of instant.lines) {
          const t = performance.now();
          yield* executeAndRecordLine(line, idx++, {
            frameMs: frameStartMs,
            requestMs: t,
            headersMs: t,
            lineStartMs: t,
            lineDoneMs: t,
          });
        }
        return;
      }

      const requestMs = performance.now();
      let headersMs: number | undefined;
      let lineQueue = Promise.resolve();
      let lineIdx = 0;

      yield* Effect.tryPromise({
        try: () =>
          runPlannerTurn({
            spec: providerSpec,
            prompt: input.text,
            mode,
            frameJpegBase64: lastFrameBase64,
            frameWidth,
            frameHeight,
            elements: lastElements,
            targetApp,
            appNotes,
            history: [],
            ...(settings.sttLanguage ? { sttLanguage: settings.sttLanguage } : {}),
            settings,
            secrets,
            signal: controller.signal,
            onHeaders: (t) => {
              headersMs = t;
            },
            onLine: (line, lineStartMs, lineDoneMs) => {
              const myIdx = lineIdx++;
              lineQueue = lineQueue.then(async () => {
                if (controller.signal.aborted) return;
                await runEffect(
                  executeAndRecordLine(line, myIdx, {
                    frameMs: frameStartMs,
                    requestMs,
                    headersMs,
                    lineStartMs,
                    lineDoneMs,
                  }),
                );
              });
              return lineQueue;
            },
          }).then(() => lineQueue),
        catch: (err) =>
          new DesktopAgentError({
            code: "model_error",
            messageText: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
          }),
      });
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (activeTaskAbortController === controller) activeTaskAbortController = null;
        }).pipe(Effect.andThen(syncMonitor(false))),
      ),
      Effect.result,
    );

    const endNow = yield* Clock.currentTimeMillis;
    const currentSnap = yield* Ref.get(stateRef);
    if (Result.isFailure(runOutcome)) {
      const msg = runOutcome.failure.message;
      const failedTask: DesktopAgentTask = {
        ...(currentSnap.activeTask ?? task),
        state: controller.signal.aborted ? "stopped" : "failed",
        error: msg,
        updatedAt: endNow,
      };
      yield* updateState((s) => ({
        ...s,
        status: "error",
        activeTask: null,
        tasks: [failedTask, ...s.tasks.filter((t) => t.id !== failedTask.id)].slice(
          0,
          MAX_RETAINED_TASKS,
        ),
        companion: { state: "error", message: msg },
      }));
      if (!controller.signal.aborted) {
        return yield* runOutcome.failure;
      }
      return failedTask;
    }

    const completedTask: DesktopAgentTask = {
      ...(currentSnap.activeTask ?? task),
      state: controller.signal.aborted ? "stopped" : "completed",
      updatedAt: endNow,
    };
    yield* updateState((s) => ({
      ...s,
      status: completedTask.state === "stopped" ? "paused" : "done",
      activeTask: null,
      tasks: [completedTask, ...s.tasks.filter((t) => t.id !== completedTask.id)].slice(
        0,
        MAX_RETAINED_TASKS,
      ),
      companion: {
        state: completedTask.state === "stopped" ? "paused" : "done",
        message: completedTask.summary ?? completedTask.text,
      },
    }));
    return completedTask;
  });

  const liveSession = new LiveRealtimeSession(
    initialSettings?.liveProvider ?? "gemini-live:gemini-2.5-flash",
    {
      onState: (liveSnap) => {
        void runEffect(
          updateState((s) => ({
            ...s,
            live: liveSnap,
          })),
        );
      },
      onTranscript: (role, text, final) => {
        void runEffect(
          PubSub.publish(streamPubSub, {
            type: "liveTranscript",
            role,
            text,
            final,
          }),
        );
      },
      onToolCall: async (name, args) => {
        if (name === "say") {
          const text = String(args.text ?? "");
          await runEffect(
            Clock.currentTimeMillis.pipe(
              Effect.flatMap((at) =>
                PubSub.publish(streamPubSub, {
                  type: "say",
                  text,
                  speak: false,
                  at,
                }),
              ),
            ),
          );
          return { ok: true };
        }
        if (name === "check") {
          const d = await runEffect(
            decideImpl({ question: String(args.question ?? "Is the task done?") }),
          );
          return { ok: true, answer: d.answer, probability: d.probability };
        }
        if (name === "act") {
          const lines = String(args.lines ?? "")
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          const res = await runEffect(actImpl({ lines }));
          return { ok: res.ok, results: res.results };
        }
        if (name === "find") {
          const desc = String(args.description ?? "").toLowerCase();
          const match = lastElements.find(
            (e) =>
              e.title?.toLowerCase().includes(desc) ||
              e.label?.toLowerCase().includes(desc) ||
              e.automationId?.toLowerCase().includes(desc),
          );
          if (match) {
            return {
              ok: true,
              x: match.x + Math.round(match.w / 2),
              y: match.y + Math.round(match.h / 2),
              elementId: match.id,
            };
          }
          return { ok: false, error: `Could not find '${desc}'` };
        }
        if (name === "task") {
          const op = String(args.op ?? "status");
          if (op === "stop") {
            await runEffect(stopInternal("Stopped by live session"));
            return { ok: true };
          }
          if (op === "delegate" && args.text) {
            const t = await runEffect(runTaskImpl({ text: String(args.text) }));
            return { ok: true, taskId: t.id, state: t.state };
          }
        }
        return { ok: false, error: `Unsupported live tool '${name}'` };
      },
    },
  );

  // Subscribe to native user hook events (double-Esc / user takeover / hooks_lost)
  yield* Stream.fromPubSub(client.userEvents).pipe(
    Stream.runForEach((ev) =>
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        yield* PubSub.publish(streamPubSub, {
          type: "userEvent",
          kind: ev.kind,
          released: [...ev.released],
          at: nowMs,
        });
        if (ev.kind === "escape_double") {
          yield* stopLiveFrames;
          liveSession.stop();
          yield* stopInternal("Stopped by Esc twice");
        } else if (ev.kind === "user_input") {
          yield* stopInternal("Paused: user took over input");
        } else if (ev.kind === "hooks_lost") {
          yield* stopInternal("Stopped: input monitor hook lost");
        }
      }),
    ),
    Effect.ignore,
    Effect.forkScoped,
  );

  yield* Effect.addFinalizer(() =>
    stopLiveFrames.pipe(
      Effect.andThen(Effect.sync(() => liveSession.stop())),
      Effect.andThen(client.letGo.pipe(Effect.ignore)),
    ),
  );

  const confirmImpl = Effect.fn("desktopAgent.confirm")(function* (input: {
    readonly confirmationId: string;
    readonly approved: boolean;
  }) {
    if (!pendingConfirm || pendingConfirm.id !== input.confirmationId) {
      return { ok: false };
    }
    yield* Deferred.succeed(pendingConfirm.deferred, input.approved).pipe(Effect.ignore);
    return { ok: true };
  });

  const setModeImpl = Effect.fn("desktopAgent.setMode")(function* (input: {
    readonly mode: DesktopAgentMode;
    readonly targetApp?: string | null;
    readonly captureScope?: DesktopAgentCaptureScope;
  }) {
    const { settings } = yield* getRuntimeSettings;
    if (input.mode === "drive" && !settings.allowDriveMode) {
      return yield* new DesktopAgentError({
        code: "mode_refused",
        messageText:
          "Drive mode is disabled. Enable 'Allow Drive mode' in Settings > Desktop Agent.",
      });
    }
    const snap = yield* Ref.get(stateRef);
    const nextScope = input.captureScope ?? snap.captureScope;
    const nextTarget = input.targetApp !== undefined ? input.targetApp : snap.targetApp;
    if (nextScope === "app") {
      yield* resolveTargetBinding(nextTarget, true);
    }
    yield* updateState((s) => ({
      ...s,
      mode: input.mode,
      captureScope: nextScope,
      targetApp: nextTarget,
    }));
    return {
      mode: input.mode,
      targetApp: nextTarget,
      captureScope: nextScope,
    };
  });

  const pointImpl = Effect.fn("desktopAgent.point")(function* (input: {
    readonly instruction: string;
    readonly targetApp?: string;
  }) {
    const snap = yield* Ref.get(stateRef);
    const { settings } = yield* getRuntimeSettings;
    if (!lastFrameBase64) {
      yield* observeImpl({
        includeElements: true,
        ...(input.targetApp ? { targetApp: input.targetApp } : {}),
      });
    }
    const frameWidth = snap.frameSize?.[0] ?? 1280;
    const frameHeight = snap.frameSize?.[1] ?? 720;
    const frameData = lastFrameBase64;
    if (!frameData) {
      return {
        ok: false,
        commandLine: null,
        x: null,
        y: null,
        via: "error",
        error: "Could not capture screen frame",
      };
    }
    return yield* Effect.promise(() =>
      queryPointerLane({
        instruction: input.instruction,
        frameJpegBase64: frameData,
        frameWidth,
        frameHeight,
        settings,
      }),
    );
  });

  const addAppNoteImpl = Effect.fn("desktopAgent.addAppNote")(function* (
    app: string,
    note: string,
  ) {
    return yield* appNotesStore.add(app, note).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopAgentError({
            code: "invalid_command",
            messageText: cause.message,
          }),
      ),
    );
  });

  const removeAppNoteImpl = Effect.fn("desktopAgent.removeAppNote")(function* (app: string) {
    return yield* appNotesStore.remove(app);
  });

  const listModelsImpl = Effect.fn("desktopAgent.listModels")(function* (refresh?: boolean) {
    return yield* Effect.promise(() => fetchOpenRouterCatalog(Boolean(refresh)));
  });

  const doctorImpl = Effect.fn("desktopAgent.doctor")(function* (input?: {
    readonly ping?: boolean;
    readonly pingSpec?: string;
  }) {
    const { settings, secrets } = yield* getRuntimeSettings;
    const checks: DesktopAgentDoctorCheck[] = [];

    const binaryOk = yield* client.isAvailable;
    checks.push({
      id: "sidecar",
      label: "Windows Native Sidecar (t3-desktop-agent.exe)",
      status: binaryOk ? "pass" : "fail",
      detail: binaryOk ? "Native Windows sidecar binary found" : "Binary missing",
      ...(binaryOk ? {} : { fixHint: "Run `vp run build:desktop-agent`." }),
    });

    if (binaryOk) {
      const displays = yield* client.getDisplays.pipe(Effect.result);
      checks.push({
        id: "displays",
        label: "Windows Displays & Cursor",
        status: Result.isSuccess(displays) ? "pass" : "fail",
        detail: Result.isSuccess(displays)
          ? `${displays.success.displays.length} display(s) detected`
          : displays.failure.message,
      });

      const cap = yield* client
        .captureFrame({ maxWidth: 640, onlyIfChanged: false })
        .pipe(Effect.result);
      checks.push({
        id: "capture",
        label: "Screen Capture (Windows.Graphics.Capture)",
        status: Result.isSuccess(cap) ? "pass" : "fail",
        detail: Result.isSuccess(cap)
          ? `Captured ${cap.success.width}x${cap.success.height} frame`
          : cap.failure.message,
      });
    }

    checks.push({
      id: "model",
      label: `Planner Model (${settings.plannerModel})`,
      status: settings.plannerModel === "fake:demo" ? "pass" : "warn",
      detail:
        settings.plannerModel === "fake:demo"
          ? "Offline Demo model ready (no API key required)"
          : `Configured planner: ${settings.plannerModel}`,
    });

    if (input?.ping) {
      const spec = input.pingSpec ?? settings.plannerModel;
      const pingRes = yield* Effect.promise(() => pingProviderSpec(spec, settings, secrets));
      checks.push({
        id: "ping",
        label: `Model Ping (${spec})`,
        status: pingRes.ok ? "pass" : "fail",
        detail: pingRes.detail,
      });
    }

    const checkedAt = yield* Clock.currentTimeMillis;
    return {
      ok: checks.every((c) => c.status !== "fail"),
      checks,
      checkedAt,
    };
  });

  const benchImpl = Effect.fn("desktopAgent.bench")(function* (input?: {
    readonly runs?: number;
    readonly includeLive?: boolean;
  }) {
    const runs = input?.runs ?? 3;
    const details: DesktopAgentBenchRun[] = [];
    for (let i = 0; i < runs; i += 1) {
      const t0 = performance.now();
      const obs = yield* observeImpl({ includeElements: true }).pipe(Effect.result);
      const tCap = performance.now();
      if (Result.isFailure(obs)) {
        details.push({
          runIndex: i + 1,
          mode: "planner",
          ok: false,
          firstActionMs: Math.round(tCap - t0),
          captureToModelMs: Math.round(tCap - t0),
          modelToPostMs: 0,
          postToFeedbackMs: 0,
          error: obs.failure.message,
        });
        continue;
      }
      const actRes = yield* actImpl({ lines: ["move 100 100"], mode: "dry-run" }).pipe(
        Effect.result,
      );
      const tPost = performance.now();
      details.push({
        runIndex: i + 1,
        mode: "planner",
        ok: Result.isSuccess(actRes) && actRes.success.ok,
        firstActionMs: Math.round(tPost - t0),
        captureToModelMs: Math.round(tCap - t0),
        modelToPostMs: Math.round(tPost - tCap),
        postToFeedbackMs: 0,
      });
    }
    const sorted = details.map((d) => d.firstActionMs).sort((a, b) => a - b);
    const medianMs = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
    const successes = details.filter((d) => d.ok).length;
    return {
      runs,
      successRate: runs > 0 ? successes / runs : 0,
      medianMs,
      p95Ms,
      details,
    };
  });

  const installSpeechModelImpl = Effect.fn("desktopAgent.installSpeechModel")(function* (
    modelId: DesktopAgentSpeechModelId,
  ) {
    return yield* Effect.tryPromise({
      try: () => speechManager.install(modelId),
      catch: (err) =>
        new DesktopAgentError({
          code: "speech_error",
          messageText: err instanceof Error ? err.message : String(err),
          cause: err,
        }),
    });
  });

  const removeSpeechModelImpl = Effect.fn("desktopAgent.removeSpeechModel")(function* (
    modelId: DesktopAgentSpeechModelId,
  ) {
    return yield* Effect.tryPromise({
      try: () => speechManager.remove(modelId),
      catch: () => false,
    }).pipe(Effect.orElseSucceed(() => false));
  });

  const transcribeImpl = Effect.fn("desktopAgent.transcribe")(function* (input: {
    readonly audioBase64: string;
    readonly mimeType?: string;
    readonly runTask?: boolean;
  }) {
    const { settings, secrets } = yield* getRuntimeSettings;
    const text = yield* Effect.tryPromise({
      try: () =>
        transcribeAudio({
          audioBase64: input.audioBase64,
          mimeType: input.mimeType ?? "audio/wav",
          settings,
          secrets,
        }),
      catch: (err) =>
        new DesktopAgentError({
          code: "speech_error",
          messageText: err instanceof Error ? err.message : String(err),
          cause: err,
        }),
    });
    if (input.runTask && text.trim()) {
      const task = yield* runTaskImpl({ text });
      return { text, taskId: task.id };
    }
    return { text };
  });

  const startLiveImpl = Effect.fn("desktopAgent.startLive")(function* (input?: {
    readonly mode?: DesktopAgentMode;
    readonly targetApp?: string | null;
    readonly provider?: string;
  }) {
    const { settings } = yield* getRuntimeSettings;
    if (!settings.enabled) {
      return yield* new DesktopAgentError({
        code: "disabled",
        messageText: "Desktop Agent is disabled.",
      });
    }
    if (input?.mode || input?.targetApp !== undefined) {
      yield* updateState((s) => ({
        ...s,
        ...(input.mode ? { mode: input.mode } : {}),
        ...(input.targetApp !== undefined ? { targetApp: input.targetApp } : {}),
      }));
    }
    yield* Effect.tryPromise({
      try: () => liveSession.start(settings, input?.provider),
      catch: (err) =>
        new DesktopAgentError({
          code: "model_error",
          messageText: err instanceof Error ? err.message : String(err),
          cause: err,
        }),
    });
    yield* syncMonitor(true);
    yield* stopLiveFrames;
    liveFrameFiber = yield* Effect.gen(function* () {
      if (!liveSession.getSnapshot().active) return;
      const frame = yield* client
        .captureFrame({
          onlyIfChanged: true,
          lastFrameHash,
          excludedProcesses: settings.excludedApps,
        })
        .pipe(Effect.orElseSucceed(() => null));
      if (frame && !frame.unchanged && frame.jpegBase64) {
        lastFrameBase64 = frame.jpegBase64;
        lastFrameHash = frame.frameHash ?? lastFrameHash;
        liveSession.sendFrame(frame.jpegBase64);
      }
    }).pipe(Effect.repeat(Schedule.spaced("1 second")), Effect.ignore, Effect.forkIn(serviceScope));
    return { active: true };
  });

  const sendLiveAudioImpl = (input: {
    readonly pcm16Base64: string;
    readonly sampleRate?: number;
  }) =>
    Effect.sync(() => {
      if (!liveSession.getSnapshot().active) return { accepted: false };
      liveSession.sendAudioPcm16(input.pcm16Base64, input.sampleRate ?? 16000);
      return { accepted: true };
    }).pipe(Effect.withSpan("desktopAgent.sendLiveAudio"));

  return DesktopAgentService.of({
    getState: Ref.get(stateRef),
    subscribe: Stream.unwrap(
      Effect.gen(function* () {
        const snapshot = yield* Ref.get(stateRef);
        return Stream.concat(
          Stream.make({ type: "snapshot" as const, snapshot }),
          Stream.fromPubSub(streamPubSub),
        );
      }),
    ),
    observe: observeImpl,
    act: actImpl,
    runTask: runTaskImpl,
    stop: stopInternal(undefined),
    confirm: confirmImpl,
    setMode: setModeImpl,
    clearDrawings: updateState((s) => ({
      ...s,
      drawings: [],
      lastReplyCard: null,
    })).pipe(Effect.as({ cleared: true })),
    listWindows: client.listWindows.pipe(
      Effect.mapError(
        (cause) =>
          new DesktopAgentError({
            code: "sidecar_error",
            messageText: cause.message,
            cause,
          }),
      ),
    ),
    decide: decideImpl,
    point: pointImpl,
    listAppNotes: appNotesStore.list,
    addAppNote: addAppNoteImpl,
    removeAppNote: removeAppNoteImpl,
    clearAppNotes: appNotesStore.clear,
    listModels: listModelsImpl,
    doctor: doctorImpl,
    bench: benchImpl,
    listSpeechModels: Effect.sync(() => speechManager.list()),
    installSpeechModel: installSpeechModelImpl,
    removeSpeechModel: removeSpeechModelImpl,
    transcribe: transcribeImpl,
    startLive: startLiveImpl,
    stopLive: stopLiveFrames.pipe(
      Effect.andThen(
        Effect.sync(() => {
          liveSession.stop();
          return { active: false };
        }),
      ),
      Effect.tap(() => syncMonitor(false)),
    ),
    sendLiveAudio: sendLiveAudioImpl,
  });
});

export const layer = Layer.effect(DesktopAgentService, make);
