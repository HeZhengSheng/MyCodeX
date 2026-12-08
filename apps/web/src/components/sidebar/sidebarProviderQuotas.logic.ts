import {
  type EnvironmentId,
  isProviderAvailable,
  ProviderDriverKind,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
  type ServerSettings,
} from "@t3tools/contracts";
import { shouldShowInstanceBadge } from "@t3tools/client-runtime/state/provider-instance-display";
import { remainingPercent } from "@t3tools/shared/usageLimits";

import {
  brandProviderInstanceEntries,
  deriveProviderInstanceEntries,
} from "../../providerInstances";

const FIVE_HOUR_WINDOW_MINUTES = 5 * 60;
const SEVEN_DAY_WINDOW_MINUTES = 7 * 24 * 60;

const GENERIC_WINDOW_PREFIXES = new Set(["session", "weekly", "monthly", "5-hour", "quota"]);

const PREFERRED_FIVE_HOUR_IDS: Partial<Record<ProviderDriverKind, readonly string[]>> = {
  [ProviderDriverKind.make("antigravity")]: ["gemini-5h"],
  [ProviderDriverKind.make("codex")]: ["primary"],
  [ProviderDriverKind.make("claudeAgent")]: ["five_hour"],
};

const PREFERRED_WEEKLY_IDS: Partial<Record<ProviderDriverKind, readonly string[]>> = {
  [ProviderDriverKind.make("antigravity")]: ["gemini-weekly"],
  [ProviderDriverKind.make("codex")]: ["secondary"],
  [ProviderDriverKind.make("claudeAgent")]: ["seven_day"],
  [ProviderDriverKind.make("opencode")]: ["go_weekly"],
};

export type SidebarProviderQuotaTone = "error" | "warning" | null;

export interface SidebarProviderQuotaItem {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string | null;
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly accentColor: string | undefined;
  readonly acpRegistryAgentId: string | undefined;
  readonly acpRegistryIconUrl: string | undefined;
  readonly showBadge: boolean;
  readonly fiveHourRemainingPercent: number | null;
  readonly fiveHourScopeLabel: string | null;
  readonly weeklyRemainingPercent: number | null;
  readonly weeklyScopeLabel: string | null;
  readonly displayRemainingPercent: number | null;
  readonly tone: SidebarProviderQuotaTone;
}

export type SidebarProviderQuotaPresentations = ReadonlyMap<
  EnvironmentId,
  {
    readonly entry: { readonly target: { readonly label: string } };
    readonly connection: { readonly phase: string };
    readonly serverConfig: {
      readonly providers: readonly ServerProvider[];
      readonly settings: Pick<ServerSettings, "providerInstances">;
    } | null;
  }
>;

function isFiveHourWindow(window: ServerProviderUsageWindow): boolean {
  if (window.windowDurationMins !== undefined) {
    return window.windowDurationMins === FIVE_HOUR_WINDOW_MINUTES;
  }
  return window.kind === "session";
}

function isWeeklyWindow(window: ServerProviderUsageWindow): boolean {
  if (window.windowDurationMins !== undefined) {
    return window.windowDurationMins === SEVEN_DAY_WINDOW_MINUTES;
  }
  return window.kind === "weekly";
}

function selectPrimaryWindow(
  provider: Pick<ServerProvider, "driver" | "usageLimits">,
  predicate: (window: ServerProviderUsageWindow) => boolean,
  preferredIdsByDriver: Partial<Record<ProviderDriverKind, readonly string[]>>,
): ServerProviderUsageWindow | null {
  const limits = provider.usageLimits;
  if (!limits || limits.unavailable !== undefined) return null;
  const matching = limits.windows.filter(predicate);
  if (matching.length === 0) return null;

  for (const preferredId of preferredIdsByDriver[provider.driver] ?? []) {
    const exact = matching.find((window) => window.id === preferredId);
    if (exact) return exact;
  }
  if (provider.driver === "antigravity") {
    const gemini = matching.find((window) => window.id.toLowerCase().startsWith("gemini"));
    if (gemini) return gemini;
  }
  return matching[0] ?? null;
}

export function selectPrimaryFiveHourWindow(
  provider: Pick<ServerProvider, "driver" | "usageLimits">,
): ServerProviderUsageWindow | null {
  return selectPrimaryWindow(provider, isFiveHourWindow, PREFERRED_FIVE_HOUR_IDS);
}

export function selectPrimaryWeeklyWindow(
  provider: Pick<ServerProvider, "driver" | "usageLimits">,
): ServerProviderUsageWindow | null {
  return selectPrimaryWindow(provider, isWeeklyWindow, PREFERRED_WEEKLY_IDS);
}

export function extractWindowScopeLabel(
  driver: ProviderDriverKind,
  displayName: string,
  window: Pick<ServerProviderUsageWindow, "id" | "label">,
): string | null {
  if (driver === "antigravity") {
    const id = window.id.toLowerCase();
    // oxlint-disable-next-line mxcode/no-untranslated-copy -- model family brand name
    if (id === "gemini-5h" || id === "gemini-weekly" || id.startsWith("gemini-")) return "Gemini";
    // oxlint-disable-next-line mxcode/no-untranslated-copy -- model family brand name
    if (id === "3p-5h" || id === "3p-weekly" || id.startsWith("3p-")) return "Claude/GPT";
    const prefix = window.label.split("·")[0]?.trim() ?? "";
    const cleaned = prefix.replace(/\s+models?$/i, "").trim();
    if (
      cleaned.length > 0 &&
      cleaned.toLowerCase() !== "antigravity" &&
      cleaned.toLowerCase() !== displayName.toLowerCase()
    ) {
      return cleaned;
    }
    return null;
  }

  if (window.label.includes("·")) {
    const [left = "", right = ""] = window.label.split("·").map((part) => part.trim());
    if (
      GENERIC_WINDOW_PREFIXES.has(left.toLowerCase()) &&
      right.length > 0 &&
      !GENERIC_WINDOW_PREFIXES.has(right.toLowerCase()) &&
      right.toLowerCase() !== displayName.toLowerCase()
    ) {
      return right;
    }
    if (
      left.length > 0 &&
      !GENERIC_WINDOW_PREFIXES.has(left.toLowerCase()) &&
      left.toLowerCase() !== displayName.toLowerCase()
    ) {
      return left;
    }
  }
  return null;
}

export function quotaTone(remaining: number | null): SidebarProviderQuotaTone {
  if (remaining === null) return null;
  if (remaining <= 10) return "error";
  if (remaining <= 20) return "warning";
  return null;
}

export function collectSidebarProviderQuotaItems(
  presentations: SidebarProviderQuotaPresentations,
  primaryEnvironmentId: EnvironmentId | null,
): readonly SidebarProviderQuotaItem[] {
  const connected = [...presentations].filter(
    ([, presentation]) =>
      presentation.connection.phase === "connected" && presentation.serverConfig !== null,
  );
  if (connected.length === 0) return [];

  connected.sort(([leftId], [rightId]) => {
    if (leftId === primaryEnvironmentId) return -1;
    if (rightId === primaryEnvironmentId) return 1;
    return 0;
  });

  const includeEnvironmentLabel = connected.length > 1;
  const items: SidebarProviderQuotaItem[] = [];

  for (const [environmentId, presentation] of connected) {
    const serverConfig = presentation.serverConfig;
    if (!serverConfig) continue;
    const configured = brandProviderInstanceEntries(
      deriveProviderInstanceEntries(serverConfig.providers),
      serverConfig.settings,
    ).filter((entry) => entry.enabled && entry.installed && isProviderAvailable(entry.snapshot));

    for (const entry of configured) {
      const fiveHourWindow = selectPrimaryFiveHourWindow(entry.snapshot);
      const weeklyWindow = selectPrimaryWeeklyWindow(entry.snapshot);
      const fiveHourRemainingPercent = fiveHourWindow ? remainingPercent(fiveHourWindow) : null;
      const weeklyRemainingPercent = weeklyWindow ? remainingPercent(weeklyWindow) : null;
      const displayRemainingPercent = fiveHourRemainingPercent ?? weeklyRemainingPercent;

      items.push({
        key: `${environmentId}:${entry.instanceId}`,
        environmentId,
        environmentLabel: includeEnvironmentLabel ? presentation.entry.target.label : null,
        instanceId: entry.instanceId,
        driverKind: entry.driverKind,
        displayName: entry.displayName,
        accentColor: entry.accentColor,
        acpRegistryAgentId: entry.acpRegistryAgentId,
        acpRegistryIconUrl: entry.acpRegistryIconUrl,
        showBadge: shouldShowInstanceBadge(entry, configured),
        fiveHourRemainingPercent,
        fiveHourScopeLabel: fiveHourWindow
          ? extractWindowScopeLabel(entry.driverKind, entry.displayName, fiveHourWindow)
          : null,
        weeklyRemainingPercent,
        weeklyScopeLabel: weeklyWindow
          ? extractWindowScopeLabel(entry.driverKind, entry.displayName, weeklyWindow)
          : null,
        displayRemainingPercent,
        tone: quotaTone(displayRemainingPercent),
      });
    }
  }

  return items;
}
