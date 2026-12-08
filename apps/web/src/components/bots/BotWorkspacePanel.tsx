import type {
  BotApprovalId,
  BotId,
  BotMemoryId,
  BotPermissionMode,
  EnvironmentId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  BotIcon,
  CheckIcon,
  FileTextIcon,
  FolderOpenIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SendHorizontalIcon,
  Settings2Icon,
  ShieldAlertIcon,
  Clock3Icon,
  UploadIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { type ChangeEvent, useRef, useState } from "react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { formatBotModelDisplay } from "../settings/BotEditorDialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";

import { BotDispatchCards } from "./BotDispatchCards";
import { BotPromptEditor } from "./BotPromptEditor";
import { botMentionsAsText, selectedBotMentions, useBotDirectory } from "./botMentions";

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function BotWorkspacePanel({
  botId,
  environmentId,
}: {
  readonly botId: BotId;
  readonly environmentId?: EnvironmentId | undefined;
}) {
  const gt = useGT();
  const localEnvironmentId = usePrimaryEnvironmentId();
  const primaryEnvironmentId = environmentId ?? localEnvironmentId;
  const { bots } = useBotDirectory(primaryEnvironmentId);

  const sendMessage = useAtomCommand(serverEnvironment.sendBotMessage);
  const decideApproval = useAtomCommand(serverEnvironment.decideBotApproval);
  const undoMemory = useAtomCommand(serverEnvironment.undoBotMemory);
  const addKnowledge = useAtomCommand(serverEnvironment.addBotKnowledge);
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [rightTab, setRightTab] = useState<0 | 1 | 2>(0);
  const [composerText, setComposerText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [docName, setDocName] = useState("");
  const [docContent, setDocContent] = useState("");

  const bot = bots.find((b) => b.id === botId);

  if (!primaryEnvironmentId || !bot) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <Empty size="compact">
          <EmptyMedia variant="icon">
            <BotIcon />
          </EmptyMedia>
          <EmptyHeader>
            <EmptyTitle>
              <T>未找到该 Bot</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>该数字员工可能已被删除，或当前尚未连接本地运行环境。</T>
            </EmptyDescription>
          </EmptyHeader>
          <Link to="/settings/bots">
            <Button size="sm" variant="outline">
              <Settings2Icon className="size-3.5" />
              <T>前往 Bot 与 IM 管理</T>
            </Button>
          </Link>
        </Empty>
      </div>
    );
  }

  const pendingApprovals = bot.approvals.filter((a) => a.status === "pending");

  const handleSend = async () => {
    const text = botMentionsAsText(composerText).trim();
    if (!text || sending || bot.paused) return;
    const mentions = selectedBotMentions(composerText, bots);
    if (mentions.length > 8) {
      setSendError(gt("一条消息最多可提及 8 个 Bot。"));
      return;
    }
    setSendError(null);
    setSending(true);
    const result = await sendMessage({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, text, ...(mentions.length ? { mentions } : {}) },
    });
    if (result._tag === "Success") setComposerText("");
    else setSendError(gt("发送失败，请检查连接后重试。"));
    setSending(false);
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

  const handleFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    await addKnowledge({
      environmentId: primaryEnvironmentId,
      input: {
        botId: bot.id,
        fileName: file.name,
        content: text,
      },
    });
    event.target.value = "";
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
    ["owner_only", gt("仅主人可用"), gt("仅你自己可在本地和 IM 触发任务。")],
    ["read_only", gt("同事只读 + 写必审批"), gt("推荐数据岗：查数直接回答，写库先审批。")],
    ["open", gt("开放协作"), gt("推荐培训/答疑岗：群内成员皆可自由提问。")],
  ] as const;

  return (
    <div className="grid h-full min-h-0 grid-cols-1 bg-background lg:grid-cols-[1fr_340px]">
      {/* Left: Workspace Conversation Stream & Approval Queue */}
      <div className="flex min-h-0 flex-col border-r border-border">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground">
              <BotIcon className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-semibold text-foreground">{bot.name}</h1>
                <Badge variant={bot.paused ? "secondary" : "success"} size="sm">
                  {bot.paused ? <T>已暂停</T> : <T>运行中</T>}
                </Badge>
                <Badge variant="outline" size="sm">
                  {bot.permissionMode === "open" ? (
                    <T>开放协作</T>
                  ) : bot.permissionMode === "owner_only" ? (
                    <T>仅主人可用</T>
                  ) : (
                    <T>受控审批</T>
                  )}
                </Badge>
              </div>
              <div className="flex items-center gap-2 text-2xs text-muted-foreground">
                <span>
                  <T>
                    模型：<Var>{formatBotModelDisplay(bot.primaryModel)}</Var>
                  </T>
                </span>
                {bot.fallbackModel ? (
                  <span>
                    <T>
                      · 兜底：<Var>{formatBotModelDisplay(bot.fallbackModel)}</Var>
                    </T>
                  </span>
                ) : null}
                <span>
                  · <T>纯本地工作区（无需 Git）</T>
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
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
              {bot.paused ? (
                <>
                  <PlayIcon className="size-3" />
                  <T>恢复</T>
                </>
              ) : (
                <>
                  <PauseIcon className="size-3" />
                  <T>暂停</T>
                </>
              )}
            </Button>
            <Link to="/settings/bots">
              <Button size="xs" variant="ghost">
                <Settings2Icon className="size-3.5" />
                <T>配置</T>
              </Button>
            </Link>
          </div>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {bot.messages.map((msg) => {
            const isUser = msg.role === "user";
            return (
              <div
                key={msg.id}
                className={`flex flex-col gap-1 ${isUser ? "items-end" : "items-start"}`}
              >
                <div className="flex items-center gap-2 px-1 text-2xs text-muted-foreground">
                  <span className="font-medium text-foreground/80">{msg.sender}</span>
                  <span>{formatMessageTime(msg.createdAt)}</span>
                </div>
                <div
                  className={`max-w-2xl rounded-xl border px-4 py-2.5 text-sm leading-relaxed ${
                    isUser
                      ? "border-primary/25 bg-primary/8 text-foreground"
                      : "border-border/70 bg-card text-foreground shadow-xs/5"
                  }`}
                >
                  {isUser ? (
                    <div className="whitespace-pre-wrap">{msg.text}</div>
                  ) : (
                    <ChatMarkdown
                      text={msg.text}
                      cwd={bot.workspaceDir}
                      environmentId={primaryEnvironmentId}
                    />
                  )}
                </div>
                {isUser && (
                  <BotDispatchCards
                    environmentId={primaryEnvironmentId}
                    sourceKind="bot"
                    messageId={msg.id}
                    sourceId={bot.id}
                  />
                )}
              </div>
            );
          })}

          {pendingApprovals.map((apr) => (
            <div
              key={apr.id}
              className="max-w-2xl space-y-2.5 rounded-xl border border-warning/40 bg-warning/8 p-4 shadow-xs/5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldAlertIcon className="size-4 text-warning" />
                  <span className="text-sm font-semibold text-foreground">{apr.title}</span>
                </div>
                <Badge variant="warning" size="sm">
                  <T>Needs You · 待审批</T>
                </Badge>
              </div>
              <div className="text-xs leading-relaxed text-muted-foreground">{apr.summary}</div>
              <pre className="overflow-x-auto rounded-lg border border-border bg-background/90 p-2.5 font-mono text-xs text-foreground">
                {apr.toolName}({apr.argumentsPreview})
              </pre>
              <div className="flex items-center justify-between pt-1">
                <span className="text-2xs text-muted-foreground">
                  <T>
                    发起方：<Var>{apr.requestedBy}</Var>
                  </T>
                </span>
                <div className="flex gap-2">
                  <Button size="xs" onClick={() => void handleDecide(apr.id, "approved")}>
                    <CheckIcon className="size-3.5" />
                    <T>确认执行</T>
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => void handleDecide(apr.id, "rejected")}
                  >
                    <XIcon className="size-3.5" />
                    <T>拒绝</T>
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-border bg-card/40 p-4">
          <div className="mx-auto flex max-w-3xl items-end gap-2">
            <BotPromptEditor
              botId={bot.id}
              bots={bots}
              value={composerText}
              onChange={setComposerText}
              onSend={() => void handleSend()}
              disabled={sending || bot.paused}
            />
            <Button
              size="sm"
              onClick={() => void handleSend()}
              disabled={!composerText.trim() || sending || bot.paused}
            >
              <SendHorizontalIcon className="size-3.5" />
              {sending ? <T>执行中…</T> : <T>发送</T>}
            </Button>
          </div>
          {sendError && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {sendError}
            </p>
          )}
        </div>
      </div>

      {/* Right: 3-Tab Operational Inspector */}
      <aside className="flex min-h-0 flex-col bg-muted/20">
        <div className="flex border-b border-border text-xs font-medium">
          {tabs.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => setRightTab(idx as 0 | 1 | 2)}
              className={`flex-1 border-b-2 py-2.5 transition-colors ${
                rightTab === idx
                  ? "border-foreground text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {rightTab === 0 ? (
            <>
              <div className="space-y-2 rounded-xl border border-border/70 bg-card/70 p-3.5">
                <div className="flex items-center justify-between font-semibold text-foreground">
                  <span className="flex items-center gap-1.5">
                    <ShieldAlertIcon className="size-3.5 text-warning" />
                    <T>待审批队列（Needs You）</T>
                  </span>
                  <Badge variant={pendingApprovals.length > 0 ? "warning" : "secondary"} size="sm">
                    {pendingApprovals.length}
                  </Badge>
                </div>
                {pendingApprovals.length === 0 ? (
                  <div className="text-muted-foreground">
                    <T>当前无待审批高风险写操作</T>
                  </div>
                ) : (
                  pendingApprovals.map((a) => (
                    <div key={a.id} className="space-y-1 rounded-lg border border-border p-2.5">
                      <div className="font-medium text-foreground">{a.title}</div>
                      <div className="text-2xs text-muted-foreground">{a.requestedBy}</div>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2.5 rounded-xl border border-border/70 bg-card/70 p-3.5">
                <div className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Clock3Icon className="size-3.5 text-primary" />
                  <T>触发器（Triggers）</T>
                </div>
                {bot.triggers.map((t) => (
                  <div key={t.id} className="flex items-center justify-between">
                    <span className="text-foreground/90">{t.label}</span>
                    <Switch checked={t.enabled} disabled aria-label={t.label} />
                  </div>
                ))}
                <div className="border-t border-border/50 pt-2 text-2xs text-muted-foreground">
                  <FolderOpenIcon className="mr-1 inline size-3" />
                  <T>
                    工作目录：<Var>{bot.workspaceDir}</Var>
                  </T>
                </div>
              </div>
            </>
          ) : rightTab === 1 ? (
            <>
              <div className="space-y-2.5 rounded-xl border border-border/70 bg-card/70 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold text-foreground">
                    <FileTextIcon className="size-3.5 text-primary" />
                    <T>知识资料区（knowledge/）</T>
                  </span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".md,.txt,.sql,.json,.csv,.yaml,.yml"
                    className="hidden"
                    onChange={(e) => void handleFileUpload(e)}
                  />
                  <Button size="xs" variant="outline" onClick={() => fileInputRef.current?.click()}>
                    <UploadIcon className="size-3" />
                    <T>上传文件</T>
                  </Button>
                </div>
                {bot.knowledgeFiles.length === 0 ? (
                  <div className="text-muted-foreground">
                    <T>暂无资料（支持上传课件、指标口径 SQL 或说明文档）</T>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {bot.knowledgeFiles.map((f) => (
                      <div
                        key={f}
                        className="flex items-center gap-2 rounded-lg border border-border bg-background/60 px-2.5 py-1.5"
                      >
                        <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate font-mono text-2xs">{f}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="space-y-2 border-t border-border/60 pt-2.5">
                  <Input
                    size="sm"
                    placeholder={gt("或手动新建：文件名（如 口径定义.md）")}
                    value={docName}
                    onChange={(e) => setDocName(e.target.value)}
                  />
                  <Textarea
                    rows={3}
                    placeholder={gt("粘贴文本内容...")}
                    value={docContent}
                    onChange={(e) => setDocContent(e.target.value)}
                  />
                  <Button
                    size="xs"
                    onClick={() => void handleAddKnowledge()}
                    disabled={!docName.trim()}
                  >
                    <PlusIcon className="size-3" />
                    <T>写入知识库</T>
                  </Button>
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-border/70 bg-card/70 p-3.5">
                <div className="font-semibold text-foreground">
                  <T>长期记忆（MEMORY.md）</T>
                </div>
                {bot.memories.map((m) => (
                  <div key={m.id} className="space-y-1 rounded-lg border border-border p-2.5">
                    <div className="leading-relaxed text-foreground">{m.text}</div>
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
              <div className="space-y-2 rounded-xl border border-border/70 bg-card/70 p-3.5">
                <div className="font-semibold text-foreground">
                  <T>群成员权限档位（3 档）</T>
                </div>
                {permissionOptions.map(([mode, label, hint]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => void handlePermissionChange(mode)}
                    className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                      bot.permissionMode === mode
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border hover:bg-accent"
                    }`}
                  >
                    <div className="font-semibold">{label}</div>
                    <div className="mt-0.5 text-2xs text-muted-foreground">{hint}</div>
                  </button>
                ))}
              </div>

              <div className="space-y-2 rounded-xl border border-border/70 bg-card/70 p-3.5">
                <div className="flex items-center gap-1.5 font-semibold text-foreground">
                  <WrenchIcon className="size-3.5 text-primary" />
                  <T>MCP 工具白名单（BotToolRelay）</T>
                </div>
                {bot.mcpPolicies.length === 0 ? (
                  <div className="text-muted-foreground">
                    <T>零外部工具（纯知识库安全模式）</T>
                  </div>
                ) : (
                  bot.mcpPolicies.map((p) => (
                    <div
                      key={p.serverName}
                      className="flex items-center justify-between rounded-lg border border-border px-2.5 py-2"
                    >
                      <span className="font-mono text-2xs font-medium">{p.serverName}</span>
                      <Badge variant={p.readOnlyOnly ? "secondary" : "outline"} size="sm">
                        {p.readOnlyOnly ? <T>仅只读</T> : <T>写操作需审批</T>}
                      </Badge>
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
