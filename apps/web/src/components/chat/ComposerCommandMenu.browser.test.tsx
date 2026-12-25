import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { ComposerCommandMenu, type ComposerCommandItem } from "./ComposerCommandMenu";
import { ComposerCommandMenuLayer } from "./ComposerCommandMenuLayer";

const LONG = "A description long enough to be cut off in a narrow menu row";
const items: ComposerCommandItem[] = Array.from({ length: 30 }, (_, index) => ({
  id: `command:${index}`,
  type: "mcp",
  status: index % 2 ? "Not enabled" : "Enabled",
  name: "example",
  label: `/command-${index}`,
  description: `${LONG} ${index}`,
}));

function Menu(props: { activeItemId: string; items?: ComposerCommandItem[] }) {
  return (
    <div className="w-80">
      <ComposerCommandMenu
        listId="suggestions"
        items={props.items ?? items}
        resolvedTheme="light"
        isLoading={false}
        triggerKind="path"
        activeItemId={props.activeItemId}
        onHighlightedItemChange={() => {}}
        onSelect={() => {}}
      />
    </div>
  );
}

const tooltipText = () =>
  document.querySelector('[data-slot="tooltip-popup"]:not([data-ending-style])')?.textContent ??
  null;
const viewport = () => document.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;

it("aligns Bots and MCP headings and hides the MCP heading when filtered out", async () => {
  const bot: ComposerCommandItem = {
    id: "bot:bob",
    type: "bot",
    name: "Bob",
    avatar: "mascot:A1",
    mentionToken: "bob",
    label: "@Bob",
    description: "数据开发",
    paused: false,
  };
  const headings = () =>
    Array.from(viewport().querySelectorAll('[data-slot="command-group-label"]'));
  await using screen = await render(<Menu activeItemId={bot.id} items={[bot, ...items]} />);
  const labels = headings();
  expect(labels.map((label) => label.textContent)).toEqual(["Bots", "MCP"]);
  expect(labels[0]!.getBoundingClientRect().left).toBe(labels[1]!.getBoundingClientRect().left);

  await screen.rerender(<Menu activeItemId={bot.id} items={[bot]} />);
  expect(headings().map((label) => label.textContent)).toEqual(["Bots"]);
});

it("renders unified bot rows with right-aligned status and preserves paused roles", async () => {
  const bots: ComposerCommandItem[] = [
    {
      id: "bot:bob",
      type: "bot",
      name: "Bob",
      avatar: "mascot:A1",
      mentionToken: "bob",
      label: "@Bob",
      description: "负责数据仓库建模与 FDL 开发以及复杂 SQL 性能优化",
      paused: false,
    },
    {
      id: "bot:cody",
      type: "bot",
      name: "Cody",
      avatar: "mascot:A2",
      mentionToken: "cody",
      label: "@Cody",
      description: "权限管理员",
      paused: true,
    },
    {
      id: "bot:helper",
      type: "bot",
      name: "Helper",
      avatar: "mascot:A3",
      mentionToken: "helper",
      label: "@Helper",
      description: "",
      paused: false,
    },
  ];
  await using _screen = await render(<Menu activeItemId={bots[0]!.id} items={bots} />);
  const rows = viewport().querySelectorAll("[data-composer-item-id]");
  const status = (i: number) => rows[i]!.querySelector("span.flex")!.lastElementChild!;
  expect(rows[0]!.textContent).toContain("@Bob");
  expect(rows[0]!.textContent).toContain("负责数据仓库建模与 FDL 开发以及复杂 SQL 性能优化");
  expect(status(0).textContent).toBe("已启用");
  expect(rows[1]!.textContent).toContain("@Cody");
  expect(rows[1]!.textContent).toContain("权限管理员");
  expect(status(1).textContent).toBe("已暂停");
  expect(rows[2]!.textContent).toContain("@Helper");
  expect(rows[2]!.textContent).not.toContain("Bot");
  expect(status(2).textContent).toBe("已启用");
  expect(
    rows[0]!.querySelector('[data-slot="tooltip-trigger"], span.flex > span:first-child'),
  ).toBeDefined();
  const nameRect = rows[0]!.querySelector("span.flex > span:first-child")!.getBoundingClientRect();
  const statusRect = status(0).getBoundingClientRect();
  const rowRect = rows[0]!.getBoundingClientRect();
  expect(statusRect.right).toBeLessThanOrEqual(rowRect.right);
  expect(statusRect.height).toBeLessThan(24);
  expect(nameRect.height).toBeLessThan(24);
  expect(status(0).getBoundingClientRect().right).toBe(status(1).getBoundingClientRect().right);
  expect(status(1).getBoundingClientRect().right).toBe(status(2).getBoundingClientRect().right);
  expect(rows[1]!.firstElementChild?.className).toContain("grayscale");
  expect(rows[1]!.firstElementChild?.className).toContain("opacity-60");
  expect(rows[1]!.querySelector("span.flex > span:first-child")?.className).toContain(
    "text-secondary-label",
  );
  expect(rows[1]!.querySelector("svg")).toBeNull();
});

it("closes the highlighted row's description tooltip when the menu scrolls", async () => {
  await using _screen = await render(<Menu activeItemId="command:0" />);
  await vi.waitFor(() => expect(tooltipText()).toBe(`${LONG} 0`));

  viewport().scrollTop = 40;
  await vi.waitFor(() => expect(tooltipText()).toBeNull());
});

it("keeps the tooltip open when highlighting scrolls a row into view", async () => {
  await using screen = await render(<Menu activeItemId="command:0" />);
  await vi.waitFor(() => expect(tooltipText()).toBe(`${LONG} 0`));

  const onScroll = vi.fn();
  viewport().addEventListener("scroll", onScroll);
  await screen.rerender(<Menu activeItemId="command:25" />);
  await vi.waitFor(() => expect(onScroll).toHaveBeenCalled());
  expect(tooltipText()).toBe(`${LONG} 25`);
});

it("keeps MCP status at the right edge and truncates only long descriptions", async () => {
  await using screen = await render(<Menu activeItemId="command:0" />);
  const rows = viewport().querySelectorAll("[data-composer-item-id]");
  const status = (i: number) => rows[i]!.querySelector("span")!.lastElementChild!;
  expect(status(0).textContent).toBe("Enabled");
  expect(status(1).textContent).toBe("Not enabled");
  expect(status(0).getBoundingClientRect().right).toBe(status(1).getBoundingClientRect().right);
  expect(rows[0]!.textContent).toContain("/command-0：");
  await vi.waitFor(() => expect(tooltipText()).toBe(LONG + " 0"));
  await screen.rerender(
    <Menu activeItemId="command:0" items={[{ ...items[0]!, description: "Short" }]} />,
  );
  await vi.waitFor(() => expect(tooltipText()).toBeNull());
});

function parseColorAlpha(color: string): number {
  const slashAlpha = color.match(/\/\s*([\d.]+)\s*\)/);
  if (slashAlpha?.[1] !== undefined) return Number(slashAlpha[1]);
  const rgbaAlpha = color.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/);
  if (rgbaAlpha?.[1] !== undefined) return Number(rgbaAlpha[1]);
  if (/^(rgb|color|oklch)\(/.test(color)) return 1;
  return 0;
}

it("renders a solid opaque bordered panel without blur or bottom fade in light and dark modes", async () => {
  const hadDark = document.documentElement.classList.contains("dark");
  await using _screen = await render(
    <div className="relative bg-background p-4">
      <p className="text-foreground">Underlying message text</p>
      <Menu activeItemId="command:0" items={[items[0]!]} />
    </div>,
  );
  const assertSolidPanel = () => {
    const drawer = document.querySelector<HTMLElement>('[data-composer-command-drawer="true"]')!;
    const style = window.getComputedStyle(drawer);
    const beforeStyle = window.getComputedStyle(drawer, "::before");
    expect(parseColorAlpha(style.backgroundColor)).toBe(1);
    expect(style.backdropFilter).toBe("none");
    expect(beforeStyle.backdropFilter).toBe("none");
    expect(beforeStyle.maskImage).toBe("none");
    expect(style.borderTopWidth).toBe("1px");
    expect(style.borderRightWidth).toBe("1px");
    expect(style.borderBottomWidth).toBe("1px");
    expect(style.borderLeftWidth).toBe("1px");
    expect(parseColorAlpha(style.borderTopColor)).toBeGreaterThan(0);
    expect(parseColorAlpha(style.borderBottomColor)).toBeGreaterThan(0);
    expect(Number.parseFloat(style.borderBottomLeftRadius)).toBeGreaterThan(0);
    expect(Number.parseFloat(style.borderBottomRightRadius)).toBeGreaterThan(0);
  };
  document.documentElement.classList.remove("dark");
  assertSolidPanel();
  document.documentElement.classList.add("dark");
  assertSolidPanel();
  if (!hadDark) document.documentElement.classList.remove("dark");
});

it("positions a detached ComposerCommandMenuLayer above the composer at z-40", async () => {
  function Harness() {
    const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
    return (
      <div
        data-chat-composer-form="true"
        className="fixed bottom-4 left-4 w-80 [--chat-composer-drawer-inset:1.375rem]"
      >
        <div data-chat-composer-main-surface="true" className="h-24">
          <div ref={setAnchor} />
        </div>
        {anchor ? (
          <ComposerCommandMenuLayer anchor={anchor} detached>
            <Menu activeItemId="command:0" items={[items[0]!]} />
          </ComposerCommandMenuLayer>
        ) : null}
      </div>
    );
  }
  await using _screen = await render(<Harness />);
  await vi.waitFor(() =>
    expect(document.querySelector('[data-composer-drawer-layer="true"]')).not.toBeNull(),
  );
  const layer = document.querySelector<HTMLElement>('[data-composer-drawer-layer="true"]')!;
  const mainSurface = document.querySelector<HTMLElement>(
    '[data-chat-composer-main-surface="true"]',
  )!;
  expect(window.getComputedStyle(layer).zIndex).toBe("40");
  expect(layer.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    mainSurface.getBoundingClientRect().top,
  );
});
