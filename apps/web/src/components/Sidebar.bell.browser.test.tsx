import { createMemoryHistory } from "@tanstack/react-router";
import { RuntimeRequestId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import * as primaryAuth from "~/environments/primary/auth";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { I18nProvider } from "~/i18n/I18nProvider";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";
import { SidebarThreadHeader } from "./sidebar/SidebarThreadHeader";
import { SharedTooltipProvider } from "./ui/shared-tooltip";
import { SidebarProvider } from "./ui/sidebar";

vi.mock("~/environments/primary/auth", { spy: true });
vi.mock("~/components/ThreadRouteView", () => ({ ThreadRouteView: () => null }));

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("filters attention and running threads in urgency order with row status labels", async () => {
  const idle = threadWithHistory("bell-idle", 1);
  const running = {
    ...threadWithHistory("bell-running", 1),
    shellOverrides: {
      status: "running" as const,
      updatedAt: DateTime.makeUnsafe("2026-03-17T19:15:00.000Z"),
      latestUserMessageAt: DateTime.makeUnsafe("2026-03-17T19:15:00.000Z"),
    },
  };
  const waiting = {
    ...threadWithHistory("bell-waiting", 1),
    shellOverrides: {
      status: "running" as const,
      blockedOnThreadWait: true,
      updatedAt: DateTime.makeUnsafe("2026-03-17T19:16:00.000Z"),
      latestUserMessageAt: DateTime.makeUnsafe("2026-03-17T19:16:00.000Z"),
    },
  };
  const approval = {
    ...threadWithHistory("bell-approval", 1),
    shellOverrides: {
      pendingRuntimeRequest: {
        id: RuntimeRequestId.make("req-approval"),
        kind: "command" as const,
        createdAt: DateTime.makeUnsafe("2026-03-17T19:13:00.000Z"),
      },
      updatedAt: DateTime.makeUnsafe("2026-03-17T19:13:00.000Z"),
      latestUserMessageAt: DateTime.makeUnsafe("2026-03-17T19:13:00.000Z"),
    },
  };

  using _environment = installFakeEnvironment([idle, waiting, running, approval]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  using _auth = vi
    .spyOn(primaryAuth, "resolveInitialServerAuthGateState")
    .mockResolvedValue({ status: "authenticated" });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${idle.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });

  await expect.element(screen.getByText("Thread bell-running")).toBeVisible();
  const bell = screen.getByRole("button", { name: "Threads that need attention or are running" });
  await expect.element(bell).toBeVisible();
  expect(bell.element().querySelector('[data-bell-dot="attention"]')).not.toBeNull();

  await bell.click();
  await expect.element(bell).toHaveAttribute("aria-pressed", "true");

  const list = screen.getByRole("list", { name: "Threads that need attention or are running" });
  await expect.element(list).toBeVisible();
  await vi.waitFor(() => {
    const rows = [...list.element().querySelectorAll("button")];
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain("Thread bell-approval");
    expect(rows[0]?.textContent).toContain("Approval");
    expect(rows[1]?.textContent).toContain("Thread bell-running");
    expect(rows[1]?.textContent).toContain("Working");
    expect(rows[2]?.textContent).toContain("Thread bell-waiting");
    expect(rows[2]?.textContent).toContain("Waiting");
  });
});

it("renders warning, info, or no bell dot and split tooltips for attention vs running counts", async () => {
  const renderHeader = (attentionCount: number, runningCount: number) => (
    <I18nProvider>
      <SharedTooltipProvider>
        <SidebarProvider>
          <SidebarThreadHeader
            hasProjects={false}
            projectScope={null}
            expanded
            onToggle={() => {}}
            searchOpen={false}
            onToggleSearch={() => {}}
            searchButtonRef={createRef()}
            attentionOnly={false}
            attentionCount={attentionCount}
            runningCount={runningCount}
            onToggleAttention={() => {}}
            onAddProject={() => {}}
            onNewThread={() => {}}
            newThreadDisabled={false}
            newThreadShortcutLabel={null}
            newThreadInProjectShortcutLabel={null}
            showNewThreadInProjectHint={false}
            searchInputRef={createRef()}
            searchQuery=""
            onSearchQueryChange={() => {}}
            onSearchKeyDown={() => {}}
            isSearching={false}
            searchResultCount={0}
            activeSearchResultIndex={0}
            onClearSearch={() => {}}
          />
        </SidebarProvider>
      </SharedTooltipProvider>
    </I18nProvider>
  );

  await using screen = await render(renderHeader(0, 0), { router: false });
  const bell = screen.getByRole("button", { name: "Threads that need attention or are running" });
  await expect.element(bell).toBeVisible();
  expect(bell.element().querySelector("[data-bell-dot]")).toBeNull();

  await screen.rerender(renderHeader(0, 2));
  const runningDot = bell.element().querySelector('[data-bell-dot="running"]');
  expect(runningDot).not.toBeNull();
  expect(runningDot?.className).toContain("bg-info");

  await screen.rerender(renderHeader(2, 3));
  const attentionDot = bell.element().querySelector('[data-bell-dot="attention"]');
  expect(attentionDot).not.toBeNull();
  expect(attentionDot?.className).toContain("bg-warning");
});
