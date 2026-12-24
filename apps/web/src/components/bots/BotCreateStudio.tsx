import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  CheckIcon,
  LayoutTemplateIcon,
  PlusIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { type ChangeEvent, useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { isElectron } from "../../env";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import {
  BOT_AVATAR_ACCEPT,
  BotAvatarCropDialog,
  validateBotAvatarFile,
} from "../settings/BotAvatarCropDialog";
import { decodeModelRef, encodeModelRef } from "../settings/BotEditorDialog";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { SidebarInset } from "../ui/sidebar";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { BOT_MASCOT_IDS, BotAvatar, isCustomBotAvatar } from "./BotAvatar";
import { BOT_ROLE_TEMPLATES, type BotRoleTemplate } from "./botTemplates";
import { BOT_ACCENT_PALETTE, botAccentSoftSurfaceStyle, botUserBubbleStyle } from "./botTheme";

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
  const [customAvatar, setCustomAvatar] = useState<string | null>(null);
  const [pendingCropSrc, setPendingCropSrc] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [primaryInstanceId, setPrimaryInstanceId] = useState<ProviderInstanceId>(
    defaultModel.instanceId,
  );
  const [primaryModel, setPrimaryModel] = useState(defaultModel.model);
  const [enableFallback, setEnableFallback] = useState(false);
  const [fallbackInstanceId, setFallbackInstanceId] = useState<ProviderInstanceId>(
    defaultModel.instanceId,
  );
  const [fallbackModel, setFallbackModel] = useState(defaultModel.model);
  const [autoEvolutionEnabled, setAutoEvolutionEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Sync initial default model once providers load if user hasn't picked one yet.
  const [syncedDefaultModel, setSyncedDefaultModel] = useState(defaultModel.model);
  if (defaultModel.model && !primaryModel && defaultModel.model !== syncedDefaultModel) {
    setSyncedDefaultModel(defaultModel.model);
    setPrimaryInstanceId(defaultModel.instanceId);
    setPrimaryModel(defaultModel.model);
    setFallbackInstanceId(defaultModel.instanceId);
    setFallbackModel(defaultModel.model);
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
    setPendingCropSrc(URL.createObjectURL(file));
  };

  const primaryModelOptions = getCustomModelOptionsByInstance(
    unifiedSettings,
    providers,
    primaryInstanceId,
    primaryModel,
  );
  const fallbackModelOptions = getCustomModelOptionsByInstance(
    unifiedSettings,
    providers,
    fallbackInstanceId,
    fallbackModel,
  );

  const activeTemplate =
    BOT_ROLE_TEMPLATES.find((t) => t.id === selectedTemplateId) ?? BOT_ROLE_TEMPLATES[0]!;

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
        autoEvolutionEnabled,
        ...(enableFallback && fallbackModel.trim()
          ? { fallbackModel: encodeModelRef(fallbackInstanceId, fallbackModel) }
          : {}),
      },
    });
    setSaving(false);
    if (result._tag === "Success") {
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
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader
        electron={isElectron}
        className="justify-between border-b border-border/70 bg-background"
      >
        <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void navigate({ to: "/" })}
            aria-label={gt("返回")}
          >
            <ArrowLeftIcon className="size-3.5" />
          </Button>
          <span className="text-sm font-semibold text-foreground">
            <T>招聘新数字员工</T>
          </span>
        </div>
        <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
          <Button
            size="xs"
            variant="outline"
            disabled={saving}
            onClick={() => void navigate({ to: "/" })}
          >
            <T>取消</T>
          </Button>
          <Button
            size="xs"
            disabled={saving || !name.trim() || !primaryEnvironmentId}
            onClick={() => void handleCreate()}
          >
            {saving ? <T>创建中…</T> : <T>创建并开始对话</T>}
          </Button>
        </div>
      </WorkspacePageHeader>

      <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-3xl space-y-6 pb-8">
          {/* Role Template Carousel */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <LayoutTemplateIcon className="size-3.5 text-primary" />
                <T>从角色模板快速起步</T>
              </div>
              <span className="text-2xs text-muted-foreground">
                <T>点选模板自动填充名称、人设与开场试问词</T>
              </span>
            </div>

            <div className="flex gap-2.5 overflow-x-auto pb-1.5">
              {BOT_ROLE_TEMPLATES.map((template) => {
                const selected = template.id === selectedTemplateId;
                return (
                  <button
                    key={template.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => applyTemplate(template)}
                    className={cn(
                      "flex w-52 shrink-0 cursor-pointer flex-col gap-2 rounded-2xl border p-3.5 text-left transition-all",
                      selected
                        ? "border-primary/60 bg-card shadow-sm ring-1 ring-inset ring-primary/25"
                        : "border-border/70 bg-card/50 hover:border-border hover:bg-card",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <BotAvatar
                        name={m(template.defaultName) || "?"}
                        avatar={template.avatar}
                        avatarColor={template.avatarColor}
                        size="default"
                        accentRing={selected}
                      />
                      <Badge variant={selected ? "default" : "secondary"} size="sm">
                        {m(template.badge)}
                      </Badge>
                    </div>
                    <div>
                      <div className="truncate text-xs font-semibold text-foreground">
                        {m(template.title)}
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                        {m(template.tagline)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Live IM Identity Preview */}
          <section className="rounded-2xl border border-border/70 bg-muted/25 p-4">
            <div className="mb-2.5 text-2xs font-semibold tracking-wide text-muted-foreground">
              <T>实时对话外观预览</T>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <BotAvatar
                  name={name || "Bot"}
                  avatar={avatar}
                  avatarColor={avatarColor}
                  size="lg"
                  accentRing
                />
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold text-foreground">
                      {name.trim() || gt("未命名数字员工")}
                    </span>
                    {roleTitle.trim() ? (
                      <span
                        style={botAccentSoftSurfaceStyle(avatarColor)}
                        className="rounded-full border px-2 py-0.5 text-3xs font-medium"
                      >
                        {roleTitle.trim()}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 max-w-sm truncate text-xs text-muted-foreground">
                    {soul.trim().split("\n")[0] || gt("在下方填写人设与职责…")}
                  </p>
                </div>
              </div>
              <div
                style={botUserBubbleStyle(avatarColor)}
                className="self-end rounded-2xl rounded-br-md border px-3.5 py-2 text-xs text-foreground sm:self-center"
              >
                {m(activeTemplate.starterPrompts[0]!)}
              </div>
            </div>
          </section>

          {/* Identity + Palette + Avatar */}
          <section className="space-y-4 rounded-2xl border border-border/70 bg-card p-4 sm:p-5">
            <div className="grid gap-4 sm:grid-cols-2">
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

            <div className="space-y-2">
              <Label>
                <T>主题色板</T>
              </Label>
              <div className="flex flex-wrap gap-2">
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
                        "grid size-7 cursor-pointer place-items-center rounded-full text-white transition-transform hover:scale-110",
                        selected && "ring-2 ring-inset ring-foreground",
                      )}
                    >
                      {selected ? <CheckIcon className="size-3.5" strokeWidth={3} /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>
                  <T>头像形象</T>
                </Label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={BOT_AVATAR_ACCEPT}
                  aria-label={gt("选择头像图片")}
                  className="hidden"
                  onChange={handleAvatarFileChange}
                />
                <Button
                  size="xs"
                  variant="outline"
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <UploadIcon className="size-3" />
                  <T>上传自定义头像</T>
                </Button>
              </div>
              <div className="flex flex-wrap gap-2 py-1">
                <button
                  type="button"
                  aria-label={gt("Name initial")}
                  aria-pressed={avatar === "initials"}
                  onClick={() => setAvatar("initials")}
                  className={cn(
                    "cursor-pointer rounded-xl p-0.5 transition-shadow",
                    avatar === "initials" && "ring-2 ring-primary",
                  )}
                >
                  <BotAvatar name={name} avatar="initials" avatarColor={avatarColor} />
                </button>
                {customAvatar ? (
                  <div className="group/custom relative">
                    <button
                      type="button"
                      aria-label={gt("自定义头像")}
                      aria-pressed={avatar === customAvatar}
                      onClick={() => setAvatar(customAvatar)}
                      className={cn(
                        "cursor-pointer rounded-xl p-0.5 transition-shadow",
                        avatar === customAvatar && "ring-2 ring-primary",
                      )}
                    >
                      <BotAvatar name={name} avatar={customAvatar} avatarColor={avatarColor} />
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
                      onClick={() => setAvatar(choice)}
                      className={cn(
                        "cursor-pointer rounded-xl p-0.5 transition-shadow",
                        avatar === choice && "ring-2 ring-primary",
                      )}
                    >
                      <BotAvatar name={name} avatar={choice} avatarColor={avatarColor} />
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-label={gt("上传图片")}
                  onClick={() => fileInputRef.current?.click()}
                  className="grid size-8 cursor-pointer place-items-center rounded-xl border border-dashed border-border text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
                >
                  <PlusIcon className="size-4" />
                </button>
              </div>
              {avatarError ? (
                <p role="alert" className="text-xs text-destructive">
                  {avatarError}
                </p>
              ) : null}
            </div>
          </section>

          {/* SOUL & Models */}
          <section className="space-y-4 rounded-2xl border border-border/70 bg-card p-4 sm:p-5">
            <div className="space-y-1.5">
              <Label htmlFor="studio-bot-soul">
                <T>岗位职责与人设（SOUL.md）</T>
              </Label>
              <Textarea
                id="studio-bot-soul"
                rows={4}
                placeholder={gt("描述这个 Bot 的职责范围、回答风格、常用口径")}
                value={soul}
                onChange={(e) => setSoul(e.currentTarget.value)}
              />
            </div>

            <div className="space-y-3 border-t border-border/60 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">
                  <T>主力执行模型</T>
                </span>
                {entries.length > 0 ? (
                  <ProviderModelPicker
                    environmentId={primaryEnvironmentId ?? null}
                    activeInstanceId={primaryInstanceId}
                    model={primaryModel}
                    lockedProvider={null}
                    instanceEntries={entries}
                    modelOptionsByInstance={primaryModelOptions}
                    triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                    onInstanceModelChange={(instanceId, model) => {
                      setPrimaryInstanceId(instanceId);
                      setPrimaryModel(model);
                    }}
                  />
                ) : (
                  <Input
                    className="max-w-xs"
                    value={primaryModel}
                    placeholder={gt("输入模型名（如 claude-sonnet）")}
                    onChange={(e) => setPrimaryModel(e.currentTarget.value)}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Switch
                    checked={enableFallback}
                    onCheckedChange={setEnableFallback}
                    aria-label={gt("启用撞限额备用模型")}
                  />
                  <span className="text-xs text-muted-foreground">
                    <T>启用撞限额兜底模型</T>
                  </span>
                </div>
                {enableFallback ? (
                  entries.length > 0 ? (
                    <ProviderModelPicker
                      environmentId={primaryEnvironmentId ?? null}
                      activeInstanceId={fallbackInstanceId}
                      model={fallbackModel}
                      lockedProvider={null}
                      instanceEntries={entries}
                      modelOptionsByInstance={fallbackModelOptions}
                      triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                      onInstanceModelChange={(instanceId, model) => {
                        setFallbackInstanceId(instanceId);
                        setFallbackModel(model);
                      }}
                    />
                  ) : (
                    <Input
                      className="max-w-xs"
                      value={fallbackModel}
                      placeholder={gt("备用模型名")}
                      onChange={(e) => setFallbackModel(e.currentTarget.value)}
                    />
                  )
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  <T>自动成长与记忆沉淀</T>
                </span>
                <Switch
                  checked={autoEvolutionEnabled}
                  onCheckedChange={setAutoEvolutionEnabled}
                  aria-label={gt("自动成长与记忆沉淀")}
                />
              </div>
            </div>

            {error ? (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </section>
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
