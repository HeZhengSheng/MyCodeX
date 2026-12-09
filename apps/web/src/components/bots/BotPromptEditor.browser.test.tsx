import { BotId } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { BotPromptEditor } from "./BotPromptEditor";
import { formatBotMention } from "./botMentions";

it("inserts a structured Bot mention with Enter and sends it on the next Enter", async () => {
  const source = BotId.make("bot_source");
  const target = {
    id: BotId.make("bot_reviewer"),
    name: "Reviewer",
    avatar: "mascot:A1",
    paused: false,
    mentionToken: "bmn_00000000-0000-0000-0000-000000000001",
  };
  const send = vi.fn<(message: string) => void>();
  function Composer() {
    const [value, setValue] = useState("");
    return (
      <BotPromptEditor
        botId={source}
        bots={[target]}
        value={value}
        onChange={setValue}
        onSend={() => send(value)}
        disabled={false}
      />
    );
  }
  await using screen = await render(<Composer />);
  await screen.getByRole("textbox", { name: "Bot 消息" }).click();
  await userEvent.keyboard("@Rev");
  await expect.element(screen.getByText("@Reviewer", { exact: true })).toBeVisible();
  expect(screen.getByRole("option").element().querySelector("img")).not.toBeNull();
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByText("@Reviewer", { exact: true })).toBeVisible();
  expect(
    screen.getByRole("textbox", { name: "Bot 消息" }).element().querySelector("img"),
  ).not.toBeNull();
  expect(send).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  expect(send).toHaveBeenCalledWith(`${formatBotMention(target)} `);
});
