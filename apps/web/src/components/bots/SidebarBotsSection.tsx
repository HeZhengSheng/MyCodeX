import { useAtomValue } from "@effect/atom-react";
import type { BotRecord, EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { BotIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { Badge } from "../ui/badge";
import { SidebarGroup } from "../ui/sidebar";

const sidebarBotsAtom = environmentAtomList("web-sidebar-bots", (environmentId) =>
  serverEnvironment.botsLive({ environmentId, input: {} }),
);

export function SidebarBotsSection() {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const [expanded, setExpanded] = useState(true);
  const connectedIds: EnvironmentId[] = primaryEnvironmentId ? [primaryEnvironmentId] : [];

  const queries = useAtomValue(sidebarBotsAtom(environmentIdsKey(connectedIds)));
  const bots: BotRecord[] = queries.flatMap(
    (q) => AsyncResult.getOrElse(q, () => ({ bots: [] as ReadonlyArray<BotRecord> })).bots,
  );
  const pendingApprovals = bots.reduce(
    (sum, bot) => sum + bot.approvals.filter((a) => a.status === "pending").length,
    0,
  );

  return (
    <SidebarGroup>
      <div className="px-2 py-1">
        <div className="flex items-center justify-between px-1.5 py-1 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
          <button
            type="button"
            className="flex items-center gap-1 hover:text-foreground"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? (
              <ChevronDownIcon className="size-3.5" />
            ) : (
              <ChevronRightIcon className="size-3.5" />
            )}
            <span>
              <T>Bots</T>
            </span>
            {bots.length > 0 ? <span className="text-3xs">({bots.length})</span> : null}
          </button>
          <div className="flex items-center gap-1.5">
            {pendingApprovals > 0 ? (
              <Badge variant="secondary">
                {gt("{count} pending", { count: pendingApprovals })}
              </Badge>
            ) : null}
            <Link
              to="/settings/bots"
              className="rounded px-1 py-0.5 text-2xs font-medium hover:bg-accent hover:text-foreground"
            >
              <T>Manage</T>
            </Link>
          </div>
        </div>

        {expanded ? (
          <div className="mt-0.5 space-y-0.5">
            {bots.length === 0 ? (
              <Link
                to="/settings/bots"
                className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <BotIcon className="size-3.5 shrink-0" />
                <span>
                  <T>Configure Feishu / WeCom &amp; New Bot</T>
                </span>
              </Link>
            ) : (
              bots.map((bot) => (
                <Link
                  key={bot.id}
                  to="/bots/$botId"
                  params={{ botId: bot.id }}
                  className="flex items-center justify-between rounded-md px-2 py-1.5 text-xs hover:bg-accent"
                >
                  <span className="flex items-center gap-2 truncate">
                    <BotIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate font-medium">{bot.name}</span>
                  </span>
                  <span className="text-3xs text-muted-foreground">
                    {bot.paused
                      ? gt("Paused")
                      : bot.permissionMode === "open"
                        ? gt("Open")
                        : gt("Controlled")}
                  </span>
                </Link>
              ))
            )}
          </div>
        ) : null}
      </div>
    </SidebarGroup>
  );
}
