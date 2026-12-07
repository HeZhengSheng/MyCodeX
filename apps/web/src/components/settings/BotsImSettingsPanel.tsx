import { useAtomValue } from "@effect/atom-react";
import type {
  BotRecord,
  EnvironmentId,
  FeishuChannelView,
  WeComChannelView,
  WeComMode,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, Var } from "gt-react";
import {
  BotIcon,
  ExternalLinkIcon,
  MessageSquareIcon,
  PencilIcon,
  PlusIcon,
  Settings2Icon,
  Trash2Icon,
  WifiIcon,
} from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useEnvironmentProviders } from "../../state/environments";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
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
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import {
  BotEditorDialog,
  formatBotModelDisplay,
  type BotEditorSubmitValue,
} from "./BotEditorDialog";
import { SecretInput } from "./SecretInput";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";

const botsListAtom = environmentAtomList("web-bots-list", (environmentId) =>
  serverEnvironment.botsLive({ environmentId, input: {} }),
);

function statusBadgeVariant(status: string | undefined) {
  if (status === "connected") return "success" as const;
  if (status === "error") return "error" as const;
  if (status === "connecting") return "warning" as const;
  return "secondary" as const;
}

function FeishuConfigDialog({
  environmentId,
  initial,
  onClose,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly initial: FeishuChannelView | undefined;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const upsertFeishu = useAtomCommand(serverEnvironment.upsertFeishuChannel);
  const testConnection = useAtomCommand(serverEnvironment.testImChannel);

  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [appId, setAppId] = useState(initial?.appId ?? "");
  const [appSecret, setAppSecret] = useState("");
  const [baseUrl, setBaseUrl] = useState(initial?.openApiBaseUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(initial?.lastError ?? null);
  const [isError, setIsError] = useState(initial?.status === "error");

  const handleSaveAndTest = async () => {
    setBusy(true);
    setIsError(false);
    setStatusMsg(gt("正在保存并校验飞书凭证..."));
    const saveRes = await upsertFeishu({
      environmentId,
      input: {
        enabled,
        appId: appId.trim(),
        ...(appSecret ? { appSecret } : {}),
        ...(baseUrl.trim() ? { openApiBaseUrl: baseUrl.trim() } : {}),
      },
    });
    if (saveRes._tag !== "Success") {
      setBusy(false);
      setIsError(true);
      setStatusMsg(formatEnvironmentQueryError(saveRes.cause));
      return;
    }
    const testRes = await testConnection({ environmentId, input: { channel: "feishu" } });
    setBusy(false);
    if (testRes._tag === "Success") {
      setIsError(!testRes.value.ok);
      setStatusMsg(testRes.value.message);
      onSaved();
    } else {
      setIsError(true);
      setStatusMsg(formatEnvironmentQueryError(testRes.cause));
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup className="max-h-[calc(100dvh-4rem)] max-w-xl overflow-hidden">
        <DialogHeader>
          <DialogTitle>
            <T>配置飞书（Feishu）长连接通道</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              基于官方 WebSocket 长连接收发群消息与交互审批卡片，企业内网无需配置公网域名或 IP。
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            <div className="rounded-lg border border-border/70 bg-muted/30 p-3 text-xs text-muted-foreground space-y-1">
              <div className="font-medium text-foreground">
                <T>3 步接入指引：</T>
              </div>
              <div>
                <T>1. 登录飞书开放平台 → 创建“企业自建应用” → 在应用能力中启用“机器人”。</T>
              </div>
              <div>
                <T>2. 在“凭证与基础信息”复制 App ID 与 App Secret 填入下方。</T>
              </div>
              <div>
                <T>
                  3. 在“事件与回调”选择 <strong>使用长连接接收事件</strong>，添加{" "}
                  <Var>im.message.receive_v1</Var> 权限及卡片回调后发布版本。
                </T>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border/70 px-3 py-2">
              <span className="text-sm font-medium">
                <T>启用飞书后台长连接</T>
              </span>
              <Switch
                checked={enabled}
                onCheckedChange={setEnabled}
                aria-label={gt("启用飞书后台长连接")}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="feishu-app-id">
                <T>App ID</T>
              </Label>
              <Input
                id="feishu-app-id"
                placeholder={gt("例如：cli_a7xxxxxxxxxx")}
                value={appId}
                onChange={(e) => setAppId(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="feishu-app-secret">
                <T>App Secret</T>
              </Label>
              <SecretInput
                id="feishu-app-secret"
                configured={Boolean(initial?.hasAppSecret)}
                placeholder={gt("填入飞书 App Secret")}
                value={appSecret}
                onChange={(e) => setAppSecret(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="feishu-openapi-base">
                <T>私有化 OpenAPI 地址（可选）</T>
              </Label>
              <Input
                id="feishu-openapi-base"
                placeholder={gt("公网飞书留空即可，默认 https://open.feishu.cn")}
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </div>

            {statusMsg ? (
              <div
                role="status"
                className={`rounded-md border px-3 py-2 text-xs ${
                  isError
                    ? "border-destructive/40 bg-destructive/10 text-destructive"
                    : "border-border bg-muted/40 text-foreground"
                }`}
              >
                {statusMsg}
              </div>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            <T>关闭</T>
          </Button>
          <Button disabled={busy} onClick={() => void handleSaveAndTest()}>
            <WifiIcon className="size-3.5" />
            {busy ? <T>正在校验并连接…</T> : <T>保存并测试长连接</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function WeComConfigDialog({
  environmentId,
  initial,
  onClose,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly initial: WeComChannelView | undefined;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const upsertWecom = useAtomCommand(serverEnvironment.upsertWecomChannel);
  const testConnection = useAtomCommand(serverEnvironment.testImChannel);

  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [mode, setMode] = useState<WeComMode>(initial?.mode ?? "webhook");
  const [webhookUrl, setWebhookUrl] = useState(initial?.webhookUrl ?? "");
  const [corpId, setCorpId] = useState(initial?.corpId ?? "");
  const [agentId, setAgentId] = useState(initial?.agentId ?? "");
  const [secret, setSecret] = useState("");
  const [gatewayUrl, setGatewayUrl] = useState(initial?.gatewayUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(initial?.lastError ?? null);
  const [isError, setIsError] = useState(initial?.status === "error");

  const handleSaveAndTest = async () => {
    setBusy(true);
    setIsError(false);
    setStatusMsg(gt("正在保存并验证企业微信配置..."));
    const saveRes = await upsertWecom({
      environmentId,
      input: {
        enabled,
        mode,
        ...(webhookUrl.trim() ? { webhookUrl: webhookUrl.trim() } : {}),
        ...(corpId.trim() ? { corpId: corpId.trim() } : {}),
        ...(agentId.trim() ? { agentId: agentId.trim() } : {}),
        ...(secret ? { secret } : {}),
        ...(gatewayUrl.trim() ? { gatewayUrl: gatewayUrl.trim() } : {}),
      },
    });
    if (saveRes._tag !== "Success") {
      setBusy(false);
      setIsError(true);
      setStatusMsg(formatEnvironmentQueryError(saveRes.cause));
      return;
    }
    const testRes = await testConnection({ environmentId, input: { channel: "wecom" } });
    setBusy(false);
    if (testRes._tag === "Success") {
      setIsError(!testRes.value.ok);
      setStatusMsg(testRes.value.message);
      onSaved();
    } else {
      setIsError(true);
      setStatusMsg(formatEnvironmentQueryError(testRes.cause));
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup className="max-h-[calc(100dvh-4rem)] max-w-xl overflow-hidden">
        <DialogHeader>
          <DialogTitle>
            <T>配置企业微信（WeCom）接入通道</T>
          </DialogTitle>
          <DialogDescription>
            <T>根据内网环境选择群机器人单向推送、MX Connect 中继或自托管内网网关。</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-lg border border-border/70 px-3 py-2">
              <span className="text-sm font-medium">
                <T>启用企业微信通道</T>
              </span>
              <Switch
                checked={enabled}
                onCheckedChange={setEnabled}
                aria-label={gt("启用企业微信通道")}
              />
            </div>

            <div className="space-y-2">
              <Label>
                <T>接入模式</T>
              </Label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {(
                  [
                    ["webhook", gt("模式 A：群 Webhook"), gt("单向日报与巡检通知")],
                    ["mx_connect", gt("模式 B：MX Connect"), gt("公网中继双向对话")],
                    ["intranet_gateway", gt("模式 C：内网网关"), gt("纯内网 WebSocket")],
                  ] as const
                ).map(([itemMode, title, hint]) => (
                  <button
                    key={itemMode}
                    type="button"
                    onClick={() => setMode(itemMode)}
                    className={`rounded-lg border p-2.5 text-left transition-colors ${
                      mode === itemMode
                        ? "border-primary bg-primary/8 text-foreground"
                        : "border-border/70 bg-card/40 text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <div className="text-xs font-semibold text-foreground">{title}</div>
                    <div className="mt-0.5 text-2xs text-muted-foreground">{hint}</div>
                  </button>
                ))}
              </div>
            </div>

            {mode === "webhook" ? (
              <div className="space-y-2">
                <Label htmlFor="wecom-webhook-url">
                  <T>群机器人 Webhook URL</T>
                </Label>
                <Input
                  id="wecom-webhook-url"
                  placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..."
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                />
                <p className="text-2xs text-muted-foreground">
                  <T>点击下方校验时，将向该群发送一条实时测试消息以验证通道可用。</T>
                </p>
              </div>
            ) : mode === "mx_connect" ? (
              <div className="space-y-3">
                <div className="rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                  <T>
                    企微后台回调地址：
                    <Var>
                      {initial?.mxConnectCallbackUrl ?? "https://relay.mxcode.dev/im/wecom/default"}
                    </Var>
                  </T>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="wecom-corp-id">CorpID</Label>
                    <Input
                      id="wecom-corp-id"
                      placeholder="ww..."
                      value={corpId}
                      onChange={(e) => setCorpId(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="wecom-agent-id">AgentID</Label>
                    <Input
                      id="wecom-agent-id"
                      placeholder="1000002"
                      value={agentId}
                      onChange={(e) => setAgentId(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="wecom-secret">
                    <T>应用 Secret</T>
                  </Label>
                  <SecretInput
                    id="wecom-secret"
                    configured={Boolean(initial?.hasSecret)}
                    placeholder={gt("填入企微自建应用 Secret")}
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="wecom-gateway-url">
                  <T>内网自托管网关地址</T>
                </Label>
                <Input
                  id="wecom-gateway-url"
                  placeholder="wss://im-gw.internal.corp/ws"
                  value={gatewayUrl}
                  onChange={(e) => setGatewayUrl(e.target.value)}
                />
              </div>
            )}

            {statusMsg ? (
              <div
                role="status"
                className={`rounded-md border px-3 py-2 text-xs ${
                  isError
                    ? "border-destructive/40 bg-destructive/10 text-destructive"
                    : "border-border bg-muted/40 text-foreground"
                }`}
              >
                {statusMsg}
              </div>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            <T>关闭</T>
          </Button>
          <Button disabled={busy} onClick={() => void handleSaveAndTest()}>
            <WifiIcon className="size-3.5" />
            {busy ? <T>正在校验…</T> : <T>保存并发送测试</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function BotsAndImSettingsContent({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const channelsQuery = useEnvironmentQuery(
    serverEnvironment.imChannels({ environmentId, input: {} }),
  );
  const queries = useAtomValue(botsListAtom(environmentIdsKey([environmentId])));
  const providersByEnvironment = useEnvironmentProviders();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));

  const upsertBot = useAtomCommand(serverEnvironment.upsertBot);
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot);

  const [feishuDialogOpen, setFeishuDialogOpen] = useState(false);
  const [wecomDialogOpen, setWecomDialogOpen] = useState(false);
  const [botDialog, setBotDialog] = useState<{ editing?: BotRecord } | null>(null);

  const feishu = channelsQuery.data?.feishu;
  const wecom = channelsQuery.data?.wecom;
  const providers = providersByEnvironment.get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const firstQuery = queries[0];
  const bots: ReadonlyArray<BotRecord> = firstQuery
    ? AsyncResult.getOrElse(firstQuery, () => ({ bots: [] as ReadonlyArray<BotRecord> })).bots
    : [];

  const handleSaveBot = async (value: BotEditorSubmitValue): Promise<boolean> => {
    const res = await upsertBot({
      environmentId,
      input: value,
    });
    return res._tag === "Success";
  };

  const handleDeleteBot = async (bot: BotRecord) => {
    const confirmed = await requestConfirmDialog(
      gt("确定要删除 Bot「{name}」吗？其独立工作区与记忆文件也将一并移除。", {
        name: bot.name,
      }),
      { variant: "destructive" },
    );
    if (confirmed === false) return;
    await deleteBot({
      environmentId,
      input: { id: bot.id },
    });
  };

  return (
    <>
      <SettingsSection
        id={searchableSetting("bots-feishu").id}
        title={gt("IM 通道接入（飞书 / 企业微信）")}
        icon={<MessageSquareIcon className="size-4 text-muted-foreground" />}
      >
        <SettingsRow
          title={
            <span className="flex flex-wrap items-center gap-2">
              <span>
                <T>飞书（Feishu）长连接</T>
              </span>
              <Badge variant={statusBadgeVariant(feishu?.status)} size="sm">
                {feishu?.status === "connected" ? (
                  <T>已连接</T>
                ) : feishu?.status === "error" ? (
                  <T>校验失败</T>
                ) : feishu?.status === "connecting" ? (
                  <T>连接中</T>
                ) : (
                  <T>未配置</T>
                )}
              </Badge>
            </span>
          }
          description={
            feishu?.appId
              ? gt("App ID：{appId} · 内网免公网 WebSocket 双向收发", { appId: feishu.appId })
              : gt("免公网 IP/域名直连飞书群，支持 @Bot 问答与 Needs You 审批卡片。")
          }
          status={feishu?.lastError}
          control={
            <Button size="sm" variant="outline" onClick={() => setFeishuDialogOpen(true)}>
              <Settings2Icon className="size-3.5" />
              <T>配置飞书</T>
            </Button>
          }
        />

        <SettingsRow
          id={searchableSetting("bots-wecom").id}
          title={
            <span className="flex flex-wrap items-center gap-2">
              <span>
                <T>企业微信（WeCom）</T>
              </span>
              <Badge variant={statusBadgeVariant(wecom?.status)} size="sm">
                {wecom?.status === "connected" ? (
                  <T>已就绪</T>
                ) : wecom?.status === "error" ? (
                  <T>校验失败</T>
                ) : (
                  <T>未配置</T>
                )}
              </Badge>
              {wecom ? (
                <Badge variant="outline" size="sm">
                  {wecom.mode === "webhook"
                    ? gt("Webhook")
                    : wecom.mode === "mx_connect"
                      ? gt("MX Connect")
                      : gt("内网网关")}
                </Badge>
              ) : null}
            </span>
          }
          description={gt("支持群机器人单向推送、公网 MX Connect 中继与纯内网网关 3 种选路模式。")}
          status={wecom?.lastError}
          control={
            <Button size="sm" variant="outline" onClick={() => setWecomDialogOpen(true)}>
              <Settings2Icon className="size-3.5" />
              <T>配置企微</T>
            </Button>
          }
        />
      </SettingsSection>

      <SettingsSection
        id={searchableSetting("bots-list").id}
        title={gt("数字员工 Bot 管理（纯本地工作区）")}
        icon={<BotIcon className="size-4 text-muted-foreground" />}
        headerAction={
          <Button size="xs" onClick={() => setBotDialog({})}>
            <PlusIcon className="size-3.5" />
            <T>新建 Bot</T>
          </Button>
        }
      >
        {bots.length === 0 ? (
          <div className="p-6">
            <Empty size="compact">
              <EmptyMedia variant="icon">
                <BotIcon />
              </EmptyMedia>
              <EmptyHeader>
                <EmptyTitle>
                  <T>还没有数字员工 Bot</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>
                    为数据开发、BI 运维或 AI 培训老师创建独立工作区，默认开启只读护栏，不绑定 Git。
                  </T>
                </EmptyDescription>
              </EmptyHeader>
              <Button size="sm" onClick={() => setBotDialog({})}>
                <PlusIcon className="size-3.5" />
                <T>新建第一个 Bot</T>
              </Button>
            </Empty>
          </div>
        ) : (
          bots.map((bot) => {
            const pendingCount = bot.approvals.filter((a) => a.status === "pending").length;
            const modelText = bot.fallbackModel
              ? `${formatBotModelDisplay(bot.primaryModel)} → ${formatBotModelDisplay(bot.fallbackModel)}`
              : formatBotModelDisplay(bot.primaryModel);
            return (
              <SettingsRow
                key={bot.id}
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <span>{bot.name}</span>
                    <Badge variant={bot.paused ? "secondary" : "success"} size="sm">
                      {bot.paused ? <T>已暂停</T> : <T>运行中</T>}
                    </Badge>
                    <Badge variant="outline" size="sm">
                      {bot.permissionMode === "open" ? (
                        <T>开放协作</T>
                      ) : bot.permissionMode === "owner_only" ? (
                        <T>仅主人可用</T>
                      ) : (
                        <T>同事只读 + 写必审批</T>
                      )}
                    </Badge>
                    {pendingCount > 0 ? (
                      <Badge variant="warning" size="sm">
                        <T>
                          <Var>{pendingCount}</Var> 待审批
                        </T>
                      </Badge>
                    ) : null}
                  </span>
                }
                description={gt("模型：{model} · 已挂载 {mcpCount} 个 MCP 工具 · 工作区：{dir}", {
                  model: modelText,
                  mcpCount: bot.mcpPolicies.length,
                  dir: bot.workspaceDir,
                })}
                control={
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Switch
                      checked={!bot.paused}
                      onCheckedChange={(checked) =>
                        void setPaused({
                          environmentId,
                          input: { id: bot.id, paused: !checked },
                        })
                      }
                      aria-label={gt("切换 {name} 运行状态", { name: bot.name })}
                    />
                    <Link to="/bots/$botId" params={{ botId: bot.id }}>
                      <Button size="xs" variant="secondary">
                        <ExternalLinkIcon className="size-3" />
                        <T>工作台</T>
                      </Button>
                    </Link>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => setBotDialog({ editing: bot })}
                    >
                      <PencilIcon className="size-3" />
                      <T>编辑</T>
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-label={gt("删除 {name}", { name: bot.name })}
                      onClick={() => void handleDeleteBot(bot)}
                    >
                      <Trash2Icon className="size-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                }
              />
            );
          })
        )}
      </SettingsSection>

      {feishuDialogOpen ? (
        <FeishuConfigDialog
          environmentId={environmentId}
          initial={feishu}
          onClose={() => setFeishuDialogOpen(false)}
          onSaved={() => channelsQuery.refresh()}
        />
      ) : null}

      {wecomDialogOpen ? (
        <WeComConfigDialog
          environmentId={environmentId}
          initial={wecom}
          onClose={() => setWecomDialogOpen(false)}
          onSaved={() => channelsQuery.refresh()}
        />
      ) : null}

      {botDialog ? (
        <BotEditorDialog
          environmentId={environmentId}
          {...(botDialog.editing ? { initial: botDialog.editing } : {})}
          providers={providers}
          settings={settings}
          onClose={() => setBotDialog(null)}
          onSave={handleSaveBot}
        />
      ) : null}
    </>
  );
}

export function BotsImSettingsPanel() {
  const { environments } = useSettingsScope();
  const connected = environments.find(
    (env) => env.connection.phase === "connected" && env.serverConfig !== null,
  );

  if (!connected) {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          <T>请先连接至少一个本地或远程运行环境后再配置 Bot 与 IM 通道。</T>
        </p>
      </SettingsPageContainer>
    );
  }

  return (
    <SettingsPageContainer>
      <BotsAndImSettingsContent environmentId={connected.environmentId} />
    </SettingsPageContainer>
  );
}
