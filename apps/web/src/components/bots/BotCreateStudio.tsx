import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ProviderInstanceId,
  type ProviderOptionSelection,
} from "@t3tools/contracts";
import { withImplicitFastModeDefault } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronLeftIcon,
  PencilIcon,
  UploadIcon,
  XIcon,
  // oxlint-disable-next-line mxcode/no-sparkles-icon -- Decorative four-point marker from the Bot prompt design.
  SparkleIcon,
} from "lucide-react";
import { type ChangeEvent, type CSSProperties, useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { isElectron } from "../../env";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { getProviderModelCapabilities } from "../../providerModels";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  ComposerEffortColumn,
  ComposerPickerFooter,
  describeComposerEffort,
} from "../chat/ComposerModelEffort";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import type { TraitsSelectionInput } from "../chat/TraitsPicker";
import {
  BOT_AVATAR_ACCEPT,
  BotAvatarCropDialog,
  validateBotAvatarFile,
} from "../settings/BotAvatarCropDialog";
import { decodeModelRef, encodeModelRef } from "../settings/BotEditorDialog";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SidebarInset } from "../ui/sidebar";
import { Textarea } from "../ui/textarea";
import { BOT_MASCOT_IDS, BotAvatar, isCustomBotAvatar } from "./BotAvatar";
import { assignBotToSidebarGroup, useBotSidebarPrefs } from "./botSidebarPrefs";
import { BOT_ROLE_TEMPLATES, type BotRoleTemplate } from "./botTemplates";
import { BOT_ACCENT_PALETTE } from "./botTheme";

export function BotCreateStudio({
  environmentId,
}: {
  readonly environmentId?: EnvironmentId | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const localEnvironmentId = usePrimaryEnvironmentId();
  const primaryEnvironmentId = environmentId ?? localEnvironmentId;

  const providers =
    useEnvironmentProviders().get(primaryEnvironmentId ?? ("" as EnvironmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const settings = useAtomValue(
    serverEnvironment.settingsValueAtom(primaryEnvironmentId ?? ("" as EnvironmentId)),
  );
  const unifiedSettings = useEnvironmentSettings(primaryEnvironmentId ?? ("" as EnvironmentId));
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot);
  const sidebarPrefs = useBotSidebarPrefs();

  const effectiveServerSettings = settings ?? DEFAULT_SERVER_SETTINGS;
  const entries = providerInstanceEntriesFor(providers, effectiveServerSettings, null);
  const defaultModel = decodeModelRef(undefined, entries);

  const firstTemplate = BOT_ROLE_TEMPLATES[0]!;
  const [selectedTemplateId, setSelectedTemplateId] = useState(firstTemplate.id);
  const [name, setName] = useState(() => m(firstTemplate.defaultName));
  const [roleTitle, setRoleTitle] = useState(() => m(firstTemplate.roleTitle));
  const [avatar, setAvatar] = useState(firstTemplate.avatar);
  const [avatarColor, setAvatarColor] = useState(firstTemplate.avatarColor);
  const [soul, setSoul] = useState(() => m(firstTemplate.soul));
  const [selectedGroupId, setSelectedGroupId] = useState("");
  const [customAvatar, setCustomAvatar] = useState<string | null>(null);
  const [pendingCropSrc, setPendingCropSrc] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState("");
  const [avatarPopoverOpen, setAvatarPopoverOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [primaryInstanceId, setPrimaryInstanceId] = useState<ProviderInstanceId>(
    defaultModel.instanceId,
  );
  const [primaryModel, setPrimaryModel] = useState(defaultModel.model);
  const [primaryModelOptionSelections, setPrimaryModelOptionSelections] = useState<
    ReadonlyArray<ProviderOptionSelection> | undefined
  >(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Sync initial default model once providers load if user hasn't picked one yet.
  const [syncedDefaultModel, setSyncedDefaultModel] = useState(defaultModel.model);
  if (defaultModel.model && !primaryModel && defaultModel.model !== syncedDefaultModel) {
    setSyncedDefaultModel(defaultModel.model);
    setPrimaryInstanceId(defaultModel.instanceId);
    setPrimaryModel(defaultModel.model);
    setPrimaryModelOptionSelections(undefined);
  }

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- revokes browser object URL held until cropper closes
  useEffect(() => {
    if (!pendingCropSrc) return;
    return () => {
      URL.revokeObjectURL(pendingCropSrc);
    };
  }, [pendingCropSrc]);

  const applyTemplate = (template: BotRoleTemplate) => {
    setSelectedTemplateId(template.id);
    setName(m(template.defaultName));
    setRoleTitle(m(template.roleTitle));
    if (!customAvatar || !isCustomBotAvatar(avatar)) {
      setAvatar(template.avatar);
    }
    setAvatarColor(template.avatarColor);
    setSoul(m(template.soul));
    setError("");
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
    setAvatarPopoverOpen(false);
    setPendingCropSrc(URL.createObjectURL(file));
  };

  const primaryModelOptions = getCustomModelOptionsByInstance(
    unifiedSettings,
    providers,
    primaryInstanceId,
    primaryModel,
  );
  const primaryModelEntry = entries.find((entry) => entry.instanceId === primaryInstanceId) ?? null;
  const primaryProviderModels = primaryModelEntry?.models ?? [];
  const primaryModelCaps = primaryModelEntry
    ? getProviderModelCapabilities(
        primaryProviderModels,
        primaryModel,
        primaryModelEntry.driverKind,
      )
    : null;
  const effectivePrimaryModelOptions = primaryModelCaps
    ? withImplicitFastModeDefault(primaryModelCaps, primaryModelOptionSelections)
    : primaryModelOptionSelections;
  const primaryTraitsInput: TraitsSelectionInput | null = primaryModelEntry
    ? {
        provider: primaryModelEntry.driverKind,
        instanceId: primaryModelEntry.instanceId,
        model: primaryModel,
        models: primaryProviderModels,
        modelOptions: effectivePrimaryModelOptions,
        onModelOptionsChange: (nextOptions) => {
          setPrimaryModelOptionSelections(
            nextOptions && nextOptions.length > 0 ? nextOptions : undefined,
          );
        },
      }
    : null;
  const primaryModelEffort = describeComposerEffort(
    primaryTraitsInput,
    unifiedSettings.effortDisplay,
    "sm",
    m,
  );

  const handleCreate = async () => {
    if (!primaryEnvironmentId) {
      setError(gt("当前尚未连接运行环境，无法创建 Bot。"));
      return;
    }
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(gt("请输入 Bot 名称。"));
      return;
    }
    if (!primaryModel.trim()) {
      setError(gt("请为主 Bot 选择一个可用模型。"));
      return;
    }
    setSaving(true);
    setError("");
    const trimmedRole = roleTitle.trim();
    const result = await upsertBot({
      environmentId: primaryEnvironmentId,
      input: {
        name: trimmedName,
        ...(trimmedRole ? { roleTitle: trimmedRole } : {}),
        avatarColor,
        avatar,
        soul: soul.trim() || gt("协助团队处理日常研发、数据分析与知识答疑工作。"),
        primaryModel: encodeModelRef(primaryInstanceId, primaryModel),
        ...(primaryModelOptionSelections && primaryModelOptionSelections.length > 0
          ? { primaryModelOptions: primaryModelOptionSelections }
          : {}),
        autoEvolutionEnabled: true,
      },
    });
    setSaving(false);
    if (result._tag === "Success") {
      if (selectedGroupId) {
        assignBotToSidebarGroup(result.value.bot.id, selectedGroupId);
      }
      void navigate({
        to: "/bots/$botId",
        params: { botId: result.value.bot.id },
        search: { environmentId: primaryEnvironmentId },
        replace: true,
      });
    } else {
      setError(gt("创建失败，请检查本地环境连接后重试。"));
    }
  };

  return (
    <SidebarInset
      style={{ "--bot-accent": avatarColor } as CSSProperties}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {/* Prototype .studio-header */}
      <WorkspacePageHeader
        electron={isElectron}
        className="h-12.5 justify-between border-b border-border/70 bg-background px-4 sm:px-5"
      >
        <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
          <button
            type="button"
            onClick={() => void navigate({ to: "/" })}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ChevronLeftIcon className="size-3.5" />
            <T>返回对话</T>
          </button>
          <span className="h-4.5 w-px bg-border" aria-hidden="true" />
          <span className="text-sm font-semibold text-foreground">
            <T>新建数字员工 Bot</T>
          </span>
        </div>
        <span className="text-2xs text-muted-foreground/80 [-webkit-app-region:no-drag]">
          /bots/new · <T>模板化引导</T>
        </span>
      </WorkspacePageHeader>

      <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 py-7 sm:px-8">
        <div className="mx-auto max-w-3xl pb-12">
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            <T>为你的团队添一位新搭档</T>
          </h1>
          <p className="mt-1 mb-6 text-sm text-muted-foreground">
            <T>挑一个内置岗位模板快速起手，或者直接自定义名称、角色职责与模型。</T>
          </p>

          {/* Horizontal Snap Template Carousel */}
          <section className="mb-6 space-y-2.5">
            <div className="text-xs font-semibold text-muted-foreground">
              <T>场景预设模板（点击一键填入）</T>
            </div>
            <div className="flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-0.5 py-1 pb-2.5">
              {BOT_ROLE_TEMPLATES.map((template) => {
                const selected = template.id === selectedTemplateId;
                return (
                  <button
                    key={template.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => applyTemplate(template)}
                    style={
                      selected
                        ? {
                            borderColor: template.avatarColor,
                            backgroundColor: `color-mix(in srgb, ${template.avatarColor} 10%, var(--card))`,
                          }
                        : undefined
                    }
                    className={cn(
                      "flex w-46 shrink-0 snap-start cursor-pointer flex-col items-start gap-2 rounded-2xl border p-3.5 text-left transition-all active:scale-98",
                      selected
                        ? "border-2"
                        : "border-border bg-card hover:border-input hover:bg-accent",
                    )}
                  >
                    <BotAvatar
                      name={m(template.defaultName) || "?"}
                      avatar={template.avatar}
                      avatarColor={template.avatarColor}
                      size="default"
                    />
                    <div className="w-full min-w-0">
                      <div className="truncate text-sm font-semibold text-foreground">
                        {m(template.title)}
                      </div>
                      <div className="mt-0.5 truncate text-2xs font-medium text-muted-foreground">
                        {m(template.roleTitle)}
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                        {m(template.tagline)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Unified Single Settings Card matching Prototype */}
          <section className="space-y-4.5 rounded-2xl border border-border bg-card p-5">
            {/* Avatar + Name & Role Title row */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <div className="shrink-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={BOT_AVATAR_ACCEPT}
                  aria-label={gt("选择头像图片")}
                  className="hidden"
                  onChange={handleAvatarFileChange}
                />
                <Popover open={avatarPopoverOpen} onOpenChange={setAvatarPopoverOpen}>
                  <PopoverTrigger
                    aria-label={gt("更换头像与形象")}
                    className="group relative inline-flex cursor-pointer"
                  >
                    <BotAvatar
                      name={name || "Bot"}
                      avatar={avatar}
                      avatarColor={avatarColor}
                      size="lg"
                    />
                    <span className="absolute -right-0.5 -bottom-0.5 grid size-5.5 place-items-center rounded-full border border-border bg-card text-foreground shadow-xs transition-transform group-hover:scale-105">
                      <PencilIcon className="size-2.5" />
                    </span>
                  </PopoverTrigger>
                  <PopoverPopup side="bottom" align="start" sideOffset={8}>
                    <div className="w-76 space-y-2.5 p-2.5">
                      <div>
                        <div className="mb-1.5 px-1 text-2xs font-semibold text-muted-foreground">
                          <T>内置 Mascot 形象</T>
                        </div>
                        <div className="grid grid-cols-6 gap-1.5">
                          <button
                            type="button"
                            aria-label={gt("Name initial")}
                            aria-pressed={avatar === "initials"}
                            onClick={() => {
                              setAvatar("initials");
                              setAvatarPopoverOpen(false);
                            }}
                            style={avatar === "initials" ? { borderColor: avatarColor } : undefined}
                            className={cn(
                              "grid size-9.5 cursor-pointer place-items-center rounded-xl border-2 transition-colors",
                              avatar === "initials"
                                ? undefined
                                : "border-transparent hover:border-input",
                            )}
                          >
                            <BotAvatar
                              name={name || "B"}
                              avatar="initials"
                              avatarColor={avatarColor}
                              size="sm"
                            />
                          </button>
                          {customAvatar ? (
                            <div className="group/custom relative">
                              <button
                                type="button"
                                aria-label={gt("自定义头像")}
                                aria-pressed={avatar === customAvatar}
                                onClick={() => {
                                  setAvatar(customAvatar);
                                  setAvatarPopoverOpen(false);
                                }}
                                style={
                                  avatar === customAvatar ? { borderColor: avatarColor } : undefined
                                }
                                className={cn(
                                  "grid size-9.5 cursor-pointer place-items-center overflow-hidden rounded-xl border-2 transition-colors",
                                  avatar === customAvatar
                                    ? undefined
                                    : "border-transparent hover:border-input",
                                )}
                              >
                                <BotAvatar
                                  name={name || "B"}
                                  avatar={customAvatar}
                                  avatarColor={avatarColor}
                                  size="sm"
                                />
                              </button>
                              <button
                                type="button"
                                aria-label={gt("删除自定义头像")}
                                onClick={() => {
                                  if (avatar === customAvatar) setAvatar("initials");
                                  setCustomAvatar(null);
                                }}
                                className="absolute -top-1 -right-1 hidden size-4 cursor-pointer place-items-center rounded-full border border-border bg-popover text-muted-foreground group-hover/custom:grid hover:text-destructive"
                              >
                                <XIcon className="size-2.5" />
                              </button>
                            </div>
                          ) : null}
                          {BOT_MASCOT_IDS.map((id) => {
                            const choice = `mascot:${id}`;
                            return (
                              <button
                                key={choice}
                                type="button"
                                aria-label={gt("Mascot {id}", { id })}
                                aria-pressed={avatar === choice}
                                onClick={() => {
                                  setAvatar(choice);
                                  setAvatarPopoverOpen(false);
                                }}
                                style={avatar === choice ? { borderColor: avatarColor } : undefined}
                                className={cn(
                                  "grid size-9.5 cursor-pointer place-items-center overflow-hidden rounded-xl border-2 transition-colors",
                                  avatar === choice
                                    ? undefined
                                    : "border-transparent hover:border-input",
                                )}
                              >
                                <BotAvatar
                                  name={name || "B"}
                                  avatar={choice}
                                  avatarColor={avatarColor}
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
                            const selected = avatarColor.toLowerCase() === option.color;
                            return (
                              <button
                                key={`pop-${option.id}`}
                                type="button"
                                aria-label={m(option.label)}
                                aria-pressed={selected}
                                onClick={() => setAvatarColor(option.color)}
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
                      </div>

                      <div className="border-t border-border/60 pt-1.5">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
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
                {avatarError ? (
                  <p role="alert" className="mt-1.5 text-2xs text-destructive">
                    {avatarError}
                  </p>
                ) : null}
              </div>

              <div className="grid min-w-0 flex-1 gap-3.5 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="studio-bot-name">
                    <T>Bot 名称</T>
                  </Label>
                  <Input
                    id="studio-bot-name"
                    placeholder={gt("例如：数仓小智 / BI 运维顾问")}
                    value={name}
                    onChange={(e) => setName(e.currentTarget.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="studio-bot-role">
                    <T>角色头衔（可选）</T>
                  </Label>
                  <Input
                    id="studio-bot-role"
                    placeholder={gt("例如：数据开发 / BI 运维 / 培训教练")}
                    value={roleTitle}
                    onChange={(e) => setRoleTitle(e.currentTarget.value)}
                  />
                </div>
              </div>
            </div>

            {/* Theme swatches */}
            <div className="space-y-2">
              <Label>
                <T>主题配色（将同步点缀头像与用户对话气泡）</T>
              </Label>
              <div className="flex flex-wrap gap-2 py-0.5">
                {BOT_ACCENT_PALETTE.map((option) => {
                  const selected = avatarColor.toLowerCase() === option.color;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-label={m(option.label)}
                      aria-pressed={selected}
                      onClick={() => setAvatarColor(option.color)}
                      style={{ backgroundColor: option.color }}
                      className={cn(
                        "grid size-6 cursor-pointer place-items-center rounded-full text-white transition-transform hover:scale-110",
                        selected && "bot-swatch-selected",
                      )}
                    >
                      {selected ? <CheckIcon className="size-3" strokeWidth={3} /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* SOUL */}
            <div className="space-y-1.5">
              <Label htmlFor="studio-bot-soul">
                <T>人设与职责说明（SOUL）</T>
              </Label>
              <Textarea
                id="studio-bot-soul"
                rows={4}
                placeholder={gt("描述这个 Bot 的职责范围、回答风格、常用口径")}
                value={soul}
                onChange={(e) => setSoul(e.currentTarget.value)}
              />
            </div>

            {/* Primary Model + Sidebar Group row */}
            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>
                  <T>主力模型</T>
                </Label>
                {entries.length > 0 ? (
                  <ProviderModelPicker
                    environmentId={primaryEnvironmentId ?? null}
                    activeInstanceId={primaryInstanceId}
                    model={primaryModel}
                    lockedProvider={null}
                    instanceEntries={entries}
                    modelOptionsByInstance={primaryModelOptions}
                    popupAlign="start"
                    triggerClassName={cn(SETTINGS_PICKER_TRIGGER_CLASSNAME, "group/model-trigger")}
                    triggerSuffix={primaryModelEffort.suffix}
                    triggerDetail={primaryModelEffort.detail}
                    effortColumn={<ComposerEffortColumn traits={primaryTraitsInput} />}
                    footer={<ComposerPickerFooter traits={primaryTraitsInput} />}
                    onInstanceModelChange={(instanceId, model) => {
                      if (instanceId === primaryInstanceId && model === primaryModel) return;
                      setPrimaryInstanceId(instanceId);
                      setPrimaryModel(model);
                      setPrimaryModelOptionSelections(undefined);
                    }}
                  />
                ) : (
                  <Input
                    value={primaryModel}
                    placeholder={gt("输入模型名（如 claude-sonnet）")}
                    onChange={(e) => {
                      const nextModel = e.currentTarget.value;
                      if (nextModel !== primaryModel) {
                        setPrimaryModelOptionSelections(undefined);
                      }
                      setPrimaryModel(nextModel);
                    }}
                  />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="studio-bot-group">
                  <T>归属侧边栏分组</T>
                </Label>
                <select
                  id="studio-bot-group"
                  value={selectedGroupId}
                  onChange={(e) => setSelectedGroupId(e.currentTarget.value)}
                  className="bot-studio-field h-9 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none transition-colors"
                >
                  <option value="">{gt("其他 Bot")}</option>
                  {sidebarPrefs.groups.map((group) => (
                    <option key={group.id} value={group.id}>
                      {group.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {error ? (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </section>

          {/* Bottom CTA pills matching Prototype */}
          <div className="mt-5 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={() => void navigate({ to: "/" })}
              className="inline-flex h-9 cursor-pointer items-center justify-center rounded-full px-4 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:scale-97 disabled:opacity-50"
            >
              <T>取消</T>
            </button>
            <button
              type="button"
              disabled={saving || !name.trim() || !primaryEnvironmentId}
              onClick={() => void handleCreate()}
              className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-foreground px-4.5 text-xs font-semibold text-background transition-opacity hover:opacity-90 active:scale-97 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <SparkleIcon aria-hidden className="size-3.5" />
              {saving ? <T>创建中…</T> : <T>创建并开始对话</T>}
            </button>
          </div>
        </div>
      </div>

      <BotAvatarCropDialog
        imageSrc={pendingCropSrc}
        onCancel={() => setPendingCropSrc(null)}
        onConfirm={(croppedDataUrl) => {
          setCustomAvatar(croppedDataUrl);
          setAvatar(croppedDataUrl);
          setPendingCropSrc(null);
        }}
      />
    </SidebarInset>
  );
}
