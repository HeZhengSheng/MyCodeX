import type { BotDispatchRequest, BotRecord, ProjectId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  FolderInputIcon,
  MessageSquarePlusIcon,
  MoreHorizontalIcon,
  PauseIcon,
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
import { BotAvatar } from "./BotAvatar";
import { botCollaborationLabels, type BotConversation } from "./botConversations";
import type { BotSidebarGroup } from "./botSidebarPrefs";

interface VirtualPointAnchor {
  getBoundingClientRect: () => DOMRect;
}

export function BotSidebarRow({
  bot,
  summary,
  latestAt,
  dispatches,
  conversations,
  directory,
  projects,
  selectedId,
  onOpenConversation,
  active,
  onOpen,
  pinned = false,
  unreadCount = 0,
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
}: {
  bot: BotRecord;
  summary: string;
  latestAt: string;
  dispatches: readonly BotDispatchRequest[];
  conversations: readonly BotConversation[];
  directory: readonly BotRecord[];
  projects: ReadonlyMap<ProjectId, string>;
  selectedId: string | undefined;
  onOpenConversation: (entry: BotConversation) => void;
  active: boolean;
  onOpen: () => void;
  pinned?: boolean;
  unreadCount?: number;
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
}) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [contextAnchor, setContextAnchor] = useState<VirtualPointAnchor | null>(null);

  const statusLabels = {
    running: gt("运行中"),
    needs_confirmation: gt("待确认"),
    paused: gt("已暂停"),
  };
  const needsConfirmation = dispatches.some((entry) => entry.status === "needs_confirmation");
  const running = dispatches.some((entry) => entry.status === "running");
  const status = needsConfirmation
    ? "needs_confirmation"
    : running
      ? "running"
      : bot.paused
        ? "paused"
        : null;
  const relativeTime = (timestamp: string) => formatRelativeTimeLabel(timestamp, undefined, m);

  const openContextMenu = (clientX: number, clientY: number) => {
    setContextAnchor({
      getBoundingClientRect: () =>
        DOMRect.fromRect({ x: clientX, y: clientY, width: 0, height: 0 }),
    });
    setMenuOpen(true);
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
          active && "bg-sidebar-row-active hover:bg-sidebar-row-active",
          bot.paused && !active && "opacity-65",
        )}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 py-2 text-left focus-visible:outline-ring"
          aria-current={active ? "page" : undefined}
          onClick={onOpen}
        >
          <span className="relative shrink-0">
            <BotAvatar {...bot} size="md" status={status} accentRing={active} />
            {unreadCount > 0 ? (
              <span
                aria-label={gt("{count} 条未读", { count: unreadCount })}
                className="absolute -top-1 -right-1 grid min-w-4 h-4 place-items-center rounded-full bg-primary px-1 text-3xs leading-none font-semibold text-primary-foreground tabular-nums ring-2 ring-sidebar"
              >
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            ) : null}
          </span>

          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-sm font-medium">{bot.name}</span>
              {bot.roleTitle ? (
                <span className="max-w-20 shrink-0 truncate rounded-full bg-sidebar-control-surface px-1.5 py-0.5 text-3xs leading-none font-medium text-sidebar-muted-foreground">
                  {bot.roleTitle}
                </span>
              ) : null}
              {pinned ? (
                <PinIcon
                  aria-label={gt("已置顶")}
                  className="size-2.5 shrink-0 text-sidebar-muted-foreground/80"
                />
              ) : null}
              <span className="ms-auto shrink-0 text-2xs text-sidebar-muted-foreground">
                {needsConfirmation ? (
                  <span className="inline-flex items-center rounded-full bg-warning/15 px-1.5 py-0.5 text-3xs font-medium text-warning">
                    {gt("待处理")}
                  </span>
                ) : (
                  relativeTime(latestAt)
                )}
              </span>
            </span>

            <span className="mt-0.5 block truncate text-xs text-sidebar-muted-foreground">
              {status ? (
                <span
                  className={cn(
                    "font-medium",
                    status === "needs_confirmation" && "text-warning",
                    status === "running" && "text-info",
                  )}
                >
                  {statusLabels[status]} ·{" "}
                </span>
              ) : null}
              {summary || gt("暂无消息")}
            </span>
          </span>
        </button>

        <div className="mr-1 flex shrink-0 items-center gap-0.5">
          {conversations.length > 1 ? (
            <button
              type="button"
              aria-label={gt("对话列表 · {name}", { name: bot.name })}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-md text-sidebar-muted-foreground transition-opacity hover:bg-sidebar-control-surface hover:text-sidebar-foreground focus-visible:outline-ring",
                !expanded &&
                  "pointer-fine:opacity-0 pointer-fine:group-hover/bot-row:opacity-100 pointer-fine:group-focus-within/bot-row:opacity-100",
              )}
            >
              <ChevronDownIcon aria-hidden className={cn("size-3.5", !expanded && "-rotate-90")} />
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
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-md text-sidebar-muted-foreground transition-opacity hover:bg-sidebar-control-surface hover:text-sidebar-foreground focus-visible:outline-ring",
                    !menuOpen &&
                      "pointer-fine:opacity-0 pointer-fine:group-hover/bot-row:opacity-100 pointer-fine:group-focus-within/bot-row:opacity-100",
                  )}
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
                  {gt("新开支线对话")}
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

      {expanded && conversations.length > 0 ? (
        <ul className="ms-5 my-0.5 space-y-0.5 border-s border-sidebar-border ps-2">
          {conversations.map((entry) => {
            const { title, sourceName } =
              entry.kind === "direct"
                ? { title: entry.session.title, sourceName: undefined }
                : botCollaborationLabels(entry, directory, projects, {
                    project: gt("项目"),
                    bot: gt("Bot"),
                    title: gt("协作会话"),
                  });
            const selected = entry.id === selectedId;
            return (
              <li key={entry.id}>
                <button
                  type="button"
                  aria-current={selected ? "page" : undefined}
                  className={cn(
                    "flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs hover:bg-sidebar-row-hover focus-visible:outline-ring",
                    selected && "bg-sidebar-row-active",
                  )}
                  onClick={() => onOpenConversation(entry)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sidebar-foreground">{title}</span>
                    {sourceName && (
                      <span className="block truncate text-2xs text-sidebar-muted-foreground">
                        {sourceName}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-2xs text-sidebar-muted-foreground">
                    {relativeTime(entry.updatedAt)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </li>
  );
}
