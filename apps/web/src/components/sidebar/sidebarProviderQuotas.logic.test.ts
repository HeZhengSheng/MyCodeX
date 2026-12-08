import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  collectSidebarProviderQuotaItems,
  extractWindowScopeLabel,
  quotaTone,
  selectPrimaryFiveHourWindow,
  selectPrimaryWeeklyWindow,
  type SidebarProviderQuotaPresentations,
} from "./sidebarProviderQuotas.logic";

const CHECKED_AT = "2026-12-08T08:00:00.000Z";

function makeProvider(
  overrides: Omit<Partial<ServerProvider>, "instanceId" | "driver"> & {
    readonly instanceId: string;
    readonly driver: string;
  },
): ServerProvider {
  const { instanceId, driver, ...rest } = overrides;
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: CHECKED_AT,
    models: [],
    slashCommands: [],
    skills: [],
    ...rest,
  };
}

function makePresentations(
  entries: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly phase?: string;
    readonly providers: readonly ServerProvider[];
  }>,
): SidebarProviderQuotaPresentations {
  return new Map(
    entries.map((entry) => [
      EnvironmentId.make(entry.id),
      {
        entry: { target: { label: entry.label } },
        connection: { phase: entry.phase ?? "connected" },
        serverConfig: {
          providers: entry.providers,
          settings: { providerInstances: {} },
        },
      },
    ]),
  );
}

describe("selectPrimaryFiveHourWindow and selectPrimaryWeeklyWindow", () => {
  it("picks gemini-5h and gemini-weekly first for Antigravity even when 3p buckets come first", () => {
    const usageLimits: ServerProviderUsageLimits = {
      checkedAt: CHECKED_AT,
      windows: [
        {
          id: "3p-5h",
          kind: "session",
          label: "Claude and GPT models · 5-hour",
          usedPercent: 0,
          windowDurationMins: 300,
        },
        {
          id: "3p-weekly",
          kind: "weekly",
          label: "Claude and GPT models · Weekly",
          usedPercent: 10,
          windowDurationMins: 10_080,
        },
        {
          id: "gemini-5h",
          kind: "session",
          label: "Gemini Models · 5-hour",
          usedPercent: 20,
          windowDurationMins: 300,
        },
        {
          id: "gemini-weekly",
          kind: "weekly",
          label: "Gemini Models · Weekly",
          usedPercent: 35,
          windowDurationMins: 10_080,
        },
      ],
    };

    const provider = makeProvider({
      instanceId: "antigravity",
      driver: "antigravity",
      usageLimits,
    });
    expect(selectPrimaryFiveHourWindow(provider)?.id).toBe("gemini-5h");
    expect(selectPrimaryWeeklyWindow(provider)?.id).toBe("gemini-weekly");
  });

  it("ignores monthly windows and unavailable snapshots for both 5h and weekly", () => {
    const cursorMonthly = makeProvider({
      instanceId: "cursor",
      driver: "cursor",
      usageLimits: {
        checkedAt: CHECKED_AT,
        windows: [
          {
            id: "totalPercentUsed",
            kind: "monthly",
            label: "Monthly",
            usedPercent: 40,
            windowDurationMins: 43_200,
          },
        ],
      },
    });
    expect(selectPrimaryFiveHourWindow(cursorMonthly)).toBeNull();
    expect(selectPrimaryWeeklyWindow(cursorMonthly)).toBeNull();

    const failedProbe = makeProvider({
      instanceId: "codex",
      driver: "codex",
      usageLimits: {
        checkedAt: CHECKED_AT,
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 25,
            windowDurationMins: 300,
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 50,
            windowDurationMins: 10_080,
          },
        ],
        unavailable: { reason: "probeFailed", message: "Probe failed" },
      },
    });
    expect(selectPrimaryFiveHourWindow(failedProbe)).toBeNull();
    expect(selectPrimaryWeeklyWindow(failedProbe)).toBeNull();
  });
});

describe("extractWindowScopeLabel", () => {
  it("extracts concise scope labels for Antigravity, Claude, and OpenCode while omitting generic labels", () => {
    expect(
      extractWindowScopeLabel(ProviderDriverKind.make("antigravity"), "Antigravity", {
        id: "gemini-weekly",
        label: "Gemini Models · Weekly",
      }),
    ).toBe("Gemini");
    expect(
      extractWindowScopeLabel(ProviderDriverKind.make("antigravity"), "Antigravity", {
        id: "3p-weekly",
        label: "Claude and GPT models · Weekly",
      }),
    ).toBe("Claude/GPT");
    expect(
      extractWindowScopeLabel(ProviderDriverKind.make("claudeAgent"), "Claude", {
        id: "seven_day_sonnet",
        label: "Weekly · Sonnet",
      }),
    ).toBe("Sonnet");
    expect(
      extractWindowScopeLabel(ProviderDriverKind.make("codex"), "Codex", {
        id: "primary",
        label: "Session",
      }),
    ).toBeNull();
    expect(
      extractWindowScopeLabel(ProviderDriverKind.make("codex"), "Codex", {
        id: "secondary",
        label: "Weekly",
      }),
    ).toBeNull();
    expect(
      extractWindowScopeLabel(ProviderDriverKind.make("opencode"), "OpenCode", {
        id: "go_weekly",
        label: "Go · Weekly",
      }),
    ).toBe("Go");
  });
});

describe("quotaTone", () => {
  it("applies error <= 10%, warning <= 20%, and neutral otherwise", () => {
    expect(quotaTone(null)).toBeNull();
    expect(quotaTone(0)).toBe("error");
    expect(quotaTone(10)).toBe("error");
    expect(quotaTone(11)).toBe("warning");
    expect(quotaTone(20)).toBe("warning");
    expect(quotaTone(21)).toBeNull();
    expect(quotaTone(80)).toBeNull();
  });
});

describe("collectSidebarProviderQuotaItems", () => {
  it("falls back to weekly when 5h is absent, preserves both quotas for tooltips, and leaves monthly-only as null", () => {
    const primaryId = EnvironmentId.make("env-local");
    const presentations = makePresentations([
      {
        id: "env-local",
        label: "Local",
        providers: [
          makeProvider({
            instanceId: "codex",
            driver: "codex",
            displayName: "Codex Personal",
            usageLimits: {
              checkedAt: CHECKED_AT,
              windows: [
                {
                  id: "primary",
                  kind: "session",
                  label: "Session",
                  usedPercent: 85,
                  windowDurationMins: 300,
                },
                {
                  id: "secondary",
                  kind: "weekly",
                  label: "Weekly",
                  usedPercent: 30,
                  windowDurationMins: 10_080,
                },
              ],
            },
          }),
          makeProvider({
            instanceId: "codex-work",
            driver: "codex",
            displayName: "Codex Work",
            usageLimits: {
              checkedAt: CHECKED_AT,
              windows: [
                {
                  id: "secondary",
                  kind: "weekly",
                  label: "Weekly",
                  usedPercent: 95,
                  windowDurationMins: 10_080,
                },
              ],
            },
          }),
          makeProvider({
            instanceId: "antigravity",
            driver: "antigravity",
            usageLimits: {
              checkedAt: CHECKED_AT,
              windows: [
                {
                  id: "3p-5h",
                  kind: "session",
                  label: "Claude and GPT models · 5-hour",
                  usedPercent: 5,
                  windowDurationMins: 300,
                },
                {
                  id: "gemini-5h",
                  kind: "session",
                  label: "Gemini Models · 5-hour",
                  usedPercent: 20,
                  windowDurationMins: 300,
                },
                {
                  id: "gemini-weekly",
                  kind: "weekly",
                  label: "Gemini Models · Weekly",
                  usedPercent: 35,
                  windowDurationMins: 10_080,
                },
              ],
            },
          }),
          makeProvider({
            instanceId: "cursor",
            driver: "cursor",
          }),
          makeProvider({
            instanceId: "disabled-claude",
            driver: "claudeAgent",
            enabled: false,
          }),
          makeProvider({
            instanceId: "uninstalled-pi",
            driver: "pi",
            installed: false,
          }),
        ],
      },
    ]);

    const items = collectSidebarProviderQuotaItems(presentations, primaryId);
    expect(items).toEqual([
      expect.objectContaining({
        instanceId: "codex",
        displayName: "Codex Personal",
        showBadge: true,
        fiveHourRemainingPercent: 15,
        fiveHourScopeLabel: null,
        weeklyRemainingPercent: 70,
        weeklyScopeLabel: null,
        displayRemainingPercent: 15,
        tone: "warning",
        environmentLabel: null,
      }),
      expect.objectContaining({
        instanceId: "codex-work",
        displayName: "Codex Work",
        showBadge: true,
        fiveHourRemainingPercent: null,
        fiveHourScopeLabel: null,
        weeklyRemainingPercent: 5,
        weeklyScopeLabel: null,
        displayRemainingPercent: 5,
        tone: "error",
        environmentLabel: null,
      }),
      expect.objectContaining({
        instanceId: "antigravity",
        displayName: "Antigravity",
        showBadge: false,
        fiveHourRemainingPercent: 80,
        fiveHourScopeLabel: "Gemini",
        weeklyRemainingPercent: 65,
        weeklyScopeLabel: "Gemini",
        displayRemainingPercent: 80,
        tone: null,
        environmentLabel: null,
      }),
      expect.objectContaining({
        instanceId: "cursor",
        displayName: "Grok Build",
        showBadge: false,
        fiveHourRemainingPercent: null,
        weeklyRemainingPercent: null,
        displayRemainingPercent: null,
        tone: null,
        environmentLabel: null,
      }),
    ]);
  });

  it("orders primary environment first and includes environment labels when multiple environments are connected", () => {
    const primaryId = EnvironmentId.make("env-primary");
    const presentations = makePresentations([
      {
        id: "env-remote",
        label: "Remote VPS",
        providers: [makeProvider({ instanceId: "claude", driver: "claudeAgent" })],
      },
      {
        id: "env-primary",
        label: "Local",
        providers: [makeProvider({ instanceId: "codex", driver: "codex" })],
      },
      {
        id: "env-disconnected",
        label: "Offline",
        phase: "disconnected",
        providers: [makeProvider({ instanceId: "antigravity", driver: "antigravity" })],
      },
    ]);

    const items = collectSidebarProviderQuotaItems(presentations, primaryId);
    expect(items.map((item) => `${item.environmentLabel}:${item.instanceId}`)).toEqual([
      "Local:codex",
      "Remote VPS:claude",
    ]);
  });
});
