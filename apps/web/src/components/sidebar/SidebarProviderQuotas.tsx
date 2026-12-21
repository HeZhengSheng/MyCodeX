import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { environmentIdsKey, refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import { useGT } from "gt-react";
import { memo, useEffect, useEffectEvent, useRef, useState, type WheelEvent } from "react";

import { cn } from "../../lib/utils";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { RefreshIcon } from "../ui/refresh-icon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuItem, useSidebarMobile } from "../ui/sidebar";
import {
  collectSidebarProviderQuotaItems,
  type SidebarProviderQuotaItem,
  type SidebarProviderQuotaTone,
} from "./sidebarProviderQuotas.logic";

function quotaToneClassName(tone: SidebarProviderQuotaTone): string {
  switch (tone) {
    case "error":
      return "text-error-foreground";
    case "warning":
      return "text-warning-foreground";
    default:
      return "text-sidebar-foreground";
  }
}

function handleStripWheel(event: WheelEvent<HTMLDivElement>) {
  const strip = event.currentTarget;
  if (strip.scrollWidth <= strip.clientWidth) return;
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  strip.scrollLeft += event.deltaY;
}

export const SidebarProviderQuotas = memo(function SidebarProviderQuotas() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshingRef = useRef(false);

  const items = collectSidebarProviderQuotaItems(presentations, primaryEnvironmentId);
  const hasItems = items.length > 0;

  const connectedEnvironmentsKey = environmentIdsKey(
    [...presentations]
      .filter(
        ([, presentation]) =>
          presentation.connection.phase === "connected" && presentation.serverConfig !== null,
      )
      .map(([environmentId]) => environmentId),
  );

  const refreshLimits = (automatic: boolean) =>
    settlePromise(() =>
      Promise.all(
        Array.from(presentations, ([environmentId, presentation]) => {
          if (presentation.connection.phase !== "connected" || presentation.serverConfig === null) {
            return;
          }
          return refreshUsageLimits(
            environmentId,
            () => refreshProviders({ environmentId, input: { limitsOnly: true } }),
            automatic,
          );
        }),
      ),
    );

  const autoRefreshLimits = useEffectEvent(() => {
    void refreshLimits(true);
  });

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- refreshes provider limits from the server when connected environments or configured providers become available
  useEffect(() => {
    if (hasItems && connectedEnvironmentsKey) autoRefreshLimits();
  }, [hasItems, connectedEnvironmentsKey]);

  if (!hasItems) return null;

  const handleOpenUsage = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void navigate({ to: "/usage" });
  };

  const handleManualRefresh = () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setIsRefreshing(true);
    void refreshLimits(false).finally(() => {
      refreshingRef.current = false;
      setIsRefreshing(false);
    });
  };

  const formatTooltip = (item: SidebarProviderQuotaItem): string => {
    const sharedScope =
      item.fiveHourRemainingPercent !== null && item.weeklyRemainingPercent !== null
        ? item.fiveHourScopeLabel !== null && item.fiveHourScopeLabel === item.weeklyScopeLabel
          ? item.fiveHourScopeLabel
          : null
        : (item.fiveHourScopeLabel ?? item.weeklyScopeLabel);
    const providerLabel = sharedScope ? `${item.displayName} ${sharedScope}` : item.displayName;
    const includeScope = sharedScope === null;

    const parts: string[] = [];
    if (item.fiveHourRemainingPercent !== null) {
      parts.push(
        includeScope && item.fiveHourScopeLabel !== null
          ? gt("{scope} 5h {remaining}%", {
              scope: item.fiveHourScopeLabel,
              remaining: item.fiveHourRemainingPercent,
            })
          : gt("5h {remaining}%", { remaining: item.fiveHourRemainingPercent }),
      );
    }
    if (item.weeklyRemainingPercent !== null) {
      parts.push(
        includeScope && item.weeklyScopeLabel !== null
          ? gt("{scope} Weekly {remaining}%", {
              scope: item.weeklyScopeLabel,
              remaining: item.weeklyRemainingPercent,
            })
          : gt("Weekly {remaining}%", { remaining: item.weeklyRemainingPercent }),
      );
    }

    const summary =
      parts.length > 0
        ? `${providerLabel} · ${parts.join(" · ")}`
        : gt("{provider} · No 5h or weekly usage", { provider: item.displayName });

    return item.environmentLabel !== null ? `${summary} · ${item.environmentLabel}` : summary;
  };

  const refreshLabel = gt("Refresh limits");

  return (
    <SidebarMenuItem className="group/quotas flex min-w-0 shrink items-center group-data-[collapsible=icon]:hidden">
      <div
        className="flex min-w-0 shrink items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onWheel={handleStripWheel}
      >
        {items.map((item) => {
          const label = formatTooltip(item);
          return (
            <SharedTooltipTrigger
              key={item.key}
              label={label}
              render={
                <button
                  type="button"
                  aria-label={label}
                  className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 outline-hidden ring-ring transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset active:bg-sidebar-row-active"
                  onClick={handleOpenUsage}
                >
                  <ProviderInstanceIcon
                    driverKind={item.driverKind}
                    displayName={item.displayName}
                    accentColor={item.accentColor}
                    acpRegistryAgentId={item.acpRegistryAgentId}
                    acpRegistryIconUrl={item.acpRegistryIconUrl}
                    showBadge={item.showBadge}
                    size="compact"
                    indicatorBackground="var(--sidebar)"
                    className="size-3 text-sidebar-foreground"
                    iconClassName="size-3"
                    badgeClassName="right-[-0.25rem] bottom-[-0.25rem] h-2.5 min-w-2.5 px-0.5 text-5xs"
                  />
                  {item.displayRemainingPercent !== null ? (
                    <span
                      className={cn(
                        "text-2xs leading-none font-medium tabular-nums",
                        quotaToneClassName(item.tone),
                      )}
                    >
                      {item.displayRemainingPercent}
                      <span className="text-3xs opacity-70">%</span>
                    </span>
                  ) : (
                    <span
                      aria-hidden
                      className="text-2xs leading-none text-sidebar-muted-foreground tabular-nums"
                    >
                      {"--"}
                    </span>
                  )}
                </button>
              }
            />
          );
        })}
      </div>
      <SharedTooltipTrigger
        label={refreshLabel}
        render={
          <button
            type="button"
            aria-label={refreshLabel}
            disabled={isRefreshing}
            className={cn(
              "ml-0.5 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-(--sidebar-icon-color) opacity-0 outline-hidden ring-ring transition-[opacity,colors] hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset group-hover/quotas:opacity-100 active:bg-sidebar-row-active disabled:pointer-events-none disabled:opacity-60",
              isRefreshing && "opacity-100",
            )}
            onClick={handleManualRefresh}
          >
            <RefreshIcon size="xs" refreshing={isRefreshing} />
          </button>
        }
      />
    </SidebarMenuItem>
  );
});
