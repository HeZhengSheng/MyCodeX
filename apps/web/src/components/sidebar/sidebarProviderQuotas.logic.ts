import {
  type EnvironmentId,
  isProviderAvailable,
  type ProviderDriverKind,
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
  readonly remainingPercent: number | null;
  readonly scopeLabel: string | null;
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

export function selectPrimaryFiveHourWindow(
  provider: Pick<ServerProvider, "driver" | "usageLimits">,
): ServerProviderUsageWindow | null {
  const limits = provider.usageLimits;
  if (!limits || limits.unavailable !== undefined) return null;
  const fiveHourWindows = limits.windows.filter(isFiveHourWindow);
  if (fiveHourWindows.length === 0) return null;

  switch (provider.driver) {
    case "antigravity":
      return (
        fiveHourWindows.find((window) => window.id === "gemini-5h") ??
        fiveHourWindows.find((window) => window.id.toLowerCase().startsWith("gemini")) ??
        fiveHourWindows[0] ??
        null
      );
    case "codex":
      return (
        fiveHourWindows.find((window) => window.id === "primary") ?? fiveHourWindows[0] ?? null
      );
    case "claudeAgent":
      return (
        fiveHourWindows.find((window) => window.id === "five_hour") ?? fiveHourWindows[0] ?? null
      );
    default:
      return fiveHourWindows[0] ?? null;
  }
}

export function extractFiveHourScopeLabel(
  driver: ProviderDriverKind,
  displayName: string,
  window: Pick<ServerProviderUsageWindow, "id" | "label">,
): string | null {
  if (driver === "antigravity") {
    const id = window.id.toLowerCase();
    // oxlint-disable-next-line mxcode/no-untranslated-copy -- model family brand name
    if (id === "gemini-5h" || id.startsWith("gemini-")) return "Gemini";
    // oxlint-disable-next-line mxcode/no-untranslated-copy -- model family brand name
    if (id === "3p-5h" || id.startsWith("3p-")) return "Claude/GPT";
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
    const prefix = window.label.split("·")[0]?.trim() ?? "";
    if (prefix.length > 0 && prefix.toLowerCase() !== displayName.toLowerCase()) {
      return prefix;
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
      const window = selectPrimaryFiveHourWindow(entry.snapshot);
      const remaining = window ? remainingPercent(window) : null;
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
        remainingPercent: remaining,
        scopeLabel: window
          ? extractFiveHourScopeLabel(entry.driverKind, entry.displayName, window)
          : null,
        tone: quotaTone(remaining),
      });
    }
  }

  return items;
}
