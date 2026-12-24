import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, CheckIcon, PencilIcon, PlusIcon, UploadIcon, XIcon } from "lucide-react";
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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Sync initial default model once providers load if user hasn't picked one yet.
  const [syncedDefaultModel, setSyncedDefaultModel] = useState(defaultModel.model);
  if (defaultModel.model && !primaryModel && defaultModel.model !== syncedDefaultModel) {
    setSyncedDefaultModel(defaultModel.model);
    setPrimaryInstanceId(defaultModel.instanceId);
    setPrimaryModel(defaultModel.model);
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
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      {/* Prototype .studio-header */}
      <WorkspacePageHeader
        electron={isElectron}
        className="h-12.5 justify-between border-b border-border/70 bg-background px-4 sm:px-5"
      >
        <div className="flex items-center gap-2.5 [-webkit-app-region:no-drag]">
          <button
            type="button"
            onClick={() => void navigate({ to: "/" })}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeftIcon className="size-3.5" />
            <T>返回对话</T>
          </button>
          <span className="h-3.5 w-px bg-border" aria-hidden="true" />
          <span className="text-sm font-semibold text-foreground">
            <T>新建数字员工 Bot</T>
          </span>
        </div>
        <span className="text-2xs text-muted-foreground [-webkit-app-region:no-drag]">
          <T>模板化引导</T>
        </span>
      </WorkspacePageHeader>

      <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 py-7 sm:px-8">
        <div className="mx-auto max-w-3xl pb-12">
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            <T>为你的团队添一位新搭档</T>
          </h1>
          <p className="mt-1 mb-5 text-sm text-muted-foreground">
            <T>挑一个内置岗位模板快速起手，或者直接自定义名称、角色职责与模型。</T>
          </p>

          {/* Horizontal Template Carousel */}
          <section className="mb-5.5 space-y-2.5">
            <div className="text-xs font-semibold text-muted-foreground">
              <T>场景预设模板（点击一键填入）</T>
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
                      "flex w-46 shrink-0 cursor-pointer flex-col gap-2 rounded-2xl border p-3.5 text-left transition-all",
                      selected
                        ? "border-foreground bg-card ring-1 ring-inset ring-foreground"
                        : "border-border bg-card hover:-translate-y-0.5 hover:border-input",
                    )}
                  >
                    <BotAvatar
                      name={m(template.defaultName) || "?"}
                      avatar={template.avatar}
                      avatarColor={template.avatarColor}
                      size="default"
                    />
                    <div className="min-w-0">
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
          <section className="space-y-4 rounded-2xl border border-border bg-card p-5">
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
                    <div className="w-72 space-y-3 p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-foreground">
                          <T>选择头像形象</T>
                        </span>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 text-2xs font-medium text-foreground hover:bg-accent"
                        >
                          <UploadIcon className="size-3" />
                          <T>上传图片</T>
                        </button>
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
                          className={cn(
                            "grid cursor-pointer place-items-center rounded-xl p-1 transition-colors hover:bg-accent",
                            avatar === "initials" && "ring-2 ring-inset ring-primary",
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
                              className={cn(
                                "grid cursor-pointer place-items-center rounded-xl p-1 transition-colors hover:bg-accent",
                                avatar === customAvatar && "ring-2 ring-inset ring-primary",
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
                              className={cn(
                                "grid cursor-pointer place-items-center rounded-xl p-1 transition-colors hover:bg-accent",
                                avatar === choice && "ring-2 ring-inset ring-primary",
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
                        <button
                          type="button"
                          aria-label={gt("上传图片")}
                          onClick={() => fileInputRef.current?.click()}
                          className="grid size-8 cursor-pointer place-items-center rounded-xl border border-dashed border-border text-muted-foreground transition-colors hover:border-input hover:text-foreground"
                        >
                          <PlusIcon className="size-3.5" />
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
            <div className="space-y-2 border-t border-border/60 pt-4">
              <Label>
                <T>主题配色（将同步点缀头像与用户对话气泡）</T>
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
                        "grid size-6 cursor-pointer place-items-center rounded-full text-white transition-transform hover:scale-110",
                        selected && "ring-2 ring-inset ring-foreground",
                      )}
                    >
                      {selected ? <CheckIcon className="size-3" strokeWidth={3} /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* SOUL */}
            <div className="space-y-1.5 border-t border-border/60 pt-4">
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
            <div className="grid gap-3.5 border-t border-border/60 pt-4 sm:grid-cols-2">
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
                    triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                    onInstanceModelChange={(instanceId, model) => {
                      setPrimaryInstanceId(instanceId);
                      setPrimaryModel(model);
                    }}
                  />
                ) : (
                  <Input
                    value={primaryModel}
                    placeholder={gt("输入模型名（如 claude-sonnet）")}
                    onChange={(e) => setPrimaryModel(e.currentTarget.value)}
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
                  className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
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
          <div className="mt-4.5 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={() => void navigate({ to: "/" })}
              className="inline-flex h-9 cursor-pointer items-center justify-center rounded-full px-4 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <T>取消</T>
            </button>
            <button
              type="button"
              disabled={saving || !name.trim() || !primaryEnvironmentId}
              onClick={() => void handleCreate()}
              className="inline-flex h-9 cursor-pointer items-center justify-center rounded-full bg-foreground px-4.5 text-xs font-semibold text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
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
