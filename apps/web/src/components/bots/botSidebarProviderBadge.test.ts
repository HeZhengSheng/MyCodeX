import {
  EnvironmentId,
  IsoDateTime,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import type { useGT } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { formatBotProviderBadgeTooltip, resolveBotProviderBadge } from "./botSidebarProviderBadge";
import type { SidebarProviderQuotaPresentations } from "../sidebar/sidebarProviderQuotas.logic";

const ENV_ID = EnvironmentId.make("env_1");
const NOW = Date.parse("2026-12-25T10:00:00.000Z");

const fakeGt = ((text: string, vars?: Record<string, string | number>) =>
  vars
    ? text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ""))
    : text) as ReturnType<typeof useGT>;

function makeProvider(
  overrides: Partial<ServerProvider> & Pick<ServerProvider, "instanceId" | "driver">,
): ServerProvider {
  return {
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: IsoDateTime.make("2026-12-25T09:55:00.000Z"),
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

function makePresentations(
  providers: readonly ServerProvider[],
): SidebarProviderQuotaPresentations {
  return new Map([
    [
      ENV_ID,
      {
        entry: { target: { label: "Local" } },
        connection: { phase: "connected" },
        serverConfig: {
          providers,
          settings: { providerInstances: {} },
        },
      },
    ],
  ]);
}

describe("botSidebarProviderBadge", () => {
  it("resolves A0/A3 labels for multi-account providers and formats quota countdown tooltip", () => {
    const a0 = makeProvider({
      instanceId: ProviderInstanceId.make("antigravity_0"),
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity 0",
      usageLimits: {
        checkedAt: IsoDateTime.make("2026-12-25T09:55:00.000Z"),
        windows: [
          {
            id: "gemini-5h",
            kind: "session",
            label: "5h",
            usedPercent: 20,
            resetsAt: IsoDateTime.make("2026-12-25T12:30:00.000Z"),
            windowDurationMins: 300,
          },
        ],
      },
    });
    const a3 = makeProvider({
      instanceId: ProviderInstanceId.make("antigravity_3"),
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity 3",
      usageLimits: {
        checkedAt: IsoDateTime.make("2026-12-25T09:55:00.000Z"),
        windows: [],
        unavailable: { reason: "probeFailed" },
      },
    });
    const presentations = makePresentations([a0, a3]);

    const badgeA0 = resolveBotProviderBadge({
      primaryModel: "antigravity_0::gemini-4",
      environmentId: ENV_ID,
      presentations,
    });
    expect(badgeA0.kind).toBe("provider");
    if (badgeA0.kind === "provider") {
      expect(badgeA0.shortLabel).toBe("A0");
      expect(badgeA0.unavailable).toBe(false);
      expect(badgeA0.fiveHourRemainingPercent).toBe(80);
    }
    expect(formatBotProviderBadgeTooltip(badgeA0, NOW, fakeGt)).toBe(
      "Antigravity 0 · 5h 剩余 80%(2h 30m)",
    );

    const badgeA3 = resolveBotProviderBadge({
      primaryModel: "antigravity_3::gemini-4",
      environmentId: ENV_ID,
      presentations,
    });
    expect(badgeA3.kind).toBe("provider");
    if (badgeA3.kind === "provider") {
      expect(badgeA3.shortLabel).toBe("A3");
      expect(badgeA3.quotaUnavailableReason).toBe("probeFailed");
    }
    expect(formatBotProviderBadgeTooltip(badgeA3, NOW, fakeGt)).toBe(
      "Antigravity 3 · 额度拉取失败",
    );
  });

  it("omits shortLabel for a single account without accentColor and shows fallback tooltip when limits are empty", () => {
    const codex = makeProvider({
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex",
    });
    const badge = resolveBotProviderBadge({
      primaryModel: "codex::gpt-5",
      environmentId: ENV_ID,
      presentations: makePresentations([codex]),
    });
    expect(badge.kind).toBe("provider");
    if (badge.kind === "provider") {
      expect(badge.shortLabel).toBeNull();
      expect(badge.unavailable).toBe(false);
    }
    expect(formatBotProviderBadgeTooltip(badge, NOW, fakeGt)).toBe("Codex · 暂无额度数据");
  });

  it("returns unconfigured, missing, and disabled states instead of falling back to another account", () => {
    const disabled = makeProvider({
      instanceId: ProviderInstanceId.make("claude_old"),
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: "Claude Old",
      enabled: false,
    });
    const presentations = makePresentations([disabled]);

    const empty = resolveBotProviderBadge({
      primaryModel: "   ",
      environmentId: ENV_ID,
      presentations,
    });
    expect(empty).toEqual({ kind: "unconfigured" });
    expect(formatBotProviderBadgeTooltip(empty, NOW, fakeGt)).toBe("未配置提供方");

    const missing = resolveBotProviderBadge({
      primaryModel: "deleted_inst::model-x",
      environmentId: ENV_ID,
      presentations,
    });
    expect(missing).toEqual({ kind: "missing", rawModel: "deleted_inst::model-x" });
    expect(formatBotProviderBadgeTooltip(missing, NOW, fakeGt)).toBe(
      "提供方不可用 · deleted_inst::model-x",
    );

    const disabledBadge = resolveBotProviderBadge({
      primaryModel: "claude_old::claude-sonnet",
      environmentId: ENV_ID,
      presentations,
    });
    expect(disabledBadge.kind).toBe("provider");
    if (disabledBadge.kind === "provider") {
      expect(disabledBadge.unavailable).toBe(true);
      expect(disabledBadge.statusReason).toBe("disabled");
    }
    expect(formatBotProviderBadgeTooltip(disabledBadge, NOW, fakeGt)).toBe("Claude Old · 已停用");
  });
});
