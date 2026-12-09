import type { BotId, BotMemoryId, EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  BotIcon,
  PanelRightIcon,
  PauseIcon,
  PlayIcon,
  SendHorizontalIcon,
  Settings2Icon,
} from "lucide-react";
import { useState } from "react";

import { isElectron } from "../../env";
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
  const { bots, dispatches } = useBotDirectory(primaryEnvironmentId);

  const sendMessage = useAtomCommand(serverEnvironment.sendBotMessage);
  const undoMemory = useAtomCommand(serverEnvironment.undoBotMemory);
  const addKnowledge = useAtomCommand(serverEnvironment.addBotKnowledge);
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [composerText, setComposerText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const bot = bots.find((b) => b.id === botId);

  if (!primaryEnvironmentId || !bot) {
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

      <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5">
          {bot.messages.map((msg) => {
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
          })}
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
                {bot.paused ? <T>已暂停，恢复后可继续对话</T> : <T>使用 @ 提及 Bot · Enter 发送</T>}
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
