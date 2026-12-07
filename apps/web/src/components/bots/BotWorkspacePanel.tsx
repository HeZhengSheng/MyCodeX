import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import type {
  BotApprovalId,
  BotId,
  BotMemoryId,
  BotPermissionMode,
  BotRecord,
  EnvironmentId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

const workspaceBotsAtom = environmentAtomList("web-workspace-bots", (environmentId) =>
  serverEnvironment.botsLive({ environmentId, input: {} }),
);

export function BotWorkspacePanel({ botId }: { readonly botId: BotId }) {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connectedIds: EnvironmentId[] = primaryEnvironmentId ? [primaryEnvironmentId] : [];
  const queries = useAtomValue(workspaceBotsAtom(environmentIdsKey(connectedIds)));

  const sendMessage = useAtomCommand(serverEnvironment.sendBotMessage);
  const decideApproval = useAtomCommand(serverEnvironment.decideBotApproval);
  const undoMemory = useAtomCommand(serverEnvironment.undoBotMemory);
  const addKnowledge = useAtomCommand(serverEnvironment.addBotKnowledge);
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot);

  const [rightTab, setRightTab] = useState<0 | 1 | 2>(0);
  const [composerText, setComposerText] = useState("");
  const [docName, setDocName] = useState("");
  const [docContent, setDocContent] = useState("");

  const bots: ReadonlyArray<BotRecord> = queries.flatMap(
    (q) => AsyncResult.getOrElse(q, () => ({ bots: [] as ReadonlyArray<BotRecord> })).bots,
  );
  const bot = bots.find((b) => b.id === botId);

  if (!primaryEnvironmentId || !bot) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
        <div className="space-y-3 text-center">
          <div>
            <T>未找到该 Bot 或本地环境尚未连接。</T>
          </div>
          <Link to="/settings/bots" className="text-primary underline">
            <T>前往 IM 通道与 Bot 管理</T>
          </Link>
        </div>
      </div>
    );
  }

  const pendingApprovals = bot.approvals.filter((a) => a.status === "pending");

  const handleSend = async () => {
    const text = composerText.trim();
    if (!text) return;
    setComposerText("");
    await sendMessage({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, text },
    });
  };

  const handleDecide = async (approvalId: BotApprovalId, decision: "approved" | "rejected") => {
    await decideApproval({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, approvalId, decision },
    });
  };

  const handleUndoMem = async (memoryId: BotMemoryId) => {
    await undoMemory({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, memoryId },
    });
  };

  const handleAddKnowledge = async () => {
    if (!docName.trim()) return;
    await addKnowledge({
      environmentId: primaryEnvironmentId,
      input: {
        botId: bot.id,
        fileName: docName.trim(),
        content: docContent,
      },
    });
    setDocName("");
    setDocContent("");
  };

  const handlePermissionChange = async (permissionMode: BotPermissionMode) => {
    await upsertBot({
      environmentId: primaryEnvironmentId,
      input: {
        id: bot.id,
        name: bot.name,
        avatarColor: bot.avatarColor,
        soul: bot.soul,
        primaryModel: bot.primaryModel,
        ...(bot.fallbackModel !== undefined ? { fallbackModel: bot.fallbackModel } : {}),
        permissionMode,
        mcpPolicies: bot.mcpPolicies,
        imChannels: bot.imChannels,
      },
    });
  };

  const tabs = [gt("待拍板 & 调度"), gt("知识库 & 记忆"), gt("工具 & 权限")] as const;

  const permissionOptions = [
    ["owner_only", gt("仅主人可用")],
    ["read_only", gt("同事只读 + 写必审批（数据岗）")],
    ["open", gt("开放协作（培训/答疑岗）")],
  ] as const;

  return (
    <div className="grid h-full grid-cols-1 lg:grid-cols-[1fr_320px] min-h-0 bg-background">
      {/* Left: Home Chat & Inline Approval Cards */}
      <div className="flex flex-col min-h-0 border-r border-border">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-semibold text-sm truncate">{bot.name}</span>
            <Badge variant={bot.paused ? "secondary" : "default"}>
              {bot.paused ? (
                <T>已暂停</T>
              ) : bot.permissionMode === "open" ? (
                <T>开放协作</T>
              ) : (
                <T>受控审批</T>
              )}
            </Badge>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground hidden sm:inline">
              {bot.primaryModel}
              {bot.fallbackModel ? ` → ${bot.fallbackModel}` : ""}
            </span>
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                void setPaused({
                  environmentId: primaryEnvironmentId,
                  input: { id: bot.id, paused: !bot.paused },
                })
              }
            >
              {bot.paused ? <T>恢复</T> : <T>暂停</T>}
            </Button>
            <Link
              to="/settings/bots"
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              <T>设置</T>
            </Link>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {bot.messages.map((msg) => (
            <div key={msg.id} className="space-y-1 max-w-2xl">
              <div className="text-2xs font-medium text-muted-foreground">{msg.sender}</div>
              <div className="rounded-lg border border-border bg-card px-3.5 py-2.5 text-sm whitespace-pre-wrap">
                {msg.text}
              </div>
            </div>
          ))}

          {pendingApprovals.map((apr) => (
            <div
              key={apr.id}
              className="max-w-2xl rounded-lg border border-border bg-accent/40 p-4 space-y-2"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-sm">{apr.title}</span>
                <Badge variant="secondary">
                  <T>Needs You · 待审批</T>
                </Badge>
              </div>
              <div className="text-xs text-muted-foreground">{apr.summary}</div>
              <pre className="rounded bg-background/80 p-2 text-xs overflow-x-auto border border-border">
                {apr.toolName}({apr.argumentsPreview})
              </pre>
              <div className="flex gap-2 pt-1">
                <Button size="xs" onClick={() => void handleDecide(apr.id, "approved")}>
                  <T>确认执行</T>
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void handleDecide(apr.id, "rejected")}
                >
                  <T>拒绝</T>
                </Button>
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-border p-3 flex gap-2">
          <Input
            placeholder={gt(`给 ${bot.name} 发指令（无 Git 纯本地工作区）...`)}
            value={composerText}
            onChange={(e) => setComposerText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleSend();
            }}
          />
          <Button size="sm" onClick={() => void handleSend()} disabled={!composerText.trim()}>
            <T>发送</T>
          </Button>
        </div>
      </div>

      {/* Right: 3-Tab Operational Panel */}
      <aside className="flex flex-col min-h-0 bg-muted/20">
        <div className="flex border-b border-border text-xs font-medium">
          {tabs.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => setRightTab(idx as 0 | 1 | 2)}
              className={`flex-1 py-2.5 border-b-2 transition-colors ${
                rightTab === idx
                  ? "border-foreground text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {rightTab === 0 ? (
            <>
              <div className="rounded-lg border border-border bg-card p-3 space-y-2">
                <div className="font-semibold">
                  <T>Needs You ({pendingApprovals.length})</T>
                </div>
                {pendingApprovals.length === 0 ? (
                  <div className="text-muted-foreground">
                    <T>当前无待审批事项</T>
                  </div>
                ) : (
                  pendingApprovals.map((a) => (
                    <div key={a.id} className="rounded border border-border p-2 space-y-1">
                      <div className="font-medium">{a.title}</div>
                      <div className="text-muted-foreground">{a.requestedBy}</div>
                    </div>
                  ))
                )}
              </div>
              <div className="rounded-lg border border-border bg-card p-3 space-y-2">
                <div className="font-semibold">
                  <T>触发器（Triggers）</T>
                </div>
                {bot.triggers.map((t) => (
                  <div key={t.id} className="flex items-center justify-between">
                    <span>{t.label}</span>
                    <Badge variant={t.enabled ? "default" : "secondary"}>
                      {t.enabled ? <T>开启</T> : <T>关闭</T>}
                    </Badge>
                  </div>
                ))}
              </div>
            </>
          ) : rightTab === 1 ? (
            <>
              <div className="rounded-lg border border-border bg-card p-3 space-y-2">
                <div className="font-semibold">
                  <T>知识资料区 (knowledge/)</T>
                </div>
                {bot.knowledgeFiles.length === 0 ? (
                  <div className="text-muted-foreground">
                    <T>暂无资料（可添加课件、口径文档）</T>
                  </div>
                ) : (
                  bot.knowledgeFiles.map((f) => (
                    <div key={f} className="rounded border border-border px-2 py-1">
                      {f}
                    </div>
                  ))
                )}
                <div className="space-y-1.5 pt-2 border-t border-border">
                  <Input
                    placeholder={gt("文件名（如 课程大纲.md）")}
                    value={docName}
                    onChange={(e) => setDocName(e.target.value)}
                  />
                  <Input
                    placeholder={gt("粘贴文本摘要内容")}
                    value={docContent}
                    onChange={(e) => setDocContent(e.target.value)}
                  />
                  <Button
                    size="xs"
                    onClick={() => void handleAddKnowledge()}
                    disabled={!docName.trim()}
                  >
                    <T>+ 添加知识文件</T>
                  </Button>
                </div>
              </div>

              <div className="rounded-lg border border-border bg-card p-3 space-y-2">
                <div className="font-semibold">
                  <T>长期记忆 (MEMORY.md)</T>
                </div>
                {bot.memories.map((m) => (
                  <div key={m.id} className="rounded border border-border p-2 space-y-1">
                    <div>{m.text}</div>
                    <div className="flex justify-between text-2xs text-muted-foreground">
                      <span>{m.source}</span>
                      {m.undoable ? (
                        <button
                          type="button"
                          className="text-primary underline"
                          onClick={() => void handleUndoMem(m.id)}
                        >
                          <T>撤销</T>
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="rounded-lg border border-border bg-card p-3 space-y-2">
                <div className="font-semibold">
                  <T>群成员权限档位（3 档）</T>
                </div>
                {permissionOptions.map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => void handlePermissionChange(mode)}
                    className={`w-full text-left rounded border px-2.5 py-2 ${
                      bot.permissionMode === mode
                        ? "border-primary bg-primary/10 font-semibold"
                        : "border-border hover:bg-accent"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="rounded-lg border border-border bg-card p-3 space-y-2">
                <div className="font-semibold">
                  <T>MCP 工具白名单 (BotToolRelay)</T>
                </div>
                {bot.mcpPolicies.length === 0 ? (
                  <div className="text-muted-foreground">
                    <T>零外部工具（纯知识库模式）</T>
                  </div>
                ) : (
                  bot.mcpPolicies.map((p) => (
                    <div key={p.serverName} className="rounded border border-border px-2 py-1.5">
                      {p.serverName} {p.readOnlyOnly ? <T>（仅只读）</T> : null}
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
