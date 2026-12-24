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
import { T, useGT, Var } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  BookOpenIcon,
  BrainIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  CpuIcon,
  FileTextIcon,
  FolderOpenIcon,
  MessagesSquareIcon,
  PaletteIcon,
  PlusIcon,
  Settings2Icon,
  Trash2Icon,
  TrendingUpIcon,
  UploadIcon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import { type ChangeEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { useMessages } from "gt-react";
import { namedClipboardTarget, useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { usePanelAnimationSettings } from "../../panelAnimations";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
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
import { BOT_MASCOT_IDS, BotAvatar, isCustomBotAvatar } from "./BotAvatar";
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
  subtitle,
  badge,
  onClick,
}: {
  readonly icon: React.ReactNode;
  readonly title: React.ReactNode;
  readonly subtitle?: React.ReactNode;
  readonly badge?: React.ReactNode;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted/80 text-muted-foreground">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium text-foreground">{title}</span>
        {subtitle ? (
          <span className="block truncate text-2xs text-muted-foreground">{subtitle}</span>
        ) : null}
      </span>
      {badge !== undefined ? (
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-2xs font-medium text-muted-foreground tabular-nums">
          {badge}
        </span>
      ) : null}
      <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground/75" />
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
      <section className="space-y-3 rounded-xl border border-border/70 bg-muted/25 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-medium text-foreground">
              <T>主执行模型</T>
            </div>
            <div className="text-2xs text-muted-foreground">
              <T>切换后立即保存并在下一轮对话生效</T>
            </div>
          </div>
          {pickModel(
            primaryRef.instanceId,
            primaryRef.model,
            primaryModelOptions,
            (instanceId, model) =>
              void onSavePatch({ primaryModel: encodeModelRef(instanceId, model) }),
            primaryRef.model,
            () => {},
            gt("输入模型名"),
          )}
        </div>

        <div className="space-y-2 border-t border-border/60 pt-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-medium text-foreground">
                <T>撞限额兜底模型</T>
              </div>
              <div className="text-2xs text-muted-foreground">
                <T>主模型超额或不可用时自动切换</T>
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
      </section>

      <section className="space-y-3 rounded-xl border border-border/70 bg-muted/25 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-medium text-foreground">
              <T>自动成长与反思</T>
            </div>
            <div className="text-2xs text-muted-foreground">
              <T>对话后自动沉淀长期记忆与工作准则</T>
            </div>
          </div>
          <Switch
            checked={bot.autoEvolutionEnabled !== false}
            disabled={saving}
            aria-label={gt("Automatic growth")}
            onCheckedChange={(checked) => void onSavePatch({ autoEvolutionEnabled: checked })}
          />
        </div>

        <div className="space-y-2 border-t border-border/60 pt-3">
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

        <div className="space-y-1.5 border-t border-border/60 pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground">
              <T>已沉淀工作准则</T>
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
            <p className="rounded-lg bg-background/70 px-2.5 py-2 text-xs leading-relaxed whitespace-pre-wrap text-foreground/90">
              {bot.evolvedSoul}
            </p>
          ) : (
            <p className="text-2xs text-muted-foreground">
              <T>暂未沉淀出工作准则</T>
            </p>
          )}
        </div>
      </section>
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
  onAddKnowledge,
  onUndoMemory,
  onSaveMemory,
  onReflect,
  onReadEvolution,
  onRevertEvolution,
  onUpdateBot,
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
  readonly onAddKnowledge: (fileName: string, content: string) => Promise<boolean>;
  readonly onUndoMemory: (memoryId: BotMemoryId) => Promise<void>;
  readonly onSaveMemory?:
    | ((input: Omit<BotUpsertMemoryInput, "botId">) => Promise<boolean>)
    | undefined;
  readonly onReflect?: (() => Promise<boolean | null>) | undefined;
  readonly onReadEvolution?: ((eventId: string) => Promise<BotEvolutionEvent | null>) | undefined;
  readonly onRevertEvolution?: ((eventId: string) => Promise<boolean>) | undefined;
  readonly onUpdateBot?: ((input: BotUpsertInput) => Promise<boolean>) | undefined;
  readonly onTogglePaused?: ((paused: boolean) => Promise<void>) | undefined;
  readonly onClearEvolvedSoul?: (() => Promise<boolean>) | undefined;
  readonly onDeleteBot?: (() => Promise<void>) | undefined;
  readonly requestedGrowthId?: string | undefined;
  readonly animationDurationMs?: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const { durationMs: configuredDurationMs } = usePanelAnimationSettings();
  const effectiveDurationMs = animationDurationMs ?? configuredDurationMs;
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot);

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

  const dispatchStatusMeta = (status: BotDispatchRequest["status"]) => {
    switch (status) {
      case "running":
        return { label: gt("正在回复"), badgeVariant: "info" as const };
      case "paused":
        return { label: gt("已暂停"), badgeVariant: "secondary" as const };
      case "needs_confirmation":
        return { label: gt("待确认"), badgeVariant: "warning" as const };
      case "completed":
        return { label: gt("已回复"), badgeVariant: "success" as const };
      case "failed":
        return { label: gt("执行失败"), badgeVariant: "error" as const };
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
    home: gt("配置与详情"),
    models: gt("模型与容灾反思"),
    knowledge: gt("知识库"),
    memory: gt("长期记忆"),
    growth: gt("成长历史"),
    triggers: gt("触发器与工作目录"),
  };

  const accentColor = resolveBotAccentColor(bot.avatarColor);

  return (
    <RightPanelSheet
      animationDurationMs={effectiveDurationMs}
      open={open}
      onClose={onClose}
      resizable
      storageKey="bot-inspector-width"
      defaultWidth={420}
      minWidth={340}
      maxWidth={640}
    >
      <div className="flex h-full min-h-0 flex-col bg-card text-foreground">
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-4">
          {activePage === "home" ? (
            <h2 className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
              <BotAvatar {...bot} size="compact" />
              <span className="truncate">{bot.name}</span>
              <span className="shrink-0 font-normal text-muted-foreground">
                · {pageTitles.home}
              </span>
            </h2>
          ) : (
            <div className="flex min-w-0 items-center gap-1.5">
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("返回概览")}
                onClick={() => setActivePage("home")}
              >
                <ArrowLeftIcon className="size-3.5" />
              </Button>
              <h2 className="truncate text-xs font-semibold text-foreground">
                {pageTitles[activePage]}
              </h2>
            </div>
          )}

          <div className="flex shrink-0 items-center gap-2">
            {saveState === "saving" ? (
              <span className="text-2xs text-muted-foreground">{gt("保存中…")}</span>
            ) : saveState === "saved" ? (
              <span className="inline-flex items-center gap-0.5 text-2xs text-success">
                <CheckIcon className="size-3" />
                {gt("已自动保存")}
              </span>
            ) : saveState === "error" ? (
              <span className="text-2xs text-destructive">{gt("保存失败")}</span>
            ) : null}
            <Button size="icon-xs" variant="ghost" onClick={onClose} aria-label={gt("关闭详情")}>
              <XIcon className="size-3.5" />
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-xs">
          {activePage === "home" ? (
            <div className="space-y-4">
              {/* Identity Hero + Avatar & Theme Color Popover */}
              <section className="space-y-3 rounded-2xl border border-border/70 bg-muted/25 p-3.5">
                <div className="flex items-start gap-3">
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
                          className="group/av relative shrink-0 cursor-pointer rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default"
                        />
                      }
                    >
                      <BotAvatar
                        name={nameDraft || bot.name}
                        avatar={bot.avatar}
                        avatarColor={bot.avatarColor}
                        size="lg"
                        accentRing
                      />
                      {canEditBot ? (
                        <span
                          aria-hidden
                          className="absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full border border-border bg-card text-foreground shadow-xs transition-transform group-hover/av:scale-105"
                        >
                          <PaletteIcon className="size-3" />
                        </span>
                      ) : null}
                    </PopoverTrigger>
                    <PopoverPopup align="start" className="w-80">
                      <div className="space-y-3 p-1">
                        <div>
                          <div className="mb-2 text-2xs font-semibold text-muted-foreground">
                            <T>主题色板（同步头像与消息气泡）</T>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {BOT_ACCENT_PALETTE.map((option) => {
                              const selected = accentColor.toLowerCase() === option.color;
                              const labelText = m(option.label);
                              return (
                                <button
                                  key={option.id}
                                  type="button"
                                  aria-label={labelText}
                                  aria-pressed={selected}
                                  onClick={() =>
                                    void persistBotPatch({ avatarColor: option.color })
                                  }
                                  style={{ backgroundColor: option.color }}
                                  className={cn(
                                    "grid size-6 cursor-pointer place-items-center rounded-full text-white transition-transform hover:scale-110",
                                    selected && "ring-2 ring-inset ring-foreground",
                                  )}
                                >
                                  {selected ? (
                                    <CheckIcon className="size-3" strokeWidth={3} />
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="border-t border-border/60 pt-2.5">
                          <div className="mb-2 flex items-center justify-between">
                            <span className="text-2xs font-semibold text-muted-foreground">
                              <T>头像样式</T>
                            </span>
                            <button
                              type="button"
                              onClick={() => avatarFileInputRef.current?.click()}
                              className="inline-flex cursor-pointer items-center gap-1 text-2xs font-medium text-primary hover:underline"
                            >
                              <UploadIcon className="size-3" />
                              <T>上传图片</T>
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              aria-label={gt("Name initial")}
                              aria-pressed={(bot.avatar ?? "initials") === "initials"}
                              onClick={() => void persistBotPatch({ avatar: "initials" })}
                              className={cn(
                                "rounded-xl p-0.5 transition-shadow",
                                (bot.avatar ?? "initials") === "initials" &&
                                  "ring-2 ring-inset ring-primary",
                              )}
                            >
                              <BotAvatar
                                name={nameDraft || bot.name}
                                avatar="initials"
                                avatarColor={bot.avatarColor}
                              />
                            </button>
                            {customAvatar ? (
                              <button
                                type="button"
                                aria-label={gt("自定义头像")}
                                aria-pressed={bot.avatar === customAvatar}
                                onClick={() => void persistBotPatch({ avatar: customAvatar })}
                                className={cn(
                                  "rounded-xl p-0.5 transition-shadow",
                                  bot.avatar === customAvatar && "ring-2 ring-inset ring-primary",
                                )}
                              >
                                <BotAvatar
                                  name={nameDraft || bot.name}
                                  avatar={customAvatar}
                                  avatarColor={bot.avatarColor}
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
                                  className={cn(
                                    "rounded-xl p-0.5 transition-shadow",
                                    bot.avatar === choice && "ring-2 ring-inset ring-primary",
                                  )}
                                >
                                  <BotAvatar
                                    name={nameDraft || bot.name}
                                    avatar={choice}
                                    avatarColor={bot.avatarColor}
                                  />
                                </button>
                              );
                            })}
                          </div>
                          {avatarError ? (
                            <p role="alert" className="mt-1.5 text-2xs text-destructive">
                              {avatarError}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </PopoverPopup>
                  </Popover>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    {canEditBot ? (
                      <>
                        <Input
                          size="sm"
                          aria-label={gt("Bot 名称")}
                          value={nameDraft}
                          placeholder={gt("Bot 名称")}
                          onChange={(event) => setNameDraft(event.currentTarget.value)}
                          onBlur={flushInlineDrafts}
                        />
                        <Input
                          size="sm"
                          aria-label={gt("角色头衔")}
                          value={roleDraft}
                          placeholder={gt("添加角色头衔（如：数据开发）")}
                          onChange={(event) => setRoleDraft(event.currentTarget.value)}
                          onBlur={flushInlineDrafts}
                        />
                      </>
                    ) : (
                      <>
                        <div className="truncate text-sm font-semibold text-foreground">
                          {bot.name}
                        </div>
                        {bot.roleTitle ? (
                          <Badge variant="secondary" size="sm">
                            {bot.roleTitle}
                          </Badge>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>

                {onTogglePaused ? (
                  <div className="flex items-center justify-between border-t border-border/50 pt-2.5">
                    <span className="text-xs text-muted-foreground">
                      {bot.paused ? (
                        <T>当前已暂停接收新指令</T>
                      ) : (
                        <T>运行中 · 可正常对话与响应协作</T>
                      )}
                    </span>
                    <Switch
                      checked={!bot.paused}
                      aria-label={gt("切换运行状态")}
                      onCheckedChange={(checked) => void onTogglePaused(!checked)}
                    />
                  </div>
                ) : null}
              </section>

              {/* Inline SOUL editor */}
              <section className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="inspector-soul-editor"
                    className="text-2xs font-semibold tracking-wide text-muted-foreground"
                  >
                    <T>人设与职责（SOUL.md）</T>
                  </label>
                  <span className="text-2xs text-muted-foreground tabular-nums">
                    {soulDraft.length}
                  </span>
                </div>
                {canEditBot ? (
                  <Textarea
                    id="inspector-soul-editor"
                    rows={4}
                    placeholder={gt("描述这个 Bot 的职责范围、回答风格、常用口径")}
                    value={soulDraft}
                    onChange={(event) => setSoulDraft(event.currentTarget.value)}
                    onBlur={flushInlineDrafts}
                  />
                ) : (
                  <p className="rounded-xl bg-muted/40 px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap text-foreground/90">
                    {bot.soul.trim() || gt("暂未设置人设说明")}
                  </p>
                )}
              </section>

              {/* Drill-down menu rows */}
              <section
                aria-label={gt("详细配置与资产")}
                className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/70 bg-background/40"
              >
                {environmentId ? (
                  <DrilldownRow
                    icon={<CpuIcon className="size-3.5" />}
                    title={<T>模型与容灾反思</T>}
                    subtitle={
                      bot.fallbackModel
                        ? gt("主: {primary} · 兜底: {fallback}", {
                            primary: formatBotModelDisplay(bot.primaryModel),
                            fallback: formatBotModelDisplay(bot.fallbackModel),
                          })
                        : gt("主模型: {primary}", {
                            primary: formatBotModelDisplay(bot.primaryModel),
                          })
                    }
                    onClick={() => setActivePage("models")}
                  />
                ) : null}
                <DrilldownRow
                  icon={<BookOpenIcon className="size-3.5" />}
                  title={<T>知识资料库（knowledge/）</T>}
                  subtitle={
                    bot.knowledgeFiles.length > 0
                      ? bot.knowledgeFiles.slice(0, 2).join("、")
                      : gt("上传课件、口径 SQL 或规范文档")
                  }
                  badge={bot.knowledgeFiles.length}
                  onClick={() => setActivePage("knowledge")}
                />
                <DrilldownRow
                  icon={<BrainIcon className="size-3.5" />}
                  title={<T>长期记忆（MEMORY.md）</T>}
                  subtitle={
                    bot.memories.length > 0
                      ? bot.memories[bot.memories.length - 1]?.text
                      : gt("暂无记忆条目")
                  }
                  badge={bot.memories.length}
                  onClick={() => setActivePage("memory")}
                />
                {onReadEvolution ? (
                  <DrilldownRow
                    icon={<TrendingUpIcon className="size-3.5" />}
                    title={<T>成长历史（Evolution）</T>}
                    subtitle={
                      bot.autoEvolutionEnabled !== false
                        ? gt("自动反思已开启")
                        : gt("仅手动触发反思")
                    }
                    badge={(bot.evolutionEvents ?? []).length}
                    onClick={() => setActivePage("growth")}
                  />
                ) : null}
                <DrilldownRow
                  icon={<WorkflowIcon className="size-3.5" />}
                  title={<T>触发器、工作目录与协作</T>}
                  subtitle={bot.workspaceDir}
                  badge={recentDispatches.length}
                  onClick={() => setActivePage("triggers")}
                />
              </section>

              <div className="flex items-center justify-between gap-2 pt-1">
                <Link
                  to="/settings/bots"
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Settings2Icon className="size-3.5" />
                  <T>前往 Bot 管理</T>
                  <ArrowUpRightIcon className="size-3" />
                </Link>
                {onDeleteBot ? (
                  <Button size="xs" variant="ghost-destructive" onClick={() => void onDeleteBot()}>
                    <Trash2Icon className="size-3.5" />
                    <T>删除 Bot</T>
                  </Button>
                ) : null}
              </div>
            </div>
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
                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                  <FileTextIcon className="size-3.5 text-muted-foreground" />
                  <T>知识资料区（knowledge/）</T>
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <input
                    ref={knowledgeFileInputRef}
                    type="file"
                    accept=".md,.txt,.sql,.json,.csv,.yaml,.yml"
                    className="hidden"
                    onChange={(e) => void handleFileUpload(e)}
                  />
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={savingKnowledge}
                    onClick={() => knowledgeFileInputRef.current?.click()}
                  >
                    <UploadIcon className="size-3" />
                    <T>上传</T>
                  </Button>
                  <Button
                    size="xs"
                    variant={createOpen ? "secondary" : "outline"}
                    aria-expanded={createOpen}
                    onClick={() => {
                      setCreateOpen((prev) => !prev);
                      setKnowledgeError(null);
                    }}
                  >
                    {createOpen ? (
                      <T>收起</T>
                    ) : (
                      <>
                        <PlusIcon className="size-3" />
                        <T>新建</T>
                      </>
                    )}
                  </Button>
                </div>
              </div>

              {createOpen ? (
                <div className="space-y-2 rounded-xl border border-border/80 bg-muted/35 p-3">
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

              {bot.knowledgeFiles.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/80 px-3 py-5 text-center text-muted-foreground">
                  <T>暂无资料（支持上传课件、指标口径 SQL 或说明文档）</T>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {bot.knowledgeFiles.map((fileName) => (
                    <div
                      key={fileName}
                      className="flex items-center gap-2 rounded-lg border border-border/80 bg-background/70 px-2.5 py-1.5"
                    >
                      <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate font-mono text-2xs text-foreground">
                        {fileName}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {activePage === "memory" ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground">
                  <T>长期记忆（MEMORY.md）</T>
                </span>
                <span className="text-2xs text-muted-foreground">
                  <T>
                    共 <Var>{bot.memories.length}</Var> 条
                  </T>
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <select
                  value={category}
                  aria-label={gt("Filter by memory category")}
                  className="rounded-md border bg-background px-2 py-1"
                  onChange={(event) =>
                    setCategory(
                      memoryCategories.find((value) => value === event.target.value) ?? "all",
                    )
                  }
                >
                  <option value="all">{gt("All categories")}</option>
                  {memoryCategories.map((value) => (
                    <option key={value} value={value}>
                      {categories[value]}
                    </option>
                  ))}
                </select>
                {onSaveMemory && (
                  <Button variant="outline" size="xs" onClick={() => setMemoryEditor(null)}>
                    <T>Add memory</T>
                  </Button>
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
              {visibleMemories.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/80 px-3 py-5 text-center text-muted-foreground">
                  <T>暂无长期记忆记录</T>
                </div>
              ) : (
                <div className="space-y-2">
                  {visibleMemories.map((memory) => (
                    <div
                      key={memory.id}
                      className="space-y-1.5 rounded-xl border border-border/70 bg-background/70 p-3"
                    >
                      <div className="leading-relaxed whitespace-pre-wrap text-foreground">
                        {memory.text}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                        <span>
                          {categories[memory.category ?? "fact"]} ·{" "}
                          {memory.origin ? sources[memory.origin] : memory.source}
                        </span>
                        <div className="flex items-center gap-2">
                          {memory.undoable && onSaveMemory && (
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => setMemoryEditor(memory)}
                            >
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
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {activePage === "growth" && onReadEvolution ? (
            <BotGrowthTimeline
              events={bot.evolutionEvents ?? []}
              autoEnabled={bot.autoEvolutionEnabled !== false}
              {...(requestedGrowthId ? { requestedEventId: requestedGrowthId } : {})}
              {...(onReflect ? { onReflect } : {})}
              onRead={onReadEvolution}
              {...(onRevertEvolution ? { onRevert: onRevertEvolution } : {})}
            />
          ) : null}

          {activePage === "triggers" ? (
            <div className="space-y-4">
              <section className="space-y-2.5">
                <h3 className="text-2xs font-semibold tracking-wide text-muted-foreground">
                  <T>触发器与工作目录</T>
                </h3>
                <div className="space-y-2 rounded-xl border border-border/70 bg-muted/25 p-3">
                  {bot.triggers.map((trigger) => (
                    <div key={trigger.id} className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-foreground/90">{trigger.label}</div>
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
                <div className="flex items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-1.5">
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
              </section>

              <section className="space-y-2 border-t border-border/60 pt-4">
                <h3 className="text-2xs font-semibold tracking-wide text-muted-foreground">
                  <T>最近协作调度</T>
                </h3>
                {recentDispatches.length === 0 ? (
                  <p className="text-muted-foreground">
                    <T>暂无协作调度记录</T>
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {recentDispatches.map((entry) => {
                      const statusMeta = dispatchStatusMeta(entry.status);
                      const sourceBotId =
                        entry.source.kind === "bot" ? entry.source.botId : undefined;
                      const isOutgoing = sourceBotId === bot.id;
                      const otherBotId = isOutgoing ? entry.botId : sourceBotId;
                      const otherBot = bots?.find((candidate) => candidate.id === otherBotId);
                      const summaryText = entry.summary.trim() || gt("无摘要");
                      return (
                        <div
                          key={entry.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/70 px-2.5 py-1.5"
                        >
                          {entry.source.kind === "project" ? (
                            <span
                              aria-hidden
                              className="grid size-5 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"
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
                    })}
                  </div>
                )}
              </section>
            </div>
          ) : null}
        </div>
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
    </RightPanelSheet>
  );
}
