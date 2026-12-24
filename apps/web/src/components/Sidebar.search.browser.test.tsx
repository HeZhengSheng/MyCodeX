import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import * as primaryAuth from "~/environments/primary/auth";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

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

it("keeps the search query and results after opening a result", async () => {
  const worktree = { worktreePath: "/tmp/sidebar-shared", branch: "feature/sidebar" };
  const first = { ...threadWithHistory("search-first", 1), ...worktree };
  const second = { ...threadWithHistory("search-second", 1), ...worktree };
  using _environment = installFakeEnvironment([first, second]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  using _auth = vi
    .spyOn(primaryAuth, "resolveInitialServerAuthGateState")
    .mockResolvedValue({ status: "authenticated" });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${second.id}`] }),
  );
  await router.load();
  // AppRoot owns the application router.
  await using screen = await render(<AppRoot router={router} />, { router: false });
  await expect.element(screen.getByText(worktree.branch, { exact: true })).toBeVisible();
  await expect.element(screen.getByTestId("sidebar-row-folder")).toHaveLength(2);
  await screen.getByRole("button", { name: "Search threads" }).click();
  const search = screen.getByRole("combobox", { name: "Search threads" });
  const results = screen.getByRole("listbox", { name: "Thread search results" });
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${second.id}`);
  });
  await userEvent.fill(search, "search-");
  await expect.element(results.getByRole("option")).toHaveLength(2);

  await results.getByRole("option", { name: new RegExp(first.title) }).click();
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${first.id}`);
  });
  await expect.element(search).toHaveValue("search-");
  await expect.element(results.getByRole("option")).toHaveLength(2);

  const searchToggle = screen.getByRole("button", { name: "Search threads" });
  search.element().focus();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
  await expect.element(searchToggle).toHaveFocus();

  const botsTab = screen.getByRole("tab", { name: "Bots", exact: true });
  const projectsTab = screen.getByRole("tab", { name: "Projects", exact: true });
  await expect.element(projectsTab).toHaveAttribute("aria-selected", "true");
  await botsTab.click();
  await expect.element(botsTab).toHaveAttribute("aria-selected", "true");
  await expect.element(screen.getByText("暂无数字员工 Bot，点击右上角 + 创建")).toBeVisible();

  await screen.getByRole("button", { name: "New bot" }).click();
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe("/bots/new");
  });
  await expect.element(page.getByText("为你的团队添一位新搭档")).toBeVisible();
  await page.getByRole("button", { name: "更换头像与形象" }).click();
  const mascot = page.getByRole("button", { name: "Mascot E1" });
  await expect.element(mascot).toBeVisible();
  await mascot.click();
  await expect.element(mascot).not.toBeInTheDocument();

  await projectsTab.click();
  await expect.element(projectsTab).toHaveAttribute("aria-selected", "true");
  await expect.element(screen.getByText(worktree.branch, { exact: true })).toBeVisible();
});
