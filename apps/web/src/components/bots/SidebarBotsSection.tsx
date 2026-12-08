import { useLocation, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { BotIcon, ChevronDownIcon, ChevronRightIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentIdentities, usePrimaryEnvironmentId } from "../../state/environments";
import { SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";

import { useBotDirectories } from "./botMentions";

export function SidebarBotsSection() {
  const gt = useGT();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const [expanded, setExpanded] = useState(true);
  const identities = useEnvironmentIdentities();
  const environmentIds = [
    ...new Set([
      ...(primaryEnvironmentId ? [primaryEnvironmentId] : []),
      ...identities.map((identity) => identity.environmentId),
    ]),
  ];
  const bots = useBotDirectories(environmentIds).flatMap(({ environmentId, bots, dispatches }) =>
    bots.map((bot) => ({
      ...bot,
      environmentId,
      running: dispatches?.some((entry) => entry.botId === bot.id && entry.status === "running"),
    })),
  );
  return (
    <SidebarGroup>
      <div className="px-2 py-1">
        <div className="flex items-center justify-between px-1.5 py-1 text-2xs font-semibold text-sidebar-muted-foreground">
          <button
            type="button"
            className="flex items-center gap-1 hover:text-sidebar-foreground"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? (
              <ChevronDownIcon className="size-3.5" />
            ) : (
              <ChevronRightIcon className="size-3.5" />
            )}
            <span>
              <T>数字员工 Bot</T>
            </span>
            {bots.length > 0 ? <span className="text-3xs">({bots.length})</span> : null}
          </button>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void navigate({ to: "/settings/bots" })}
              className="rounded px-1.5 py-0.5 text-2xs font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
            >
              <T>管理</T>
            </button>
          </div>
        </div>

        {expanded ? (
          <SidebarMenu>
            {bots.length === 0 ? (
              <SidebarMenuItem>
                <SidebarMenuButton
                  size="sm"
                  onClick={() => void navigate({ to: "/settings/bots" })}
                >
                  <PlusIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
                  <span className="truncate text-xs text-sidebar-muted-foreground">
                    <T>配置飞书/企微与新建 Bot</T>
                  </span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ) : (
              bots.map((bot) => {
                const botPath = `/bots/${bot.id}`;
                const isActive =
                  pathname === botPath &&
                  (search.environmentId ?? primaryEnvironmentId) === bot.environmentId;
                return (
                  <SidebarMenuItem key={`${bot.environmentId}:${bot.id}`}>
                    <SidebarMenuButton
                      size="sm"
                      isActive={isActive}
                      onClick={() =>
                        void navigate({
                          to: "/bots/$botId",
                          params: { botId: bot.id },
                          search: { environmentId: bot.environmentId },
                        })
                      }
                    >
                      <BotIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{bot.name}</span>
                      {(bot.paused || bot.running) && (
                        <span className="text-3xs text-sidebar-muted-foreground">
                          {bot.paused ? gt("已暂停") : gt("正在回复")}
                        </span>
                      )}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })
            )}
          </SidebarMenu>
        ) : null}
      </div>
    </SidebarGroup>
  );
}
