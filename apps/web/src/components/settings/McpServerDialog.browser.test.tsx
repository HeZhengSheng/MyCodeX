import "~/index.css";
import { getTranslationsSnapshot, GTProvider } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { initializeI18n } from "../../i18n/initializeI18n";
import { McpServerDialog } from "./McpServerDialog";

it("imports MCP JSON into the form and marks authorization headers as secrets", async () => {
  const save = vi.fn(async () => true);
  await using _screen = await render(
    <McpServerDialog inherited={false} names={[]} onClose={() => {}} onSave={save} />,
  );
  await userEvent.click(page.getByText("Import JSON", { exact: true }));
  await userEvent.fill(
    page.getByLabelText("MCP configuration JSON"),
    JSON.stringify({
      mcpServers: {
        notes: {
          description: "Read notes",
          url: "https://example.test/mcp",
          headers: { Authorization: "test-value" },
        },
      },
    }),
  );
  await userEvent.click(page.getByRole("button", { name: "Fill form" }));
  await expect.element(page.getByLabelText("Secret value")).toHaveAttribute("type", "password");
  await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));
  expect(save).toHaveBeenCalledWith({
    name: "notes",
    config: {
      enabled: true,
      description: "Read notes",
      transport: {
        type: "http",
        url: "https://example.test/mcp",
        headers: [{ name: "Authorization", value: "test-value", sensitive: true }],
      },
    },
  });
});

it("displays the MCP editor in Simplified Chinese", async () => {
  using _locale = {
    [Symbol.dispose]() {
      initializeI18n(() => {});
    },
  };
  const translations = await getTranslationsSnapshot("zh");
  await using _screen = await render(
    <GTProvider locale="zh" translations={translations}>
      <McpServerDialog inherited={false} names={[]} onClose={() => {}} onSave={async () => true} />
    </GTProvider>,
  );
  const dialog = page.getByRole("dialog");
  await expect
    .element(dialog.getByRole("heading", { level: 2 }))
    .toHaveTextContent("添加 MCP 服务");
  await expect.element(dialog.getByText("导入 JSON", { exact: true })).toBeVisible();
});

it("pins validation errors outside the scrollable dialog panel above the footer", async () => {
  await using _screen = await render(
    <McpServerDialog inherited={false} names={[]} onClose={() => {}} onSave={async () => false} />,
  );
  const dialog = page.getByRole("dialog");
  await userEvent.click(dialog.getByRole("button", { name: "Save", exact: true }));
  const alert = dialog.getByRole("alert");
  await expect.element(alert).toBeVisible();
  const alertElement = alert.element();
  expect(alertElement.closest('[data-slot="dialog-panel"]')).toBeNull();
  const footer = dialog.element().querySelector('[data-slot="dialog-footer"]');
  expect(footer).not.toBeNull();
  expect(alertElement.compareDocumentPosition(footer!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});
