import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  type BotRecord,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { useGT, T, Var } from "gt-react";
import { CheckIcon, PlusIcon, UploadIcon, XIcon } from "lucide-react";
import { type ChangeEvent, useEffect, useRef, useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";

import { cn } from "~/lib/utils";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { NO_PROVIDER_MODEL_SELECTION, providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotAvatar, BOT_MASCOT_IDS, isCustomBotAvatar } from "../bots/BotAvatar";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  BOT_AVATAR_ACCEPT,
  BotAvatarCropDialog,
  validateBotAvatarFile,
} from "./BotAvatarCropDialog";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "./settingsLayout";

function encodeModelRef(instanceId: ProviderInstanceId, model: string): string {
  return model ? `${instanceId}::${model}` : "";
}

function decodeModelRef(
  raw: string | undefined,
  entries: ReturnType<typeof providerInstanceEntriesFor>,
): { instanceId: ProviderInstanceId; model: string } {
  const firstEntry = entries[0];
  const fallbackInstanceId = firstEntry?.instanceId ?? NO_PROVIDER_MODEL_SELECTION.instanceId;
  const fallbackModel = firstEntry?.models[0]?.slug ?? "";

  if (!raw) {
    return { instanceId: fallbackInstanceId, model: fallbackModel };
  }
  const sepIndex = raw.indexOf("::");
  if (sepIndex > 0) {
    const instanceId = raw.slice(0, sepIndex) as ProviderInstanceId;
    const model = raw.slice(sepIndex + 2);
    if (entries.some((entry) => entry.instanceId === instanceId)) {
      return { instanceId, model };
    }
  }
  for (const entry of entries) {
    const exact = entry.models.find((m) => m.slug === raw || m.name === raw);
    if (exact) {
      return { instanceId: entry.instanceId, model: exact.slug };
    }
  }
  for (const entry of entries) {
    const partial = entry.models.find(
      (m) => m.slug.includes(raw) || m.name.toLowerCase().includes(raw.toLowerCase()),
    );
    if (partial) {
      return { instanceId: entry.instanceId, model: partial.slug };
    }
  }
  return { instanceId: fallbackInstanceId, model: fallbackModel || raw };
}

export function formatBotModelDisplay(raw: string): string {
  const sepIndex = raw.indexOf("::");
  if (sepIndex > 0) {
    return raw.slice(sepIndex + 2);
  }
  return raw;
}

function AvatarChoiceButton({
  name,
  choice,
  avatarColor,
  label,
  selected,
  onSelect,
}: {
  readonly name: string;
  readonly choice: string;
  readonly avatarColor?: string | undefined;
  readonly label: string;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "relative size-8 shrink-0 cursor-pointer rounded-lg transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        selected
          ? "ring-2 ring-primary ring-offset-2 ring-offset-background"
          : "hover:ring-2 hover:ring-primary/40 hover:ring-offset-2 hover:ring-offset-background",
      )}
    >
      <BotAvatar name={name} avatar={choice} avatarColor={avatarColor} />
      {selected ? (
        <span
          aria-hidden
          className="pointer-events-none absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-primary text-primary-foreground ring-2 ring-background"
        >
          <CheckIcon strokeWidth={3} className="size-2.5" />
        </span>
      ) : null}
    </button>
  );
}

export function BotEditorDialog({
  environmentId,
  initial,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly initial?: BotRecord;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot);
  const unifiedSettings = useEnvironmentSettings(environmentId);
  const effectiveServerSettings = settings ?? DEFAULT_SERVER_SETTINGS;
  const entries = providerInstanceEntriesFor(providers, effectiveServerSettings, null);

  const initialPrimary = decodeModelRef(initial?.primaryModel, entries);
  const initialFallback = decodeModelRef(initial?.fallbackModel, entries);

  const initialCustomAvatar = isCustomBotAvatar(initial?.avatar) ? initial.avatar : null;

  const [name, setName] = useState(initial?.name ?? "");
  const [avatar, setAvatar] = useState(initial?.avatar ?? "initials");
  const [customAvatar, setCustomAvatar] = useState<string | null>(initialCustomAvatar);
  const [pendingCropSrc, setPendingCropSrc] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [soul, setSoul] = useState(initial?.soul ?? "");
  const [primaryInstanceId, setPrimaryInstanceId] = useState<ProviderInstanceId>(
    initialPrimary.instanceId,
  );
  const [primaryModel, setPrimaryModel] = useState(initialPrimary.model);
  const [enableFallback, setEnableFallback] = useState(Boolean(initial?.fallbackModel));
  const [fallbackInstanceId, setFallbackInstanceId] = useState<ProviderInstanceId>(
    initialFallback.instanceId,
  );
  const [fallbackModel, setFallbackModel] = useState(initialFallback.model);

  const [useFeishu, setUseFeishu] = useState(
    initial ? initial.imChannels.includes("feishu") : true,
  );
  const [useWecom, setUseWecom] = useState(initial ? initial.imChannels.includes("wecom") : false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- revokes browser object URL held until dialog closes or unmounts
  useEffect(() => {
    if (!pendingCropSrc) return;
    return () => {
      URL.revokeObjectURL(pendingCropSrc);
    };
  }, [pendingCropSrc]);

  const openAvatarPicker = () => {
    setAvatarError("");
    fileInputRef.current?.click();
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

  const handleRemoveCustomAvatar = () => {
    if (customAvatar && avatar === customAvatar) {
      setAvatar("initials");
    }
    setCustomAvatar(null);
    setAvatarError("");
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

  const handleSave = async () => {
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
    const imChannels: Array<"feishu" | "wecom"> = [
      ...(useFeishu ? (["feishu"] as const) : []),
      ...(useWecom ? (["wecom"] as const) : []),
    ];

    const result = await upsertBot({
      environmentId,
      input: {
        ...(initial ? { id: initial.id } : {}),
        name: trimmedName,
        avatar,
        soul: soul.trim() || gt("协助团队处理日常研发、数据分析与知识答疑工作。"),
        primaryModel: encodeModelRef(primaryInstanceId, primaryModel),
        ...(enableFallback && fallbackModel.trim()
          ? { fallbackModel: encodeModelRef(fallbackInstanceId, fallbackModel) }
          : {}),
        imChannels,
      },
    });
    setSaving(false);
    if (result._tag === "Success") {
      onClose();
    } else {
      setError(gt("保存失败，请检查本地环境连接后重试。"));
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving && pendingCropSrc === null) onClose();
      }}
    >
      <DialogPopup className="max-h-[calc(100dvh-4rem)] max-w-2xl overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{initial ? gt("编辑数字员工 Bot") : gt("新建数字员工 Bot")}</DialogTitle>
          <DialogDescription>
            <T>设置 Bot 的角色、主备模型和消息渠道。</T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="bot-editor-name">
                <T>Bot 名称</T>
              </Label>
              <Input
                id="bot-editor-name"
                placeholder={gt("例如：数据开发工程师 / BI 运维专员 / AI 培训老师")}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">
                <T>Bot avatar</T>
              </legend>
              <input
                ref={fileInputRef}
                type="file"
                accept={BOT_AVATAR_ACCEPT}
                aria-label={gt("选择头像图片")}
                className="hidden"
                onChange={handleAvatarFileChange}
              />
              <div className="flex flex-wrap gap-2 py-1">
                <AvatarChoiceButton
                  name={name}
                  choice="initials"
                  avatarColor={initial?.avatarColor}
                  label={gt("Name initial")}
                  selected={avatar === "initials"}
                  onSelect={() => setAvatar("initials")}
                />
                {customAvatar ? (
                  <div className="group/custom relative size-8 shrink-0">
                    <AvatarChoiceButton
                      name={name}
                      choice={customAvatar}
                      avatarColor={initial?.avatarColor}
                      label={gt("自定义头像")}
                      selected={avatar === customAvatar}
                      onSelect={() => setAvatar(customAvatar)}
                    />
                    <div className="pointer-events-none absolute -top-1.5 -right-1.5 z-10 flex items-center gap-0.5 opacity-0 transition-opacity group-hover/custom:pointer-events-auto group-hover/custom:opacity-100 group-focus-within/custom:pointer-events-auto group-focus-within/custom:opacity-100">
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <button
                              type="button"
                              aria-label={gt("重新上传头像")}
                              onClick={openAvatarPicker}
                              className="grid size-4 cursor-pointer place-items-center rounded-full border border-border bg-popover text-foreground shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                            />
                          }
                        >
                          <UploadIcon className="size-2.5" />
                        </TooltipTrigger>
                        <TooltipPopup>
                          <T>重新上传</T>
                        </TooltipPopup>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <button
                              type="button"
                              aria-label={gt("删除自定义头像")}
                              onClick={handleRemoveCustomAvatar}
                              className="grid size-4 cursor-pointer place-items-center rounded-full border border-border bg-popover text-muted-foreground shadow-xs transition-colors hover:border-destructive hover:bg-destructive hover:text-destructive-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                            />
                          }
                        >
                          <XIcon className="size-2.5" />
                        </TooltipTrigger>
                        <TooltipPopup>
                          <T>删除</T>
                        </TooltipPopup>
                      </Tooltip>
                    </div>
                  </div>
                ) : null}
                {BOT_MASCOT_IDS.map((id) => {
                  const choice = `mascot:${id}`;
                  return (
                    <AvatarChoiceButton
                      key={choice}
                      name={name}
                      choice={choice}
                      avatarColor={initial?.avatarColor}
                      label={gt("Mascot {id}", { id })}
                      selected={choice === avatar}
                      onSelect={() => setAvatar(choice)}
                    />
                  );
                })}
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={gt("上传自定义头像")}
                        onClick={openAvatarPicker}
                        className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-dashed border-border text-muted-foreground transition-colors hover:border-primary/60 hover:bg-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      />
                    }
                  >
                    <PlusIcon className="size-4" />
                  </TooltipTrigger>
                  <TooltipPopup>
                    <T>上传自定义头像</T>
                  </TooltipPopup>
                </Tooltip>
              </div>
              {avatarError ? (
                <p role="alert" className="text-xs text-destructive">
                  {avatarError}
                </p>
              ) : null}
            </fieldset>

            <div className="space-y-2">
              <Label>
                <T>主模型与撞限额兜底模型</T>
              </Label>
              <div className="rounded-lg border border-border/70 bg-muted/20 p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">
                    <T>主执行模型</T>
                  </span>
                  {entries.length > 0 ? (
                    <ProviderModelPicker
                      environmentId={environmentId}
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
                      onChange={(e) => setPrimaryModel(e.target.value)}
                    />
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2.5">
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={enableFallback}
                      onCheckedChange={setEnableFallback}
                      aria-label={gt("启用撞限额备用模型")}
                    />
                    <span className="text-xs text-muted-foreground">
                      <T>启用撞限额备用模型</T>
                    </span>
                  </div>
                  {enableFallback ? (
                    entries.length > 0 ? (
                      <ProviderModelPicker
                        environmentId={environmentId}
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
                        onChange={(e) => setFallbackModel(e.target.value)}
                      />
                    )
                  ) : null}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label>
                <T>接入 IM 通道</T>
              </Label>
              <div className="flex flex-wrap gap-4 rounded-lg border border-border/70 bg-muted/20 px-3 py-2.5">
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <Switch
                    checked={useFeishu}
                    onCheckedChange={setUseFeishu}
                    aria-label={gt("启用飞书机器人接收")}
                  />
                  <span>
                    <T>飞书（Feishu 长连接）</T>
                  </span>
                </label>
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <Switch
                    checked={useWecom}
                    onCheckedChange={setUseWecom}
                    aria-label={gt("启用企业微信通道")}
                  />
                  <span>
                    <T>企业微信（WeCom）</T>
                  </span>
                </label>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="bot-editor-soul">
                <T>岗位职责与人设（SOUL.md）</T>
              </Label>
              <Textarea
                id="bot-editor-soul"
                rows={4}
                placeholder={gt("描述这个 Bot 的职责范围、回答风格、常用口径")}
                value={soul}
                onChange={(e) => setSoul(e.target.value)}
              />
              <p className="text-2xs text-muted-foreground">
                <T>
                  保存时自动在工作区生成 <Var>SOUL.md</Var>、<Var>MEMORY.md</Var> 与{" "}
                  <Var>knowledge/</Var> 目录。
                </T>
              </p>
            </div>

            {error ? (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </div>
        </DialogPanel>

        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            <T>取消</T>
          </Button>
          <Button disabled={saving || !name.trim()} onClick={() => void handleSave()}>
            {saving ? <T>保存中…</T> : initial ? <T>保存修改</T> : <T>创建 Bot</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>

      <BotAvatarCropDialog
        imageSrc={pendingCropSrc}
        onCancel={() => setPendingCropSrc(null)}
        onConfirm={(croppedDataUrl) => {
          setCustomAvatar(croppedDataUrl);
          setAvatar(croppedDataUrl);
          setPendingCropSrc(null);
        }}
      />
    </Dialog>
  );
}
