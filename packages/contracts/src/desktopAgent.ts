import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString, TrimmedString } from "./baseSchemas.ts";
import { SettingsSecretValue } from "./settingsSecretValue.ts";

export const DesktopAgentMode = Schema.Literals(["dry-run", "background", "drive", "guide"]);
export type DesktopAgentMode = typeof DesktopAgentMode.Type;

export const DesktopAgentCaptureScope = Schema.Literals(["screen", "app"]);
export type DesktopAgentCaptureScope = typeof DesktopAgentCaptureScope.Type;

export const DesktopAgentPointerTolerance = Schema.Literals(["normal", "assistive"]);
export type DesktopAgentPointerTolerance = typeof DesktopAgentPointerTolerance.Type;

export const DesktopAgentCompanionState = Schema.Literals([
  "idle",
  "listening",
  "thinking",
  "working",
  "paused",
  "error",
  "done",
]);
export type DesktopAgentCompanionState = typeof DesktopAgentCompanionState.Type;

export const DesktopAgentStatus = Schema.Literals([
  "idle",
  "listening",
  "thinking",
  "acting",
  "paused",
  "confirming",
  "error",
  "done",
]);
export type DesktopAgentStatus = typeof DesktopAgentStatus.Type;

export const DesktopAgentSttProvider = Schema.Literals([
  "off",
  "openai",
  "deepseek",
  "gemini",
  "whisper-local",
  "parakeet:v3",
  "canary:180m-flash",
  "whisper:small",
  "whisper:turbo",
]);
export type DesktopAgentSttProvider = typeof DesktopAgentSttProvider.Type;

export const DesktopAgentTtsMode = Schema.Literals(["off", "system", "openai"]);
export type DesktopAgentTtsMode = typeof DesktopAgentTtsMode.Type;

export const DesktopAgentSpeechModelId = Schema.Literals([
  "parakeet:v3",
  "canary:180m-flash",
  "whisper:small",
  "whisper:turbo",
]);
export type DesktopAgentSpeechModelId = typeof DesktopAgentSpeechModelId.Type;

export const DesktopAgentDisplayInfo = Schema.Struct({
  id: Schema.Int,
  widthPt: Schema.Number,
  heightPt: Schema.Number,
  scale: Schema.Number,
  origin: Schema.Tuple([Schema.Number, Schema.Number]),
  isPrimary: Schema.Boolean,
});
export type DesktopAgentDisplayInfo = typeof DesktopAgentDisplayInfo.Type;

export const DesktopAgentTargetBinding = Schema.Struct({
  pid: Schema.Int,
  startTime: Schema.Number,
});
export type DesktopAgentTargetBinding = typeof DesktopAgentTargetBinding.Type;

export const DesktopAgentWindowSummary = Schema.Struct({
  hwnd: Schema.Number,
  pid: Schema.Int,
  startTime: Schema.Number,
  ownerPid: Schema.Int,
  processName: Schema.String,
  title: Schema.String,
  rect: Schema.Tuple([Schema.Number, Schema.Number, Schema.Number, Schema.Number]),
  isTool: Schema.Boolean,
});
export type DesktopAgentWindowSummary = typeof DesktopAgentWindowSummary.Type;

export const DesktopAgentAxElement = Schema.Struct({
  id: Schema.Int,
  role: Schema.String,
  title: Schema.optionalKey(Schema.NullOr(Schema.String)),
  label: Schema.optionalKey(Schema.NullOr(Schema.String)),
  value: Schema.optionalKey(Schema.NullOr(Schema.String)),
  placeholder: Schema.optionalKey(Schema.NullOr(Schema.String)),
  automationId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  enabled: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  x: Schema.Int,
  y: Schema.Int,
  w: Schema.Int,
  h: Schema.Int,
});
export type DesktopAgentAxElement = typeof DesktopAgentAxElement.Type;

export const DesktopAgentDrawingKind = Schema.Literals([
  "box",
  "highlight",
  "circle",
  "ellipse",
  "line",
  "arrow",
  "stroke",
  "step",
  "label",
  "card",
  "text",
  "pen",
  "marker",
  "answer",
]);
export type DesktopAgentDrawingKind = typeof DesktopAgentDrawingKind.Type;

export const DesktopAgentDrawingPrimitive = Schema.Struct({
  id: Schema.String,
  kind: DesktopAgentDrawingKind,
  x: Schema.optionalKey(Schema.Number),
  y: Schema.optionalKey(Schema.Number),
  w: Schema.optionalKey(Schema.Number),
  h: Schema.optionalKey(Schema.Number),
  r: Schema.optionalKey(Schema.Number),
  x1: Schema.optionalKey(Schema.Number),
  y1: Schema.optionalKey(Schema.Number),
  x2: Schema.optionalKey(Schema.Number),
  y2: Schema.optionalKey(Schema.Number),
  points: Schema.optionalKey(Schema.Array(Schema.Tuple([Schema.Number, Schema.Number]))),
  stepNumber: Schema.optionalKey(Schema.Int),
  text: Schema.optionalKey(Schema.String),
  color: Schema.optionalKey(Schema.String),
  width: Schema.optionalKey(Schema.Number),
  speed: Schema.optionalKey(Schema.Number),
  keep: Schema.optionalKey(Schema.Boolean),
  straight: Schema.optionalKey(Schema.Boolean),
  icon: Schema.optionalKey(Schema.String),
  elementId: Schema.optionalKey(Schema.Int),
  createdAt: Schema.Number,
});
export type DesktopAgentDrawingPrimitive = typeof DesktopAgentDrawingPrimitive.Type;

export const DesktopAgentReplyCard = Schema.Struct({
  id: Schema.String,
  title: Schema.optionalKey(Schema.String),
  markdown: Schema.String,
  x: Schema.optionalKey(Schema.Number),
  y: Schema.optionalKey(Schema.Number),
  elementId: Schema.optionalKey(Schema.Int),
  createdAt: Schema.Number,
});
export type DesktopAgentReplyCard = typeof DesktopAgentReplyCard.Type;

export const DesktopAgentConfirmationRequest = Schema.Struct({
  confirmationId: Schema.String,
  commandLine: Schema.String,
  description: Schema.String,
  reason: Schema.String,
  risk: Schema.Literals(["low", "medium", "high"]),
  expiresAt: Schema.Number,
});
export type DesktopAgentConfirmationRequest = typeof DesktopAgentConfirmationRequest.Type;

export const DesktopAgentActionTiming = Schema.Struct({
  turn: Schema.Int,
  index: Schema.Int,
  command: Schema.String,
  observationMs: Schema.NullOr(Schema.Number),
  transportMs: Schema.NullOr(Schema.Number),
  inferenceMs: Schema.NullOr(Schema.Number),
  lineMs: Schema.NullOr(Schema.Number),
  dispatchMs: Schema.NullOr(Schema.Number),
  appResponseMs: Schema.NullOr(Schema.Number),
  feedbackMs: Schema.NullOr(Schema.Number),
  totalMs: Schema.NullOr(Schema.Number),
  ok: Schema.Boolean,
  via: Schema.String,
  error: Schema.optionalKey(Schema.String),
});
export type DesktopAgentActionTiming = typeof DesktopAgentActionTiming.Type;

export const DesktopAgentTaskState = Schema.Literals([
  "queued",
  "running",
  "confirming",
  "completed",
  "stopped",
  "failed",
]);
export type DesktopAgentTaskState = typeof DesktopAgentTaskState.Type;

export const DesktopAgentTaskStep = Schema.Struct({
  index: Schema.Int,
  line: Schema.String,
  status: Schema.Literals(["pending", "running", "done", "failed", "skipped"]),
  via: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
});
export type DesktopAgentTaskStep = typeof DesktopAgentTaskStep.Type;

export const DesktopAgentTask = Schema.Struct({
  id: Schema.Int,
  text: Schema.String,
  state: DesktopAgentTaskState,
  mode: DesktopAgentMode,
  provider: Schema.String,
  targetApp: Schema.NullOr(Schema.String),
  steps: Schema.Array(DesktopAgentTaskStep),
  notes: Schema.Array(Schema.String),
  summary: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
});
export type DesktopAgentTask = typeof DesktopAgentTask.Type;

export const DesktopAgentCompanionSnapshot = Schema.Struct({
  state: DesktopAgentCompanionState,
  x: Schema.optionalKey(Schema.Number),
  y: Schema.optionalKey(Schema.Number),
  label: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
});
export type DesktopAgentCompanionSnapshot = typeof DesktopAgentCompanionSnapshot.Type;

export const DesktopAgentLiveSnapshot = Schema.Struct({
  active: Schema.Boolean,
  state: Schema.Literals(["idle", "connecting", "listening", "acting", "error"]),
  provider: Schema.String,
  transcript: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
});
export type DesktopAgentLiveSnapshot = typeof DesktopAgentLiveSnapshot.Type;

export const DesktopAgentStateSnapshot = Schema.Struct({
  available: Schema.Boolean,
  unavailableReason: Schema.optionalKey(Schema.String),
  status: DesktopAgentStatus,
  mode: DesktopAgentMode,
  captureScope: DesktopAgentCaptureScope,
  targetApp: Schema.NullOr(Schema.String),
  driveConsent: Schema.Boolean,
  confirmations: Schema.Boolean,
  activeTask: Schema.NullOr(DesktopAgentTask),
  tasks: Schema.Array(DesktopAgentTask),
  pendingConfirmation: Schema.NullOr(DesktopAgentConfirmationRequest),
  lastReplyCard: Schema.NullOr(DesktopAgentReplyCard),
  lastSay: Schema.NullOr(Schema.String),
  drawings: Schema.Array(DesktopAgentDrawingPrimitive),
  companion: DesktopAgentCompanionSnapshot,
  live: DesktopAgentLiveSnapshot,
  timings: Schema.Array(DesktopAgentActionTiming),
  frameSize: Schema.NullOr(Schema.Tuple([Schema.Int, Schema.Int])),
  region: Schema.NullOr(Schema.Tuple([Schema.Number, Schema.Number, Schema.Number, Schema.Number])),
});
export type DesktopAgentStateSnapshot = typeof DesktopAgentStateSnapshot.Type;

export const DesktopAgentStreamEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("snapshot"),
    snapshot: DesktopAgentStateSnapshot,
  }),
  Schema.Struct({
    type: Schema.Literal("say"),
    text: Schema.String,
    speak: Schema.Boolean,
    at: Schema.Number,
  }),
  Schema.Struct({
    type: Schema.Literal("userEvent"),
    kind: Schema.Literals(["escape_double", "user_input", "hooks_lost"]),
    released: Schema.Array(Schema.String),
    at: Schema.Number,
  }),
  Schema.Struct({
    type: Schema.Literal("liveTranscript"),
    role: Schema.Literals(["user", "assistant"]),
    text: Schema.String,
    final: Schema.Boolean,
  }),
]);
export type DesktopAgentStreamEvent = typeof DesktopAgentStreamEvent.Type;

export const DesktopAgentSettings = Schema.Struct({
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
  defaultMode: DesktopAgentMode.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("background" as const)),
  ),
  allowDriveMode: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  confirmations: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
  pointerTolerance: DesktopAgentPointerTolerance.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("normal" as const)),
  ),
  captureScope: DesktopAgentCaptureScope.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("screen" as const)),
  ),
  privateTargetApp: Schema.NullOr(TrimmedString).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  excludedApps: Schema.Array(TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  plannerModel: TrimmedNonEmptyString.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("fake:demo")),
  ),
  deciderModel: TrimmedNonEmptyString.pipe(Schema.withDecodingDefaultKey(Effect.succeed("local"))),
  liveProvider: TrimmedNonEmptyString.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("gemini-live:gemini-2.5-flash")),
  ),
  pointerLane: Schema.Literals(["off", "dexter"]).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("off" as const)),
  ),
  dexterUrl: TrimmedString.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("ws://127.0.0.1:8769/ws")),
  ),
  dexterApiKey: SettingsSecretValue.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("")),
    Schema.annotateKey({ settingsSecret: true }),
  ),
  nemotronBaseUrl: TrimmedString.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("http://127.0.0.1:8000/v1")),
  ),
  openaiCompatibleBaseUrl: TrimmedString.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("http://127.0.0.1:11434/v1")),
  ),
  sttProvider: DesktopAgentSttProvider.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("off" as const)),
  ),
  sttLanguage: TrimmedString.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))),
  whisperLocalBaseUrl: TrimmedString.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("http://127.0.0.1:8178/v1")),
  ),
  ttsMode: DesktopAgentTtsMode.pipe(Schema.withDecodingDefaultKey(Effect.succeed("off" as const))),
  appNotesEnabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
  commandBarShortcut: TrimmedString.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("Alt+Space")),
  ),
  talkShortcut: TrimmedString.pipe(Schema.withDecodingDefaultKey(Effect.succeed("Control+Space"))),
  onboardingDryRunCompleted: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
  openaiApiKey: SettingsSecretValue.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("")),
    Schema.annotateKey({ settingsSecret: true }),
  ),
  anthropicApiKey: SettingsSecretValue.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("")),
    Schema.annotateKey({ settingsSecret: true }),
  ),
  geminiApiKey: SettingsSecretValue.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("")),
    Schema.annotateKey({ settingsSecret: true }),
  ),
  openrouterApiKey: SettingsSecretValue.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("")),
    Schema.annotateKey({ settingsSecret: true }),
  ),
  deepseekApiKey: SettingsSecretValue.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("")),
    Schema.annotateKey({ settingsSecret: true }),
  ),
  vercelApiKey: SettingsSecretValue.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("")),
    Schema.annotateKey({ settingsSecret: true }),
  ),
});
export type DesktopAgentSettings = typeof DesktopAgentSettings.Type;

export const DEFAULT_DESKTOP_AGENT_SETTINGS: DesktopAgentSettings = Schema.decodeSync(
  DesktopAgentSettings,
)({});

export const DesktopAgentSettingsPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  defaultMode: Schema.optionalKey(DesktopAgentMode),
  allowDriveMode: Schema.optionalKey(Schema.Boolean),
  confirmations: Schema.optionalKey(Schema.Boolean),
  pointerTolerance: Schema.optionalKey(DesktopAgentPointerTolerance),
  captureScope: Schema.optionalKey(DesktopAgentCaptureScope),
  privateTargetApp: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  excludedApps: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  plannerModel: Schema.optionalKey(TrimmedNonEmptyString),
  deciderModel: Schema.optionalKey(TrimmedNonEmptyString),
  liveProvider: Schema.optionalKey(TrimmedNonEmptyString),
  pointerLane: Schema.optionalKey(Schema.Literals(["off", "dexter"])),
  dexterUrl: Schema.optionalKey(TrimmedString),
  dexterApiKey: Schema.optionalKey(SettingsSecretValue),
  nemotronBaseUrl: Schema.optionalKey(TrimmedString),
  openaiCompatibleBaseUrl: Schema.optionalKey(TrimmedString),
  sttProvider: Schema.optionalKey(DesktopAgentSttProvider),
  sttLanguage: Schema.optionalKey(TrimmedString),
  whisperLocalBaseUrl: Schema.optionalKey(TrimmedString),
  ttsMode: Schema.optionalKey(DesktopAgentTtsMode),
  appNotesEnabled: Schema.optionalKey(Schema.Boolean),
  commandBarShortcut: Schema.optionalKey(TrimmedString),
  talkShortcut: Schema.optionalKey(TrimmedString),
  onboardingDryRunCompleted: Schema.optionalKey(Schema.Boolean),
  openaiApiKey: Schema.optionalKey(SettingsSecretValue),
  anthropicApiKey: Schema.optionalKey(SettingsSecretValue),
  geminiApiKey: Schema.optionalKey(SettingsSecretValue),
  openrouterApiKey: Schema.optionalKey(SettingsSecretValue),
  deepseekApiKey: Schema.optionalKey(SettingsSecretValue),
  vercelApiKey: Schema.optionalKey(SettingsSecretValue),
});
export type DesktopAgentSettingsPatch = typeof DesktopAgentSettingsPatch.Type;

export const DesktopAgentAppNotesMap = Schema.Record(
  TrimmedNonEmptyString,
  Schema.Array(TrimmedNonEmptyString),
);
export type DesktopAgentAppNotesMap = typeof DesktopAgentAppNotesMap.Type;

export const DesktopAgentSpeechModelInfo = Schema.Struct({
  id: DesktopAgentSpeechModelId,
  label: Schema.String,
  sizeMb: Schema.Int,
  notes: Schema.String,
  installed: Schema.Boolean,
  downloading: Schema.Boolean,
  progressPct: Schema.Number,
  path: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
});
export type DesktopAgentSpeechModelInfo = typeof DesktopAgentSpeechModelInfo.Type;

export const DesktopAgentDoctorCheck = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  status: Schema.Literals(["pass", "warn", "fail"]),
  detail: Schema.String,
  fixHint: Schema.optionalKey(Schema.String),
});
export type DesktopAgentDoctorCheck = typeof DesktopAgentDoctorCheck.Type;

export const DesktopAgentDoctorResult = Schema.Struct({
  ok: Schema.Boolean,
  checks: Schema.Array(DesktopAgentDoctorCheck),
  checkedAt: Schema.Number,
});
export type DesktopAgentDoctorResult = typeof DesktopAgentDoctorResult.Type;

export const DesktopAgentCatalogModel = Schema.Struct({
  spec: Schema.String,
  provider: Schema.String,
  modelId: Schema.String,
  label: Schema.String,
  vision: Schema.Boolean,
  tools: Schema.Boolean,
});
export type DesktopAgentCatalogModel = typeof DesktopAgentCatalogModel.Type;

export const DesktopAgentBenchRun = Schema.Struct({
  runIndex: Schema.Int,
  mode: Schema.Literals(["planner", "live"]),
  ok: Schema.Boolean,
  firstActionMs: Schema.Number,
  captureToModelMs: Schema.Number,
  modelToPostMs: Schema.Number,
  postToFeedbackMs: Schema.Number,
  error: Schema.optionalKey(Schema.String),
});
export type DesktopAgentBenchRun = typeof DesktopAgentBenchRun.Type;

export const DesktopAgentBenchResult = Schema.Struct({
  runs: Schema.Int,
  successRate: Schema.Number,
  medianMs: Schema.Number,
  p95Ms: Schema.Number,
  details: Schema.Array(DesktopAgentBenchRun),
});
export type DesktopAgentBenchResult = typeof DesktopAgentBenchResult.Type;

export const DesktopAgentRunTaskInput = Schema.Struct({
  text: TrimmedNonEmptyString,
  mode: Schema.optionalKey(DesktopAgentMode),
  targetApp: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  provider: Schema.optionalKey(TrimmedNonEmptyString),
  decider: Schema.optionalKey(TrimmedNonEmptyString),
});
export type DesktopAgentRunTaskInput = typeof DesktopAgentRunTaskInput.Type;

export const DesktopAgentActInput = Schema.Struct({
  lines: Schema.Array(TrimmedNonEmptyString),
  mode: Schema.optionalKey(DesktopAgentMode),
  targetApp: Schema.optionalKey(Schema.NullOr(TrimmedString)),
});
export type DesktopAgentActInput = typeof DesktopAgentActInput.Type;

export const DesktopAgentConfirmInput = Schema.Struct({
  confirmationId: TrimmedNonEmptyString,
  approved: Schema.Boolean,
});
export type DesktopAgentConfirmInput = typeof DesktopAgentConfirmInput.Type;

export const DesktopAgentSetModeInput = Schema.Struct({
  mode: DesktopAgentMode,
  targetApp: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  captureScope: Schema.optionalKey(DesktopAgentCaptureScope),
});
export type DesktopAgentSetModeInput = typeof DesktopAgentSetModeInput.Type;

export const DesktopAgentAppNoteMutationInput = Schema.Struct({
  app: TrimmedNonEmptyString,
  note: Schema.optionalKey(TrimmedNonEmptyString),
});
export type DesktopAgentAppNoteMutationInput = typeof DesktopAgentAppNoteMutationInput.Type;

export const DesktopAgentSpeechAudioInput = Schema.Struct({
  audioBase64: Schema.String,
  mimeType: Schema.optionalKey(Schema.String),
  runTask: Schema.optionalKey(Schema.Boolean),
});
export type DesktopAgentSpeechAudioInput = typeof DesktopAgentSpeechAudioInput.Type;

export const DesktopAgentSpeechModelInput = Schema.Struct({
  modelId: DesktopAgentSpeechModelId,
});
export type DesktopAgentSpeechModelInput = typeof DesktopAgentSpeechModelInput.Type;

export const DesktopAgentLiveStartInput = Schema.Struct({
  mode: Schema.optionalKey(DesktopAgentMode),
  targetApp: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  provider: Schema.optionalKey(TrimmedNonEmptyString),
});
export type DesktopAgentLiveStartInput = typeof DesktopAgentLiveStartInput.Type;

export const DesktopAgentLiveAudioInput = Schema.Struct({
  pcm16Base64: Schema.String,
  sampleRate: Schema.optionalKey(Schema.Int),
});
export type DesktopAgentLiveAudioInput = typeof DesktopAgentLiveAudioInput.Type;

export const DesktopAgentModelsInput = Schema.Struct({
  refresh: Schema.optionalKey(Schema.Boolean),
});
export type DesktopAgentModelsInput = typeof DesktopAgentModelsInput.Type;

export const DesktopAgentDoctorInput = Schema.Struct({
  ping: Schema.optionalKey(Schema.Boolean),
  pingSpec: Schema.optionalKey(TrimmedNonEmptyString),
});
export type DesktopAgentDoctorInput = typeof DesktopAgentDoctorInput.Type;

export const DesktopAgentBenchInput = Schema.Struct({
  runs: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))),
  includeLive: Schema.optionalKey(Schema.Boolean),
});
export type DesktopAgentBenchInput = typeof DesktopAgentBenchInput.Type;

export class DesktopAgentError extends Schema.TaggedError<DesktopAgentError>()(
  "DesktopAgentError",
  {
    code: Schema.Literals([
      "unavailable",
      "disabled",
      "invalid_command",
      "mode_refused",
      "safety_denied",
      "target_not_found",
      "model_error",
      "sidecar_error",
      "speech_error",
    ]),
    messageText: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.messageText;
  }
}

export const DesktopToolObserveInput = Schema.Struct({
  displayId: Schema.optional(Schema.Int),
  includeElements: Schema.optional(Schema.Boolean),
  targetApp: Schema.optional(TrimmedString),
});
export type DesktopToolObserveInput = typeof DesktopToolObserveInput.Type;

export const DesktopToolObserveResult = Schema.Struct({
  mode: DesktopAgentMode,
  status: DesktopAgentStatus,
  captureScope: DesktopAgentCaptureScope,
  targetApp: Schema.NullOr(Schema.String),
  frame: Schema.NullOr(
    Schema.Struct({
      mimeType: Schema.Literal("image/jpeg"),
      data: Schema.String,
      width: Schema.Int,
      height: Schema.Int,
      region: Schema.Tuple([Schema.Number, Schema.Number, Schema.Number, Schema.Number]),
      frameHash: Schema.String,
    }),
  ),
  elements: Schema.Array(DesktopAgentAxElement),
  windows: Schema.Array(DesktopAgentWindowSummary),
  tasks: Schema.Array(DesktopAgentTask),
});
export type DesktopToolObserveResult = typeof DesktopToolObserveResult.Type;

export const DesktopToolRunTaskInput = Schema.Struct({
  text: TrimmedNonEmptyString.annotate({
    description: "Natural language instruction for the Windows desktop agent.",
  }),
  mode: Schema.optional(DesktopAgentMode),
  targetApp: Schema.optional(TrimmedString),
  provider: Schema.optional(TrimmedNonEmptyString),
  decider: Schema.optional(TrimmedNonEmptyString),
});
export type DesktopToolRunTaskInput = typeof DesktopToolRunTaskInput.Type;

export const DesktopToolRunTaskResult = Schema.Struct({
  task: DesktopAgentTask,
});
export type DesktopToolRunTaskResult = typeof DesktopToolRunTaskResult.Type;

export const DesktopToolTaskStatusInput = Schema.Struct({
  taskId: Schema.Int,
});
export type DesktopToolTaskStatusInput = typeof DesktopToolTaskStatusInput.Type;

export const DesktopToolTaskStatusResult = Schema.Struct({
  task: Schema.NullOr(DesktopAgentTask),
});
export type DesktopToolTaskStatusResult = typeof DesktopToolTaskStatusResult.Type;

export const DesktopToolTasksResult = Schema.Struct({
  tasks: Schema.Array(DesktopAgentTask),
  activeTask: Schema.NullOr(DesktopAgentTask),
});
export type DesktopToolTasksResult = typeof DesktopToolTasksResult.Type;

export const DesktopToolActInput = Schema.Struct({
  lines: Schema.Array(TrimmedNonEmptyString).annotate({
    description:
      'Command lines such as click X Y, type "text", press ctrl+t, press #3, open "Notepad", arrow X1 Y1 X2 Y2.',
  }),
  mode: Schema.optional(DesktopAgentMode),
  targetApp: Schema.optional(TrimmedString),
});
export type DesktopToolActInput = typeof DesktopToolActInput.Type;

export const DesktopToolActResult = Schema.Struct({
  ok: Schema.Boolean,
  results: Schema.Array(
    Schema.Struct({
      line: Schema.String,
      ok: Schema.Boolean,
      via: Schema.String,
      error: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type DesktopToolActResult = typeof DesktopToolActResult.Type;

export const DesktopToolDecideInput = Schema.Struct({
  question: TrimmedNonEmptyString,
  kind: Schema.optional(Schema.Literals(["predicate", "choice"])),
  choices: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type DesktopToolDecideInput = typeof DesktopToolDecideInput.Type;

export const DesktopToolDecideResult = Schema.Struct({
  answer: Schema.String,
  probability: Schema.NullOr(Schema.Number),
  backend: Schema.String,
  decisionMs: Schema.Number,
});
export type DesktopToolDecideResult = typeof DesktopToolDecideResult.Type;

export const DesktopToolPointInput = Schema.Struct({
  instruction: TrimmedNonEmptyString.annotate({
    description: 'Single mouse/pointer instruction, e.g. Click the "Apply" button.',
  }),
  targetApp: Schema.optional(TrimmedString),
});
export type DesktopToolPointInput = typeof DesktopToolPointInput.Type;

export const DesktopToolPointResult = Schema.Struct({
  ok: Schema.Boolean,
  commandLine: Schema.NullOr(Schema.String),
  x: Schema.NullOr(Schema.Number),
  y: Schema.NullOr(Schema.Number),
  via: Schema.String,
  error: Schema.optionalKey(Schema.String),
});
export type DesktopToolPointResult = typeof DesktopToolPointResult.Type;

export const DesktopToolSetModeInput = Schema.Struct({
  mode: DesktopAgentMode,
  targetApp: Schema.optional(TrimmedString),
  captureScope: Schema.optional(DesktopAgentCaptureScope),
});
export type DesktopToolSetModeInput = typeof DesktopToolSetModeInput.Type;

export const DesktopToolSetModeResult = Schema.Struct({
  mode: DesktopAgentMode,
  targetApp: Schema.NullOr(Schema.String),
  captureScope: DesktopAgentCaptureScope,
});
export type DesktopToolSetModeResult = typeof DesktopToolSetModeResult.Type;

export const DesktopToolStopResult = Schema.Struct({
  stopped: Schema.Boolean,
  released: Schema.Array(Schema.String),
});
export type DesktopToolStopResult = typeof DesktopToolStopResult.Type;
