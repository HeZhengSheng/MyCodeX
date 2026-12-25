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
    roleTitle: "开发工程师",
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
  await expect.element(screen.getByText("开发工程师", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("已启用", { exact: true })).toBeVisible();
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

it("matches by roleTitle, excludes self, and allows selecting a paused Bot with unified status", async () => {
  const source = {
    id: BotId.make("bot_source"),
    name: "Ethan",
    roleTitle: "开发工程师",
    avatar: "mascot:A1",
    paused: false,
    mentionToken: "bmn_00000000-0000-0000-0000-000000000000",
  };
  const pausedPeer = {
    id: BotId.make("bot_cody"),
    name: "Cody",
    roleTitle: "权限管理员",
    avatar: "mascot:A2",
    paused: true,
    mentionToken: "bmn_00000000-0000-0000-0000-000000000002",
  };
  const send = vi.fn<(message: string) => void>();
  function Composer() {
    const [value, setValue] = useState("");
    return (
      <BotPromptEditor
        botId={source.id}
        bots={[source, pausedPeer]}
        value={value}
        onChange={setValue}
        onSend={() => send(value)}
        disabled={false}
      />
    );
  }
  await using screen = await render(<Composer />);
  await screen.getByRole("textbox", { name: "Bot 消息" }).click();
  await userEvent.keyboard("@权限");
  await expect.element(screen.getByText("@Cody", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("权限管理员", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("已暂停", { exact: true })).toBeVisible();
  expect(screen.getByText("@Ethan", { exact: true }).elements()).toHaveLength(0);
  await userEvent.keyboard("{Enter}{Enter}");
  expect(send).toHaveBeenCalledWith(`${formatBotMention(pausedPeer)} `);
});

it("renders the Bot @ menu at z-40 on a solid opaque bordered surface", async () => {
  const source = BotId.make("bot_source");
  const target = {
    id: BotId.make("bot_reviewer"),
    name: "Reviewer",
    roleTitle: "开发工程师",
    avatar: "mascot:A1",
    paused: false,
    mentionToken: "bmn_00000000-0000-0000-0000-000000000001",
  };
  function Composer() {
    const [value, setValue] = useState("");
    return (
      <BotPromptEditor
        embedded
        botId={source}
        bots={[target]}
        value={value}
        onChange={setValue}
        onSend={() => {}}
        disabled={false}
      />
    );
  }
  await using screen = await render(<Composer />);
  await screen.getByRole("textbox", { name: "Bot 消息" }).click();
  await userEvent.keyboard("@Rev");
  await expect.element(screen.getByText("@Reviewer", { exact: true })).toBeVisible();
  const drawer = document.querySelector<HTMLElement>('[data-composer-command-drawer="true"]')!;
  const drawerStyle = window.getComputedStyle(drawer);
  const wrapperStyle = window.getComputedStyle(drawer.parentElement!);
  expect(wrapperStyle.zIndex).toBe("40");
  expect(drawerStyle.backgroundColor.startsWith("rgb(")).toBe(true);
  expect(drawerStyle.backdropFilter).toBe("none");
  expect(drawerStyle.borderBottomWidth).toBe("1px");
});
