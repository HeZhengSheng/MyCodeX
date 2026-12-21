import { useGT } from "gt-react";
import { BellIcon, FolderPlusIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react";
import {
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { cn } from "~/lib/utils";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { Button } from "../ui/button";
import { SidebarInput, SidebarMenuButton } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export interface SidebarThreadHeaderProps {
  activeTab?: "projects" | "bots";
  onTabChange?: (tab: "projects" | "bots") => void;
  botsToolbarActions?: ReactNode;
  botsSearchField?: ReactNode;
  hasProjects: boolean;
  hasActiveProjectScope?: boolean;
  projectScope: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  searchOpen: boolean;
  onToggleSearch: () => void;
  searchButtonRef: RefObject<HTMLButtonElement | null>;
  attentionOnly: boolean;
  attentionCount: number;
  runningCount: number;
  onToggleAttention: () => void;
  onAddProject: () => void;
  onNewThread: (event: ReactMouseEvent) => void;
  newThreadDisabled: boolean;
  newThreadShortcutLabel: string | null | undefined;
  newThreadInProjectShortcutLabel: string | null | undefined;
  showNewThreadInProjectHint: boolean;
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onSearchKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  isSearching: boolean;
  searchResultCount: number;
  activeSearchResultIndex: number;
  onClearSearch: () => void;
}

export function SidebarThreadHeader({
  activeTab = "projects",
  onTabChange,
  botsToolbarActions,
  botsSearchField,
  hasProjects,
  hasActiveProjectScope = false,
  projectScope,
  expanded,
  onToggle,
  searchOpen,
  onToggleSearch,
  searchButtonRef,
  attentionOnly,
  attentionCount,
  runningCount,
  onToggleAttention,
  onAddProject,
  onNewThread,
  newThreadDisabled,
  newThreadShortcutLabel,
  newThreadInProjectShortcutLabel,
  showNewThreadInProjectHint,
  searchInputRef,
  searchQuery,
  onSearchQueryChange,
  onSearchKeyDown,
  isSearching,
  searchResultCount,
  activeSearchResultIndex,
  onClearSearch,
}: SidebarThreadHeaderProps) {
  const gt = useGT();
  const resultsVisible = isSearching && searchResultCount > 0;
  // Shrinking results can remove the active option; never leave aria-activedescendant pointing at it.
  const activeResultExists = resultsVisible && activeSearchResultIndex < searchResultCount;
  const newThreadLabel = newThreadShortcutLabel
    ? gt("New thread ({shortcut})", { shortcut: newThreadShortcutLabel })
    : gt("New thread");
  const bellDotKind = attentionCount > 0 ? "attention" : runningCount > 0 ? "running" : null;
  const bellTooltip =
    attentionCount > 0 && runningCount > 0
      ? gt(
          "{attentionCount, plural, one {{attentionCount} needs attention} other {{attentionCount} need attention}}, {runningCount} running",
          { attentionCount, runningCount },
        )
      : attentionCount > 0
        ? gt(
            "{count, plural, one {{count} thread needs attention} other {{count} threads need attention}}",
            { count: attentionCount },
          )
        : runningCount > 0
          ? gt("{count, plural, one {{count} thread running} other {{count} threads running}}", {
              count: runningCount,
            })
          : gt("No threads need attention or are running");

  const secondaryRevealClassName =
    "opacity-0 transition-opacity group-hover/sidebar-header:opacity-100 group-focus-within/sidebar-header:opacity-100";

  const projectActionButtons = (
    <>
      <SidebarHeaderIconButton
        label={gt("Threads that need attention or are running")}
        aria-pressed={attentionOnly}
        tooltip={bellTooltip}
        onClick={onToggleAttention}
        isActive={attentionOnly}
      >
        <BellIcon />
        {bellDotKind !== null ? (
          <span
            aria-hidden
            data-bell-dot={bellDotKind}
            className={cn(
              "absolute right-1 top-1 size-1.5 rounded-full",
              bellDotKind === "attention" ? "bg-warning" : "bg-info",
            )}
          />
        ) : null}
      </SidebarHeaderIconButton>
      <span className={cn("inline-flex", onTabChange && !searchOpen && secondaryRevealClassName)}>
        <SidebarHeaderIconButton
          ref={searchButtonRef}
          label={gt("Search threads")}
          aria-expanded={expanded && searchOpen}
          onClick={onToggleSearch}
        >
          <SearchIcon />
        </SidebarHeaderIconButton>
      </span>
      {hasProjects ? (
        <span
          className={cn(
            "inline-flex",
            onTabChange && !hasActiveProjectScope && secondaryRevealClassName,
          )}
        >
          {projectScope}
        </span>
      ) : null}
      <span className={cn("inline-flex", onTabChange && secondaryRevealClassName)}>
        <SidebarHeaderIconButton label={gt("Add project")} onClick={onAddProject}>
          <FolderPlusIcon />
        </SidebarHeaderIconButton>
      </span>
      <SidebarHeaderIconButton
        label={gt("New thread")}
        tooltip={
          showNewThreadInProjectHint ? (
            <span className="flex flex-col gap-0.5">
              <span>{newThreadLabel}</span>
              <span className="text-muted-foreground">
                {newThreadInProjectShortcutLabel
                  ? gt("New thread in current project: Shift+click ({shortcut})", {
                      shortcut: newThreadInProjectShortcutLabel,
                    })
                  : gt("New thread in current project: Shift+click")}
              </span>
            </span>
          ) : (
            newThreadLabel
          )
        }
        disabled={newThreadDisabled}
        onClick={onNewThread}
      >
        <PlusIcon />
      </SidebarHeaderIconButton>
    </>
  );

  return (
    <>
      {onTabChange ? (
        <div className="group/sidebar-header flex min-h-8 items-center justify-between gap-1.5 pb-1">
          <div
            role="tablist"
            aria-label={gt("Projects")}
            className="grid min-w-0 flex-1 grid-cols-2 rounded-md bg-sidebar-control-surface p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "projects"}
              onClick={() => onTabChange("projects")}
              className={cn(
                "flex h-6 min-w-0 cursor-pointer items-center justify-center rounded-sm px-2 text-xs transition-[background-color,color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                activeTab === "projects"
                  ? "bg-sidebar-row-selected font-medium text-sidebar-foreground shadow-2xs"
                  : "font-normal text-sidebar-muted-foreground hover:text-sidebar-foreground",
              )}
            >
              <span className="truncate">{gt("Projects")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "bots"}
              onClick={() => onTabChange("bots")}
              className={cn(
                "flex h-6 min-w-0 cursor-pointer items-center justify-center rounded-sm px-2 text-xs transition-[background-color,color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                activeTab === "bots"
                  ? "bg-sidebar-row-selected font-medium text-sidebar-foreground shadow-2xs"
                  : "font-normal text-sidebar-muted-foreground hover:text-sidebar-foreground",
              )}
            >
              <span className="truncate">{gt("Bots")}</span>
            </button>
          </div>
          <div className="flex shrink-0 items-center">
            {activeTab === "bots" ? botsToolbarActions : projectActionButtons}
          </div>
        </div>
      ) : (
        <SidebarSectionHeader title={gt("Projects")} expanded={expanded} onToggle={onToggle}>
          {projectActionButtons}
        </SidebarSectionHeader>
      )}
      {activeTab === "bots" ? botsSearchField : null}
      {activeTab === "projects" && expanded && searchOpen ? (
        <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-xs font-normal text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-within:bg-sidebar-row-hover focus-within:text-sidebar-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70">
          <SearchIcon className="size-3.5 shrink-0 text-(--sidebar-icon-color)" />
          <SidebarInput
            ref={searchInputRef}
            nativeInput
            type="search"
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.currentTarget.value)}
            onKeyDown={onSearchKeyDown}
            placeholder={gt("Search", { $context: "search field placeholder" })}
            aria-label={gt("Search threads")}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={resultsVisible}
            aria-controls={resultsVisible ? "sidebar-thread-search-results" : undefined}
            aria-activedescendant={
              activeResultExists
                ? `sidebar-thread-search-result-${activeSearchResultIndex}`
                : undefined
            }
            className="min-w-0 flex-1"
          />
          <Button
            type="button"
            size="icon-micro"
            variant="ghost-muted"
            className="shrink-0"
            aria-label={gt("Close thread search")}
            onClick={onClearSearch}
          >
            <XIcon className="size-3" />
          </Button>
        </div>
      ) : null}
    </>
  );
}

export function SidebarHeaderIconButton({
  label,
  tooltip = label,
  className,
  children,
  ...rest
}: {
  label: string;
  tooltip?: ReactNode;
  className?: string | undefined;
  children?: ReactNode;
} & Omit<
  ComponentProps<typeof SidebarMenuButton>,
  "children" | "className" | "tooltip" | "aria-label"
>) {
  return (
    <SharedTooltipTrigger
      render={
        <SidebarMenuButton
          size="icon"
          type="button"
          aria-label={label}
          {...rest}
          className={cn("relative size-[1.625rem] shrink-0", className)}
        />
      }
      label={tooltip}
    >
      {children}
      <span
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden"
      />
    </SharedTooltipTrigger>
  );
}
