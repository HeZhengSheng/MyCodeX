import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  type BotDispatchRequest,
  type BotEvolutionEvent,
  type BotMemoryCategory,
  type BotMemoryEntry,
  type BotMemoryId,
  type BotRecord,
  type BotUpsertInput,
  type BotUpsertMemoryInput,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  BookOpenIcon,
  BrainIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  CopyIcon,
  CpuIcon,
  FileTextIcon,
  FolderOpenIcon,
  HistoryIcon,
  MessagesSquareIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  Settings2Icon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import {
  type ChangeEvent,
  type CSSProperties,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { cn } from "~/lib/utils";
import { namedClipboardTarget, useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { withImplicitFastModeDefault } from "@t3tools/shared/model";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { usePanelAnimationSettings } from "../../panelAnimations";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { getProviderModelCapabilities } from "../../providerModels";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  ComposerEffortColumn,
  ComposerPickerFooter,
  describeComposerEffort,
} from "../chat/ComposerModelEffort";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import type { TraitsSelectionInput } from "../chat/TraitsPicker";
import { RightPanelSheet } from "../RightPanelSheet";
import {
  BOT_AVATAR_ACCEPT,
  BotAvatarCropDialog,
  validateBotAvatarFile,
} from "../settings/BotAvatarCropDialog";
import { decodeModelRef, encodeModelRef, formatBotModelDisplay } from "../settings/BotEditorDialog";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { deriveItemWorkStatus, formatBotWorkStatusText } from "@t3tools/shared/botWorkStatus";
import { BOT_MASCOT_IDS, BotAvatar, isCustomBotAvatar } from "./BotAvatar";
import { BotStatusPhrasesEditor } from "./BotStatusPhrasesEditor";
import {
  BotGrowthTimeline,
  BotMemoryForm,
  memoryCategories,
  useBotGrowthLabels,
} from "./BotGrowthPanel";
import { BOT_ACCENT_PALETTE, buildBotUpsertInput, resolveBotAccentColor } from "./botTheme";

type InspectorPage = "home" | "models" | "knowledge" | "memory" | "growth" | "triggers";

const MAX_RECENT_DISPATCHES = 5;

function DrilldownRow({
  icon,
  title,
  value,
  onClick,
  danger = false,
}: {
  readonly icon: React.ReactNode;
  readonly title: React.ReactNode;
  readonly value?: React.ReactNode;
  readonly onClick: () => void;
  readonly danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full cursor-pointer items-center justify-between gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        danger && "text-destructive hover:bg-destructive/10",
      )}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span
          className={cn(
            "grid size-6.5 shrink-0 place-items-center rounded-md border border-border/50 bg-background text-foreground/80",
            danger && "border-destructive/20 text-destructive",
          )}
        >
          {icon}
        </span>
        <span className="truncate text-xs font-medium">{title}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        {value !== undefined ? (
          <span className="max-w-32 truncate tabular-nums">{value}</span>
        ) : null}
        {!danger ? <ChevronRightIcon className="size-3.5 text-muted-foreground/75" /> : null}
      </span>
    </button>
  );
}

function BotModelsInspectorSubpage({
  environmentId,
  bot,
  saving,
  onSavePatch,
  onClearEvolvedSoul,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: BotRecord;
  readonly saving: boolean;
  readonly onSavePatch: (patch: Parameters<typeof buildBotUpsertInput>[1]) => Promise<boolean>;
  readonly onClearEvolvedSoul?: (() => Promise<boolean>) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const unifiedSettings = useEnvironmentSettings(environmentId);
  const canClearEvolvedSoul = useAtomValue(
    serverEnvironment.clearBotEvolvedSoul.permissionAtom(environmentId),
  );
  const effectiveServerSettings = settings ?? DEFAULT_SERVER_SETTINGS;
  const entries = providerInstanceEntriesFor(providers, effectiveServerSettings, null);

  const primaryRef = decodeModelRef(bot.primaryModel, entries);
  const fallbackRef = decodeModelRef(bot.fallbackModel, entries);
  const reflectionRef = decodeModelRef(bot.reflectionModel, entries);

  const [fallbackDraft, setFallbackDraft] = useState(fallbackRef.model);
  const [reflectionDraft, setReflectionDraft] = useState(reflectionRef.model);
  const [clearingEvolvedSoul, setClearingEvolvedSoul] = useState(false);

  const primaryModelOptions = getCustomModelOptionsByInstance(
    unifiedSettings,
    providers,
    primaryRef.instanceId,
    primaryRef.model,
  );
  const fallbackModelOptions = getCustomModelOptionsByInstance(
    unifiedSettings,
    providers,
    fallbackRef.instanceId,
    fallbackRef.model,
  );
  const reflectionModelOptions = getCustomModelOptionsByInstance(
    unifiedSettings,
    providers,
    reflectionRef.instanceId,
    reflectionRef.model,
  );
  const primaryModelEntry =
    entries.find((entry) => entry.instanceId === primaryRef.instanceId) ?? null;
  const primaryProviderModels = primaryModelEntry?.models ?? [];
  const primaryModelCaps = primaryModelEntry
    ? getProviderModelCapabilities(
        primaryProviderModels,
        primaryRef.model,
        primaryModelEntry.driverKind,
      )
    : null;
  const effectivePrimaryModelOptions = primaryModelCaps
    ? withImplicitFastModeDefault(primaryModelCaps, bot.primaryModelOptions)
    : bot.primaryModelOptions;
  const primaryTraitsInput: TraitsSelectionInput | null = primaryModelEntry
    ? {
        provider: primaryModelEntry.driverKind,
        instanceId: primaryModelEntry.instanceId,
        model: primaryRef.model,
        models: primaryProviderModels,
        modelOptions: effectivePrimaryModelOptions,
        onModelOptionsChange: (nextOptions) => {
          const normalized = nextOptions && nextOptions.length > 0 ? nextOptions : null;
          void onSavePatch({ primaryModelOptions: normalized });
        },
      }
    : null;
  const primaryModelEffort = describeComposerEffort(
    primaryTraitsInput,
    unifiedSettings.effortDisplay,
    "sm",
    messages,
  );

  const pickModel = (
    currentInstance: ProviderInstanceId,
    currentModel: string,
    options: ReturnType<typeof getCustomModelOptionsByInstance>,
    onChange: (instanceId: ProviderInstanceId, model: string) => void,
    fallbackDraftValue: string,
    onFallbackDraftChange: (v: string) => void,
    placeholder: string,
  ) =>
    entries.length > 0 ? (
      <ProviderModelPicker
        environmentId={environmentId}
        activeInstanceId={currentInstance}
        model={currentModel}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
        onInstanceModelChange={onChange}
      />
    ) : (
      <Input
        size="sm"
        className="max-w-44"
        value={fallbackDraftValue}
        placeholder={placeholder}
        onChange={(event) => onFallbackDraftChange(event.currentTarget.value)}
        onBlur={() => {
          const trimmed = fallbackDraftValue.trim();
          if (trimmed && trimmed !== currentModel) {
            onChange(currentInstance, trimmed);
          }
        }}
      />
    );

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <div className="px-1.5 text-2xs font-semibold text-muted-foreground">
          <T>主模型与撞限额兜底模型</T>
        </div>
        <div className="divide-y divide-border/50 rounded-2xl border border-border/70 bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
            <div>
              <div className="text-xs font-medium text-foreground">
                <T>主执行模型</T>
              </div>
              <div className="text-2xs text-muted-foreground">
                <T>切换后立即保存</T>
              </div>
            </div>
            {entries.length > 0 ? (
              <ProviderModelPicker
                environmentId={environmentId}
                activeInstanceId={primaryRef.instanceId}
                model={primaryRef.model}
                lockedProvider={null}
                instanceEntries={entries}
                modelOptionsByInstance={primaryModelOptions}
                popupAlign="end"
                triggerClassName={cn(SETTINGS_PICKER_TRIGGER_CLASSNAME, "group/model-trigger")}
                triggerSuffix={primaryModelEffort.suffix}
                triggerDetail={primaryModelEffort.detail}
                effortColumn={<ComposerEffortColumn traits={primaryTraitsInput} />}
                footer={<ComposerPickerFooter traits={primaryTraitsInput} />}
                onInstanceModelChange={(instanceId, model) => {
                  const nextRef = encodeModelRef(instanceId, model);
                  if (!nextRef || nextRef === bot.primaryModel) return;
                  void onSavePatch({ primaryModel: nextRef });
                }}
              />
            ) : (
              <Input
                size="sm"
                className="max-w-44"
                value={primaryRef.model}
                placeholder={gt("输入模型名")}
                onChange={() => {}}
              />
            )}
          </div>

          <div className="space-y-2 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-medium text-foreground">
                  <T>兜底模型</T>
                </div>
                <div className="text-2xs text-muted-foreground">
                  <T>主模型不可用或限流时自动切换</T>
                </div>
              </div>
              <Switch
                checked={Boolean(bot.fallbackModel)}
                disabled={saving}
                aria-label={gt("启用撞限额备用模型")}
                onCheckedChange={(checked) => {
                  if (checked) {
                    const target = fallbackRef.model
                      ? encodeModelRef(fallbackRef.instanceId, fallbackRef.model)
                      : bot.primaryModel;
                    void onSavePatch({ fallbackModel: target });
                  } else {
                    void onSavePatch({ fallbackModel: null });
                  }
                }}
              />
            </div>
            {bot.fallbackModel ? (
              <div className="flex justify-end">
                {pickModel(
                  fallbackRef.instanceId,
                  fallbackRef.model,
                  fallbackModelOptions,
                  (instanceId, model) =>
                    void onSavePatch({ fallbackModel: encodeModelRef(instanceId, model) }),
                  fallbackDraft,
                  setFallbackDraft,
                  gt("备用模型名"),
                )}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="px-1.5 text-2xs font-semibold text-muted-foreground">
          <T>反思与成长模型</T>
        </div>
        <div className="divide-y divide-border/50 rounded-2xl border border-border/70 bg-card">
          <div className="flex items-center justify-between gap-2 px-3 py-2.5">
            <div>
              <div className="text-xs font-medium text-foreground">
                <T>自动成长与反思</T>
              </div>
              <div className="text-2xs text-muted-foreground">
                <T>对话后自动沉淀记忆与工作准则</T>
              </div>
            </div>
            <Switch
              checked={bot.autoEvolutionEnabled !== false}
              disabled={saving}
              aria-label={gt("Automatic growth")}
              onCheckedChange={(checked) => void onSavePatch({ autoEvolutionEnabled: checked })}
            />
          </div>

          <div className="space-y-2 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-medium text-foreground">
                  <T>独立反思模型</T>
                </div>
                <div className="text-2xs text-muted-foreground">
                  <T>关闭时依次复用兜底模型与主模型</T>
                </div>
              </div>
              <Switch
                checked={Boolean(bot.reflectionModel)}
                disabled={saving}
                aria-label={gt("Choose a reflection model")}
                onCheckedChange={(checked) => {
                  if (checked) {
                    const target = reflectionRef.model
                      ? encodeModelRef(reflectionRef.instanceId, reflectionRef.model)
                      : bot.primaryModel;
                    void onSavePatch({ reflectionModel: target });
                  } else {
                    void onSavePatch({ reflectionModel: null });
                  }
                }}
              />
            </div>
            {bot.reflectionModel ? (
              <div className="flex justify-end">
                {pickModel(
                  reflectionRef.instanceId,
                  reflectionRef.model,
                  reflectionModelOptions,
                  (instanceId, model) =>
                    void onSavePatch({ reflectionModel: encodeModelRef(instanceId, model) }),
                  reflectionDraft,
                  setReflectionDraft,
                  gt("反思模型名"),
                )}
              </div>
            ) : null}
          </div>

          <div className="space-y-1.5 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">
                <T>已学习的工作准则</T>
              </span>
              {bot.evolvedSoul && canClearEvolvedSoul && onClearEvolvedSoul ? (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={clearingEvolvedSoul}
                  onClick={async () => {
                    setClearingEvolvedSoul(true);
                    await onClearEvolvedSoul();
                    setClearingEvolvedSoul(false);
                  }}
                >
                  <T>清空准则</T>
                </Button>
              ) : null}
            </div>
            {bot.evolvedSoul ? (
              <p className="rounded-lg bg-muted/50 px-2.5 py-2 text-xs leading-relaxed whitespace-pre-wrap text-foreground/90">
                {bot.evolvedSoul}
              </p>
            ) : (
              <p className="text-2xs text-muted-foreground">
                <T>尚未沉淀自动学习规范</T>
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function BotDetailsDrawer({
  open,
  onClose,
  bot,
  bots,
  dispatches,
  environmentId,
  docked = false,
  onAddKnowledge,
  onUndoMemory,
  onSaveMemory,
  onReflect,
  onReadEvolution,
  onRevertEvolution,
  onUpdateBot,
  onRegenerateStatusPhrases,
  onTogglePaused,
  onClearEvolvedSoul,
  onDeleteBot,
  requestedGrowthId,
  animationDurationMs,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly bot: BotRecord;
  readonly bots?: readonly BotRecord[];
  readonly dispatches: readonly BotDispatchRequest[];
  readonly environmentId?: EnvironmentId | undefined;
  readonly docked?: boolean;
  readonly onAddKnowledge: (fileName: string, content: string) => Promise<boolean>;
  readonly onUndoMemory: (memoryId: BotMemoryId) => Promise<void>;
  readonly onSaveMemory?:
    | ((input: Omit<BotUpsertMemoryInput, "botId">) => Promise<boolean>)
    | undefined;
  readonly onReflect?: (() => Promise<boolean | null>) | undefined;
  readonly onReadEvolution?: ((eventId: string) => Promise<BotEvolutionEvent | null>) | undefined;
  readonly onRevertEvolution?: ((eventId: string) => Promise<boolean>) | undefined;
  readonly onUpdateBot?: ((input: BotUpsertInput) => Promise<boolean>) | undefined;
  readonly onRegenerateStatusPhrases?:
    | (() => Promise<{ readonly ok: boolean; readonly error?: string }>)
    | undefined;
  readonly onTogglePaused?: ((paused: boolean) => Promise<void>) | undefined;
  readonly onClearEvolvedSoul?: (() => Promise<boolean>) | undefined;
  readonly onDeleteBot?: (() => Promise<void>) | undefined;
  readonly requestedGrowthId?: string | undefined;
  readonly animationDurationMs?: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const isMobile = useMediaQuery("(max-width: 760px)");
  const { durationMs: configuredDurationMs } = usePanelAnimationSettings();
  const effectiveDurationMs = animationDurationMs ?? configuredDurationMs;
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot);
  const regenerateStatusPhrases = useAtomCommand(serverEnvironment.regenerateBotStatusPhrases);

  const [dockedWidth, setDockedWidth] = useLocalStorage(
    "bot-inspector-docked-width",
    356,
    Schema.Number,
  );
  const clampedWidth = Math.min(520, Math.max(300, dockedWidth));
  const [draggingResizer, setDraggingResizer] = useState(false);
  const dragStartRef = useRef<{ x: number; width: number } | null>(null);

  const knowledgeFileInputRef = useRef<HTMLInputElement>(null);
  const avatarFileInputRef = useRef<HTMLInputElement>(null);
  const [activePage, setActivePage] = useState<InspectorPage>(
    requestedGrowthId ? "growth" : "home",
  );
  const [prevRequestedGrowthId, setPrevRequestedGrowthId] = useState(requestedGrowthId);
  if (requestedGrowthId !== prevRequestedGrowthId) {
    setPrevRequestedGrowthId(requestedGrowthId);
    if (requestedGrowthId) setActivePage("growth");
  }

  // Inline auto-save draft state synchronized when `bot` changes externally
  const [nameDraft, setNameDraft] = useState(bot.name);
  const [roleDraft, setRoleDraft] = useState(bot.roleTitle ?? "");
  const [soulDraft, setSoulDraft] = useState(bot.soul);
  const [syncedBotStamp, setSyncedBotStamp] = useState(
    `${bot.id}:${bot.name}:${bot.roleTitle ?? ""}:${bot.soul}`,
  );
  const nextBotStamp = `${bot.id}:${bot.name}:${bot.roleTitle ?? ""}:${bot.soul}`;
  if (nextBotStamp !== syncedBotStamp) {
    setSyncedBotStamp(nextBotStamp);
    setNameDraft(bot.name);
    setRoleDraft(bot.roleTitle ?? "");
    setSoulDraft(bot.soul);
  }

  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const saveResetTimerRef = useRef<number | null>(null);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [pendingCropSrc, setPendingCropSrc] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState("");
  const [customAvatar, setCustomAvatar] = useState<string | null>(
    isCustomBotAvatar(bot.avatar) ? bot.avatar : null,
  );

  const [memoryEditor, setMemoryEditor] = useState<BotMemoryEntry | null>();
  const [category, setCategory] = useState<BotMemoryCategory | "all">("all");
  const { categories, sources } = useBotGrowthLabels();
  const visibleMemories = bot.memories.filter(
    (entry) => category === "all" || (entry.category ?? "fact") === category,
  );

  const [createOpen, setCreateOpen] = useState(false);
  const [docName, setDocName] = useState("");
  const [docContent, setDocContent] = useState("");
  const [savingKnowledge, setSavingKnowledge] = useState(false);
  const [knowledgeError, setKnowledgeError] = useState<string | null>(null);
  const [undoingMemoryId, setUndoingMemoryId] = useState<BotMemoryId | null>(null);

  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget(gt("工作目录")),
  });

  const canEditBot = Boolean(onUpdateBot || environmentId);
  const persistBotPatch = async (patch: Parameters<typeof buildBotUpsertInput>[1]) => {
    const payload = buildBotUpsertInput(bot, patch);
    setSaveState("saving");
    let ok = false;
    if (onUpdateBot) {
      ok = await onUpdateBot(payload);
    } else if (environmentId) {
      const result = await upsertBot({ environmentId, input: payload });
      ok = result._tag === "Success";
    }
    setSaveState(ok ? "saved" : "error");
    if (saveResetTimerRef.current !== null) {
      window.clearTimeout(saveResetTimerRef.current);
      saveResetTimerRef.current = null;
    }
    if (ok) {
      saveResetTimerRef.current = window.setTimeout(() => {
        setSaveState((prev) => (prev === "saved" ? "idle" : prev));
        saveResetTimerRef.current = null;
      }, 2200);
    }
    return ok;
  };

  const runDebouncedSave = useEffectEvent(
    (nextName: string, nextRole: string | null, nextSoul: string) => {
      void persistBotPatch({
        ...(nextName.length > 0 ? { name: nextName } : {}),
        roleTitle: nextRole,
        soul: nextSoul,
      });
    },
  );

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- debounced auto-save for inline Bot profile fields
  useEffect(() => {
    if (!canEditBot) return;
    const trimmedName = nameDraft.trim();
    const nextRole = roleDraft.trim() || null;
    const prevRole = bot.roleTitle ?? null;
    const dirty =
      (trimmedName.length > 0 && trimmedName !== bot.name) ||
      nextRole !== prevRole ||
      soulDraft !== bot.soul;
    if (!dirty) return;

    const timer = window.setTimeout(() => {
      runDebouncedSave(trimmedName, nextRole, soulDraft);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [canEditBot, nameDraft, roleDraft, soulDraft, bot.name, bot.roleTitle, bot.soul]);

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- revokes browser object URL held until cropper closes
  useEffect(() => {
    if (!pendingCropSrc) return;
    return () => {
      URL.revokeObjectURL(pendingCropSrc);
    };
  }, [pendingCropSrc]);

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- clear autosave badge timer on unmount
  useEffect(
    () => () => {
      if (saveResetTimerRef.current !== null) {
        window.clearTimeout(saveResetTimerRef.current);
      }
    },
    [],
  );

  const flushInlineDrafts = () => {
    if (!canEditBot) return;
    const trimmedName = nameDraft.trim();
    const nextRole = roleDraft.trim() || null;
    const prevRole = bot.roleTitle ?? null;
    const dirty =
      (trimmedName.length > 0 && trimmedName !== bot.name) ||
      nextRole !== prevRole ||
      soulDraft !== bot.soul;
    if (!dirty) return;
    void persistBotPatch({
      ...(trimmedName.length > 0 ? { name: trimmedName } : {}),
      roleTitle: nextRole,
      soul: soulDraft,
    });
  };

  const recentDispatches = dispatches
    .filter(
      (entry) =>
        entry.botId === bot.id || (entry.source.kind === "bot" && entry.source.botId === bot.id),
    )
    .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, MAX_RECENT_DISPATCHES);

  const dispatchStatusMeta = (entry: BotDispatchRequest) => {
    switch (entry.status) {
      case "queued":
        return { label: gt("排队中"), badgeVariant: "secondary" as const };
      case "running": {
        const workStatus = deriveItemWorkStatus({
          status: entry.status,
          startupPhase: entry.startupPhase,
          turnItems: entry.turnItems,
          streamingText: entry.streamingText,
          startedAt: entry.startedAt,
          updatedAt: entry.updatedAt,
          createdAt: entry.createdAt,
        });
        const targetBot = bots?.find((candidate) => candidate.id === entry.botId) ?? {
          name: entry.botName,
        };
        return {
          label: workStatus
            ? formatBotWorkStatusText({ bot: targetBot, workStatus })
            : gt("正在回复"),
          badgeVariant: "info" as const,
        };
      }
      case "paused":
        return { label: gt("已暂停"), badgeVariant: "secondary" as const };
      case "needs_confirmation":
        return { label: gt("待确认"), badgeVariant: "warning" as const };
      case "completed":
        return { label: gt("已回复"), badgeVariant: "success" as const };
      case "failed":
        return {
          label:
            entry.failureReason === "server_restart"
              ? gt("服务在执行期间重启")
              : entry.failureReason === "idle_timeout"
                ? gt("长时间无响应")
                : entry.failureReason === "max_duration"
                  ? gt("已达单轮最长执行时限")
                  : gt("执行失败"),
          badgeVariant: "error" as const,
        };
      case "cancelled":
        return { label: gt("已取消"), badgeVariant: "secondary" as const };
    }
  };

  const handleCreateSubmit = async () => {
    const trimmedName = docName.trim();
    if (!trimmedName || savingKnowledge) return;
    setKnowledgeError(null);
    setSavingKnowledge(true);
    try {
      const ok = await onAddKnowledge(trimmedName, docContent);
      if (ok) {
        setDocName("");
        setDocContent("");
        setCreateOpen(false);
      } else {
        setKnowledgeError(gt("写入知识库失败，请检查连接后重试。"));
      }
    } catch {
      setKnowledgeError(gt("写入知识库失败，请检查连接后重试。"));
    } finally {
      setSavingKnowledge(false);
    }
  };

  const handleFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || savingKnowledge) return;
    setKnowledgeError(null);
    setSavingKnowledge(true);
    try {
      const text = await file.text();
      const ok = await onAddKnowledge(file.name, text);
      if (!ok) {
        setKnowledgeError(gt("上传知识库文件失败，请检查连接后重试。"));
      }
    } catch {
      setKnowledgeError(gt("上传知识库文件失败，请检查连接后重试。"));
    } finally {
      setSavingKnowledge(false);
    }
  };

  const handleAvatarFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const validationError = validateBotAvatarFile(file);
    if (validationError === "invalid-type") {
      setAvatarError(gt("仅支持 PNG、JPG、WebP 或 GIF 格式的图片。"));
      return;
    }
    if (validationError === "file-too-large") {
      setAvatarError(gt("图片大小不能超过 5 MB。"));
      return;
    }
    setAvatarError("");
    setPendingCropSrc(URL.createObjectURL(file));
  };

  const handleUndo = async (memoryId: BotMemoryId) => {
    if (undoingMemoryId) return;
    setUndoingMemoryId(memoryId);
    try {
      await onUndoMemory(memoryId);
    } finally {
      setUndoingMemoryId(null);
    }
  };

  const pageTitles: Record<InspectorPage, string> = {
    home: gt("Bot 配置"),
    models: gt("备选与反思模型"),
    knowledge: gt("知识库"),
    memory: gt("长期记忆"),
    growth: gt("成长历史"),
    triggers: gt("触发器与工作目录"),
  };

  const accentColor = resolveBotAccentColor(bot.avatarColor);
  const enabledTriggers = bot.triggers.filter((t) => t.enabled).length;

  const inspectorBody = (
    <div
      style={{ "--bot-accent": accentColor } as CSSProperties}
      className="flex h-full min-h-0 flex-col bg-sidebar text-foreground"
    >
      {/* Prototype 50px Inspector Header */}
      <div className="flex h-12.5 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {activePage !== "home" ? (
            <button
              type="button"
              aria-label={gt("返回概览")}
              onClick={() => setActivePage("home")}
              className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <ChevronLeftIcon className="size-4" />
            </button>
          ) : null}
          <h2 className="truncate text-sm font-semibold text-foreground">
            {pageTitles[activePage]}
          </h2>
          {saveState === "saving" ? (
            <span className="text-2xs text-muted-foreground">{gt("保存中…")}</span>
          ) : saveState === "saved" ? (
            <span className="inline-flex items-center gap-1 text-2xs text-success">
              <CheckIcon className="size-3" />
              {gt("已自动保存")}
            </span>
          ) : saveState === "error" ? (
            <span className="text-2xs text-destructive">{gt("保存失败")}</span>
          ) : null}
        </div>
        {!docked || isMobile ? (
          <button
            type="button"
            onClick={onClose}
            aria-label={gt("关闭详情")}
            className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <XIcon className="size-4" />
          </button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3.5 pt-4 pb-6 text-xs">
        {activePage === "home" ? (
          <>
            {/* Prototype Centered Avatar Hero + Pencil Badge */}
            <div className="flex flex-col items-center gap-2 py-1">
              <input
                ref={avatarFileInputRef}
                type="file"
                accept={BOT_AVATAR_ACCEPT}
                aria-label={gt("选择头像图片")}
                className="hidden"
                onChange={handleAvatarFileChange}
              />
              <Popover open={avatarMenuOpen} onOpenChange={setAvatarMenuOpen}>
                <PopoverTrigger
                  render={
                    <button
                      type="button"
                      disabled={!canEditBot}
                      aria-label={gt("更换头像与主题色")}
                      className="relative cursor-pointer rounded-3xl p-0.5 transition-opacity hover:opacity-92 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default"
                    />
                  }
                >
                  <BotAvatar
                    name={nameDraft || bot.name}
                    avatar={bot.avatar}
                    avatarColor={bot.avatarColor}
                    size="xl"
                  />
                  {canEditBot ? (
                    <span
                      aria-hidden
                      className="absolute -right-1 -bottom-1 grid size-6 place-items-center rounded-full border border-border bg-popover text-foreground shadow-sm"
                    >
                      <PencilIcon className="size-3" />
                    </span>
                  ) : null}
                </PopoverTrigger>
                <PopoverPopup align="center" className="w-76">
                  <div className="space-y-2.5 p-1">
                    <div>
                      <div className="mb-1.5 px-1 text-2xs font-semibold text-muted-foreground">
                        <T>选择 Mascot 或首字母</T>
                      </div>
                      <div className="grid grid-cols-6 gap-1.5">
                        <button
                          type="button"
                          aria-label={gt("Name initial")}
                          aria-pressed={(bot.avatar ?? "initials") === "initials"}
                          onClick={() => void persistBotPatch({ avatar: "initials" })}
                          style={
                            (bot.avatar ?? "initials") === "initials"
                              ? { borderColor: accentColor }
                              : undefined
                          }
                          className={cn(
                            "grid size-9.5 cursor-pointer place-items-center rounded-xl border-2 transition-colors",
                            (bot.avatar ?? "initials") === "initials"
                              ? undefined
                              : "border-transparent hover:border-input",
                          )}
                        >
                          <BotAvatar
                            name={nameDraft || bot.name}
                            avatar="initials"
                            avatarColor={bot.avatarColor}
                            size="sm"
                          />
                        </button>
                        {customAvatar ? (
                          <button
                            type="button"
                            aria-label={gt("自定义头像")}
                            aria-pressed={bot.avatar === customAvatar}
                            onClick={() => void persistBotPatch({ avatar: customAvatar })}
                            style={
                              bot.avatar === customAvatar ? { borderColor: accentColor } : undefined
                            }
                            className={cn(
                              "grid size-9.5 cursor-pointer place-items-center overflow-hidden rounded-xl border-2 transition-colors",
                              bot.avatar === customAvatar
                                ? undefined
                                : "border-transparent hover:border-input",
                            )}
                          >
                            <BotAvatar
                              name={nameDraft || bot.name}
                              avatar={customAvatar}
                              avatarColor={bot.avatarColor}
                              size="sm"
                            />
                          </button>
                        ) : null}
                        {BOT_MASCOT_IDS.map((id) => {
                          const choice = `mascot:${id}`;
                          return (
                            <button
                              key={choice}
                              type="button"
                              aria-label={gt("Mascot {id}", { id })}
                              aria-pressed={bot.avatar === choice}
                              onClick={() => void persistBotPatch({ avatar: choice })}
                              style={
                                bot.avatar === choice ? { borderColor: accentColor } : undefined
                              }
                              className={cn(
                                "grid size-9.5 cursor-pointer place-items-center overflow-hidden rounded-xl border-2 transition-colors",
                                bot.avatar === choice
                                  ? undefined
                                  : "border-transparent hover:border-input",
                              )}
                            >
                              <BotAvatar
                                name={nameDraft || bot.name}
                                avatar={choice}
                                avatarColor={bot.avatarColor}
                                size="sm"
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="border-t border-border/60 pt-2">
                      <div className="mb-1.5 px-1 text-2xs font-semibold text-muted-foreground">
                        <T>主题色（同步驱动用户气泡底色）</T>
                      </div>
                      <div className="flex flex-wrap gap-2 px-1 py-0.5">
                        {BOT_ACCENT_PALETTE.map((option) => {
                          const selected = accentColor.toLowerCase() === option.color;
                          const labelText = m(option.label);
                          return (
                            <button
                              key={option.id}
                              type="button"
                              aria-label={labelText}
                              aria-pressed={selected}
                              onClick={() => void persistBotPatch({ avatarColor: option.color })}
                              style={{ backgroundColor: option.color }}
                              className={cn(
                                "grid size-5.5 cursor-pointer place-items-center rounded-full text-white transition-transform hover:scale-110",
                                selected && "bot-swatch-selected",
                              )}
                            >
                              {selected ? <CheckIcon className="size-3" strokeWidth={3} /> : null}
                            </button>
                          );
                        })}
                      </div>
                      {avatarError ? (
                        <p role="alert" className="mt-1.5 px-1 text-2xs text-destructive">
                          {avatarError}
                        </p>
                      ) : null}
                    </div>

                    <div className="border-t border-border/60 pt-1.5">
                      <button
                        type="button"
                        onClick={() => avatarFileInputRef.current?.click()}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-foreground transition-colors hover:bg-accent"
                      >
                        <UploadIcon className="size-3.5 text-muted-foreground" />
                        <span>
                          <T>上传自定义图片并裁剪…</T>
                        </span>
                      </button>
                    </div>
                  </div>
                </PopoverPopup>
              </Popover>
              <span className="text-2xs text-muted-foreground">
                <T>点击头像更换形象与主题色</T>
              </span>
            </div>

            {/* Grouped Card 1: 基础身份 */}
            <div className="space-y-1.5">
              <div className="px-1.5 text-2xs font-semibold text-muted-foreground">
                <T>基础身份</T>
              </div>
              <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/70 bg-card">
                <div className="space-y-1 px-3 py-2.5">
                  <label
                    htmlFor="inspector-name-input"
                    className="block text-2xs text-muted-foreground"
                  >
                    <T>Bot 名称</T>
                  </label>
                  {canEditBot ? (
                    <input
                      id="inspector-name-input"
                      type="text"
                      value={nameDraft}
                      placeholder={gt("Bot 名称")}
                      onChange={(event) => setNameDraft(event.currentTarget.value)}
                      onBlur={flushInlineDrafts}
                      className="w-full border-0 bg-transparent py-0.5 text-sm font-medium text-foreground outline-none"
                    />
                  ) : (
                    <div className="text-sm font-medium text-foreground">{bot.name}</div>
                  )}
                </div>

                <div className="space-y-1 px-3 py-2.5">
                  <label
                    htmlFor="inspector-role-input"
                    className="block text-2xs text-muted-foreground"
                  >
                    <T>角色头衔</T>
                  </label>
                  {canEditBot ? (
                    <input
                      id="inspector-role-input"
                      type="text"
                      value={roleDraft}
                      placeholder={gt("例如：数据开发、BI 运维")}
                      onChange={(event) => setRoleDraft(event.currentTarget.value)}
                      onBlur={flushInlineDrafts}
                      className="w-full border-0 bg-transparent py-0.5 text-sm text-foreground outline-none placeholder:text-muted-foreground/60"
                    />
                  ) : (
                    <div className="text-sm text-foreground">{bot.roleTitle || gt("未设置")}</div>
                  )}
                </div>

                <div className="space-y-1 px-3 py-2.5">
                  <div className="flex items-center justify-between text-2xs text-muted-foreground">
                    <label htmlFor="inspector-soul-editor">
                      <T>人设与职责（SOUL.md）</T>
                    </label>
                    <span className="tabular-nums">{soulDraft.length} 字</span>
                  </div>
                  {canEditBot ? (
                    <textarea
                      id="inspector-soul-editor"
                      rows={4}
                      value={soulDraft}
                      placeholder={gt("描述这个 Bot 的职责范围、回答风格、常用口径")}
                      onChange={(event) => setSoulDraft(event.currentTarget.value)}
                      onBlur={flushInlineDrafts}
                      className="w-full resize-y border-0 bg-transparent py-0.5 text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/60"
                    />
                  ) : (
                    <p className="text-xs leading-relaxed whitespace-pre-wrap text-foreground/90">
                      {bot.soul.trim() || gt("暂未设置人设说明")}
                    </p>
                  )}
                </div>

                <BotStatusPhrasesEditor
                  bot={bot}
                  canEdit={canEditBot}
                  onSave={(statusPhrases) => persistBotPatch({ statusPhrases })}
                  onRegenerate={
                    onRegenerateStatusPhrases ??
                    (environmentId
                      ? async () => {
                          const result = await regenerateStatusPhrases({
                            environmentId,
                            input: { botId: bot.id },
                          });
                          return result._tag === "Success" ? { ok: true } : { ok: false };
                        }
                      : undefined)
                  }
                />
              </div>
            </div>

            {/* Grouped Card 2: 大脑与模型 */}
            {environmentId ? (
              <div className="space-y-1.5">
                <div className="px-1.5 text-2xs font-semibold text-muted-foreground">
                  <T>大脑与模型</T>
                </div>
                <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/70 bg-card">
                  <DrilldownRow
                    icon={<CpuIcon className="size-3.5" />}
                    title={<T>主模型</T>}
                    value={formatBotModelDisplay(bot.primaryModel)}
                    onClick={() => setActivePage("models")}
                  />
                  <DrilldownRow
                    icon={<Settings2Icon className="size-3.5" />}
                    title={<T>备选与反思模型</T>}
                    value={bot.fallbackModel ? gt("已配置") : gt("未设置")}
                    onClick={() => setActivePage("models")}
                  />
                </div>
              </div>
            ) : null}

            {/* Grouped Card 3: 资产与进化 */}
            <div className="space-y-1.5">
              <div className="px-1.5 text-2xs font-semibold text-muted-foreground">
                <T>资产与进化</T>
              </div>
              <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/70 bg-card">
                <DrilldownRow
                  icon={<BookOpenIcon className="size-3.5" />}
                  title={<T>知识资料库（knowledge/）</T>}
                  value={gt("{count} 份文档", { count: bot.knowledgeFiles.length })}
                  onClick={() => setActivePage("knowledge")}
                />
                <DrilldownRow
                  icon={<BrainIcon className="size-3.5" />}
                  title={<T>长期记忆（MEMORY.md）</T>}
                  value={gt("{count} 条", { count: bot.memories.length })}
                  onClick={() => setActivePage("memory")}
                />
                {onReadEvolution ? (
                  <DrilldownRow
                    icon={<HistoryIcon className="size-3.5" />}
                    title={<T>成长历史</T>}
                    value={bot.autoEvolutionEnabled !== false ? gt("自动进化开") : gt("手动")}
                    onClick={() => setActivePage("growth")}
                  />
                ) : null}
                <DrilldownRow
                  icon={<ClockIcon className="size-3.5" />}
                  title={<T>触发器、工作目录与协作</T>}
                  value={gt("{count} 个启用", { count: enabledTriggers })}
                  onClick={() => setActivePage("triggers")}
                />
              </div>
            </div>

            {/* Grouped Card 4: 运行控制 */}
            {onTogglePaused || onDeleteBot ? (
              <div className="space-y-1.5">
                <div className="px-1.5 text-2xs font-semibold text-muted-foreground">
                  <T>运行控制</T>
                </div>
                <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/70 bg-card">
                  {onTogglePaused ? (
                    <div className="flex items-center justify-between gap-2.5 px-3 py-2.5">
                      <span className="flex items-center gap-2.5">
                        <span className="grid size-6.5 shrink-0 place-items-center rounded-md border border-border/50 bg-background text-foreground/80">
                          {bot.paused ? (
                            <PauseIcon className="size-3.5" />
                          ) : (
                            <PlayIcon className="size-3.5" />
                          )}
                        </span>
                        <span className="text-xs font-medium text-foreground">
                          {bot.paused ? <T>已暂停运行</T> : <T>运行中</T>}
                        </span>
                      </span>
                      <Switch
                        checked={!bot.paused}
                        aria-label={gt("切换运行状态")}
                        onCheckedChange={(checked) => void onTogglePaused(!checked)}
                      />
                    </div>
                  ) : null}
                  {onDeleteBot ? (
                    <DrilldownRow
                      icon={<Trash2Icon className="size-3.5" />}
                      title={<T>删除此 Bot</T>}
                      danger
                      onClick={() => void onDeleteBot()}
                    />
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="px-1 pt-1">
              <Link
                to="/settings/bots"
                onClick={onClose}
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <Settings2Icon className="size-3.5" />
                <T>前往 Bot 管理</T>
                <ArrowUpRightIcon className="size-3" />
              </Link>
            </div>
          </>
        ) : null}

        {activePage === "models" && environmentId ? (
          <BotModelsInspectorSubpage
            environmentId={environmentId}
            bot={bot}
            saving={saveState === "saving"}
            onSavePatch={persistBotPatch}
            onClearEvolvedSoul={onClearEvolvedSoul}
          />
        ) : null}

        {activePage === "knowledge" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-2xs text-muted-foreground">
                <T>对话时自动检索并注入上下文</T>
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <input
                  ref={knowledgeFileInputRef}
                  type="file"
                  accept=".md,.txt,.sql,.json,.csv,.yaml,.yml"
                  className="hidden"
                  onChange={(e) => void handleFileUpload(e)}
                />
                <button
                  type="button"
                  disabled={savingKnowledge}
                  onClick={() => knowledgeFileInputRef.current?.click()}
                  className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full bg-accent px-2.5 text-2xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                >
                  <UploadIcon className="size-3" />
                  <T>上传</T>
                </button>
                <button
                  type="button"
                  aria-expanded={createOpen}
                  onClick={() => {
                    setCreateOpen((prev) => !prev);
                    setKnowledgeError(null);
                  }}
                  className={cn(
                    "inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full px-2.5 text-2xs font-medium transition-opacity",
                    createOpen
                      ? "bg-accent text-foreground hover:bg-muted"
                      : "bg-foreground text-background hover:opacity-90",
                  )}
                >
                  {createOpen ? (
                    <T>收起</T>
                  ) : (
                    <>
                      <PlusIcon className="size-3" />
                      <T>新建</T>
                    </>
                  )}
                </button>
              </div>
            </div>

            {createOpen ? (
              <div className="space-y-2 rounded-2xl border border-border/80 bg-card p-3">
                <Input
                  size="sm"
                  placeholder={gt("文件名（如 口径定义.md）")}
                  value={docName}
                  disabled={savingKnowledge}
                  onChange={(e) => setDocName(e.target.value)}
                />
                <Textarea
                  rows={4}
                  placeholder={gt("粘贴文本内容...")}
                  value={docContent}
                  disabled={savingKnowledge}
                  onChange={(e) => setDocContent(e.target.value)}
                />
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={savingKnowledge}
                    onClick={() => {
                      setCreateOpen(false);
                      setKnowledgeError(null);
                    }}
                  >
                    <T>取消</T>
                  </Button>
                  <Button
                    size="xs"
                    onClick={() => void handleCreateSubmit()}
                    disabled={!docName.trim() || savingKnowledge}
                  >
                    <PlusIcon className="size-3" />
                    {savingKnowledge ? <T>写入中…</T> : <T>写入知识库</T>}
                  </Button>
                </div>
              </div>
            ) : null}

            {knowledgeError ? (
              <p role="alert" className="text-xs text-destructive">
                {knowledgeError}
              </p>
            ) : null}

            <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/70 bg-card">
              {bot.knowledgeFiles.length === 0 ? (
                <div className="px-3 py-6 text-center text-muted-foreground">
                  <T>暂无资料（支持上传课件、指标口径 SQL 或说明文档）</T>
                </div>
              ) : (
                bot.knowledgeFiles.map((fileName) => (
                  <div key={fileName} className="flex items-center gap-2.5 px-3 py-2.5">
                    <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate font-mono text-xs text-foreground">{fileName}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : null}

        {activePage === "memory" ? (
          <div className="space-y-3">
            {/* Prototype pill category filter row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setCategory("all")}
                  style={
                    category === "all"
                      ? {
                          backgroundColor: `color-mix(in srgb, ${accentColor} 18%, transparent)`,
                          borderColor: `color-mix(in srgb, ${accentColor} 45%, transparent)`,
                        }
                      : undefined
                  }
                  className={cn(
                    "cursor-pointer rounded-full border px-2 py-0.5 text-2xs transition-colors",
                    category === "all"
                      ? "font-medium text-foreground"
                      : "border-border bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  {gt("All categories")}
                </button>
                {memoryCategories.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setCategory(value)}
                    style={
                      category === value
                        ? {
                            backgroundColor: `color-mix(in srgb, ${accentColor} 18%, transparent)`,
                            borderColor: `color-mix(in srgb, ${accentColor} 45%, transparent)`,
                          }
                        : undefined
                    }
                    className={cn(
                      "cursor-pointer rounded-full border px-2 py-0.5 text-2xs transition-colors",
                      category === value
                        ? "font-medium text-foreground"
                        : "border-border bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {categories[value]}
                  </button>
                ))}
              </div>
              {onSaveMemory && (
                <button
                  type="button"
                  onClick={() => setMemoryEditor(null)}
                  className="inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-foreground px-2.5 text-2xs font-medium text-background transition-opacity hover:opacity-90"
                >
                  <PlusIcon className="size-3" />
                  <T>Add memory</T>
                </button>
              )}
            </div>

            {onSaveMemory && memoryEditor !== undefined && (
              <BotMemoryForm
                key={memoryEditor?.id ?? "new"}
                memory={memoryEditor}
                onSave={onSaveMemory}
                onCancel={() => setMemoryEditor(undefined)}
              />
            )}

            <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/70 bg-card">
              {visibleMemories.length === 0 ? (
                <div className="px-3 py-6 text-center text-muted-foreground">
                  <T>暂无长期记忆记录</T>
                </div>
              ) : (
                visibleMemories.map((memory) => (
                  <div key={memory.id} className="space-y-1.5 px-3 py-2.5">
                    <div className="leading-relaxed whitespace-pre-wrap text-foreground">
                      {memory.text}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full border border-border bg-background px-2 py-0.25 text-3xs text-muted-foreground">
                          {categories[memory.category ?? "fact"]}
                        </span>
                        <span>· {memory.origin ? sources[memory.origin] : memory.source}</span>
                      </span>
                      <div className="flex items-center gap-2">
                        {memory.undoable && onSaveMemory && (
                          <Button variant="ghost" size="xs" onClick={() => setMemoryEditor(memory)}>
                            <T>Edit memory</T>
                          </Button>
                        )}
                        {memory.undoable && (!onReadEvolution || onSaveMemory) ? (
                          <button
                            type="button"
                            disabled={undoingMemoryId === memory.id}
                            className="cursor-pointer font-medium text-primary hover:underline disabled:opacity-50"
                            onClick={() => void handleUndo(memory.id)}
                          >
                            <T>撤销</T>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : null}

        {activePage === "growth" && onReadEvolution ? (
          <BotGrowthTimeline
            events={bot.evolutionEvents ?? []}
            autoEnabled={bot.autoEvolutionEnabled !== false}
            evolvedSoul={bot.evolvedSoul}
            onToggleAutoEvolution={
              canEditBot
                ? (enabled) => persistBotPatch({ autoEvolutionEnabled: enabled })
                : undefined
            }
            onClearEvolvedSoul={onClearEvolvedSoul}
            {...(requestedGrowthId ? { requestedEventId: requestedGrowthId } : {})}
            {...(onReflect ? { onReflect } : {})}
            onRead={onReadEvolution}
            {...(onRevertEvolution ? { onRevert: onRevertEvolution } : {})}
          />
        ) : null}

        {activePage === "triggers" ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="px-1.5 text-2xs font-semibold text-muted-foreground">
                <T>触发方式</T>
              </div>
              <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/70 bg-card">
                {bot.triggers.map((trigger) => (
                  <div
                    key={trigger.id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-foreground">{trigger.label}</div>
                      {trigger.cronExpr ? (
                        <div className="font-mono text-2xs text-muted-foreground">
                          {trigger.cronExpr}
                        </div>
                      ) : null}
                    </div>
                    <Switch checked={trigger.enabled} disabled aria-label={trigger.label} />
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="px-1.5 text-2xs font-semibold text-muted-foreground">
                <T>独立工作目录</T>
              </div>
              <div className="flex items-center gap-2 rounded-2xl border border-border/70 bg-card px-3 py-2.5">
                <FolderOpenIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <Tooltip>
                  <TooltipTrigger
                    tabIndex={-1}
                    render={
                      <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground" />
                    }
                  >
                    {bot.workspaceDir}
                  </TooltipTrigger>
                  <TooltipPopup>{bot.workspaceDir}</TooltipPopup>
                </Tooltip>
                <button
                  type="button"
                  onClick={() => copyToClipboard(bot.workspaceDir, undefined)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-2xs font-medium text-foreground/80 hover:text-foreground"
                >
                  {isCopied ? (
                    <>
                      <CheckIcon className="size-3 text-success" />
                      <T>已复制</T>
                    </>
                  ) : (
                    <>
                      <CopyIcon className="size-3" />
                      <T>复制</T>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="px-1.5 text-2xs font-semibold text-muted-foreground">
                <T>最近协作调度</T>
              </div>
              <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/70 bg-card">
                {recentDispatches.length === 0 ? (
                  <p className="px-3 py-4 text-center text-muted-foreground">
                    <T>暂无协作调度记录</T>
                  </p>
                ) : (
                  recentDispatches.map((entry) => {
                    const statusMeta = dispatchStatusMeta(entry);
                    const sourceBotId =
                      entry.source.kind === "bot" ? entry.source.botId : undefined;
                    const isOutgoing = sourceBotId === bot.id;
                    const otherBotId = isOutgoing ? entry.botId : sourceBotId;
                    const otherBot = bots?.find((candidate) => candidate.id === otherBotId);
                    const summaryText = entry.summary.trim() || gt("无摘要");
                    return (
                      <div
                        key={entry.id}
                        className="flex items-center justify-between gap-2 px-3 py-2.5"
                      >
                        {entry.source.kind === "project" ? (
                          <span
                            aria-hidden
                            className="grid size-6 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"
                          >
                            <MessagesSquareIcon className="size-3.5" />
                          </span>
                        ) : (
                          <BotAvatar {...otherBot} size="compact" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="shrink-0 font-medium text-foreground">
                              {entry.mode === "ask" ? <T>询问</T> : <T>转交</T>}
                            </span>
                            <span className="min-w-0 truncate text-muted-foreground">
                              {isOutgoing
                                ? `@${entry.botName} · ${summaryText}`
                                : otherBot
                                  ? `@${otherBot.name} · ${summaryText}`
                                  : summaryText}
                            </span>
                          </div>
                        </div>
                        <Badge variant={statusMeta.badgeVariant} size="sm">
                          {statusMeta.label}
                        </Badge>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <BotAvatarCropDialog
        imageSrc={pendingCropSrc}
        onCancel={() => setPendingCropSrc(null)}
        onConfirm={(croppedDataUrl) => {
          setCustomAvatar(croppedDataUrl);
          setPendingCropSrc(null);
          void persistBotPatch({ avatar: croppedDataUrl });
        }}
      />
    </div>
  );

  // Desktop docked mode matches prototype side-by-side layout without modal dimming
  if (docked && !isMobile) {
    if (!open) return null;
    return (
      <>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={gt("调整右侧面板宽度")}
          aria-valuemin={300}
          aria-valuemax={520}
          aria-valuenow={clampedWidth}
          tabIndex={0}
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            dragStartRef.current = { x: event.clientX, width: clampedWidth };
            setDraggingResizer(true);
          }}
          onPointerMove={(event) => {
            const start = dragStartRef.current;
            if (!start) return;
            const delta = start.x - event.clientX;
            setDockedWidth(Math.min(520, Math.max(300, Math.round(start.width + delta))));
          }}
          onPointerUp={(event) => {
            dragStartRef.current = null;
            setDraggingResizer(false);
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          }}
          onPointerCancel={() => {
            dragStartRef.current = null;
            setDraggingResizer(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              setDockedWidth(Math.min(520, clampedWidth + 24));
            } else if (event.key === "ArrowRight") {
              event.preventDefault();
              setDockedWidth(Math.max(300, clampedWidth - 24));
            }
          }}
          className={cn(
            "w-1 shrink-0 cursor-col-resize transition-colors",
            draggingResizer ? "bg-primary" : "hover:bg-primary/60",
          )}
        />
        <aside
          aria-label={gt("Bot 配置与详情")}
          style={{ width: `${clampedWidth}px` }}
          className="h-full min-h-0 shrink-0 border-l border-border/70 bg-sidebar"
        >
          {inspectorBody}
        </aside>
      </>
    );
  }

  return (
    <RightPanelSheet
      animationDurationMs={effectiveDurationMs}
      open={open}
      onClose={onClose}
      resizable
      storageKey="bot-inspector-width"
      defaultWidth={380}
      minWidth={320}
      maxWidth={560}
    >
      {inspectorBody}
    </RightPanelSheet>
  );
}
