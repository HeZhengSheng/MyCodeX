import {
  type EnvironmentId,
  isProviderAvailable,
  type ProviderDriverKind,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import {
  providerInstanceInitials,
  shouldShowInstanceBadge,
} from "@t3tools/client-runtime/state/provider-instance-display";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import type { useGT } from "gt-react";

import {
  brandProviderInstanceEntries,
  deriveProviderInstanceEntries,
} from "../../providerInstances";
import {
  appendQuotaResetCountdown,
  quotaTone,
  selectPrimaryFiveHourWindow,
  selectPrimaryWeeklyWindow,
  type SidebarProviderQuotaPresentations,
  type SidebarProviderQuotaTone,
} from "../sidebar/sidebarProviderQuotas.logic";

export type BotProviderStatusReason = "disabled" | "not_installed" | "unavailable";

export type BotProviderBadgeInfo =
  | {
      readonly kind: "provider";
      readonly instanceId: ProviderInstanceId;
      readonly driverKind: ProviderDriverKind;
      readonly displayName: string;
      readonly accentColor: string | undefined;
      readonly acpRegistryAgentId: string | undefined;
      readonly acpRegistryIconUrl: string | undefined;
      readonly shortLabel: string | null;
      readonly unavailable: boolean;
      readonly statusReason: BotProviderStatusReason | null;
      readonly fiveHourRemainingPercent: number | null;
      readonly fiveHourResetsAt: string | undefined;
      readonly weeklyRemainingPercent: number | null;
      readonly weeklyResetsAt: string | undefined;
      readonly quotaUnavailableReason: "unsupported" | "probeFailed" | null;
      readonly tone: SidebarProviderQuotaTone;
    }
  | { readonly kind: "unconfigured" }
  | { readonly kind: "missing"; readonly rawModel: string };

export function resolveBotProviderBadge(input: {
  readonly primaryModel: string | undefined;
  readonly environmentId: EnvironmentId;
  readonly presentations: SidebarProviderQuotaPresentations;
}): BotProviderBadgeInfo {
  const raw = input.primaryModel?.trim() ?? "";
  if (!raw) {
    return { kind: "unconfigured" };
  }

  const serverConfig = input.presentations.get(input.environmentId)?.serverConfig ?? null;
  if (!serverConfig) {
    return { kind: "missing", rawModel: raw };
  }

  const allEntries = brandProviderInstanceEntries(
    deriveProviderInstanceEntries(serverConfig.providers),
    serverConfig.settings,
  );
  const configured = allEntries.filter(
    (entry) => entry.enabled && entry.installed && isProviderAvailable(entry.snapshot),
  );

  const sepIndex = raw.indexOf("::");
  const matchedEntry =
    sepIndex > 0
      ? allEntries.find((entry) => entry.instanceId === raw.slice(0, sepIndex))
      : allEntries.find((entry) =>
          entry.models.some((model) => model.slug === raw || model.name === raw),
        );

  if (!matchedEntry) {
    return { kind: "missing", rawModel: raw };
  }

  const isHealthy =
    matchedEntry.enabled && matchedEntry.installed && isProviderAvailable(matchedEntry.snapshot);
  const statusReason: BotProviderStatusReason | null = !matchedEntry.enabled
    ? "disabled"
    : !matchedEntry.installed
      ? "not_installed"
      : !isProviderAvailable(matchedEntry.snapshot)
        ? "unavailable"
        : null;

  const showBadge = shouldShowInstanceBadge(matchedEntry, isHealthy ? configured : allEntries);
  const shortLabel = showBadge ? providerInstanceInitials(matchedEntry.displayName) || null : null;

  const fiveHourWindow = selectPrimaryFiveHourWindow(matchedEntry.snapshot);
  const weeklyWindow = selectPrimaryWeeklyWindow(matchedEntry.snapshot);
  const fiveHourRemainingPercent = fiveHourWindow ? remainingPercent(fiveHourWindow) : null;
  const weeklyRemainingPercent = weeklyWindow ? remainingPercent(weeklyWindow) : null;
  const displayRemainingPercent = fiveHourRemainingPercent ?? weeklyRemainingPercent;

  return {
    kind: "provider",
    instanceId: matchedEntry.instanceId,
    driverKind: matchedEntry.driverKind,
    displayName: matchedEntry.displayName,
    accentColor: matchedEntry.accentColor,
    acpRegistryAgentId: matchedEntry.acpRegistryAgentId,
    acpRegistryIconUrl: matchedEntry.acpRegistryIconUrl,
    shortLabel,
    unavailable: !isHealthy,
    statusReason,
    fiveHourRemainingPercent,
    fiveHourResetsAt: fiveHourWindow?.resetsAt,
    weeklyRemainingPercent,
    weeklyResetsAt: weeklyWindow?.resetsAt,
    quotaUnavailableReason: matchedEntry.snapshot.usageLimits?.unavailable?.reason ?? null,
    tone: quotaTone(displayRemainingPercent),
  };
}

export function formatBotProviderBadgeTooltip(
  info: BotProviderBadgeInfo,
  now: number,
  gt: ReturnType<typeof useGT>,
): string {
  if (info.kind === "unconfigured") {
    return gt("未配置提供方");
  }
  if (info.kind === "missing") {
    return gt("提供方不可用 · {model}", { model: info.rawModel });
  }

  const parts: string[] = [info.displayName];
  if (info.statusReason === "disabled") {
    parts.push(gt("已停用"));
  } else if (info.statusReason === "not_installed") {
    parts.push(gt("未安装"));
  } else if (info.statusReason === "unavailable") {
    parts.push(gt("不可用"));
  } else if (info.quotaUnavailableReason === "probeFailed") {
    parts.push(gt("额度拉取失败"));
  } else if (info.quotaUnavailableReason === "unsupported") {
    parts.push(gt("暂不支持额度查询"));
  } else {
    const quotaParts: string[] = [];
    if (info.fiveHourRemainingPercent !== null) {
      quotaParts.push(
        appendQuotaResetCountdown(
          gt("5h 剩余 {remaining}%", { remaining: info.fiveHourRemainingPercent }),
          info.fiveHourResetsAt,
          now,
        ),
      );
    }
    if (info.weeklyRemainingPercent !== null) {
      quotaParts.push(
        appendQuotaResetCountdown(
          gt("周剩余 {remaining}%", { remaining: info.weeklyRemainingPercent }),
          info.weeklyResetsAt,
          now,
        ),
      );
    }
    if (quotaParts.length > 0) {
      parts.push(...quotaParts);
    } else {
      parts.push(gt("暂无额度数据"));
    }
  }
  return parts.join(" · ");
}
