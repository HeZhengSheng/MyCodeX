import { useLocation, useNavigate } from "@tanstack/react-router";
import type { BotDispatchRequest, BotRecord, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ChevronDownIcon,
  FolderPlusIcon,
  PlusIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { requestConfirmDialog } from "../../confirmDialog";
import { useProjects } from "../../state/entities";
import { useEnvironmentIdentities, usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SidebarHeaderIconButton } from "../sidebar/SidebarThreadHeader";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarInput, useSidebarMobile } from "../ui/sidebar";
import { formatBotAttachmentPreviewText } from "./BotChatAttachments";
import { BotSidebarRow } from "./BotSidebarRow";
import {
  botConversationArchived,
  botConversationList,
  botConversationSearch,
  botDirectSessions,
  type BotConversation,
} from "./botConversations";
import { useBotDirectories } from "./botMentions";
import {
  assignBotToSidebarGroup,
  createBotSidebarGroup,
  deleteBotSidebarGroup,
  getBotUnreadCount,
  markBotRead,
  setBotSidebarFilterMode,
  toggleBotGroupCollapsed,
  toggleBotPinned,
  toggleBotUnreadFlag,
  useBotSidebarPrefs,
} from "./botSidebarPrefs";

function focusBotSearch(input: HTMLInputElement | null) {
  input?.focus();
}

interface SidebarBotEntry {
  readonly bot: BotRecord;
  readonly environmentId: EnvironmentId;
  readonly entries: readonly BotDispatchRequest[];
  readonly conversations: readonly BotConversation[];
  readonly directory: readonly BotRecord[];
  readonly summary: string;
  readonly latestAt: string;
  readonly needsConfirmation: boolean;
  readonly unreadCount: number;
}

export function useSidebarBotsController({ onEnsureExpanded }: { onEnsureExpanded?: () => void }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const identities = useEnvironmentIdentities();
  const projects = useProjects();
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot);
  const createSession = useAtomCommand(serverEnvironment.createBotSession);

  const prefs = useBotSidebarPrefs();
  const defaultSessionTitle = gt("默认对话");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("activity");
  const [hidePaused, setHidePaused] = useState(false);
  const [creatingGroupForBotId, setCreatingGroupForBotId] = useState<string | null | undefined>(
    undefined,
  );
  const [newGroupName, setNewGroupName] = useState("");
  const [pausedCollapsed, setPausedCollapsed] = useState(false);
  const searchButtonRef = useRef<HTMLButtonElement>(null);

  const environmentIds = [
    ...new Set([
      ...(primaryEnvironmentId ? [primaryEnvironmentId] : []),
      ...identities.map((identity) => identity.environmentId),
    ]),
  ];
  const creationEnvironmentId =
    environmentIds.find((id) => id === search.environmentId) ?? environmentIds[0];

  const openCreation = (id: EnvironmentId) => {
    onEnsureExpanded?.();
    if (isMobile) setOpenMobile(false);
    void navigate({
      to: "/bots/new",
      search: { environmentId: id },
    });
  };

  const foldedQuery = query.trim().toLocaleLowerCase();
  const allEntries: SidebarBotEntry[] = useBotDirectories(environmentIds)
    .flatMap(({ environmentId, bots, dispatches }) => {
      const dispatchesByBot = new Map<string, BotDispatchRequest[]>();
      for (const entry of dispatches ?? []) {
        const entries = dispatchesByBot.get(entry.botId);
        if (entries) entries.push(entry);
        else dispatchesByBot.set(entry.botId, [entry]);
      }
      return bots.map((bot) => {
        const entries = dispatchesByBot.get(bot.id) ?? [];
        const sessions = botDirectSessions(bot, defaultSessionTitle).filter(
          (session) => !session.archivedAt,
        );
        const conversations = botConversationList(sessions, entries).filter(
          (entry) => !botConversationArchived(entry),
        );
        const message = sessions
          .flatMap((session) => session.messages)
          .filter(
            (entry) =>
              entry.dispatchId === undefined &&
              (entry.text.trim().length > 0 || (entry.attachments?.length ?? 0) > 0),
          )
          .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
          .at(-1);
        const rawSummary = message?.text.trim()
          ? message.text
          : (formatBotAttachmentPreviewText(message?.attachments, gt) ??
            bot.soul.trim().split("\n")[0] ??
            "");
        const summary = rawSummary
          .replace(/^[#>]+\s*|[\x60*_~]/g, "")
          .replace(/\s+/g, " ")
          .trim();
        const latestAt = conversations[0]?.updatedAt ?? bot.updatedAt;
        const needsConfirmation = entries.some((entry) => entry.status === "needs_confirmation");
        const unreadCount = getBotUnreadCount(bot, entries, prefs);
        return {
          bot,
          environmentId,
          entries,
          conversations,
          directory: bots,
          summary,
          latestAt,
          needsConfirmation,
          unreadCount,
        };
      });
    })
    .sort(
      (a, b) =>
        (sort === "activity" ? Date.parse(b.latestAt) - Date.parse(a.latestAt) : 0) ||
        a.bot.name.localeCompare(b.bot.name),
    );

  const unreadOrWaitingTotal = allEntries.filter(
    (item) => item.needsConfirmation || item.unreadCount > 0,
  ).length;

  const filteredEntries = allEntries.filter(({ bot, summary, needsConfirmation, unreadCount }) => {
    if (hidePaused && bot.paused) return false;
    if (prefs.filterMode === "unread" && !needsConfirmation && unreadCount === 0) return false;
    if (!foldedQuery) return true;
    return [bot.name, bot.roleTitle ?? "", summary, bot.soul].some((value) =>
      value.toLocaleLowerCase().includes(foldedQuery),
    );
  });

  const pinnedSet = new Set(prefs.pinnedIds);
  const groupByBotId = new Map<string, string>();
  for (const group of prefs.groups) {
    for (const botId of group.botIds) {
      groupByBotId.set(botId, group.id);
    }
  }

  const waitingItems = filteredEntries.filter((item) => item.needsConfirmation);
  const waitingIds = new Set(waitingItems.map((item) => item.bot.id));

  const pinnedItems = filteredEntries.filter(
    (item) => !waitingIds.has(item.bot.id) && pinnedSet.has(item.bot.id),
  );
  const pinnedActiveIds = new Set(pinnedItems.map((item) => item.bot.id));

  const groupedSections = prefs.groups
    .map((group) => ({
      group,
      items: filteredEntries.filter(
        (item) =>
          !waitingIds.has(item.bot.id) &&
          !pinnedActiveIds.has(item.bot.id) &&
          !item.bot.paused &&
          groupByBotId.get(item.bot.id) === group.id,
      ),
    }))
    .filter((section) => section.items.length > 0 || (!foldedQuery && prefs.filterMode === "all"));

  const groupedBotIds = new Set(
    groupedSections.flatMap((section) => section.items.map((item) => item.bot.id)),
  );

  const activeRegularItems = filteredEntries.filter(
    (item) =>
      !item.bot.paused &&
      !waitingIds.has(item.bot.id) &&
      !pinnedActiveIds.has(item.bot.id) &&
      !groupedBotIds.has(item.bot.id),
  );

  const pausedItems = filteredEntries.filter(
    (item) => item.bot.paused && !waitingIds.has(item.bot.id) && !pinnedActiveIds.has(item.bot.id),
  );

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery("");
    searchButtonRef.current?.focus();
  };

  const handleSubmitNewGroup = () => {
    const trimmed = newGroupName.trim();
    if (trimmed) {
      createBotSidebarGroup(trimmed, creatingGroupForBotId ?? undefined);
    }
    setCreatingGroupForBotId(undefined);
    setNewGroupName("");
  };

  const renderBotItem = (item: SidebarBotEntry) => {
    const {
      bot,
      environmentId,
      entries,
      conversations,
      directory,
      latestAt,
      summary,
      unreadCount,
    } = item;
    const isCurrentRoute =
      pathname === `/bots/${bot.id}` &&
      (search.environmentId ?? primaryEnvironmentId) === environmentId;

    return (
      <BotSidebarRow
        key={`${environmentId}:${bot.id}`}
        bot={bot}
        summary={summary}
        latestAt={latestAt}
        dispatches={entries}
        conversations={conversations}
        directory={directory}
        projects={
          new Map(
            projects
              .filter((project) => project.environmentId === environmentId)
              .map((project) => [project.id, project.title]),
          )
        }
        selectedId={
          isCurrentRoute
            ? (search.collaborationId ??
              search.sessionId ??
              conversations.find((entry) => entry.kind === "direct")?.id ??
              conversations[0]?.id)
            : undefined
        }
        onOpenConversation={(entry) => {
          markBotRead(bot.id, latestAt);
          if (isMobile) setOpenMobile(false);
          void navigate({
            to: "/bots/$botId",
            params: { botId: bot.id },
            search: { environmentId, ...botConversationSearch(entry) },
          });
        }}
        active={isCurrentRoute}
        pinned={pinnedSet.has(bot.id)}
        unreadCount={unreadCount}
        groups={prefs.groups}
        currentGroupId={groupByBotId.get(bot.id) ?? null}
        onOpen={() => {
          markBotRead(bot.id, latestAt);
          if (isMobile) setOpenMobile(false);
          void navigate({
            to: "/bots/$botId",
            params: { botId: bot.id },
            search: { environmentId },
          });
        }}
        onTogglePin={() => toggleBotPinned(bot.id)}
        onAssignGroup={(groupId) => assignBotToSidebarGroup(bot.id, groupId)}
        onStartCreateGroup={() => {
          setCreatingGroupForBotId(bot.id);
          setNewGroupName("");
        }}
        onToggleRead={(markUnread) => {
          if (markUnread) toggleBotUnreadFlag(bot.id, true);
          else markBotRead(bot.id, latestAt);
        }}
        onNewThread={async () => {
          const result = await createSession({
            environmentId,
            input: { botId: bot.id },
          });
          if (result._tag === "Success") {
            markBotRead(bot.id);
            if (isMobile) setOpenMobile(false);
            void navigate({
              to: "/bots/$botId",
              params: { botId: bot.id },
              search: { environmentId, sessionId: result.value.sessionId },
            });
          }
        }}
        onOpenInspector={() => {
          markBotRead(bot.id, latestAt);
          if (isMobile) setOpenMobile(false);
          void navigate({
            to: "/bots/$botId",
            params: { botId: bot.id },
            search: { environmentId, inspector: "1" },
          });
        }}
        onTogglePaused={() =>
          void setPaused({
            environmentId,
            input: { id: bot.id, paused: !bot.paused },
          })
        }
        onDelete={async () => {
          const confirmed = await requestConfirmDialog(
            gt("确定要删除 Bot「{name}」吗？其独立工作区与记忆文件也将一并移除。", {
              name: bot.name,
            }),
            { variant: "destructive" },
          );
          if (confirmed === false) return;
          const res = await deleteBot({ environmentId, input: { id: bot.id } });
          if (res._tag === "Success" && isCurrentRoute) {
            void navigate({ to: "/" });
          }
        }}
      />
    );
  };

  const createLabel = gt("New bot");

  const toolbarActions = (
    <>
      <span
        className={
          !searchOpen
            ? "inline-flex opacity-0 transition-opacity group-hover/sidebar-header:opacity-100 group-focus-within/sidebar-header:opacity-100"
            : "inline-flex"
        }
      >
        <SidebarHeaderIconButton
          ref={searchButtonRef}
          label={gt("Search bots")}
          aria-expanded={searchOpen}
          onClick={() => {
            if (searchOpen) closeSearch();
            else {
              onEnsureExpanded?.();
              setSearchOpen(true);
            }
          }}
        >
          <SearchIcon />
        </SidebarHeaderIconButton>
      </span>
      <Menu>
        <span
          className={
            !hidePaused && sort === "activity"
              ? "inline-flex opacity-0 transition-opacity group-hover/sidebar-header:opacity-100 group-focus-within/sidebar-header:opacity-100"
              : "inline-flex"
          }
        >
          <MenuTrigger render={<SidebarHeaderIconButton label={gt("Bot filters")} />}>
            <SlidersHorizontalIcon />
          </MenuTrigger>
        </span>
        <MenuPopup align="end">
          <MenuRadioGroup value={sort} onValueChange={setSort}>
            <MenuRadioItem value="activity">{gt("Recent activity")}</MenuRadioItem>
            <MenuRadioItem value="name">{gt("Name")}</MenuRadioItem>
          </MenuRadioGroup>
          <MenuCheckboxItem checked={hidePaused} onCheckedChange={setHidePaused}>
            {gt("Hide paused bots")}
          </MenuCheckboxItem>
          <MenuSeparator />
          <MenuItem
            onClick={() => {
              setCreatingGroupForBotId(null);
              setNewGroupName("");
            }}
          >
            <FolderPlusIcon />
            {gt("新建分组")}
          </MenuItem>
          <MenuItem
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              void navigate({ to: "/settings/bots" });
            }}
          >
            {gt("Bot settings")}
          </MenuItem>
        </MenuPopup>
      </Menu>
      <SidebarHeaderIconButton
        label={createLabel}
        disabled={!creationEnvironmentId}
        onClick={() => {
          if (creationEnvironmentId) openCreation(creationEnvironmentId);
        }}
      >
        <PlusIcon />
      </SidebarHeaderIconButton>
    </>
  );

  const searchField = (
    <div className="space-y-1.5">
      {searchOpen ? (
        <div className="flex shrink-0 items-center gap-1 rounded-md border border-sidebar-border px-1.5">
          <SidebarInput
            ref={focusBotSearch}
            nativeInput
            type="search"
            value={query}
            aria-label={gt("Filter bots")}
            placeholder={gt("Search bots")}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
              event.stopPropagation();
              event.preventDefault();
              closeSearch();
            }}
          />
          <SidebarHeaderIconButton label={gt("Close bot search")} onClick={closeSearch}>
            <XIcon />
          </SidebarHeaderIconButton>
        </div>
      ) : null}

      {allEntries.length > 0 ? (
        <div
          role="tablist"
          aria-label={gt("Bot 筛选视图")}
          className="grid grid-cols-2 gap-1 rounded-lg bg-sidebar-control-surface/75 p-0.5 text-2xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={prefs.filterMode === "all"}
            onClick={() => setBotSidebarFilterMode("all")}
            className={cn(
              "flex items-center justify-center gap-1 rounded-md px-2 py-1 font-medium transition-colors",
              prefs.filterMode === "all"
                ? "bg-background text-foreground shadow-2xs"
                : "text-sidebar-muted-foreground hover:text-sidebar-foreground",
            )}
          >
            <span>{gt("全部")}</span>
            <span className="tabular-nums opacity-70">{allEntries.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={prefs.filterMode === "unread"}
            onClick={() => setBotSidebarFilterMode("unread")}
            className={cn(
              "flex items-center justify-center gap-1 rounded-md px-2 py-1 font-medium transition-colors",
              prefs.filterMode === "unread"
                ? "bg-background text-foreground shadow-2xs"
                : "text-sidebar-muted-foreground hover:text-sidebar-foreground",
            )}
          >
            <span>{gt("未读与待办")}</span>
            {unreadOrWaitingTotal > 0 ? (
              <span className="rounded-full bg-primary/15 px-1.5 text-3xs font-semibold text-primary tabular-nums">
                {unreadOrWaitingTotal}
              </span>
            ) : null}
          </button>
        </div>
      ) : null}
    </div>
  );

  const list = (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
      {filteredEntries.length === 0 ? (
        <div className="px-2 py-4 text-xs text-sidebar-muted-foreground">
          {foldedQuery || hidePaused || prefs.filterMode === "unread"
            ? gt("没有匹配的 Bot")
            : gt("暂无数字员工 Bot，点击右上角 + 创建")}
        </div>
      ) : (
        <div className="space-y-3 pb-2">
          {waitingItems.length > 0 ? (
            <section aria-label={gt("等待你处理")} className="space-y-1">
              <div className="flex items-center justify-between px-2 text-2xs font-semibold tracking-wide text-warning">
                <span>{gt("等待你处理")}</span>
                <span className="tabular-nums">{waitingItems.length}</span>
              </div>
              <ul className="space-y-0.5">{waitingItems.map(renderBotItem)}</ul>
            </section>
          ) : null}

          {pinnedItems.length > 0 ? (
            <section aria-label={gt("置顶")} className="space-y-1">
              <div className="px-2 text-2xs font-medium text-sidebar-muted-foreground">
                {gt("置顶")}
              </div>
              <ul className="space-y-0.5">{pinnedItems.map(renderBotItem)}</ul>
            </section>
          ) : null}

          {groupedSections.map(({ group, items }) => {
            const collapsed = prefs.collapsedGroupIds.includes(group.id);
            return (
              <section key={group.id} aria-label={group.name} className="space-y-1">
                <div className="group/grp flex items-center justify-between px-2 text-2xs font-medium text-sidebar-muted-foreground">
                  <button
                    type="button"
                    aria-expanded={!collapsed}
                    onClick={() => toggleBotGroupCollapsed(group.id)}
                    className="flex min-w-0 flex-1 items-center gap-1 text-left hover:text-sidebar-foreground"
                  >
                    <ChevronDownIcon
                      className={cn(
                        "size-3 shrink-0 transition-transform",
                        collapsed && "-rotate-90",
                      )}
                    />
                    <span className="truncate">{group.name}</span>
                    <span className="tabular-nums opacity-65">{items.length}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={gt("删除分组 {name}", { name: group.name })}
                    onClick={() => deleteBotSidebarGroup(group.id)}
                    className="rounded p-0.5 opacity-0 transition-opacity hover:text-destructive group-hover/grp:opacity-100"
                  >
                    <Trash2Icon className="size-3" />
                  </button>
                </div>
                {!collapsed ? (
                  items.length > 0 ? (
                    <ul className="space-y-0.5">{items.map(renderBotItem)}</ul>
                  ) : (
                    <p className="px-3 py-1 text-2xs text-sidebar-muted-foreground/70">
                      {gt("右键 Bot 可移入此分组")}
                    </p>
                  )
                ) : null}
              </section>
            );
          })}

          {activeRegularItems.length > 0 ? (
            <section aria-label={gt("Bots")} className="space-y-1">
              {(waitingItems.length > 0 ||
                pinnedItems.length > 0 ||
                groupedSections.length > 0) && (
                <div className="px-2 text-2xs font-medium text-sidebar-muted-foreground">
                  {gt("全部数字员工")}
                </div>
              )}
              <ul className="space-y-0.5">{activeRegularItems.map(renderBotItem)}</ul>
            </section>
          ) : null}

          {pausedItems.length > 0 ? (
            <section aria-label={gt("已暂停")} className="space-y-1 pt-1">
              <button
                type="button"
                aria-expanded={!pausedCollapsed}
                onClick={() => setPausedCollapsed((prev) => !prev)}
                className="flex w-full items-center gap-1 px-2 text-left text-2xs font-medium text-sidebar-muted-foreground hover:text-sidebar-foreground"
              >
                <ChevronDownIcon
                  className={cn(
                    "size-3 shrink-0 transition-transform",
                    pausedCollapsed && "-rotate-90",
                  )}
                />
                <span>{gt("已暂停")}</span>
                <span className="tabular-nums opacity-65">{pausedItems.length}</span>
              </button>
              {!pausedCollapsed ? (
                <ul className="space-y-0.5">{pausedItems.map(renderBotItem)}</ul>
              ) : null}
            </section>
          ) : null}
        </div>
      )}

      {creatingGroupForBotId !== undefined ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            handleSubmitNewGroup();
          }}
          className="mt-2 flex items-center gap-1 px-1.5"
        >
          <SidebarInput
            ref={focusBotSearch}
            nativeInput
            value={newGroupName}
            placeholder={gt("输入分组名称…")}
            aria-label={gt("新分组名称")}
            onChange={(event) => setNewGroupName(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setCreatingGroupForBotId(undefined);
                setNewGroupName("");
              }
            }}
          />
          <SidebarHeaderIconButton label={gt("保存分组")} type="submit">
            <PlusIcon />
          </SidebarHeaderIconButton>
          <SidebarHeaderIconButton
            label={gt("取消")}
            onClick={() => {
              setCreatingGroupForBotId(undefined);
              setNewGroupName("");
            }}
          >
            <XIcon />
          </SidebarHeaderIconButton>
        </form>
      ) : allEntries.length > 0 ? (
        <button
          type="button"
          onClick={() => {
            setCreatingGroupForBotId(null);
            setNewGroupName("");
          }}
          className="mt-1 flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-2xs text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
        >
          <FolderPlusIcon className="size-3.5" />
          <span>{gt("新建分组")}</span>
        </button>
      ) : null}
    </div>
  );

  return {
    toolbarActions,
    searchField,
    list,
    editorDialog: null,
  };
}
