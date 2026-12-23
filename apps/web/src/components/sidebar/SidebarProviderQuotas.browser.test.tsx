import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { SidebarProviderQuotas } from "./SidebarProviderQuotas";
import type { SidebarProviderQuotaPresentations } from "./sidebarProviderQuotas.logic";

const mocks = vi.hoisted(() => ({
  presentations: new Map() as SidebarProviderQuotaPresentations,
  primaryEnvironmentId: null as EnvironmentId | null,
  isMobile: false,
  setOpenMobile: vi.fn(),
  navigate: vi.fn(),
  refreshProviders: vi.fn<(input: unknown) => Promise<void>>(() => Promise.resolve()),
}));

vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  useAtomValue: () => mocks.presentations,
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => mocks.navigate,
}));

vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationsWithProvidersAtom: {} },
}));

vi.mock("../../state/environments", () => ({
  usePrimaryEnvironmentId: () => mocks.primaryEnvironmentId,
}));

vi.mock("../../state/server", () => ({
  serverEnvironment: { refreshProviders: {} },
}));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => mocks.refreshProviders,
}));

vi.mock("../ui/sidebar", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ui/sidebar")>()),
  useSidebarMobile: () => ({
    isMobile: mocks.isMobile,
    setOpenMobile: mocks.setOpenMobile,
  }),
}));

vi.mock("../../hooks/useNowMinute", () => ({ useNowMinute: () => "2026-12-08T08:00" }));

const checkedAt = "2026-12-08T08:00:00.000Z";

function makeProvider(
  overrides: Partial<ServerProvider> & Pick<ServerProvider, "instanceId" | "driver">,
): ServerProvider {
  return {
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

function setupEnvironment(
  environmentId: EnvironmentId,
  providers: readonly ServerProvider[],
  options: { readonly isMobile?: boolean } = {},
) {
  mocks.isMobile = options.isMobile ?? false;
  mocks.setOpenMobile.mockReset();
  mocks.navigate.mockReset();
  mocks.refreshProviders.mockReset();
  mocks.refreshProviders.mockImplementation(() => Promise.resolve());
  mocks.primaryEnvironmentId = environmentId;
  mocks.presentations = new Map([
    [
      environmentId,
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

describe("SidebarProviderQuotas", () => {
  it("renders configured provider 5h quotas, weekly fallbacks, dual tooltips, tones, and placeholders", async () => {
    const envId = EnvironmentId.make("env-sidebar-quotas-render");
    setupEnvironment(envId, [
      makeProvider({
        instanceId: ProviderInstanceId.make("codex"),
        driver: ProviderDriverKind.make("codex"),
        usageLimits: {
          checkedAt,
          windows: [
            {
              id: "primary",
              kind: "session",
              label: "5-hour",
              usedPercent: 85,
              windowDurationMins: 300,
            },
            {
              id: "secondary",
              kind: "weekly",
              label: "Weekly",
              usedPercent: 28,
              windowDurationMins: 10_080,
            },
          ],
        },
      }),
      makeProvider({
        instanceId: ProviderInstanceId.make("antigravity"),
        driver: ProviderDriverKind.make("antigravity"),
        usageLimits: {
          checkedAt,
          windows: [
            {
              id: "3p-5h",
              kind: "session",
              label: "Claude and GPT models · 5-hour",
              usedPercent: 60,
              windowDurationMins: 300,
            },
            {
              id: "gemini-5h",
              kind: "session",
              label: "Gemini Models · 5-hour",
              usedPercent: 20,
              resetsAt: "2026-12-08T11:12:00.000Z",
              windowDurationMins: 300,
            },
            {
              id: "gemini-weekly",
              kind: "weekly",
              label: "Gemini Models · Weekly",
              usedPercent: 35,
              resetsAt: "2026-12-10T07:56:00.000Z",
              windowDurationMins: 10_080,
            },
          ],
        },
      }),
      makeProvider({
        instanceId: ProviderInstanceId.make("claude"),
        driver: ProviderDriverKind.make("claudeAgent"),
        usageLimits: {
          checkedAt,
          windows: [
            {
              id: "seven_day",
              kind: "weekly",
              label: "Weekly",
              usedPercent: 95,
              windowDurationMins: 10_080,
            },
          ],
        },
      }),
      makeProvider({
        instanceId: ProviderInstanceId.make("cursor"),
        driver: ProviderDriverKind.make("cursor"),
        usageLimits: {
          checkedAt,
          windows: [
            {
              id: "monthly",
              kind: "monthly",
              label: "Monthly",
              usedPercent: 40,
              windowDurationMins: 43_200,
            },
          ],
        },
      }),
      makeProvider({
        instanceId: ProviderInstanceId.make("disabled-codex"),
        driver: ProviderDriverKind.make("codex"),
        enabled: false,
      }),
    ]);

    await using screen = await render(
      <SharedTooltipProvider>
        <ul>
          <SidebarProviderQuotas />
        </ul>
      </SharedTooltipProvider>,
    );

    const codexButton = screen.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Codex · 5h 15% · Weekly 72%"]',
    );
    const antigravityButton = screen.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Antigravity · 5h 80%(3h 12m) · Weekly 65%(1d 23h 56m)"]',
    );
    const claudeButton = screen.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Claude · Weekly 5%"]',
    );
    const cursorButton = screen.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Grok Build · No 5h or weekly usage"]',
    );

    expect(codexButton?.textContent).toBe("15%");
    expect(codexButton?.querySelector(".text-warning-foreground")).not.toBeNull();
    expect(antigravityButton?.textContent).toBe("80%");
    expect(antigravityButton?.querySelector(".text-sidebar-foreground")).not.toBeNull();
    expect(claudeButton?.textContent).toBe("5%");
    expect(claudeButton?.querySelector(".text-error-foreground")).not.toBeNull();
    expect(cursorButton?.textContent).toBe("--");
    expect(screen.container.querySelectorAll("button")).toHaveLength(5);

    await userEvent.hover(antigravityButton!);
    await expect
      .element(page.getByText("5h 80%(3h 12m) · Weekly 65%(1d 23h 56m)", { exact: true }))
      .toBeVisible();
  });

  it("opens usage on click and closes mobile sidebar when mobile", async () => {
    const envId = EnvironmentId.make("env-sidebar-quotas-click");
    setupEnvironment(
      envId,
      [
        makeProvider({
          instanceId: ProviderInstanceId.make("codex"),
          driver: ProviderDriverKind.make("codex"),
          usageLimits: {
            checkedAt,
            windows: [
              {
                id: "primary",
                kind: "session",
                label: "5-hour",
                usedPercent: 25,
                windowDurationMins: 300,
              },
            ],
          },
        }),
      ],
      { isMobile: true },
    );

    await using screen = await render(
      <ul>
        <SidebarProviderQuotas />
      </ul>,
    );

    await act(() => {
      screen.container
        .querySelector<HTMLButtonElement>('button[aria-label="Codex · 5h 75%"]')
        ?.click();
    });

    expect(mocks.setOpenMobile).toHaveBeenCalledWith(false);
    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/usage" });
  });

  it("auto-refreshes on mount and runs manual limits-only refresh when clicking refresh", async () => {
    const envId = EnvironmentId.make("env-sidebar-quotas-refresh");
    setupEnvironment(envId, [
      makeProvider({
        instanceId: ProviderInstanceId.make("codex"),
        driver: ProviderDriverKind.make("codex"),
      }),
    ]);

    await using screen = await render(
      <ul>
        <SidebarProviderQuotas />
      </ul>,
    );

    expect(mocks.refreshProviders).toHaveBeenCalledTimes(1);
    expect(mocks.refreshProviders).toHaveBeenCalledWith({
      environmentId: envId,
      input: { limitsOnly: true },
    });

    let resolveManualRefresh: (() => void) | undefined;
    mocks.refreshProviders.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveManualRefresh = resolve;
        }),
    );

    const refreshButton = screen.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Refresh limits"]',
    );
    expect(refreshButton).not.toBeNull();

    await act(() => {
      refreshButton?.click();
    });

    expect(mocks.refreshProviders).toHaveBeenCalledTimes(2);
    expect(refreshButton?.disabled).toBe(true);

    await act(async () => {
      resolveManualRefresh?.();
      await Promise.resolve();
    });

    expect(refreshButton?.disabled).toBe(false);
  });

  it("renders nothing when no configured providers are available", async () => {
    const envId = EnvironmentId.make("env-sidebar-quotas-empty");
    setupEnvironment(envId, [
      makeProvider({
        instanceId: ProviderInstanceId.make("codex"),
        driver: ProviderDriverKind.make("codex"),
        installed: false,
      }),
    ]);

    await using screen = await render(
      <ul>
        <SidebarProviderQuotas />
      </ul>,
    );

    expect(screen.container.querySelector("button")).toBeNull();
    expect(mocks.refreshProviders).not.toHaveBeenCalled();
  });
});
