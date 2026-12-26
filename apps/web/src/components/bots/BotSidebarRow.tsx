import type { BotDispatchRequest, BotRecord, BotSession, ProjectId } from "@t3tools/contracts";
import { deriveBotSidebarStatus } from "@t3tools/shared/botWorkStatus";
import { useGT, useMessages } from "gt-react";
import {
  ArchiveIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleDashedIcon,
  ClockIcon,
  FolderInputIcon,
  MessageSquarePlusIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  PlayIcon,
  Settings2Icon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { BotAvatar } from "./BotAvatar";
import {
  formatBotProviderBadgeTooltip,
  type BotProviderBadgeInfo,
} from "./botSidebarProviderBadge";
import {
  botCollaborationLabels,
  getBotConversationArchiveBlockReason,
  isBotConversationRunning,
  matchesBotConversationQuery,
  partitionBotSidebarConversations,
  selectBotBatchArchivableConversations,
  type BotConversation,
  type BotConversationArchiveBlockReason,
} from "./botConversations";
import type { BotSidebarGroup } from "./botSidebarPrefs";

function QueuedIndicator({
  tasks,
}: {
  tasks: readonly { readonly queueAheadCount?: number | undefined }[];
}) {
  const gt = useGT();
  const ahead = tasks[0]?.queueAheadCount;
  const label =
    tasks.length === 1 && ahead !== undefined && ahead > 0
      ? gt("{count, plural, one {queued, {count} ahead} other {queued, {count} ahead}}", {
          count: ahead,
        })
      : gt("{count, plural, one {{count} queued} other {{count} queued}}", { count: tasks.length });
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <span
          role="img"
          aria-label={label}
          data-conversation-status="queued"
          className="inline-flex shrink-0 items-center gap-0.5 text-3xs text-warning"
        >
          <ClockIcon aria-hidden className="size-3" strokeWidth={2.5} />
          {tasks.length > 1 ? tasks.length : null}
        </span>
      }
    />
  );
}

interface VirtualPointAnchor {
  getBoundingClientRect: () => DOMRect;
}

function focusRenameInput(input: HTMLInputElement | null) {
  if (!input) return;
  input.focus();
  input.select();
}

function getArchiveBlockLabel(
  reason: BotConversationArchiveBlockReason,
  gt: ReturnType<typeof useGT>,
): string {
  switch (reason) {
    case "main":
      return gt("主对话不可归档");
    case "running":
      return gt("正在执行中，暂不可归档");
    case "queued":
      return gt("排队中，暂不可归档");
    case "needs_confirmation":
      return gt("待确认，暂不可归档");
    case "paused":
      return gt("任务未结束，暂不可归档");
    case "empty":
      return gt("空白对话无需归档");
  }
}

function BotProviderBadgeChip({
  info,
  paused,
  selected,
  now,
}: {
  info: BotProviderBadgeInfo;
  paused: boolean;
  selected: boolean;
  now: number;
}) {
  const gt = useGT();
  const tooltip = formatBotProviderBadgeTooltip(info, now, gt);
  const isMuted = info.kind !== "provider" || info.unavailable;
  const hasShortLabel = info.kind === "provider" && info.shortLabel !== null;

  return (
    <SharedTooltipTrigger
      label={tooltip}
      render={
        <span
          aria-hidden
          data-bot-provider-badge={info.kind}
          data-bot-provider-label={
            info.kind === "provider" ? (info.shortLabel ?? undefined) : undefined
          }
          data-bot-provider-unavailable={isMuted ? "true" : undefined}
          className={cn(
            "pointer-events-auto absolute -right-1.5 -bottom-1 inline-flex h-3.5 items-center justify-center rounded-full border ring-1 select-none",
            selected ? "ring-sidebar-row-active" : "ring-sidebar",
            hasShortLabel ? "gap-px px-0.5" : "w-3.5",
            isMuted
              ? "border-border/70 bg-muted text-muted-foreground"
              : "border-border/80 bg-card text-foreground",
            paused && "grayscale-65 opacity-80",
          )}
        >
          {info.kind === "provider" ? (
            <>
              <ProviderInstanceIcon
                driverKind={info.driverKind}
                displayName={info.displayName}
                accentColor={info.accentColor}
                acpRegistryAgentId={info.acpRegistryAgentId}
                acpRegistryIconUrl={info.acpRegistryIconUrl}
                showBadge={false}
                size="compact"
                className="size-2.25"
                iconClassName="size-2.25"
              />
              {hasShortLabel ? (
                <span className="pr-px text-4xs leading-none font-bold tracking-tight tabular-nums">
                  {info.shortLabel}
                </span>
              ) : null}
            </>
          ) : (
            <CircleDashedIcon aria-hidden className="size-2.25 shrink-0" />
          )}
        </span>
      }
    />
  );
}

export function BotSidebarRow({
  bot,
  summary,
  latestAt,
  now = 0,
  providerBadge,
  dispatches,
  conversations,
  archivedConversations = [],
  directory,
  projects,
  selectedId,
  searchQuery = "",
  onOpenConversation,
  active,
  onOpen,
  pinned = false,
  unreadCount = 0,
  unreadConversationIds,
  groups = [],
  currentGroupId = null,
  onTogglePin,
  onAssignGroup,
  onStartCreateGroup,
  onToggleRead,
  onNewThread,
  onOpenInspector,
  onTogglePaused,
  onDelete,
  canArchive = false,
  archiveBusy = false,
  onArchiveConversation,
  onRestoreConversation,
  onBatchArchiveConversations,
  onRenameSession,
  onDeleteSession,
}: {
  bot: BotRecord;
  summary: string;
  latestAt: string;
  now?: number;
  providerBadge?: BotProviderBadgeInfo;
  dispatches: readonly BotDispatchRequest[];
  conversations: readonly BotConversation[];
  archivedConversations?: readonly BotConversation[];
  directory: readonly BotRecord[];
  projects: ReadonlyMap<ProjectId, string>;
  selectedId: string | undefined;
  searchQuery?: string | undefined;
  onOpenConversation: (entry: BotConversation) => void;
  active: boolean;
  onOpen: () => void;
  pinned?: boolean;
  unreadCount?: number;
  unreadConversationIds?: ReadonlySet<string>;
  groups?: readonly BotSidebarGroup[];
  currentGroupId?: string | null;
  onTogglePin?: () => void;
  onAssignGroup?: (groupId: string | null) => void;
  onStartCreateGroup?: () => void;
  onToggleRead?: (markUnread: boolean) => void;
  onNewThread?: () => void;
  onOpenInspector?: () => void;
  onTogglePaused?: () => void;
  onDelete?: () => void;
  canArchive?: boolean;
  archiveBusy?: boolean;
  onArchiveConversation?: (entry: BotConversation) => void;
  onRestoreConversation?: (entry: BotConversation) => void;
  onBatchArchiveConversations?: (entries: readonly BotConversation[]) => void;
  onRenameSession?: (session: BotSession, nextTitle: string) => void;
  onDeleteSession?: (session: BotSession) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const [showAllConversations, setShowAllConversations] = useState(false);
  const [archivedExpanded, setArchivedExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [contextAnchor, setContextAnchor] = useState<VirtualPointAnchor | null>(null);
  const [subMenuState, setSubMenuState] = useState<{
    readonly entry: BotConversation;
    readonly anchor: VirtualPointAnchor;
  } | null>(null);
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const sidebarStatus = deriveBotSidebarStatus({
    bot,
    dispatches,
    summary: summary || gt("暂无消息"),
    directory,
    projects,
  });
  const needsConfirmation = sidebarStatus.kind === "needs_confirmation";
  const status =
    sidebarStatus.kind === "needs_confirmation"
      ? "needs_confirmation"
      : sidebarStatus.kind === "running"
        ? "running"
        : bot.paused
          ? "paused"
          : null;
  const relativeTime = (timestamp: string) => formatRelativeTimeLabel(timestamp, undefined, m);

  const previewText = sidebarStatus.text;
  const collaborationFallback = {
    project: gt("项目"),
    bot: gt("Bot"),
    title: gt("协作会话"),
    taskTitle: gt("协作任务"),
  };
  const getEntryTitle = (entry: BotConversation) =>
    entry.kind === "direct"
      ? { title: entry.session.title, sourceName: undefined, summary: undefined }
      : {
          ...botCollaborationLabels(entry, directory, projects, collaborationFallback),
          summary: entry.latest.summary,
        };
  const searchActive = searchQuery.trim().length > 0;
  const { mainEntry, visibleEntries, hiddenCount, canCollapse } = partitionBotSidebarConversations(
    conversations,
    selectedId,
    showAllConversations,
    expanded ? undefined : 0,
    unreadConversationIds,
    bot.paused,
  );
  const matchedActiveEntries = searchActive
    ? conversations.filter((entry) => {
        if (entry.id === mainEntry?.id) return false;
        const info = getEntryTitle(entry);
        return matchesBotConversationQuery(searchQuery, [
          info.title,
          info.sourceName,
          info.summary,
        ]);
      })
    : [];
  const matchedArchivedEntries = searchActive
    ? archivedConversations.filter((entry) => {
        const info = getEntryTitle(entry);
        return matchesBotConversationQuery(searchQuery, [
          info.title,
          info.sourceName,
          info.summary,
        ]);
      })
    : [];
  const displayedActiveEntries = searchActive ? matchedActiveEntries : visibleEntries;
  const displayedArchivedEntries = searchActive ? matchedArchivedEntries : archivedConversations;
  const showArchivedInline =
    (searchActive && matchedArchivedEntries.length > 0) ||
    (!searchActive && expanded && archivedExpanded && archivedConversations.length > 0);
  const hasSubConversations =
    visibleEntries.length > 0 || hiddenCount > 0 || canCollapse || archivedConversations.length > 0;
  const batchArchivable =
    canArchive && onBatchArchiveConversations
      ? selectBotBatchArchivableConversations(conversations, mainEntry?.id, unreadConversationIds)
      : [];
  const showBatchArchive = batchArchivable.length > 0;
  const isMainSelected = active && (!selectedId || selectedId === mainEntry?.id);
  const isSubSelected = active && !isMainSelected;
  const showActionsAlways = expanded || menuOpen;
  const actionSpacerClass = hasSubConversations ? "min-w-12" : "min-w-6";

  const canOpenSubContextMenu = (entry: BotConversation) => {
    if (entry.kind === "direct") {
      return Boolean(
        onRenameSession ||
        (entry.id !== mainEntry?.id && onDeleteSession) ||
        (canArchive && onArchiveConversation),
      );
    }
    return Boolean(canArchive && onArchiveConversation);
  };

  const commitRename = (session: BotSession) => {
    const nextTitle = renameDraft.trim();
    setRenamingSessionId(null);
    if (!nextTitle || nextTitle === session.title) return;
    onRenameSession?.(session, nextTitle);
  };

  const openContextMenu = (clientX: number, clientY: number) => {
    setSubMenuState(null);
    setContextAnchor({
      getBoundingClientRect: () =>
        DOMRect.fromRect({ x: clientX, y: clientY, width: 0, height: 0 }),
    });
    setMenuOpen(true);
  };

  const openSubContextMenu = (entry: BotConversation, clientX: number, clientY: number) => {
    if (!canOpenSubContextMenu(entry)) return;
    setMenuOpen(false);
    setSubMenuState({
      entry,
      anchor: {
        getBoundingClientRect: () =>
          DOMRect.fromRect({ x: clientX, y: clientY, width: 0, height: 0 }),
      },
    });
  };

  return (
    <li className="group/bot-row min-w-0 list-none">
      <div
        onContextMenu={(event) => {
          event.preventDefault();
          openContextMenu(event.clientX, event.clientY);
        }}
        className={cn(
          "relative flex items-center rounded-xl text-sidebar-foreground transition-colors hover:bg-sidebar-row-hover",
          isMainSelected && "bg-sidebar-row-active hover:bg-sidebar-row-active",
          isSubSelected && "bg-sidebar-row-hover/55 ring-1 ring-inset ring-sidebar-border/80",
          bot.paused && !active && "opacity-65",
        )}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.75 text-left focus-visible:outline-ring"
          aria-current={isMainSelected ? "page" : undefined}
          onClick={onOpen}
        >
          <BotAvatar
            {...bot}
            size="md"
            status={status}
            cornerBadge={
              providerBadge ? (
                <BotProviderBadgeChip
                  info={providerBadge}
                  paused={bot.paused}
                  selected={isMainSelected}
                  now={now}
                />
              ) : null
            }
          />

          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center justify-between gap-1.5">
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className="truncate text-sm font-semibold">{bot.name}</span>
                {bot.roleTitle ? (
                  <span
                    className={cn(
                      "max-w-22 shrink-0 truncate rounded-sm border border-border/70 px-1.5 py-0.5 text-2xs leading-none font-medium text-muted-foreground",
                      isMainSelected ? "bg-sidebar" : "bg-card",
                    )}
                  >
                    {bot.roleTitle}
                  </span>
                ) : null}
              </span>
              <span
                className={cn(
                  "shrink-0 text-right text-2xs text-sidebar-muted-foreground/80 tabular-nums",
                  showActionsAlways
                    ? cn("invisible", actionSpacerClass)
                    : cn(
                        "pointer-coarse:invisible pointer-fine:group-hover/bot-row:invisible pointer-fine:group-focus-within/bot-row:invisible",
                        hasSubConversations
                          ? "pointer-coarse:min-w-12 pointer-fine:group-hover/bot-row:min-w-12 pointer-fine:group-focus-within/bot-row:min-w-12"
                          : "pointer-coarse:min-w-6 pointer-fine:group-hover/bot-row:min-w-6 pointer-fine:group-focus-within/bot-row:min-w-6",
                      ),
                )}
              >
                {needsConfirmation ? (
                  <span className="inline-flex h-4.5 items-center rounded-full bg-warning/15 px-1.5 text-3xs font-semibold text-warning">
                    {gt("待确认")}
                  </span>
                ) : (
                  <span className="inline-flex items-center justify-end gap-1 whitespace-nowrap">
                    <span>{relativeTime(latestAt)}</span>
                    {unreadCount > 0 ? (
                      <span
                        role="img"
                        aria-label={gt("{count} 条未读", { count: unreadCount })}
                        data-row-unread="true"
                        className="grid h-4 min-w-4 shrink-0 place-items-center rounded-full bg-info px-1 text-3xs leading-none font-bold text-white tabular-nums"
                      >
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </span>
                    ) : null}
                  </span>
                )}
              </span>
            </span>

            <span
              className={cn(
                "mt-0.5 flex items-center gap-1 truncate text-xs",
                unreadCount > 0
                  ? "font-medium text-sidebar-foreground"
                  : "text-sidebar-muted-foreground",
              )}
            >
              {pinned && !needsConfirmation ? (
                <PinIcon
                  aria-label={gt("已置顶")}
                  className="size-3 shrink-0 text-sidebar-muted-foreground/70"
                />
              ) : null}
              <span className="truncate">{previewText}</span>
            </span>
          </span>
        </button>

        <div
          className={cn(
            "absolute top-1.5 right-1.5 z-10 flex items-center gap-0.5 rounded-md transition-opacity",
            !showActionsAlways &&
              "pointer-events-none opacity-0 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 pointer-fine:group-hover/bot-row:pointer-events-auto pointer-fine:group-hover/bot-row:opacity-100 pointer-fine:group-focus-within/bot-row:pointer-events-auto pointer-fine:group-focus-within/bot-row:opacity-100",
          )}
        >
          {hasSubConversations ? (
            <button
              type="button"
              aria-label={gt("对话列表 · {name}", { name: bot.name })}
              aria-expanded={expanded}
              onClick={() => {
                const next = !expanded;
                setExpanded(next);
                if (!next) {
                  setShowAllConversations(false);
                  setArchivedExpanded(false);
                }
              }}
              className="grid size-5.5 shrink-0 cursor-pointer place-items-center rounded-sm text-sidebar-muted-foreground hover:bg-card hover:text-sidebar-foreground focus-visible:outline-ring"
            >
              {expanded ? (
                <ChevronDownIcon aria-hidden className="size-3.5" />
              ) : (
                <ChevronRightIcon aria-hidden className="size-3.5" />
              )}
            </button>
          ) : null}

          <Menu
            open={menuOpen}
            onOpenChange={(open) => {
              setMenuOpen(open);
              if (!open) setContextAnchor(null);
            }}
          >
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={gt("更多操作 · {name}", { name: bot.name })}
                  onClick={() => setContextAnchor(null)}
                  className="grid size-5.5 shrink-0 place-items-center rounded-sm text-sidebar-muted-foreground hover:bg-card hover:text-sidebar-foreground focus-visible:outline-ring"
                />
              }
            >
              <MoreHorizontalIcon className="size-3.5" />
            </MenuTrigger>
            <MenuPopup align="end" anchor={contextAnchor ?? undefined}>
              {onTogglePin ? (
                <MenuItem onClick={onTogglePin}>
                  {pinned ? <PinOffIcon /> : <PinIcon />}
                  {pinned ? gt("取消置顶") : gt("置顶对话")}
                </MenuItem>
              ) : null}
              {onToggleRead ? (
                <MenuItem onClick={() => onToggleRead(unreadCount === 0)}>
                  <CheckIcon />
                  {unreadCount > 0 ? gt("标为已读") : gt("标为未读")}
                </MenuItem>
              ) : null}
              {onNewThread ? (
                <MenuItem onClick={onNewThread}>
                  <MessageSquarePlusIcon />
                  {gt("新对话")}
                </MenuItem>
              ) : null}
              {onOpenInspector ? (
                <MenuItem onClick={onOpenInspector}>
                  <Settings2Icon />
                  {gt("打开配置与详情")}
                </MenuItem>
              ) : null}

              {onAssignGroup ? (
                <MenuSub>
                  <MenuSubTrigger>
                    <FolderInputIcon />
                    {gt("移入分组")}
                  </MenuSubTrigger>
                  <MenuSubPopup>
                    {groups.map((group) => {
                      const inGroup = group.id === currentGroupId;
                      return (
                        <MenuItem
                          key={group.id}
                          onClick={() => onAssignGroup(inGroup ? null : group.id)}
                        >
                          <CheckIcon className={cn(!inGroup && "opacity-0")} />
                          <span className="truncate">{group.name}</span>
                        </MenuItem>
                      );
                    })}
                    {groups.length > 0 && currentGroupId ? (
                      <>
                        <MenuSeparator />
                        <MenuItem onClick={() => onAssignGroup(null)}>
                          {gt("移出当前分组")}
                        </MenuItem>
                      </>
                    ) : null}
                    {onStartCreateGroup ? (
                      <>
                        {groups.length > 0 ? <MenuSeparator /> : null}
                        <MenuItem onClick={onStartCreateGroup}>{gt("新建分组…")}</MenuItem>
                      </>
                    ) : null}
                  </MenuSubPopup>
                </MenuSub>
              ) : null}

              {showBatchArchive ? (
                <MenuItem
                  disabled={archiveBusy}
                  onClick={() => onBatchArchiveConversations?.(batchArchivable)}
                >
                  <ArchiveIcon />
                  {gt("归档全部已看完的旧会话 ({count})", { count: batchArchivable.length })}
                </MenuItem>
              ) : null}

              {archivedConversations.length > 0 ? (
                <MenuSub>
                  <MenuSubTrigger>
                    <ArchiveIcon />
                    {gt("已归档（{count}）", { count: archivedConversations.length })}
                  </MenuSubTrigger>
                  <MenuSubPopup className="max-h-72 w-64 overflow-y-auto">
                    {archivedConversations.map((entry) => {
                      const { title } = getEntryTitle(entry);
                      return (
                        <MenuItem
                          key={entry.id}
                          onClick={() => onOpenConversation(entry)}
                          className="justify-between"
                        >
                          <span className="flex min-w-0 flex-1 items-center gap-2 text-muted-foreground">
                            <ArchiveIcon className="size-3.5 shrink-0" />
                            <span className="truncate">{title}</span>
                          </span>
                          {canArchive && onRestoreConversation ? (
                            <button
                              type="button"
                              disabled={archiveBusy}
                              aria-label={gt("恢复 {title}", { title })}
                              onClick={(event) => {
                                event.stopPropagation();
                                onRestoreConversation(entry);
                              }}
                              className="ms-2 shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-2xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
                            >
                              {gt("恢复")}
                            </button>
                          ) : null}
                        </MenuItem>
                      );
                    })}
                  </MenuSubPopup>
                </MenuSub>
              ) : null}

              {onTogglePaused ? (
                <>
                  <MenuSeparator />
                  <MenuItem onClick={onTogglePaused}>
                    {bot.paused ? <PlayIcon /> : <PauseIcon />}
                    {bot.paused ? gt("恢复运行") : gt("暂停 Bot")}
                  </MenuItem>
                </>
              ) : null}

              {onDelete ? (
                <MenuItem variant="destructive" onClick={onDelete}>
                  <Trash2Icon />
                  {gt("删除 Bot")}
                </MenuItem>
              ) : null}
            </MenuPopup>
          </Menu>
        </div>
      </div>

      {displayedActiveEntries.length > 0 ||
      (displayedArchivedEntries.length > 0 && (searchActive || expanded)) ? (
        <ul className="ms-[27px] my-0.5 space-y-0.5 border-s border-sidebar-border ps-2.5">
          {displayedActiveEntries.map((entry) => {
            const { title } = getEntryTitle(entry);
            const selected = entry.id === selectedId;
            const entryRunning = isBotConversationRunning(entry);
            const queued =
              entry.kind === "collaboration"
                ? entry.queuedDispatches
                : entry.session.queuedMessages?.filter((item) => !item.held);
            const entryUnread = unreadConversationIds?.has(entry.id) ?? false;
            const archiveBlockReason = getBotConversationArchiveBlockReason(entry, mainEntry?.id);
            const showHoverArchive =
              canArchive && Boolean(onArchiveConversation) && archiveBlockReason === null;
            const isSubMenuTarget = subMenuState?.entry.id === entry.id;
            const isRenaming = entry.kind === "direct" && renamingSessionId === entry.id;
            if (isRenaming) {
              return (
                <li key={entry.id}>
                  <div className="flex h-7 items-center rounded-lg border border-ring bg-card px-2">
                    <input
                      ref={focusRenameInput}
                      type="text"
                      value={renameDraft}
                      aria-label={gt("重命名对话")}
                      onChange={(event) => setRenameDraft(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          commitRename(entry.session);
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          setRenamingSessionId(null);
                        }
                      }}
                      onBlur={() => commitRename(entry.session)}
                      className="w-full min-w-0 bg-transparent text-xs text-foreground outline-none"
                    />
                  </div>
                </li>
              );
            }
            return (
              <li key={entry.id}>
                <div
                  className="group/sub-row relative flex min-w-0 items-center"
                  onContextMenu={(event) => {
                    if (!canOpenSubContextMenu(entry)) return;
                    event.preventDefault();
                    openSubContextMenu(entry, event.clientX, event.clientY);
                  }}
                >
                  <button
                    type="button"
                    aria-current={selected ? "page" : undefined}
                    className={cn(
                      "flex w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-xs hover:bg-sidebar-row-hover focus-visible:outline-ring",
                      selected
                        ? "bg-sidebar-row-active font-medium text-sidebar-foreground"
                        : "text-sidebar-muted-foreground",
                      isSubMenuTarget && "bg-sidebar-row-hover",
                    )}
                    onClick={() => onOpenConversation(entry)}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-1.5">
                      {entryRunning ? (
                        <span
                          role="img"
                          aria-label={gt("正在执行")}
                          data-conversation-status="running"
                          className="size-2.5 shrink-0 rounded-full border-2 border-success"
                        />
                      ) : null}
                      {!bot.paused && queued && queued.length > 0 ? (
                        <QueuedIndicator tasks={queued} />
                      ) : null}
                      {entryUnread ? (
                        <span
                          role="img"
                          aria-label={gt("未读")}
                          data-conversation-status="unread"
                          className="size-1.75 shrink-0 rounded-full bg-info"
                        />
                      ) : null}
                      <span className="min-w-0 truncate">{title}</span>
                      {entry.kind === "collaboration" ? (
                        <span className="shrink-0 rounded-sm bg-card px-1.5 py-0.5 text-3xs leading-none text-muted-foreground">
                          {gt("协作")}
                        </span>
                      ) : null}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 text-3xs text-sidebar-muted-foreground/75 tabular-nums",
                        showHoverArchive &&
                          "pointer-coarse:invisible pointer-fine:group-hover/sub-row:invisible pointer-fine:group-focus-within/sub-row:invisible",
                        showHoverArchive && isSubMenuTarget && "invisible",
                      )}
                    >
                      {relativeTime(entry.updatedAt)}
                    </span>
                  </button>
                  {showHoverArchive ? (
                    <button
                      type="button"
                      disabled={archiveBusy}
                      aria-label={gt("归档 {title}", { title })}
                      onClick={(event) => {
                        event.stopPropagation();
                        onArchiveConversation?.(entry);
                      }}
                      className={cn(
                        "absolute top-1/2 right-1.5 z-10 grid size-5 -translate-y-1/2 cursor-pointer place-items-center rounded-sm text-sidebar-muted-foreground transition-opacity hover:bg-card hover:text-sidebar-foreground focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45",
                        !isSubMenuTarget &&
                          "pointer-events-none opacity-0 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 pointer-fine:group-hover/sub-row:pointer-events-auto pointer-fine:group-hover/sub-row:opacity-100 pointer-fine:group-focus-within/sub-row:pointer-events-auto pointer-fine:group-focus-within/sub-row:opacity-100",
                      )}
                    >
                      <ArchiveIcon aria-hidden className="size-3" />
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
          {!searchActive && expanded && (hiddenCount > 0 || canCollapse || showBatchArchive) ? (
            <li className="flex items-center justify-between gap-1">
              {hiddenCount > 0 || canCollapse ? (
                <button
                  type="button"
                  onClick={() => setShowAllConversations((prev) => !prev)}
                  className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-left text-2xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-ring"
                >
                  {showAllConversations && canCollapse ? (
                    <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
                  ) : (
                    <ChevronRightIcon aria-hidden className="size-3 shrink-0" />
                  )}
                  <span className="truncate">
                    {showAllConversations && canCollapse
                      ? gt("收起")
                      : gt("展开其余 {count} 条", { count: hiddenCount })}
                  </span>
                </button>
              ) : (
                <span />
              )}
              {showBatchArchive ? (
                <button
                  type="button"
                  disabled={archiveBusy}
                  onClick={() => onBatchArchiveConversations?.(batchArchivable)}
                  className="flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-2xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45"
                >
                  <ArchiveIcon aria-hidden className="size-3 shrink-0" />
                  <span>{gt("归档旧会话 ({count})", { count: batchArchivable.length })}</span>
                </button>
              ) : null}
            </li>
          ) : null}
          {!searchActive && expanded && archivedConversations.length > 0 ? (
            <li>
              <button
                type="button"
                aria-expanded={archivedExpanded}
                onClick={() => setArchivedExpanded((prev) => !prev)}
                className="flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-left text-2xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-ring"
              >
                {archivedExpanded ? (
                  <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
                ) : (
                  <ChevronRightIcon aria-hidden className="size-3 shrink-0" />
                )}
                <ArchiveIcon aria-hidden className="size-3 shrink-0" />
                <span className="truncate">
                  {gt("已归档（{count}）", { count: archivedConversations.length })}
                </span>
              </button>
            </li>
          ) : null}
          {showArchivedInline
            ? displayedArchivedEntries.map((entry) => {
                const { title } = getEntryTitle(entry);
                const selected = entry.id === selectedId;
                return (
                  <li key={entry.id}>
                    <div className="flex min-w-0 items-center justify-between gap-1 rounded-lg pr-1">
                      <button
                        type="button"
                        aria-current={selected ? "page" : undefined}
                        onClick={() => onOpenConversation(entry)}
                        className={cn(
                          "flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover focus-visible:outline-ring",
                          selected && "bg-sidebar-row-active font-medium text-sidebar-foreground",
                        )}
                      >
                        <ArchiveIcon aria-hidden className="size-3 shrink-0" />
                        <span className="min-w-0 truncate">{title}</span>
                      </button>
                      {canArchive && onRestoreConversation ? (
                        <button
                          type="button"
                          disabled={archiveBusy}
                          aria-label={gt("恢复 {title}", { title })}
                          onClick={(event) => {
                            event.stopPropagation();
                            onRestoreConversation(entry);
                          }}
                          className="shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-3xs font-medium text-sidebar-muted-foreground hover:bg-card hover:text-sidebar-foreground focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45"
                        >
                          {gt("恢复")}
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })
            : null}
        </ul>
      ) : null}

      <Menu
        open={subMenuState !== null}
        onOpenChange={(open) => {
          if (!open) setSubMenuState(null);
        }}
      >
        <MenuPopup align="start" anchor={subMenuState?.anchor ?? undefined}>
          {subMenuState
            ? (() => {
                const target = subMenuState.entry;
                const isDirect = target.kind === "direct";
                const isMain = isDirect && target.id === mainEntry?.id;
                const reason = getBotConversationArchiveBlockReason(target, mainEntry?.id);
                return (
                  <>
                    {isDirect && onRenameSession ? (
                      <MenuItem
                        onClick={() => {
                          setSubMenuState(null);
                          setRenamingSessionId(target.id);
                          setRenameDraft(target.session.title);
                        }}
                      >
                        <PencilIcon />
                        {gt("重命名")}
                      </MenuItem>
                    ) : null}
                    {canArchive && onArchiveConversation ? (
                      reason !== null ? (
                        <MenuItem disabled>
                          <ArchiveIcon />
                          {getArchiveBlockLabel(reason, gt)}
                        </MenuItem>
                      ) : (
                        <MenuItem
                          disabled={archiveBusy}
                          onClick={() => {
                            setSubMenuState(null);
                            onArchiveConversation(target);
                          }}
                        >
                          <ArchiveIcon />
                          {gt("归档")}
                        </MenuItem>
                      )
                    ) : null}
                    {isDirect && !isMain && onDeleteSession ? (
                      <>
                        <MenuSeparator />
                        <MenuItem
                          variant="destructive"
                          disabled={archiveBusy}
                          onClick={() => {
                            setSubMenuState(null);
                            onDeleteSession(target.session);
                          }}
                        >
                          <Trash2Icon />
                          {gt("删除")}
                        </MenuItem>
                      </>
                    ) : null}
                  </>
                );
              })()
            : null}
        </MenuPopup>
      </Menu>
    </li>
  );
}
