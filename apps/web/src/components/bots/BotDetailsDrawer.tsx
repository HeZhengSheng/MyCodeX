import { Tabs } from "@base-ui/react/tabs";
import type {
  BotDispatchRequest,
  BotEvolutionEvent,
  BotMemoryCategory,
  BotMemoryEntry,
  BotMemoryId,
  BotRecord,
  BotUpsertMemoryInput,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  CopyIcon,
  FileTextIcon,
  FolderOpenIcon,
  MessagesSquareIcon,
  PlusIcon,
  Settings2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { type ChangeEvent, useRef, useState } from "react";

import { namedClipboardTarget, useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { usePanelAnimationSettings } from "../../panelAnimations";
import { cn } from "~/lib/utils";
import { RightPanelSheet } from "../RightPanelSheet";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { BotAvatar } from "./BotAvatar";

import {
  BotGrowthTimeline,
  BotMemoryForm,
  memoryCategories,
  useBotGrowthLabels,
} from "./BotGrowthPanel";

type DrawerTab = "overview" | "knowledge" | "memory" | "growth";

const MAX_COLLAPSED_SOUL_CHARS = 160;
const MAX_COLLAPSED_SOUL_LINES = 4;
const MAX_RECENT_DISPATCHES = 5;

export function BotDetailsDrawer({
  open,
  onClose,
  bot,
  bots,
  dispatches,
  onAddKnowledge,
  onUndoMemory,
  onSaveMemory,
  onReflect,
  onReadEvolution,
  onRevertEvolution,
  requestedGrowthId,
  animationDurationMs,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly bot: BotRecord;
  readonly bots?: readonly BotRecord[];
  readonly dispatches: readonly BotDispatchRequest[];
  readonly onAddKnowledge: (fileName: string, content: string) => Promise<boolean>;
  readonly onUndoMemory: (memoryId: BotMemoryId) => Promise<void>;
  readonly onSaveMemory?:
    | ((input: Omit<BotUpsertMemoryInput, "botId">) => Promise<boolean>)
    | undefined;
  readonly onReflect?: (() => Promise<boolean | null>) | undefined;
  readonly onReadEvolution?: ((eventId: string) => Promise<BotEvolutionEvent | null>) | undefined;
  readonly onRevertEvolution?: ((eventId: string) => Promise<boolean>) | undefined;
  readonly requestedGrowthId?: string | undefined;
  readonly animationDurationMs?: number;
}) {
  const gt = useGT();
  const { durationMs: configuredDurationMs } = usePanelAnimationSettings();
  const effectiveDurationMs = animationDurationMs ?? configuredDurationMs;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [activeTab, setActiveTab] = useState<DrawerTab>(requestedGrowthId ? "growth" : "overview");
  const [memoryEditor, setMemoryEditor] = useState<BotMemoryEntry | null>();
  const [category, setCategory] = useState<BotMemoryCategory | "all">("all");
  const { categories, sources } = useBotGrowthLabels();
  const visibleMemories = bot.memories.filter(
    (entry) => category === "all" || (entry.category ?? "fact") === category,
  );
  const [soulExpanded, setSoulExpanded] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [docName, setDocName] = useState("");
  const [docContent, setDocContent] = useState("");
  const [savingKnowledge, setSavingKnowledge] = useState(false);
  const [knowledgeError, setKnowledgeError] = useState<string | null>(null);
  const [undoingMemoryId, setUndoingMemoryId] = useState<BotMemoryId | null>(null);

  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget(gt("工作目录")),
  });

  const soulText = bot.soul.trim();
  const soulCollapsible =
    soulText.length > MAX_COLLAPSED_SOUL_CHARS ||
    soulText.split("\n").length > MAX_COLLAPSED_SOUL_LINES;

  const recentDispatches = dispatches
    .filter(
      (entry) =>
        entry.botId === bot.id || (entry.source.kind === "bot" && entry.source.botId === bot.id),
    )
    .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, MAX_RECENT_DISPATCHES);

  const dispatchStatusMeta = (status: BotDispatchRequest["status"]) => {
    switch (status) {
      case "running":
        return { label: gt("正在回复"), badgeVariant: "info" as const };
      case "paused":
        return { label: gt("已暂停"), badgeVariant: "secondary" as const };
      case "needs_confirmation":
        return { label: gt("待确认"), badgeVariant: "warning" as const };
      case "completed":
        return { label: gt("已回复"), badgeVariant: "success" as const };
      case "failed":
        return { label: gt("执行失败"), badgeVariant: "error" as const };
      case "cancelled":
        return { label: gt("已取消"), badgeVariant: "secondary" as const };
    }
  };

  const handleCreateSubmit = async () => {
    const trimmedName = docName.trim();
    if (!trimmedName || savingKnowledge) return;
    setKnowledgeError(null);
    setSavingKnowledge(true);
    try {
      const ok = await onAddKnowledge(trimmedName, docContent);
      if (ok) {
        setDocName("");
        setDocContent("");
        setCreateOpen(false);
      } else {
        setKnowledgeError(gt("写入知识库失败，请检查连接后重试。"));
      }
    } catch {
      setKnowledgeError(gt("写入知识库失败，请检查连接后重试。"));
    } finally {
      setSavingKnowledge(false);
    }
  };

  const handleFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || savingKnowledge) return;
    setKnowledgeError(null);
    setSavingKnowledge(true);
    try {
      const text = await file.text();
      const ok = await onAddKnowledge(file.name, text);
      if (!ok) {
        setKnowledgeError(gt("上传知识库文件失败，请检查连接后重试。"));
      }
    } catch {
      setKnowledgeError(gt("上传知识库文件失败，请检查连接后重试。"));
    } finally {
      setSavingKnowledge(false);
    }
  };

  const handleUndo = async (memoryId: BotMemoryId) => {
    if (undoingMemoryId) return;
    setUndoingMemoryId(memoryId);
    try {
      await onUndoMemory(memoryId);
    } finally {
      setUndoingMemoryId(null);
    }
  };

  const tabs: ReadonlyArray<{
    readonly id: DrawerTab;
    readonly label: string;
    readonly count?: number;
  }> = [
    { id: "overview", label: gt("概览") },
    { id: "knowledge", label: gt("知识库"), count: bot.knowledgeFiles.length },
    { id: "memory", label: gt("记忆"), count: bot.memories.length },
    ...(onReadEvolution ? [{ id: "growth" as const, label: gt("Growth history") }] : []),
  ];

  return (
    <RightPanelSheet animationDurationMs={effectiveDurationMs} open={open} onClose={onClose}>
      <Tabs.Root
        value={activeTab}
        onValueChange={setActiveTab}
        className="flex h-full min-h-0 flex-col bg-card text-foreground"
      >
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-border/70 px-4">
          <h2 className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
            <BotAvatar {...bot} size="compact" />
            <span className="truncate">{bot.name}</span>
            <span className="shrink-0">
              · <T>详情</T>
            </span>
          </h2>
          <Button size="icon-xs" variant="ghost" onClick={onClose} aria-label={gt("关闭详情")}>
            <XIcon className="size-3.5" />
          </Button>
        </div>

        <Tabs.List
          aria-label={gt("Bot 详情标签")}
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-border/70 px-3 text-xs font-medium"
        >
          {tabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <Tabs.Tab
                key={tab.id}
                value={tab.id}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 border-b-2 px-2.5 py-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  selected
                    ? "border-foreground text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined ? (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-3xs leading-none tabular-nums",
                      selected
                        ? "bg-foreground/10 text-foreground"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {tab.count}
                  </span>
                ) : null}
              </Tabs.Tab>
            );
          })}
        </Tabs.List>

        <Tabs.Panel value={activeTab} className="min-h-0 flex-1 overflow-y-auto p-4 text-xs">
          {activeTab === "overview" ? (
            <div className="space-y-4">
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-2xs font-semibold tracking-wide text-muted-foreground">
                    <T>人设与职责（SOUL）</T>
                  </h3>
                  {soulCollapsible ? (
                    <button
                      type="button"
                      onClick={() => setSoulExpanded((prev) => !prev)}
                      className="cursor-pointer text-2xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      {soulExpanded ? <T>收起</T> : <T>展开全文</T>}
                    </button>
                  ) : null}
                </div>
                {soulText ? (
                  <p
                    className={cn(
                      "rounded-lg bg-muted/50 px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap text-foreground/90",
                      soulCollapsible && !soulExpanded && "line-clamp-4",
                    )}
                  >
                    {soulText}
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    <T>暂未设置人设说明</T>
                  </p>
                )}
              </section>

              <section className="space-y-2.5 border-t border-border/60 pt-4">
                <h3 className="text-2xs font-semibold tracking-wide text-muted-foreground">
                  <T>触发器与工作目录</T>
                </h3>
                <div className="space-y-2">
                  {bot.triggers.map((trigger) => (
                    <div key={trigger.id} className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-foreground/90">{trigger.label}</div>
                        {trigger.cronExpr ? (
                          <div className="font-mono text-2xs text-muted-foreground">
                            {trigger.cronExpr}
                          </div>
                        ) : null}
                      </div>
                      <Switch checked={trigger.enabled} disabled aria-label={trigger.label} />
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-1.5">
                  <FolderOpenIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <Tooltip>
                    <TooltipTrigger
                      tabIndex={-1}
                      render={
                        <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground" />
                      }
                    >
                      {bot.workspaceDir}
                    </TooltipTrigger>
                    <TooltipPopup>{bot.workspaceDir}</TooltipPopup>
                  </Tooltip>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(bot.workspaceDir, undefined)}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-2xs font-medium text-foreground/80 hover:text-foreground"
                  >
                    {isCopied ? (
                      <>
                        <CheckIcon className="size-3 text-success" />
                        <T>已复制</T>
                      </>
                    ) : (
                      <>
                        <CopyIcon className="size-3" />
                        <T>复制</T>
                      </>
                    )}
                  </button>
                </div>
              </section>

              <section className="space-y-2 border-t border-border/60 pt-4">
                <h3 className="text-2xs font-semibold tracking-wide text-muted-foreground">
                  <T>最近协作调度</T>
                </h3>
                {recentDispatches.length === 0 ? (
                  <p className="text-muted-foreground">
                    <T>暂无协作调度记录</T>
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {recentDispatches.map((entry) => {
                      const statusMeta = dispatchStatusMeta(entry.status);
                      const sourceBotId =
                        entry.source.kind === "bot" ? entry.source.botId : undefined;
                      const isOutgoing = sourceBotId === bot.id;
                      const otherBotId = isOutgoing ? entry.botId : sourceBotId;
                      const otherBot = bots?.find((candidate) => candidate.id === otherBotId);
                      const summaryText = entry.summary.trim() || gt("无摘要");
                      return (
                        <div
                          key={entry.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/70 px-2.5 py-1.5"
                        >
                          {entry.source.kind === "project" ? (
                            <span
                              aria-hidden
                              className="grid size-5 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"
                            >
                              <MessagesSquareIcon className="size-3.5" />
                            </span>
                          ) : (
                            <BotAvatar {...otherBot} size="compact" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="shrink-0 font-medium text-foreground">
                                {entry.mode === "ask" ? <T>询问</T> : <T>转交</T>}
                              </span>
                              <span className="min-w-0 truncate text-muted-foreground">
                                {isOutgoing
                                  ? `@${entry.botName} · ${summaryText}`
                                  : otherBot
                                    ? `@${otherBot.name} · ${summaryText}`
                                    : summaryText}
                              </span>
                            </div>
                          </div>
                          <Badge variant={statusMeta.badgeVariant} size="sm">
                            {statusMeta.label}
                          </Badge>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <div className="border-t border-border/60 pt-3">
                <Link
                  to="/settings/bots"
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Settings2Icon className="size-3.5" />
                  <T>前往 Bot 管理</T>
                  <ArrowUpRightIcon className="size-3" />
                </Link>
              </div>
            </div>
          ) : null}

          {activeTab === "knowledge" ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                  <FileTextIcon className="size-3.5 text-muted-foreground" />
                  <T>知识资料区（knowledge/）</T>
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".md,.txt,.sql,.json,.csv,.yaml,.yml"
                    className="hidden"
                    onChange={(e) => void handleFileUpload(e)}
                  />
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={savingKnowledge}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <UploadIcon className="size-3" />
                    <T>上传</T>
                  </Button>
                  <Button
                    size="xs"
                    variant={createOpen ? "secondary" : "outline"}
                    aria-expanded={createOpen}
                    onClick={() => {
                      setCreateOpen((prev) => !prev);
                      setKnowledgeError(null);
                    }}
                  >
                    {createOpen ? (
                      <T>收起</T>
                    ) : (
                      <>
                        <PlusIcon className="size-3" />
                        <T>新建</T>
                      </>
                    )}
                  </Button>
                </div>
              </div>

              {createOpen ? (
                <div className="space-y-2 rounded-xl border border-border/80 bg-muted/35 p-3">
                  <Input
                    size="sm"
                    placeholder={gt("文件名（如 口径定义.md）")}
                    value={docName}
                    disabled={savingKnowledge}
                    onChange={(e) => setDocName(e.target.value)}
                  />
                  <Textarea
                    rows={4}
                    placeholder={gt("粘贴文本内容...")}
                    value={docContent}
                    disabled={savingKnowledge}
                    onChange={(e) => setDocContent(e.target.value)}
                  />
                  <div className="flex items-center justify-end gap-1.5">
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={savingKnowledge}
                      onClick={() => {
                        setCreateOpen(false);
                        setKnowledgeError(null);
                      }}
                    >
                      <T>取消</T>
                    </Button>
                    <Button
                      size="xs"
                      onClick={() => void handleCreateSubmit()}
                      disabled={!docName.trim() || savingKnowledge}
                    >
                      <PlusIcon className="size-3" />
                      {savingKnowledge ? <T>写入中…</T> : <T>写入知识库</T>}
                    </Button>
                  </div>
                </div>
              ) : null}

              {knowledgeError ? (
                <p role="alert" className="text-xs text-destructive">
                  {knowledgeError}
                </p>
              ) : null}

              {bot.knowledgeFiles.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/80 px-3 py-5 text-center text-muted-foreground">
                  <T>暂无资料（支持上传课件、指标口径 SQL 或说明文档）</T>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {bot.knowledgeFiles.map((fileName) => (
                    <div
                      key={fileName}
                      className="flex items-center gap-2 rounded-lg border border-border/80 bg-background/70 px-2.5 py-1.5"
                    >
                      <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate font-mono text-2xs text-foreground">
                        {fileName}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {activeTab === "memory" ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground">
                  <T>长期记忆（MEMORY.md）</T>
                </span>
                <span className="text-2xs text-muted-foreground">
                  <T>
                    共 <Var>{bot.memories.length}</Var> 条
                  </T>
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <select
                  value={category}
                  aria-label={gt("Filter by memory category")}
                  className="rounded-md border bg-background px-2 py-1"
                  onChange={(event) =>
                    setCategory(
                      memoryCategories.find((value) => value === event.target.value) ?? "all",
                    )
                  }
                >
                  <option value="all">{gt("All categories")}</option>
                  {memoryCategories.map((value) => (
                    <option key={value} value={value}>
                      {categories[value]}
                    </option>
                  ))}
                </select>
                {onSaveMemory && (
                  <Button variant="outline" size="xs" onClick={() => setMemoryEditor(null)}>
                    <T>Add memory</T>
                  </Button>
                )}
              </div>
              {onSaveMemory && memoryEditor !== undefined && (
                <BotMemoryForm
                  key={memoryEditor?.id ?? "new"}
                  memory={memoryEditor}
                  onSave={onSaveMemory}
                  onCancel={() => setMemoryEditor(undefined)}
                />
              )}
              {visibleMemories.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/80 px-3 py-5 text-center text-muted-foreground">
                  <T>暂无长期记忆记录</T>
                </div>
              ) : (
                <div className="space-y-2">
                  {visibleMemories.map((memory) => (
                    <div
                      key={memory.id}
                      className="space-y-1.5 rounded-xl border border-border/70 bg-background/70 p-3"
                    >
                      <div className="leading-relaxed whitespace-pre-wrap text-foreground">
                        {memory.text}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                        <span>
                          {categories[memory.category ?? "fact"]} ·{" "}
                          {memory.origin ? sources[memory.origin] : memory.source}
                        </span>
                        {memory.undoable && onSaveMemory && (
                          <Button variant="ghost" size="xs" onClick={() => setMemoryEditor(memory)}>
                            <T>Edit memory</T>
                          </Button>
                        )}
                        {memory.undoable && (!onReadEvolution || onSaveMemory) ? (
                          <button
                            type="button"
                            disabled={undoingMemoryId === memory.id}
                            className="cursor-pointer font-medium text-primary hover:underline disabled:opacity-50"
                            onClick={() => void handleUndo(memory.id)}
                          >
                            <T>撤销</T>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}
          {activeTab === "growth" && onReadEvolution && (
            <BotGrowthTimeline
              events={bot.evolutionEvents ?? []}
              autoEnabled={bot.autoEvolutionEnabled !== false}
              {...(requestedGrowthId ? { requestedEventId: requestedGrowthId } : {})}
              {...(onReflect ? { onReflect } : {})}
              onRead={onReadEvolution}
              {...(onRevertEvolution ? { onRevert: onRevertEvolution } : {})}
            />
          )}
        </Tabs.Panel>
      </Tabs.Root>
    </RightPanelSheet>
  );
}
