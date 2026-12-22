import { page } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { APP_VERSION } from "~/branding";
import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";

vi.mock("./SidebarUpdatePill", () => ({
  SidebarUpdatePill: () => null,
  SidebarUpdateArchitectureWarning: () => null,
}));

import { SidebarBrandWidthProbe, SidebarChromeHeader } from "./SidebarChrome";

describe("SidebarChromeHeader", () => {
  it("shows the app version badge without history navigation buttons", async () => {
    await page.viewport(1280, 800);
    await using screen = await render(
      <SidebarProvider>
        <SidebarChromeHeader isElectron />
      </SidebarProvider>,
    );

    const versionBadge = screen.getByText(`v${APP_VERSION}`);
    await expect.element(versionBadge).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Go back" })).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Go forward" }))
      .not.toBeInTheDocument();
  });

  it("measures brand and version width in SidebarBrandWidthProbe", async () => {
    await page.viewport(1280, 800);
    const onWidthChange = vi.fn();
    await using _screen = await render(
      <SidebarProvider>
        <SidebarBrandWidthProbe onWidthChange={onWidthChange} />
      </SidebarProvider>,
    );

    await vi.waitFor(() => {
      expect(onWidthChange).toHaveBeenCalled();
      expect(onWidthChange.mock.lastCall?.[0]).toBeGreaterThan(0);
    });
  });
});
