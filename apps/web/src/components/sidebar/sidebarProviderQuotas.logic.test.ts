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
  extractFiveHourScopeLabel,
  quotaTone,
  selectPrimaryFiveHourWindow,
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

describe("selectPrimaryFiveHourWindow", () => {
  it("picks gemini-5h as the primary 5h window for Antigravity even when 3p-5h comes first", () => {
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
          usedPercent: 50,
          windowDurationMins: 10_080,
        },
      ],
    };

    const selected = selectPrimaryFiveHourWindow(
      makeProvider({ instanceId: "antigravity", driver: "antigravity", usageLimits }),
    );
    expect(selected?.id).toBe("gemini-5h");
  });

  it("ignores monthly/weekly windows and unavailable snapshots", () => {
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
        ],
        unavailable: { reason: "probeFailed", message: "Probe failed" },
      },
    });
    expect(selectPrimaryFiveHourWindow(failedProbe)).toBeNull();
  });
});

describe("extractFiveHourScopeLabel", () => {
  it("extracts concise scope labels for Antigravity and OpenCode while omitting generic Session", () => {
    expect(
      extractFiveHourScopeLabel(ProviderDriverKind.make("antigravity"), "Antigravity", {
        id: "gemini-5h",
        label: "Gemini Models · 5-hour",
      }),
    ).toBe("Gemini");
    expect(
      extractFiveHourScopeLabel(ProviderDriverKind.make("codex"), "Codex", {
        id: "primary",
        label: "Session",
      }),
    ).toBeNull();
    expect(
      extractFiveHourScopeLabel(ProviderDriverKind.make("opencode"), "OpenCode", {
        id: "go_rolling",
        label: "Go · Session",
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
  it("lists each configured instance independently, keeps providers without 5h quota as null, and badges duplicate drivers", () => {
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
                  id: "primary",
                  kind: "session",
                  label: "Session",
                  usedPercent: 95,
                  windowDurationMins: 300,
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
        remainingPercent: 15,
        scopeLabel: null,
        tone: "warning",
        environmentLabel: null,
      }),
      expect.objectContaining({
        instanceId: "codex-work",
        displayName: "Codex Work",
        showBadge: true,
        remainingPercent: 5,
        scopeLabel: null,
        tone: "error",
        environmentLabel: null,
      }),
      expect.objectContaining({
        instanceId: "antigravity",
        displayName: "Antigravity",
        showBadge: false,
        remainingPercent: 80,
        scopeLabel: "Gemini",
        tone: null,
        environmentLabel: null,
      }),
      expect.objectContaining({
        instanceId: "cursor",
        displayName: "Grok Build",
        showBadge: false,
        remainingPercent: null,
        scopeLabel: null,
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
