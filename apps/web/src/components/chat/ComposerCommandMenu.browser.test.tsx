import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { ComposerCommandMenu, type ComposerCommandItem } from "./ComposerCommandMenu";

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
    description: "Bot",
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
