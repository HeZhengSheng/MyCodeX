import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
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
        notes: { url: "https://example.test/mcp", headers: { Authorization: "test-value" } },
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
      transport: {
        type: "http",
        url: "https://example.test/mcp",
        headers: [{ name: "Authorization", value: "test-value", sensitive: true }],
      },
    },
  });
});
