import { useLocation, useNavigate } from "@tanstack/react-router";
import type { BotDispatchRequest, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PlusIcon, SearchIcon, SlidersHorizontalIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useProjects } from "../../state/entities";
import { useEnvironmentIdentities, usePrimaryEnvironmentId } from "../../state/environments";
import { BotEditorDialog } from "../settings/BotEditorDialog";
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
import { BotSidebarRow } from "./BotSidebarRow";
import {
  botConversationArchived,
  botConversationList,
  botConversationSearch,
  botDirectSessions,
} from "./botConversations";
import { useBotDirectories } from "./botMentions";

function focusBotSearch(input: HTMLInputElement | null) {
  input?.focus();
}

export function useSidebarBotsController({ onEnsureExpanded }: { onEnsureExpanded?: () => void }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const identities = useEnvironmentIdentities();
  const projects = useProjects();
  const defaultSessionTitle = gt("默认对话");
  const [editorEnvironmentId, setEditorEnvironmentId] = useState<EnvironmentId | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("activity");
  const [hidePaused, setHidePaused] = useState(false);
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
    setEditorEnvironmentId(id);
    onEnsureExpanded?.();
  };
  const foldedQuery = query.trim().toLocaleLowerCase();
  const bots = useBotDirectories(environmentIds)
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
          .filter((entry) => entry.dispatchId === undefined && entry.text.trim().length > 0)
          .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
          .at(-1);
        const summary = (message?.text ?? bot.soul.trim().split("\n")[0] ?? "")
          .replace(/^[#>]+\s*|[\x60*_~]/g, "")
          .replace(/\s+/g, " ")
          .trim();
        const latestAt = conversations[0]?.updatedAt ?? bot.updatedAt;
        return { bot, environmentId, entries, conversations, directory: bots, summary, latestAt };
      });
    })
    .filter(
      ({ bot, summary }) =>
        (!hidePaused || !bot.paused) &&
        [bot.name, summary, bot.soul].some((value) =>
          value.toLocaleLowerCase().includes(foldedQuery),
        ),
    )
    .sort(
      (a, b) =>
        (sort === "activity" ? Date.parse(b.latestAt) - Date.parse(a.latestAt) : 0) ||
        a.bot.name.localeCompare(b.bot.name),
    );
  const closeSearch = () => {
    setSearchOpen(false);
    setQuery("");
    searchButtonRef.current?.focus();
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

  const searchField = searchOpen ? (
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
  ) : null;

  const list = (
    <ul aria-label={gt("Bots")} className="min-h-0 space-y-1 overflow-y-auto overscroll-contain">
      {bots.length === 0 ? (
        <li className="px-2 py-3 text-xs text-sidebar-muted-foreground">
          {foldedQuery || hidePaused ? gt("No matching bots") : gt("No bots yet")}
        </li>
      ) : (
        bots.map(({ bot, environmentId, entries, conversations, directory, latestAt, summary }) => (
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
              pathname === "/bots/" + bot.id &&
              (search.environmentId ?? primaryEnvironmentId) === environmentId
                ? (search.collaborationId ??
                  search.sessionId ??
                  conversations.find((entry) => entry.kind === "direct")?.id ??
                  conversations[0]?.id)
                : undefined
            }
            onOpenConversation={(entry) => {
              if (isMobile) setOpenMobile(false);
              void navigate({
                to: "/bots/$botId",
                params: { botId: bot.id },
                search: { environmentId, ...botConversationSearch(entry) },
              });
            }}
            active={
              pathname === `/bots/${bot.id}` &&
              (search.environmentId ?? primaryEnvironmentId) === environmentId
            }
            onOpen={() => {
              if (isMobile) setOpenMobile(false);
              void navigate({
                to: "/bots/$botId",
                params: { botId: bot.id },
                search: { environmentId },
              });
            }}
          />
        ))
      )}
    </ul>
  );

  const editorDialog = editorEnvironmentId ? (
    <BotEditorDialog
      environmentId={editorEnvironmentId}
      onClose={() => setEditorEnvironmentId(null)}
    />
  ) : null;

  return {
    toolbarActions,
    searchField,
    list,
    editorDialog,
  };
}
