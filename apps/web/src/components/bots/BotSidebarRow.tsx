import type { BotDispatchRequest, BotRecord, ProjectId } from "@t3tools/contracts";
import { deriveBotSidebarStatus } from "@t3tools/shared/botWorkStatus";
import { useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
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
import {
  botCollaborationLabels,
  partitionBotSidebarConversations,
  type BotConversation,
} from "./botConversations";
import type { BotSidebarGroup } from "./botSidebarPrefs";
import { useBotThinkingTick } from "./useBotThinkingTick";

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
  const [showAllConversations, setShowAllConversations] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [contextAnchor, setContextAnchor] = useState<VirtualPointAnchor | null>(null);

  const initialSidebarStatus = deriveBotSidebarStatus({
    bot,
    dispatches,
    summary: summary || gt("暂无消息"),
  });
  const isThinking =
    initialSidebarStatus.kind === "running" && initialSidebarStatus.phase === "thinking";
  const thinkingTick = useBotThinkingTick(isThinking);
  const sidebarStatus = isThinking
    ? deriveBotSidebarStatus({
        bot,
        dispatches,
        summary: summary || gt("暂无消息"),
        rotationIndex: thinkingTick,
      })
    : initialSidebarStatus;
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
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 py-1.75 text-left focus-visible:outline-ring"
          aria-current={active ? "page" : undefined}
          onClick={onOpen}
        >
          <BotAvatar
            {...bot}
            size="md"
            status={status}
            unreadCount={unreadCount}
            aria-label={unreadCount > 0 ? gt("{count} 条未读", { count: unreadCount }) : undefined}
          />

          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center justify-between gap-1.5">
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className="truncate text-sm font-semibold">{bot.name}</span>
                {bot.roleTitle ? (
                  <span
                    className={cn(
                      "max-w-22 shrink-0 truncate rounded-sm border border-border/70 px-1.5 py-0.5 text-2xs leading-none font-medium text-muted-foreground",
                      active ? "bg-sidebar" : "bg-card",
                    )}
                  >
                    {bot.roleTitle}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 text-2xs text-sidebar-muted-foreground/80 tabular-nums">
                {needsConfirmation ? (
                  <span className="inline-flex h-4.5 items-center rounded-full bg-warning/15 px-1.5 text-3xs font-semibold text-warning">
                    {gt("待确认")}
                  </span>
                ) : (
                  relativeTime(latestAt)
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

        {/* Bottom-right floating hover actions like prototype */}
        <div
          className={cn(
            "absolute right-1.5 bottom-1.5 flex items-center gap-0.5 rounded-md p-0.5 transition-opacity",
            active ? "bg-sidebar-row-active" : "bg-sidebar-row-hover",
            !expanded &&
              !menuOpen &&
              "pointer-fine:opacity-0 pointer-fine:group-hover/bot-row:opacity-100 pointer-fine:group-focus-within/bot-row:opacity-100",
          )}
        >
          {conversations.length > 0 ? (
            <button
              type="button"
              aria-label={gt("对话列表 · {name}", { name: bot.name })}
              aria-expanded={expanded}
              onClick={() => {
                const next = !expanded;
                setExpanded(next);
                if (!next) setShowAllConversations(false);
              }}
              className="grid size-5.5 shrink-0 place-items-center rounded-sm text-sidebar-muted-foreground hover:bg-card hover:text-sidebar-foreground focus-visible:outline-ring"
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
        <ul className="ms-6.5 my-0.5 space-y-0.5 border-s border-sidebar-border ps-2.5">
          {(() => {
            const { mainEntry, visibleEntries, hiddenCount, canCollapse } =
              partitionBotSidebarConversations(conversations, selectedId, showAllConversations);
            return (
              <>
                {visibleEntries.map((entry) => {
                  const isMain = entry.kind === "direct" && entry.id === mainEntry?.id;
                  const { title } =
                    entry.kind === "direct"
                      ? {
                          title:
                            isMain &&
                            (entry.session.title === "默认对话" || entry.session.title === "新对话")
                              ? gt("主对话")
                              : entry.session.title,
                        }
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
                          "flex w-full min-w-0 items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-left text-xs hover:bg-sidebar-row-hover focus-visible:outline-ring",
                          selected
                            ? "bg-sidebar-row-active font-medium text-sidebar-foreground"
                            : "text-sidebar-muted-foreground",
                        )}
                        onClick={() => onOpenConversation(entry)}
                      >
                        <span className="truncate">{title}</span>
                        {entry.kind === "collaboration" ? (
                          <span className="shrink-0 rounded-sm bg-card px-1.5 py-0.5 text-3xs text-muted-foreground">
                            {gt("协作")}
                          </span>
                        ) : !isMain ? (
                          <span className="shrink-0 text-3xs text-sidebar-muted-foreground/75 tabular-nums">
                            {relativeTime(entry.updatedAt)}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
                {hiddenCount > 0 || canCollapse ? (
                  <li>
                    <button
                      type="button"
                      onClick={() => setShowAllConversations((prev) => !prev)}
                      className="flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-left text-2xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-ring"
                    >
                      <ChevronDownIcon
                        aria-hidden
                        className={cn(
                          "size-3 shrink-0 transition-transform",
                          showAllConversations && canCollapse && "rotate-180",
                        )}
                      />
                      <span>
                        {showAllConversations && canCollapse
                          ? gt("收起")
                          : gt("展开更多（剩余 {count} 条）", { count: hiddenCount })}
                      </span>
                    </button>
                  </li>
                ) : null}
              </>
            );
          })()}
        </ul>
      ) : null}
    </li>
  );
}
