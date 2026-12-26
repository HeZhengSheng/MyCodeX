import { useAtomValue } from "@effect/atom-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import type { BotDispatchRequest, BotRecord, BotSession, EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  FolderPlusIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { requestConfirmDialog } from "../../confirmDialog";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useProjects } from "../../state/entities";
import { useEnvironmentIdentities, usePrimaryEnvironmentId } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomCommand } from "../../state/use-atom-command";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { SidebarHeaderIconButton } from "../sidebar/SidebarThreadHeader";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarInput, useSidebarMobile } from "../ui/sidebar";
import { formatBotAttachmentPreviewText } from "./BotChatAttachments";
import { BotSidebarRow } from "./BotSidebarRow";
import {
  PauseBotConfirmDialog,
  summarizeBotRunningWork,
  type BotRunningWorkSummary,
} from "./PauseBotConfirmDialog";
import {
  botCollaborationLabels,
  botConversationArchived,
  botConversationList,
  botConversationSearch,
  botDirectSessions,
  getBotConversationArchiveBlockReason,
  isBotSessionEmpty,
  matchesBotConversationQuery,
  partitionBotSidebarConversations,
  type BotConversation,
} from "./botConversations";
import { useBotDirectories } from "./botMentions";
import { resolveBotProviderBadge } from "./botSidebarProviderBadge";
import {
  assignBotToSidebarGroup,
  createBotSidebarGroup,
  deleteBotSidebarGroup,
  getBotUnreadConversationIds,
  getBotUnreadCount,
  markBotRead,
  setBotLastConversation,
  setBotSidebarFilterMode,
  toggleBotGroupCollapsed,
  toggleBotPinned,
  toggleBotUnreadFlag,
  useBotSidebarPrefs,
} from "./botSidebarPrefs";

function focusBotInput(input: HTMLInputElement | null) {
  input?.focus();
}

interface SidebarBotEntry {
  readonly bot: BotRecord;
  readonly environmentId: EnvironmentId;
  readonly entries: readonly BotDispatchRequest[];
  readonly conversations: readonly BotConversation[];
  readonly archivedConversations: readonly BotConversation[];
  readonly directory: readonly BotRecord[];
  readonly summary: string;
  readonly latestAt: string;
  readonly needsConfirmation: boolean;
  readonly unreadCount: number;
  readonly unreadConversationIds: ReadonlySet<string>;
}

function SidebarBotArchiveRow({
  environmentId,
  bot,
  mainEntry,
  isCurrentRoute,
  selectedId,
  onFallbackToMain,
  ...rowProps
}: Omit<
  Parameters<typeof BotSidebarRow>[0],
  | "canArchive"
  | "archiveBusy"
  | "onArchiveConversation"
  | "onRestoreConversation"
  | "onBatchArchiveConversations"
  | "onRenameSession"
  | "onDeleteSession"
> & {
  readonly environmentId: EnvironmentId;
  readonly mainEntry: Extract<BotConversation, { kind: "direct" }> | undefined;
  readonly isCurrentRoute: boolean;
  readonly onFallbackToMain: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canArchive = useAtomValue(
    serverEnvironment.setBotConversationArchived.permissionAtom(environmentId),
  );
  const setConversationArchived = useAtomCommand(serverEnvironment.setBotConversationArchived);
  const renameSession = useAtomCommand(serverEnvironment.renameBotSession);
  const deleteSession = useAtomCommand(serverEnvironment.deleteBotSession);
  const [archiveBusy, setArchiveBusy] = useState(false);

  const setArchiveState = (entry: BotConversation, archived: boolean) =>
    setConversationArchived({
      environmentId,
      input: {
        botId: bot.id,
        conversation:
          entry.kind === "direct"
            ? { kind: "direct", sessionId: entry.id }
            : { kind: "collaboration", dispatchId: entry.latest.id },
        archived,
      },
    });

  const handleSetConversationArchived = async (entry: BotConversation, archived: boolean) => {
    if (!canArchive || archiveBusy) return;
    if (archived && getBotConversationArchiveBlockReason(entry, mainEntry?.id) !== null) return;
    setArchiveBusy(true);
    const result = await setArchiveState(entry, archived);
    setArchiveBusy(false);
    if (result._tag === "Success") {
      if (archived && isCurrentRoute && selectedId === entry.id) {
        onFallbackToMain();
      }
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: archived ? gt("归档失败") : gt("恢复归档失败"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : gt("操作失败，请稍后重试。"),
      });
    }
  };

  const handleRenameSession = async (session: BotSession, nextTitle: string) => {
    if (archiveBusy) return;
    setArchiveBusy(true);
    const result = await renameSession({
      environmentId,
      input: { botId: bot.id, sessionId: session.id, title: nextTitle },
    });
    setArchiveBusy(false);
    if (result._tag !== "Success" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("重命名失败"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : gt("操作失败，请稍后重试。"),
      });
    }
  };

  const handleDeleteSession = async (session: BotSession) => {
    if (archiveBusy || session.id === mainEntry?.id) return;
    if (!isBotSessionEmpty(session)) {
      const confirmed = await requestConfirmDialog(
        gt("确定要删除对话「{title}」吗？删除后无法恢复。", { title: session.title }),
        { variant: "destructive" },
      );
      if (confirmed === false) return;
    }
    setArchiveBusy(true);
    const result = await deleteSession({
      environmentId,
      input: { botId: bot.id, sessionId: session.id },
    });
    setArchiveBusy(false);
    if (result._tag === "Success") {
      if (isCurrentRoute && selectedId === session.id) {
        onFallbackToMain();
      }
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("删除对话失败"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : gt("操作失败，请稍后重试。"),
      });
    }
  };

  const handleBatchArchiveConversations = async (targets: readonly BotConversation[]) => {
    if (!canArchive || archiveBusy || targets.length === 0) return;
    setArchiveBusy(true);
    let archivedCount = 0;
    let failedCount = 0;
    let archivedSelected = false;
    for (const entry of targets) {
      if (getBotConversationArchiveBlockReason(entry, mainEntry?.id) !== null) continue;
      const result = await setArchiveState(entry, true);
      if (result._tag === "Success") {
        archivedCount += 1;
        if (isCurrentRoute && selectedId === entry.id) {
          archivedSelected = true;
        }
      } else if (!isAtomCommandInterrupted(result)) {
        failedCount += 1;
      }
    }
    setArchiveBusy(false);
    if (archivedSelected) {
      onFallbackToMain();
    }
    if (archivedCount > 0) {
      toastManager.add({
        type: failedCount > 0 ? "warning" : "success",
        title:
          failedCount > 0
            ? gt("已归档 {archived} 条旧会话，{failed} 条跳过", {
                archived: archivedCount,
                failed: failedCount,
              })
            : gt("已归档 {count} 条旧会话，可在左侧「已归档」中恢复", {
                count: archivedCount,
              }),
      });
    } else if (failedCount > 0) {
      toastManager.add({
        type: "error",
        title: gt("归档旧会话失败，请稍后重试"),
      });
    }
  };

  return (
    <BotSidebarRow
      {...rowProps}
      bot={bot}
      selectedId={selectedId}
      canArchive={canArchive}
      archiveBusy={archiveBusy}
      onArchiveConversation={(entry) => void handleSetConversationArchived(entry, true)}
      onRestoreConversation={(entry) => void handleSetConversationArchived(entry, false)}
      onBatchArchiveConversations={(entries) => void handleBatchArchiveConversations(entries)}
      onRenameSession={(session, nextTitle) => void handleRenameSession(session, nextTitle)}
      onDeleteSession={(session) => void handleDeleteSession(session)}
    />
  );
}

export function useSidebarBotsController({ onEnsureExpanded }: { onEnsureExpanded?: () => void }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const identities = useEnvironmentIdentities();
  const projects = useProjects();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot);
  const createSession = useAtomCommand(serverEnvironment.createBotSession);

  const prefs = useBotSidebarPrefs();
  const defaultSessionTitle = gt("主对话");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("activity");
  const [showPaused, setShowPaused] = useState(true);
  const [creatingGroupForBotId, setCreatingGroupForBotId] = useState<string | null | undefined>(
    undefined,
  );
  const [newGroupName, setNewGroupName] = useState("");
  const [collapsedSpecial, setCollapsedSpecial] = useState<Record<string, boolean>>({});
  const [pendingPause, setPendingPause] = useState<{
    readonly environmentId: EnvironmentId;
    readonly bot: BotRecord;
    readonly summary: BotRunningWorkSummary;
  } | null>(null);
  const [pauseBusy, setPauseBusy] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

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
        const allSessions = botDirectSessions(bot, defaultSessionTitle);
        const sessions = allSessions.filter((session) => !session.archivedAt);
        const allConversations = botConversationList(allSessions, entries);
        const conversations = allConversations.filter((entry) => !botConversationArchived(entry));
        const archivedConversations = allConversations.filter(botConversationArchived);
        const message = sessions
          .flatMap((session) => session.messages)
          .filter(
            (entry) =>
              entry.dispatchId === undefined &&
              entry.status !== "running" &&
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
        const unreadConversationIds = getBotUnreadConversationIds(bot, entries, prefs);
        return {
          bot,
          environmentId,
          entries,
          conversations,
          archivedConversations,
          directory: bots,
          summary,
          latestAt,
          needsConfirmation,
          unreadCount,
          unreadConversationIds,
        };
      });
    })
    .sort(
      (a, b) =>
        (sort === "activity" ? Date.parse(b.latestAt) - Date.parse(a.latestAt) : 0) ||
        a.bot.name.localeCompare(b.bot.name),
    );

  const hasAnyWaiting = allEntries.some((item) => item.needsConfirmation);
  const unreadOrWaitingTotal = allEntries.reduce(
    (acc, item) => acc + (item.needsConfirmation ? 1 : 0) + item.unreadCount,
    0,
  );

  const collaborationFallback = {
    project: gt("项目"),
    bot: gt("Bot"),
    title: gt("协作会话"),
    taskTitle: gt("协作任务"),
  };
  const baseMatchingEntries = allEntries.filter(
    ({
      bot,
      environmentId,
      directory,
      conversations,
      archivedConversations,
      summary,
      needsConfirmation,
      unreadCount,
    }) => {
      if (prefs.filterMode === "unread" && !needsConfirmation && unreadCount === 0) return false;
      if (!foldedQuery) return true;
      if (
        [bot.name, bot.roleTitle ?? "", summary, bot.soul].some((value) =>
          value.toLocaleLowerCase().includes(foldedQuery),
        )
      ) {
        return true;
      }
      const envProjects = new Map(
        projects
          .filter((project) => project.environmentId === environmentId)
          .map((project) => [project.id, project.title]),
      );
      return [...conversations, ...archivedConversations].some((entry) => {
        if (entry.kind === "direct") {
          return matchesBotConversationQuery(query, [entry.session.title]);
        }
        const labels = botCollaborationLabels(entry, directory, envProjects, collaborationFallback);
        return matchesBotConversationQuery(query, [
          labels.title,
          labels.sourceName,
          entry.latest.summary,
        ]);
      });
    },
  );
  const hiddenPausedCount = showPaused
    ? 0
    : baseMatchingEntries.filter((item) => item.bot.paused).length;
  const filteredEntries = showPaused
    ? baseMatchingEntries
    : baseMatchingEntries.filter((item) => !item.bot.paused);
  const hasActiveFilter = sort !== "activity" || !showPaused;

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
      archivedConversations,
      directory,
      latestAt,
      summary,
      unreadCount,
      unreadConversationIds,
    } = item;
    const isCurrentRoute =
      pathname === `/bots/${bot.id}` &&
      (search.environmentId ?? primaryEnvironmentId) === environmentId;
    const { mainEntry } = partitionBotSidebarConversations(conversations, undefined, false);

    return (
      <SidebarBotArchiveRow
        key={`${environmentId}:${bot.id}`}
        environmentId={environmentId}
        mainEntry={mainEntry}
        isCurrentRoute={isCurrentRoute}
        onFallbackToMain={() => {
          if (mainEntry) {
            setBotLastConversation(environmentId, bot.id, {
              kind: "direct",
              sessionId: mainEntry.id,
            });
          }
          void navigate({
            to: "/bots/$botId",
            params: { botId: bot.id },
            search: { environmentId, ...(mainEntry ? botConversationSearch(mainEntry) : {}) },
          });
        }}
        bot={bot}
        summary={summary}
        latestAt={latestAt}
        now={now}
        providerBadge={resolveBotProviderBadge({
          primaryModel: bot.primaryModel,
          environmentId,
          presentations,
        })}
        dispatches={entries}
        conversations={conversations}
        archivedConversations={archivedConversations}
        searchQuery={query}
        directory={directory}
        projects={
          new Map(
            projects
              .filter((project) => project.environmentId === environmentId)
              .map((project) => [project.id, project.title]),
          )
        }
        selectedId={
          isCurrentRoute ? (search.collaborationId ?? search.sessionId ?? mainEntry?.id) : undefined
        }
        onOpenConversation={(entry) => {
          if (!botConversationArchived(entry)) {
            setBotLastConversation(
              environmentId,
              bot.id,
              entry.kind === "direct"
                ? { kind: "direct", sessionId: entry.id }
                : { kind: "collaboration", collaborationId: entry.id },
            );
          }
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
        unreadConversationIds={unreadConversationIds}
        groups={prefs.groups}
        currentGroupId={groupByBotId.get(bot.id) ?? null}
        onOpen={() => {
          if (isMobile) setOpenMobile(false);
          void navigate({
            to: "/bots/$botId",
            params: { botId: bot.id },
            search: { environmentId, ...(mainEntry ? botConversationSearch(mainEntry) : {}) },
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
            setBotLastConversation(environmentId, bot.id, {
              kind: "direct",
              sessionId: result.value.sessionId,
            });
            if (isMobile) setOpenMobile(false);
            void navigate({
              to: "/bots/$botId",
              params: { botId: bot.id },
              search: { environmentId, sessionId: result.value.sessionId },
            });
          }
        }}
        onOpenInspector={() => {
          if (isMobile) setOpenMobile(false);
          void navigate({
            to: "/bots/$botId",
            params: { botId: bot.id },
            search: { environmentId, inspector: "1" },
          });
        }}
        onTogglePaused={() => {
          if (bot.paused) {
            void setPaused({
              environmentId,
              input: { id: bot.id, paused: false },
            });
            return;
          }
          const summary = summarizeBotRunningWork(bot, entries);
          if (!summary.hasRunningWork) {
            void setPaused({
              environmentId,
              input: { id: bot.id, paused: true },
            });
            return;
          }
          setPendingPause({ environmentId, bot, summary });
        }}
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

  const renderCollapsibleSection = (
    key: string,
    title: string,
    items: readonly SidebarBotEntry[],
    tone: "default" | "warning" = "default",
  ) => {
    if (items.length === 0) return null;
    const collapsed = Boolean(collapsedSpecial[key]);
    return (
      <section aria-label={title} className="space-y-0.5">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsedSpecial((prev) => ({ ...prev, [key]: !collapsed }))}
          className={cn(
            "flex w-full items-center gap-1 rounded-md px-2 py-1 text-left text-2xs font-semibold transition-colors",
            tone === "warning"
              ? "text-warning"
              : "text-sidebar-muted-foreground hover:text-sidebar-foreground",
          )}
        >
          <ChevronDownIcon
            className={cn("size-3 shrink-0 transition-transform", collapsed && "-rotate-90")}
          />
          <span className="truncate">{title}</span>
          <span className="tabular-nums opacity-65">{items.length}</span>
        </button>
        {!collapsed ? <ul className="space-y-0.5">{items.map(renderBotItem)}</ul> : null}
      </section>
    );
  };

  const createLabel = gt("New bot");

  const toolbarActions = null;

  const searchField = (
    <div className="space-y-2 pt-1">
      <div className="flex items-center gap-2">
        <div className="flex h-8.5 min-w-0 flex-1 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 transition-colors focus-within:border-input">
          <SearchIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            aria-label={gt("Filter bots")}
            placeholder={gt("搜索 Bot、对话或协作…")}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.stopPropagation();
                setQuery("");
              }
            }}
            className="w-full min-w-0 border-0 bg-transparent text-xs text-sidebar-foreground outline-none placeholder:text-sidebar-muted-foreground/70"
          />
          {query ? (
            <button
              type="button"
              aria-label={gt("Close bot search")}
              onClick={() => {
                setQuery("");
                searchInputRef.current?.focus();
              }}
              className="grid size-4.5 shrink-0 place-items-center rounded-full text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
            >
              <XIcon className="size-3" />
            </button>
          ) : null}
        </div>

        <button
          type="button"
          aria-label={createLabel}
          disabled={!creationEnvironmentId}
          onClick={() => {
            if (creationEnvironmentId) openCreation(creationEnvironmentId);
          }}
          className="grid size-8.5 shrink-0 cursor-pointer place-items-center rounded-full border border-border bg-card text-sidebar-foreground/80 transition-colors enabled:hover:bg-sidebar-control-surface focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring enabled:active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <PlusIcon className="size-4" strokeWidth={2.3} />
        </button>
      </div>

      {/* Prototype underlined All / Unread & Waiting tabs + Filter menu */}
      <div className="flex items-center justify-between border-b border-sidebar-border/70 pb-1.5">
        <div role="tablist" aria-label={gt("Bot 筛选视图")} className="flex items-center gap-3.5">
          <button
            type="button"
            role="tab"
            aria-selected={prefs.filterMode === "all"}
            onClick={() => setBotSidebarFilterMode("all")}
            className={cn(
              "relative inline-flex h-6 cursor-pointer items-center text-xs transition-colors",
              prefs.filterMode === "all"
                ? "font-semibold text-sidebar-foreground"
                : "font-medium text-sidebar-muted-foreground hover:text-sidebar-foreground",
            )}
          >
            <span>{gt("全部")}</span>
            {prefs.filterMode === "all" ? (
              <span
                aria-hidden
                className="absolute inset-x-0 -bottom-1.5 h-0.5 rounded-full bg-sidebar-foreground"
              />
            ) : null}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={prefs.filterMode === "unread"}
            onClick={() => setBotSidebarFilterMode("unread")}
            className={cn(
              "relative inline-flex h-6 cursor-pointer items-center gap-1.5 text-xs transition-colors",
              prefs.filterMode === "unread"
                ? "font-semibold text-sidebar-foreground"
                : "font-medium text-sidebar-muted-foreground hover:text-sidebar-foreground",
            )}
          >
            <span>{gt("未读与待处理")}</span>
            {unreadOrWaitingTotal > 0 ? (
              <span
                className={cn(
                  "grid h-4.5 min-w-4.5 place-items-center rounded-full px-1 text-2xs font-semibold tabular-nums",
                  hasAnyWaiting
                    ? "bg-warning/15 text-warning"
                    : "bg-sidebar-control-surface text-sidebar-muted-foreground",
                )}
              >
                {unreadOrWaitingTotal}
              </span>
            ) : null}
            {prefs.filterMode === "unread" ? (
              <span
                aria-hidden
                className="absolute inset-x-0 -bottom-1.5 h-0.5 rounded-full bg-sidebar-foreground"
              />
            ) : null}
          </button>
        </div>

        <Menu>
          <MenuTrigger
            render={
              <SidebarHeaderIconButton
                label={gt("Bot filters")}
                variant="toggle"
                aria-pressed={hasActiveFilter}
              />
            }
          >
            <SlidersHorizontalIcon />
            {hasActiveFilter ? (
              <span
                aria-hidden
                data-filter-dot="active"
                className="absolute top-1 right-1 size-1.5 rounded-full bg-info"
              />
            ) : null}
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuGroup>
              <MenuGroupLabel>{gt("排序")}</MenuGroupLabel>
              <MenuRadioGroup value={sort} onValueChange={setSort}>
                <MenuRadioItem value="activity">
                  <span className="flex min-w-0 items-center justify-between gap-4">
                    <span className="truncate">{gt("Recent activity")}</span>
                    <MenuRadioItemIndicator />
                  </span>
                </MenuRadioItem>
                <MenuRadioItem value="name">
                  <span className="flex min-w-0 items-center justify-between gap-4">
                    <span className="truncate">{gt("Name")}</span>
                    <MenuRadioItemIndicator />
                  </span>
                </MenuRadioItem>
              </MenuRadioGroup>
            </MenuGroup>
            <MenuSeparator />
            <MenuGroup>
              <MenuGroupLabel>{gt("显示")}</MenuGroupLabel>
              <MenuCheckboxItem
                variant="switch"
                checked={showPaused}
                onCheckedChange={setShowPaused}
              >
                {gt("显示已暂停的 Bot")}
              </MenuCheckboxItem>
            </MenuGroup>
            <MenuSeparator />
            <MenuGroup>
              <MenuGroupLabel>{gt("管理")}</MenuGroupLabel>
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
                <SettingsIcon />
                {gt("Bot settings")}
              </MenuItem>
            </MenuGroup>
          </MenuPopup>
        </Menu>
      </div>
    </div>
  );

  const list = (
    <div className="pt-1 pb-2">
      {filteredEntries.length === 0 ? (
        hiddenPausedCount > 0 ? (
          <div className="space-y-2.5 px-3 py-7 text-center text-xs text-sidebar-muted-foreground">
            <p>{gt("已隐藏 {count} 个暂停的 Bot", { count: hiddenPausedCount })}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => setShowPaused(true)}>
              {gt("显示全部")}
            </Button>
          </div>
        ) : (
          <div className="px-3 py-7 text-center text-xs text-sidebar-muted-foreground">
            {foldedQuery || !showPaused || prefs.filterMode === "unread"
              ? gt("暂无匹配的 Bot")
              : gt("暂无数字员工 Bot，点击右上角 + 创建")}
          </div>
        )
      ) : (
        <div className="space-y-2.5">
          {renderCollapsibleSection("waiting", gt("等待你处理"), waitingItems, "warning")}
          {renderCollapsibleSection("pinned", gt("已置顶"), pinnedItems)}

          {groupedSections.map(({ group, items }) => {
            const collapsed = prefs.collapsedGroupIds.includes(group.id);
            return (
              <section key={group.id} aria-label={group.name} className="space-y-0.5">
                <div className="group/grp flex items-center justify-between px-2 py-1 text-2xs font-semibold text-sidebar-muted-foreground">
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

          {renderCollapsibleSection(
            "regular",
            waitingItems.length > 0 || pinnedItems.length > 0 || groupedSections.length > 0
              ? gt("其他 Bot")
              : gt("全部数字员工"),
            activeRegularItems,
          )}
          {renderCollapsibleSection("paused", gt("已暂停"), pausedItems)}
        </div>
      )}
    </div>
  );

  // Only render the transient inline group-creation bar when active so the list keeps full height.
  const footer =
    creatingGroupForBotId !== undefined ? (
      <div className="border-t border-sidebar-border/60 bg-sidebar px-(--sidebar-content-inset) py-1.5">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            handleSubmitNewGroup();
          }}
          className="flex items-center gap-1"
        >
          <SidebarInput
            ref={focusBotInput}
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
      </div>
    ) : null;

  return {
    toolbarActions,
    searchField,
    list,
    footer,
    editorDialog: (
      <PauseBotConfirmDialog
        target={pendingPause ? { bot: pendingPause.bot, summary: pendingPause.summary } : null}
        busy={pauseBusy}
        onClose={() => {
          if (!pauseBusy) setPendingPause(null);
        }}
        onConfirm={async (abortRunning) => {
          if (!pendingPause || pauseBusy) return;
          setPauseBusy(true);
          await setPaused({
            environmentId: pendingPause.environmentId,
            input: {
              id: pendingPause.bot.id,
              paused: true,
              abortRunning,
            },
          }).finally(() => setPauseBusy(false));
          setPendingPause(null);
        }}
      />
    ),
  };
}
