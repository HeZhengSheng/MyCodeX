import {
  DEFAULT_SERVER_SETTINGS,
  type BotPermissionMode,
  type BotRecord,
  type EnvironmentId,
  type McpServerName,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { useGT, T, Var } from "gt-react";
import { PlusIcon, ShieldAlertIcon, ShieldCheckIcon, UserCheckIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";

import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { NO_PROVIDER_MODEL_SELECTION, providerInstanceEntriesFor } from "../../providerInstances";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { Badge } from "../ui/badge";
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
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "./settingsLayout";

export interface BotEditorSubmitValue {
  readonly id?: BotRecord["id"];
  readonly name: string;
  readonly soul: string;
  readonly primaryModel: string;
  readonly fallbackModel?: string;
  readonly permissionMode: BotPermissionMode;
  readonly mcpPolicies: ReadonlyArray<{
    readonly serverName: string;
    readonly readOnlyOnly: boolean;
    readonly requireApprovalTools: ReadonlyArray<string>;
  }>;
  readonly imChannels: ReadonlyArray<"feishu" | "wecom">;
}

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

export function BotEditorDialog({
  environmentId,
  initial,
  providers,
  settings,
  onClose,
  onSave,
}: {
  readonly environmentId: EnvironmentId;
  readonly initial?: BotRecord;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: ServerSettings | null;
  readonly onClose: () => void;
  readonly onSave: (value: BotEditorSubmitValue) => Promise<boolean>;
}) {
  const gt = useGT();
  const unifiedSettings = useEnvironmentSettings(environmentId);
  const effectiveServerSettings = settings ?? DEFAULT_SERVER_SETTINGS;
  const entries = providerInstanceEntriesFor(providers, effectiveServerSettings, null);

  const initialPrimary = decodeModelRef(initial?.primaryModel, entries);
  const initialFallback = decodeModelRef(initial?.fallbackModel, entries);

  const [name, setName] = useState(initial?.name ?? "");
  const [soul, setSoul] = useState(initial?.soul ?? "");
  const [permissionMode, setPermissionMode] = useState<BotPermissionMode>(
    initial?.permissionMode ?? "read_only",
  );
  const [primaryInstanceId, setPrimaryInstanceId] = useState<ProviderInstanceId>(
    initialPrimary.instanceId,
  );
  const [primaryModel, setPrimaryModel] = useState(initialPrimary.model);
  const [enableFallback, setEnableFallback] = useState(Boolean(initial?.fallbackModel));
  const [fallbackInstanceId, setFallbackInstanceId] = useState<ProviderInstanceId>(
    initialFallback.instanceId,
  );
  const [fallbackModel, setFallbackModel] = useState(initialFallback.model);

  const configuredMcpNames = Object.keys(settings?.mcpServers ?? {}) as McpServerName[];
  const existingMcpMap = new Map(
    (initial?.mcpPolicies ?? []).map((policy) => [policy.serverName, policy]),
  );
  const allCandidateMcps = Array.from(
    new Set([...configuredMcpNames, ...Array.from(existingMcpMap.keys())]),
  ).sort();

  const [mcpMap, setMcpMap] = useState<Record<string, { enabled: boolean; readOnlyOnly: boolean }>>(
    () => {
      const seed: Record<string, { enabled: boolean; readOnlyOnly: boolean }> = {};
      for (const serverName of allCandidateMcps) {
        const existing = existingMcpMap.get(serverName);
        seed[serverName] = existing
          ? { enabled: true, readOnlyOnly: existing.readOnlyOnly }
          : { enabled: false, readOnlyOnly: true };
      }
      return seed;
    },
  );
  const [customMcpInput, setCustomMcpInput] = useState("");
  const [useFeishu, setUseFeishu] = useState(
    initial ? initial.imChannels.includes("feishu") : true,
  );
  const [useWecom, setUseWecom] = useState(initial ? initial.imChannels.includes("wecom") : false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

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

  const addCustomMcp = () => {
    const trimmed = customMcpInput.trim();
    if (!trimmed) return;
    setMcpMap((prev) => ({
      ...prev,
      [trimmed]: prev[trimmed] ?? { enabled: true, readOnlyOnly: permissionMode === "read_only" },
    }));
    setCustomMcpInput("");
  };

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
    const mcpPolicies = Object.entries(mcpMap)
      .filter(([, cfg]) => cfg.enabled)
      .map(([serverName, cfg]) => ({
        serverName,
        readOnlyOnly: cfg.readOnlyOnly,
        requireApprovalTools: [] as string[],
      }));
    const imChannels: Array<"feishu" | "wecom"> = [
      ...(useFeishu ? (["feishu"] as const) : []),
      ...(useWecom ? (["wecom"] as const) : []),
    ];

    const saved = await onSave({
      ...(initial ? { id: initial.id } : {}),
      name: trimmedName,
      soul: soul.trim() || gt("协助团队处理日常研发、数据分析与知识答疑工作。"),
      primaryModel: encodeModelRef(primaryInstanceId, primaryModel),
      ...(enableFallback && fallbackModel.trim()
        ? { fallbackModel: encodeModelRef(fallbackInstanceId, fallbackModel) }
        : {}),
      permissionMode,
      mcpPolicies,
      imChannels,
    });
    setSaving(false);
    if (saved) {
      onClose();
    } else {
      setError(gt("保存失败，请检查本地环境连接后重试。"));
    }
  };

  const permissionModes = [
    {
      value: "read_only" as const,
      icon: ShieldCheckIcon,
      title: gt("同事只读 + 写必审批"),
      hint: gt("数据岗推荐：查数可直接回答，写操作自动弹窗等你审批。"),
    },
    {
      value: "open" as const,
      icon: UserCheckIcon,
      title: gt("开放协作"),
      hint: gt("培训 / 答疑岗推荐：群内所有同事均可自由提问。"),
    },
    {
      value: "owner_only" as const,
      icon: ShieldAlertIcon,
      title: gt("仅主人可用"),
      hint: gt("最高安全隔离：仅你本人可触发执行任务。"),
    },
  ];

  const mcpNames = Object.keys(mcpMap).sort();

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-h-[calc(100dvh-4rem)] max-w-2xl overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{initial ? gt("编辑数字员工 Bot") : gt("新建数字员工 Bot")}</DialogTitle>
          <DialogDescription>
            <T>为 Bot 分配独立本地工作区（不绑定 Git）、主备模型与最小权限 MCP 工具白名单。</T>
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
                <T>群成员权限档位</T>
              </Label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {permissionModes.map((mode) => {
                  const Icon = mode.icon;
                  const active = permissionMode === mode.value;
                  return (
                    <button
                      key={mode.value}
                      type="button"
                      onClick={() => setPermissionMode(mode.value)}
                      className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors ${
                        active
                          ? "border-primary bg-primary/8 text-foreground"
                          : "border-border/70 bg-card/50 text-muted-foreground hover:border-border hover:text-foreground"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <Icon className="size-3.5 text-primary" />
                        <span>{mode.title}</span>
                      </div>
                      <p className="text-2xs leading-relaxed text-muted-foreground">{mode.hint}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>
                  <T>MCP 工具白名单（BotToolRelay 隔离控制）</T>
                </Label>
                <span className="text-2xs text-muted-foreground">
                  <T>纯知识库岗可全部关闭</T>
                </span>
              </div>
              <div className="divide-y divide-border/60 rounded-lg border border-border/70 bg-card/40">
                {mcpNames.length === 0 ? (
                  <div className="px-3 py-3 text-xs text-muted-foreground">
                    <T>当前未在“工具（MCP）”中检测到已配置服务，可在下方添加或留空。</T>
                  </div>
                ) : (
                  mcpNames.map((serverName) => {
                    const state = mcpMap[serverName] ?? { enabled: false, readOnlyOnly: true };
                    return (
                      <div
                        key={serverName}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Switch
                            checked={state.enabled}
                            onCheckedChange={(checked) =>
                              setMcpMap((prev) => ({
                                ...prev,
                                [serverName]: { ...state, enabled: checked },
                              }))
                            }
                            aria-label={gt("挂载 {name}", { name: serverName })}
                          />
                          <span className="truncate font-mono text-xs font-medium">
                            {serverName}
                          </span>
                        </div>
                        {state.enabled ? (
                          <Button
                            size="xs"
                            variant={state.readOnlyOnly ? "secondary" : "outline"}
                            onClick={() =>
                              setMcpMap((prev) => ({
                                ...prev,
                                [serverName]: { ...state, readOnlyOnly: !state.readOnlyOnly },
                              }))
                            }
                          >
                            {state.readOnlyOnly ? (
                              <T>仅限只读工具</T>
                            ) : (
                              <T>允许写操作（受控审批）</T>
                            )}
                          </Button>
                        ) : (
                          <Badge variant="outline" size="sm">
                            <T>未授权</T>
                          </Badge>
                        )}
                      </div>
                    );
                  })
                )}
                <div className="flex items-center gap-2 px-3 py-2 bg-muted/20">
                  <Input
                    size="sm"
                    placeholder={gt("手动添加额外 MCP 服务名（如 fdl_query）")}
                    value={customMcpInput}
                    onChange={(e) => setCustomMcpInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addCustomMcp();
                      }
                    }}
                  />
                  <Button size="xs" variant="outline" onClick={addCustomMcp}>
                    <PlusIcon className="size-3.5" />
                    <T>添加</T>
                  </Button>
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
                placeholder={gt(
                  "描述这个 Bot 的职责范围、回答风格、常用口径（系统会自动附加 ## Never 安全护栏）",
                )}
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
    </Dialog>
  );
}
