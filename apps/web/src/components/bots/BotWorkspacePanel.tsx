import {
  BotSessionId,
  type BotId,
  type BotMemoryId,
  type BotRecord,
  type BotSession,
  type EnvironmentId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import {
  BotIcon,
  CheckIcon,
  MessageSquarePlusIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  SendHorizontalIcon,
  Settings2Icon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { BotEditorDialog, formatBotModelDisplay } from "../settings/BotEditorDialog";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";

import { BotAvatar } from "./BotAvatar";
import { BotDetailsDrawer } from "./BotDetailsDrawer";
import { BotDispatchCards } from "./BotDispatchCards";
import { BotPromptEditor } from "./BotPromptEditor";
import { botMentionsAsText, selectedBotMentions, useBotDirectory } from "./botMentions";

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatSessionTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "numeric", day: "numeric" });
}

function resolveSessions(bot: BotRecord, defaultTitle: string): ReadonlyArray<BotSession> {
  if (bot.sessions && bot.sessions.length > 0) {
    return bot.sessions;
  }
  const directMessages = bot.messages.filter((msg) => msg.dispatchId === undefined);
  return [
    {
      id: BotSessionId.make(`sess_default_${bot.id}`),
      title: defaultTitle,
      messages: directMessages,
      createdAt: bot.createdAt,
      updatedAt: directMessages.at(-1)?.createdAt ?? bot.updatedAt,
    },
  ];
}

function focusRenameInput(input: HTMLInputElement | null) {
  if (!input) return;
  input.focus();
  input.select();
}

export function BotWorkspacePanel({
  botId,
  environmentId,
  initialSessionId,
}: {
  readonly botId: BotId;
  readonly environmentId?: EnvironmentId | undefined;
  readonly initialSessionId?: BotSessionId | undefined;
}) {
  const gt = useGT();
  const localEnvironmentId = usePrimaryEnvironmentId();
  const primaryEnvironmentId = environmentId ?? localEnvironmentId;
  const { bots, dispatches } = useBotDirectory(primaryEnvironmentId);

  const sendMessage = useAtomCommand(serverEnvironment.sendBotMessage);
  const createSession = useAtomCommand(serverEnvironment.createBotSession);
  const renameSession = useAtomCommand(serverEnvironment.renameBotSession);
  const deleteSession = useAtomCommand(serverEnvironment.deleteBotSession);
  const undoMemory = useAtomCommand(serverEnvironment.undoBotMemory);
  const addKnowledge = useAtomCommand(serverEnvironment.addBotKnowledge);
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);

  const [sessionsOpen, setSessionsOpen] = useLocalStorage(
    "bot-sessions-sidebar-open",
    true,
    Schema.Boolean,
  );
  const [selectedSessionId, setSelectedSessionId] = useState<BotSessionId | undefined>(
    initialSessionId,
  );
  const [renamingSessionId, setRenamingSessionId] = useState<BotSessionId | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [sessionBusy, setSessionBusy] = useState(false);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [composerText, setComposerText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const bot = bots.find((b) => b.id === botId);
  const defaultSessionTitle = gt("默认对话");
  const sessions = bot ? resolveSessions(bot, defaultSessionTitle) : [];
  const activeSession = sessions.find((session) => session.id === selectedSessionId) ?? sessions[0];

  if (!primaryEnvironmentId || !bot || !activeSession) {
    return (
      <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
        <WorkspacePageHeader
          electron={isElectron}
          className="border-b border-border/70 bg-background"
        >
          <span className="text-sm font-medium text-muted-foreground">
            <T>Bot 工作区</T>
          </span>
        </WorkspacePageHeader>
        <div className="flex flex-1 items-center justify-center p-8">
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
      </SidebarInset>
    );
  }

  const handleCreateSession = async () => {
    if (sessionBusy) return;
    setSessionBusy(true);
    setSendError(null);
    const result = await createSession({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id },
    });
    if (result._tag === "Success") {
      setSelectedSessionId(result.value.sessionId);
      setRenamingSessionId(null);
    }
    setSessionBusy(false);
  };

  const handleStartRename = (session: BotSession) => {
    setRenamingSessionId(session.id);
    setRenameDraft(session.title);
  };

  const handleCommitRename = async () => {
    if (!renamingSessionId) return;
    const nextTitle = renameDraft.trim();
    const targetId = renamingSessionId;
    setRenamingSessionId(null);
    const current = sessions.find((s) => s.id === targetId);
    if (!nextTitle || nextTitle === current?.title) return;
    setSessionBusy(true);
    await renameSession({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, sessionId: targetId, title: nextTitle },
    });
    setSessionBusy(false);
  };

  const handleDeleteSession = async (sessionId: BotSessionId) => {
    if (sessionBusy) return;
    setSessionBusy(true);
    setSendError(null);
    const result = await deleteSession({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, sessionId },
    });
    if (result._tag === "Success") {
      if (selectedSessionId === sessionId) {
        const remaining = result.value.bot.sessions ?? [];
        setSelectedSessionId(remaining[0]?.id);
      }
      if (renamingSessionId === sessionId) {
        setRenamingSessionId(null);
      }
    }
    setSessionBusy(false);
  };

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
      input: {
        botId: bot.id,
        sessionId: activeSession.id,
        text,
        ...(mentions.length ? { mentions } : {}),
      },
    });
    if (result._tag === "Success") setComposerText("");
    else setSendError(gt("发送失败，请检查连接后重试。"));
    setSending(false);
  };

  const handleUndoMem = async (memoryId: BotMemoryId) => {
    await undoMemory({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, memoryId },
    });
  };

  const handleAddKnowledge = async (fileName: string, content: string): Promise<boolean> => {
    const trimmedName = fileName.trim();
    if (!trimmedName) return false;
    const result = await addKnowledge({
      environmentId: primaryEnvironmentId,
      input: {
        botId: bot.id,
        fileName: trimmedName,
        content,
      },
    });
    return result._tag === "Success";
  };

  const visibleMessages = activeSession.messages.filter((msg) => msg.dispatchId === undefined);
  const detailCount = bot.knowledgeFiles.length + bot.memories.length;

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader
        electron={isElectron}
        className="justify-between border-b border-border/70 bg-background"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <BotAvatar name={bot.name} avatar={bot.avatar} avatarColor={bot.avatarColor} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm leading-tight font-semibold text-foreground">
                {bot.name}
              </h1>
              <Badge variant={bot.paused ? "secondary" : "success"} size="sm">
                {bot.paused ? <T>已暂停</T> : <T>运行中</T>}
              </Badge>
            </div>
            <div className="flex items-center gap-1.5 truncate text-2xs leading-tight text-muted-foreground">
              <span className="truncate">
                <T>
                  模型：<Var>{formatBotModelDisplay(bot.primaryModel)}</Var>
                </T>
              </span>
              {bot.fallbackModel ? (
                <span className="truncate">
                  <T>
                    · 兜底：<Var>{formatBotModelDisplay(bot.fallbackModel)}</Var>
                  </T>
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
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
          <Button size="xs" variant="ghost" onClick={() => setEditorOpen(true)}>
            <Settings2Icon className="size-3.5" />
            <T>配置</T>
          </Button>
          <Button
            size="xs"
            variant={drawerOpen ? "secondary" : "outline"}
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen((prev) => !prev)}
          >
            <PanelRightIcon className="size-3.5" />
            <T>详情</T>
            {detailCount > 0 ? (
              <Badge variant="secondary" size="sm" className="ml-0.5">
                <span className="tabular-nums">{detailCount}</span>
              </Badge>
            ) : null}
          </Button>
        </div>
      </WorkspacePageHeader>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {sessionsOpen ? (
          <aside
            aria-label={gt("Bot 对话列表")}
            className="flex w-56 shrink-0 flex-col border-r border-border/70 bg-card/40 sm:w-60"
          >
            <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <span>
                  <T>对话</T>
                </span>
                <Badge variant="secondary" size="sm">
                  <span className="tabular-nums">{sessions.length}</span>
                </Badge>
              </div>
              <Button
                size="xs"
                variant="outline"
                disabled={sessionBusy}
                onClick={() => void handleCreateSession()}
              >
                <MessageSquarePlusIcon className="size-3" />
                <T>新建</T>
              </Button>
            </div>

            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
              {sessions.map((session) => {
                const isActive = session.id === activeSession.id;
                const isRenaming = renamingSessionId === session.id;
                const lastText = session.messages
                  .filter((m) => m.dispatchId === undefined && m.text.trim().length > 0)
                  .at(-1)?.text;
                return (
                  <li key={session.id}>
                    <div
                      className={`group flex flex-col gap-0.5 rounded-lg border px-2.5 py-2 transition-colors ${
                        isActive
                          ? "border-border bg-background shadow-2xs"
                          : "border-transparent hover:bg-secondary/60"
                      }`}
                    >
                      {isRenaming ? (
                        <div className="flex items-center gap-1">
                          <input
                            ref={focusRenameInput}
                            type="text"
                            value={renameDraft}
                            aria-label={gt("重命名对话")}
                            onChange={(event) => setRenameDraft(event.currentTarget.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                void handleCommitRename();
                              } else if (event.key === "Escape") {
                                event.preventDefault();
                                setRenamingSessionId(null);
                              }
                            }}
                            onBlur={() => void handleCommitRename()}
                            className="min-w-0 flex-1 rounded border border-ring bg-background px-1.5 py-0.5 text-xs text-foreground outline-none"
                          />
                          <button
                            type="button"
                            aria-label={gt("保存名称")}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => void handleCommitRename()}
                            className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
                          >
                            <CheckIcon className="size-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={gt("取消重命名")}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => setRenamingSessionId(null)}
                            className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
                          >
                            <XIcon className="size-3" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSessionId(session.id);
                              setSendError(null);
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="truncate text-xs font-medium text-foreground">
                                {session.title}
                              </span>
                              <span className="shrink-0 text-2xs text-muted-foreground">
                                {formatSessionTime(session.updatedAt)}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-2xs text-muted-foreground">
                              {lastText ? lastText.replace(/\s+/g, " ") : gt("暂无消息")}
                            </p>
                          </button>
                          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                            <button
                              type="button"
                              aria-label={gt("重命名对话")}
                              onClick={() => handleStartRename(session)}
                              className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                            >
                              <PencilIcon className="size-3" />
                            </button>
                            <button
                              type="button"
                              aria-label={gt("删除对话")}
                              disabled={sessionBusy}
                              onClick={() => void handleDeleteSession(session.id)}
                              className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            >
                              <Trash2Icon className="size-3" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </aside>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 sm:px-4">
            <div className="flex min-w-0 items-center gap-2">
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={sessionsOpen}
                aria-label={sessionsOpen ? gt("收起对话列表") : gt("展开对话列表")}
                onClick={() => setSessionsOpen((prev) => !prev)}
              >
                <PanelLeftIcon className="size-3.5" />
              </Button>
              <span className="truncate text-xs font-medium text-foreground">
                {activeSession.title}
              </span>
              {activeSession.compactedSummary ? (
                <Badge variant="secondary" size="sm">
                  <T>已压缩早期上下文</T>
                </Badge>
              ) : null}
            </div>
            {!sessionsOpen ? (
              <Button
                size="xs"
                variant="outline"
                disabled={sessionBusy}
                onClick={() => void handleCreateSession()}
              >
                <MessageSquarePlusIcon className="size-3" />
                <T>新建对话</T>
              </Button>
            ) : null}
          </div>

          <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
            <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5">
              {visibleMessages.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-14 text-center">
                  <BotAvatar name={bot.name} avatar={bot.avatar} avatarColor={bot.avatarColor} />
                  <p className="mt-3 text-sm font-medium text-foreground">{bot.name}</p>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    <T>
                      新对话已就绪，上下文独立于其他对话及外部协作，已自动加载角色职责与知识库。
                    </T>
                  </p>
                </div>
              ) : (
                visibleMessages.map((msg) => {
                  const isUser = msg.role === "user";
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col gap-1.5 ${isUser ? "items-end" : "items-start"}`}
                    >
                      <div className="flex items-center gap-2 px-0.5 text-2xs text-muted-foreground">
                        {msg.role === "bot" && <BotAvatar {...bot} size="compact" />}
                        <span className="font-medium text-foreground/80">{msg.sender}</span>
                        <span>{formatMessageTime(msg.createdAt)}</span>
                      </div>
                      {isUser ? (
                        <>
                          <div className="max-w-[85%] rounded-2xl rounded-br-sm border border-primary/20 bg-primary/8 px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap text-foreground">
                            {msg.text}
                          </div>
                          <BotDispatchCards
                            environmentId={primaryEnvironmentId}
                            sourceKind="bot"
                            messageId={msg.id}
                            sourceId={bot.id}
                            sessionId={activeSession.id}
                          />
                        </>
                      ) : (
                        <div className="w-full text-sm leading-relaxed text-foreground">
                          <ChatMarkdown
                            text={msg.text}
                            cwd={bot.workspaceDir}
                            environmentId={primaryEnvironmentId}
                          />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="shrink-0 px-4 pt-2 pb-4 sm:px-6">
            <div className="mx-auto w-full max-w-(--chat-content-max-width)">
              <div className="rounded-2xl border border-border/80 bg-card shadow-composer transition-colors focus-within:border-ring/50 dark:shadow-none">
                <BotPromptEditor
                  embedded
                  botId={bot.id}
                  bots={bots}
                  value={composerText}
                  onChange={setComposerText}
                  onSend={() => void handleSend()}
                  disabled={sending || bot.paused}
                />
                <div className="flex items-center justify-between gap-2 px-3 pt-1 pb-2.5">
                  <span className="text-2xs text-muted-foreground">
                    {bot.paused ? (
                      <T>已暂停，恢复后可继续对话</T>
                    ) : (
                      <T>使用 @ 提及 Bot · Enter 发送</T>
                    )}
                  </span>
                  <Button
                    size="xs"
                    onClick={() => void handleSend()}
                    disabled={!composerText.trim() || sending || bot.paused}
                  >
                    <SendHorizontalIcon className="size-3.5" />
                    {sending ? <T>执行中…</T> : <T>发送</T>}
                  </Button>
                </div>
              </div>
              {sendError ? (
                <p role="alert" className="mt-2 px-1 text-xs text-destructive">
                  {sendError}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      <BotDetailsDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        bot={bot}
        bots={bots}
        dispatches={dispatches ?? []}
        onAddKnowledge={handleAddKnowledge}
        onUndoMemory={handleUndoMem}
      />

      {editorOpen ? (
        <BotEditorDialog
          environmentId={primaryEnvironmentId}
          initial={bot}
          onClose={() => setEditorOpen(false)}
        />
      ) : null}
    </SidebarInset>
  );
}
