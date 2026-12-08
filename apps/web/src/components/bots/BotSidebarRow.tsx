import type { BotDispatchRequest, BotRecord } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { BotAvatar } from "./BotAvatar";

export function BotSidebarRow({
  bot,
  summary,
  latestAt,
  dispatches,
  active,
  onOpen,
}: {
  bot: BotRecord;
  summary: string;
  latestAt: string;
  dispatches: readonly BotDispatchRequest[];
  active: boolean;
  onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const statusLabels = {
    running: gt("Running"),
    needs_confirmation: gt("Needs confirmation"),
    paused: gt("Paused"),
    completed: gt("Completed"),
    failed: gt("Failed"),
    cancelled: gt("Cancelled"),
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

  return (
    <li className="min-w-0 list-none">
      <div
        className={cn(
          "flex items-center rounded-lg text-sidebar-foreground hover:bg-sidebar-row-hover",
          active && "bg-sidebar-row-active hover:bg-sidebar-row-active",
          bot.paused && !active && "opacity-65",
        )}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left focus-visible:outline-ring"
          aria-current={active ? "page" : undefined}
          onClick={onOpen}
        >
          <span className="relative">
            <BotAvatar {...bot} />
            {running || needsConfirmation ? (
              <span
                aria-hidden
                className={cn(
                  "absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-sidebar",
                  needsConfirmation ? "bg-warning" : "bg-info",
                )}
              />
            ) : null}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-baseline gap-1.5">
              <span className="flex-1 truncate text-sm font-medium">{bot.name}</span>
              <span className="shrink-0 text-2xs text-sidebar-muted-foreground">
                {relativeTime(latestAt)}
              </span>
            </span>
            <span className="block truncate text-xs text-sidebar-muted-foreground">
              {status ? `${statusLabels[status]} · ` : ""}
              {summary || gt("No messages yet")}
            </span>
          </span>
        </button>
        {dispatches.length > 0 ? (
          <button
            type="button"
            aria-label={gt("Dispatches for {name}", { name: bot.name })}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            className="mr-1 grid size-6 shrink-0 place-items-center rounded text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:outline-ring"
          >
            <ChevronDownIcon aria-hidden className={cn("size-3.5", !expanded && "-rotate-90")} />
          </button>
        ) : null}
      </div>
      {expanded && dispatches.length > 0 ? (
        <ul className="ms-5 my-0.5 space-y-0.5 border-s border-sidebar-border ps-2">
          {dispatches.map((entry) => (
            <li key={entry.id} className="min-w-0 rounded-md px-2 py-1 text-xs">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="shrink-0 font-medium text-sidebar-foreground">
                  {entry.mode === "ask" ? gt("Ask") : gt("Handoff")}
                </span>
                <span className="min-w-0 flex-1 truncate text-sidebar-muted-foreground">
                  {entry.summary}
                </span>
                <span className="shrink-0 text-2xs text-sidebar-muted-foreground">
                  {relativeTime(entry.createdAt)}
                </span>
              </div>
              <div className="text-2xs text-sidebar-muted-foreground">
                {statusLabels[entry.status]}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
