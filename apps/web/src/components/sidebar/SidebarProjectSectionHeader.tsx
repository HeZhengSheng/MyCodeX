import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ContextMenuSource } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon, EllipsisIcon } from "lucide-react";
import type { DragEventHandler } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { cn } from "~/lib/utils";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { FOLDER_DOT_CLASS_NAME, FOLDER_DOT_LABEL } from "./SidebarProjectFolderHeader";

export function sidebarProjectSectionRowId(id: string) {
  return `project-section:${id}`;
}

export function SidebarProjectSectionHeader(props: {
  id: string;
  name: string;
  count: number;
  collapsed: boolean;
  hiddenThreads: readonly EnvironmentThreadShell[];
  edit?: { name: string; saving: boolean } | undefined;
  onNameChange: (name: string) => void;
  onSave: () => void;
  onCancel: () => void;
  onToggle: () => void;
  onMenu?: ((position: { x: number; y: number }, source: ContextMenuSource) => void) | undefined;
  onDragStart?: DragEventHandler<HTMLElement> | undefined;
  onDragEnd?: DragEventHandler<HTMLElement> | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const lastVisited = useUiStateStore((state) => state.threadLastVisitedAtById);
  const rowId = sidebarProjectSectionRowId(props.id);
  const dot = props.collapsed
    ? resolveSidebarFolderDot(
        props.hiddenThreads.map((thread) => ({
          ...thread,
          lastVisitedAt: resolveThreadLastVisitedAt(
            thread.lastVisitedAt,
            lastVisited[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
          ),
        })),
      )
    : null;
  return (
    <li
      data-sidebar-project-section={props.id}
      data-sidebar-section-header="true"
      className={cn(
        "group/project-section mt-3.5 first:mt-0.5 flex min-w-0 items-center gap-1 rounded-(--control-radius) border-y border-transparent data-[project-section-drop=move]:bg-sidebar-row-selected data-[project-section-drop=before]:border-t-primary data-[project-section-drop=after]:border-b-primary",
        !props.edit && "bg-sidebar-foreground/[0.035]",
      )}
    >
      {props.edit ? (
        <form
          className="min-w-0 flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            props.onSave();
          }}
        >
          <Input
            autoFocus
            aria-label={gt("Section name")}
            placeholder={gt("Section name")}
            value={props.edit.name}
            readOnly={props.edit.saving}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => props.onNameChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                props.onCancel();
              }
            }}
          />
        </form>
      ) : (
        <>
          <button
            type="button"
            data-sidebar-row={rowId}
            aria-expanded={!props.collapsed}
            draggable={props.onDragStart !== undefined}
            onDragStart={props.onDragStart}
            onDragEnd={props.onDragEnd}
            onClick={props.onToggle}
            onContextMenu={(event) => {
              if (!props.onMenu) return;
              event.preventDefault();
              props.onMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
            }}
            className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-(--control-radius) px-2 text-left text-compact font-semibold text-sidebar-section-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <ChevronRightIcon
              aria-hidden
              className={cn(
                "size-3 shrink-0 text-sidebar-section-foreground/75 transition-transform rtl:rotate-180",
                !props.collapsed && "rotate-90 rtl:rotate-90",
              )}
            />
            <span className="min-w-0 flex-1 truncate">{props.name}</span>
            {dot && (
              <span className={cn("size-1.5 shrink-0 rounded-full", FOLDER_DOT_CLASS_NAME[dot])}>
                <span className="sr-only">{m(FOLDER_DOT_LABEL[dot])}</span>
              </span>
            )}
            {props.collapsed && (
              <span
                className="text-2xs font-normal text-sidebar-muted-foreground tabular-nums"
                aria-label={gt("{count, plural, one {{count} project} other {{count} projects}}", {
                  count: props.count,
                })}
              >
                {props.count}
              </span>
            )}
          </button>
          {props.onMenu && (
            <div className="opacity-0 group-hover/project-section:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
              <Button
                variant="ghost-muted"
                size="icon-xs"
                data-sidebar-action-for={rowId}
                aria-label={gt("Section actions for {name}", { name: props.name })}
                onClick={(event) => {
                  const { left, bottom } = event.currentTarget.getBoundingClientRect();
                  props.onMenu?.({ x: left, y: bottom }, event.detail === 0 ? "keyboard" : "mouse");
                }}
              >
                <EllipsisIcon aria-hidden />
              </Button>
            </div>
          )}
        </>
      )}
    </li>
  );
}
