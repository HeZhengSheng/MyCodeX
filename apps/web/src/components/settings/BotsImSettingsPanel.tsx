import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import type { BotPermissionMode, BotRecord, EnvironmentId, WeComMode } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";

const botsListAtom = environmentAtomList("web-bots-list", (environmentId) =>
  serverEnvironment.botsLive({ environmentId, input: {} }),
);

function ImChannelsSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const query = useEnvironmentQuery(serverEnvironment.imChannels({ environmentId, input: {} }));
  const upsertFeishu = useAtomCommand(serverEnvironment.upsertFeishuChannel);
  const upsertWecom = useAtomCommand(serverEnvironment.upsertWecomChannel);
  const testConnection = useAtomCommand(serverEnvironment.testImChannel);

  const [fsAppId, setFsAppId] = useState("");
  const [fsAppSecret, setFsAppSecret] = useState("");
  const [fsBaseUrl, setFsBaseUrl] = useState("");
  const [fsTestMsg, setFsTestMsg] = useState<string | null>(null);

  const [wcMode, setWcMode] = useState<WeComMode>("webhook");
  const [wcWebhookUrl, setWcWebhookUrl] = useState("");
  const [wcCorpId, setWcCorpId] = useState("");
  const [wcAgentId, setWcAgentId] = useState("");
  const [wcSecret, setWcSecret] = useState("");
  const [wcGatewayUrl, setWcGatewayUrl] = useState("");
  const [wcTestMsg, setWcTestMsg] = useState<string | null>(null);

  const feishu = query.data?.feishu;
  const wecom = query.data?.wecom;

  const handleSaveAndTestFeishu = async () => {
    setFsTestMsg(gt("正在保存并校验飞书凭证..."));
    await upsertFeishu({
      environmentId,
      input: {
        enabled: true,
        appId: fsAppId || feishu?.appId || "",
        ...(fsAppSecret ? { appSecret: fsAppSecret } : {}),
        ...(fsBaseUrl ? { openApiBaseUrl: fsBaseUrl } : {}),
      },
    });
    const res = await testConnection({ environmentId, input: { channel: "feishu" } });
    if (res && "message" in res) {
      setFsTestMsg(String(res.message));
    }
    query.refresh();
  };

  const handleSaveAndTestWecom = async () => {
    setWcTestMsg(gt("正在校验企业微信配置..."));
    await upsertWecom({
      environmentId,
      input: {
        enabled: true,
        mode: wcMode,
        ...(wcWebhookUrl ? { webhookUrl: wcWebhookUrl } : {}),
        ...(wcCorpId ? { corpId: wcCorpId } : {}),
        ...(wcAgentId ? { agentId: wcAgentId } : {}),
        ...(wcSecret ? { secret: wcSecret } : {}),
        ...(wcGatewayUrl ? { gatewayUrl: wcGatewayUrl } : {}),
      },
    });
    const res = await testConnection({ environmentId, input: { channel: "wecom" } });
    if (res && "message" in res) {
      setWcTestMsg(String(res.message));
    }
    query.refresh();
  };

  return (
    <>
      <SettingsSection
        id={searchableSetting("bots-feishu").id}
        title={gt("飞书（Feishu）接入配置 · 内网免公网长连接")}
      >
        <div className="px-4 py-3 text-xs text-muted-foreground space-y-1 border-b border-border/60 bg-muted/30">
          <div className="font-medium text-foreground">
            <T>3 步快速配置指引：</T>
          </div>
          <div>
            <T>1. 登录飞书开放平台 → 创建“企业自建应用” → 在应用能力中开启“机器人”。</T>
          </div>
          <div>
            <T>2. 复制 App ID 与 App Secret 填入下方（私有化飞书可填内网 OpenAPI 地址）。</T>
          </div>
          <div>
            <T>
              3. 在飞书后台“事件与回调”选择 <strong>使用长连接接收事件</strong>（无需公网
              IP/域名），勾选接收消息与卡片回调权限并发布。
            </T>
          </div>
        </div>
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">
              <T>当前状态：{feishu?.status ?? "disconnected"}</T>
              {feishu?.hasAppSecret ? <T>（密钥已保存在本地）</T> : null}
            </span>
            <Badge variant={feishu?.status === "connected" ? "default" : "secondary"}>
              {feishu?.status === "connected" ? <T>已就绪</T> : <T>待配置</T>}
            </Badge>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              placeholder={feishu?.appId || gt("飞书 App ID (cli_xxx)")}
              value={fsAppId}
              onChange={(e) => setFsAppId(e.target.value)}
            />
            <Input
              type="password"
              placeholder={
                feishu?.hasAppSecret ? gt("已保存（如需更换请重新输入）") : gt("飞书 App Secret")
              }
              value={fsAppSecret}
              onChange={(e) => setFsAppSecret(e.target.value)}
            />
          </div>
          <Input
            placeholder={feishu?.openApiBaseUrl || gt("私有化飞书 OpenAPI 地址（公网飞书留空）")}
            value={fsBaseUrl}
            onChange={(e) => setFsBaseUrl(e.target.value)}
          />
          <div className="flex items-center gap-3">
            <Button size="sm" onClick={() => void handleSaveAndTestFeishu()}>
              <T>保存并测试飞书长连接</T>
            </Button>
            {fsTestMsg ? <span className="text-xs text-muted-foreground">{fsTestMsg}</span> : null}
          </div>
        </div>
      </SettingsSection>

      <SettingsSection
        id={searchableSetting("bots-wecom").id}
        title={gt("企业微信（WeCom）接入配置 · 网络选路引导")}
      >
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button
              size="xs"
              variant={wcMode === "webhook" ? "default" : "outline"}
              onClick={() => setWcMode("webhook")}
            >
              <T>模式 A：仅群通知 Webhook</T>
            </Button>
            <Button
              size="xs"
              variant={wcMode === "mx_connect" ? "default" : "outline"}
              onClick={() => setWcMode("mx_connect")}
            >
              <T>模式 B：公网 MX Connect 双向</T>
            </Button>
            <Button
              size="xs"
              variant={wcMode === "intranet_gateway" ? "default" : "outline"}
              onClick={() => setWcMode("intranet_gateway")}
            >
              <T>模式 C：纯内网自托管网关</T>
            </Button>
          </div>

          {wcMode === "webhook" ? (
            <Input
              placeholder={
                wecom?.webhookUrl || "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..."
              }
              value={wcWebhookUrl}
              onChange={(e) => setWcWebhookUrl(e.target.value)}
            />
          ) : wcMode === "mx_connect" ? (
            <div className="space-y-2">
              <div className="text-xs text-muted-foreground">
                <T>
                  回调地址：
                  {wecom?.mxConnectCallbackUrl ?? "https://relay.mxcode.dev/im/wecom/default"}
                </T>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Input
                  placeholder={wecom?.corpId || "CorpID"}
                  value={wcCorpId}
                  onChange={(e) => setWcCorpId(e.target.value)}
                />
                <Input
                  placeholder={wecom?.agentId || "AgentID"}
                  value={wcAgentId}
                  onChange={(e) => setWcAgentId(e.target.value)}
                />
                <Input
                  type="password"
                  placeholder={wecom?.hasSecret ? gt("Secret 已保存") : gt("应用 Secret")}
                  value={wcSecret}
                  onChange={(e) => setWcSecret(e.target.value)}
                />
              </div>
            </div>
          ) : (
            <Input
              placeholder={
                wecom?.gatewayUrl || gt("内网网关 WebSocket 地址 (wss://im-gw.internal/ws)")
              }
              value={wcGatewayUrl}
              onChange={(e) => setWcGatewayUrl(e.target.value)}
            />
          )}

          <div className="flex items-center gap-3">
            <Button size="sm" onClick={() => void handleSaveAndTestWecom()}>
              <T>保存并校验企业微信配置</T>
            </Button>
            {wcTestMsg ? <span className="text-xs text-muted-foreground">{wcTestMsg}</span> : null}
          </div>
        </div>
      </SettingsSection>
    </>
  );
}

function BotManagementSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const queries = useAtomValue(botsListAtom(environmentIdsKey([environmentId])));
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot);
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot);

  const [name, setName] = useState("");
  const [soul, setSoul] = useState("");
  const [primaryModel, setPrimaryModel] = useState("claude-sonnet");
  const [fallbackModel, setFallbackModel] = useState("deepseek-chat");
  const [permissionMode, setPermissionMode] = useState<BotPermissionMode>("read_only");
  const [mcpList, setMcpList] = useState("fdl_query, fdl_task, finebi-roles");

  const firstQuery = queries[0];
  const bots: ReadonlyArray<BotRecord> = firstQuery
    ? AsyncResult.getOrElse(firstQuery, () => ({ bots: [] as ReadonlyArray<BotRecord> })).bots
    : [];

  const handleCreate = async () => {
    if (!name.trim()) return;
    const mcps = mcpList
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((serverName) => ({
        serverName,
        readOnlyOnly: permissionMode === "read_only",
        requireApprovalTools: [] as string[],
      }));
    await upsertBot({
      environmentId,
      input: {
        name: name.trim(),
        soul: soul.trim() || gt("协助团队处理数据研发与知识答疑任务。"),
        primaryModel: primaryModel.trim() || "claude-sonnet",
        ...(fallbackModel.trim() ? { fallbackModel: fallbackModel.trim() } : {}),
        permissionMode,
        mcpPolicies: mcps,
        imChannels: ["feishu"],
      },
    });
    setName("");
    setSoul("");
  };

  return (
    <SettingsSection
      id={searchableSetting("bots-list").id}
      title={gt("数字员工 Bot 管理（纯本地工作区 · 无需 Git）")}
    >
      <div className="p-4 space-y-3 border-b border-border/60">
        <div className="text-xs font-medium text-foreground">
          <T>快速新建 Bot（表单直建，默认冷启动只读护栏）</T>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <Input
            placeholder={gt("Bot 名称（如：数据平台运维 Bot / AI 培训老师）")}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Select
            value={permissionMode}
            onValueChange={(v) => {
              if (v === "owner_only" || v === "read_only" || v === "open") {
                setPermissionMode(v);
              }
            }}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="read_only">
                <T>同事只读 + 写必审批（数据岗推荐）</T>
              </SelectItem>
              <SelectItem value="open">
                <T>开放协作（培训/答疑岗推荐）</T>
              </SelectItem>
              <SelectItem value="owner_only">
                <T>仅主人可用</T>
              </SelectItem>
            </SelectPopup>
          </Select>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <Input
            placeholder={gt("主模型（如 claude-sonnet）")}
            value={primaryModel}
            onChange={(e) => setPrimaryModel(e.target.value)}
          />
          <Input
            placeholder={gt("撞限额备用模型（如 deepseek-chat）")}
            value={fallbackModel}
            onChange={(e) => setFallbackModel(e.target.value)}
          />
        </div>
        <Input
          placeholder={gt("挂载 MCP 工具（逗号分隔，纯知识库岗可留空）")}
          value={mcpList}
          onChange={(e) => setMcpList(e.target.value)}
        />
        <Input
          placeholder={gt("岗位职责描述（SOUL.md，自动附带 ## Never 只读护栏）")}
          value={soul}
          onChange={(e) => setSoul(e.target.value)}
        />
        <Button size="sm" onClick={() => void handleCreate()} disabled={!name.trim()}>
          <T>创建 Bot</T>
        </Button>
      </div>

      {bots.length === 0 ? (
        <SettingsRow
          title={gt("尚未创建 Bot")}
          description={gt("创建后将在本地生成独立工作目录与 knowledge/ 资料区，不绑定 Git 仓库。")}
        />
      ) : (
        bots.map((bot) => (
          <SettingsRow
            key={bot.id}
            title={bot.name}
            description={gt(
              `策略：${bot.permissionMode} · 主模型：${bot.primaryModel} · 工作区：${bot.workspaceDir}`,
            )}
            control={
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    void setPaused({
                      environmentId,
                      input: { id: bot.id, paused: !bot.paused },
                    })
                  }
                >
                  {bot.paused ? <T>恢复</T> : <T>暂停</T>}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    void deleteBot({
                      environmentId,
                      input: { id: bot.id },
                    })
                  }
                >
                  <T>删除</T>
                </Button>
              </div>
            }
          />
        ))
      )}
    </SettingsSection>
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
      <ImChannelsSection environmentId={connected.environmentId} />
      <BotManagementSection environmentId={connected.environmentId} />
    </SettingsPageContainer>
  );
}
