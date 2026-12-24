import {
  BotId,
  BotSessionId,
  IsoDateTime,
  type BotRecord,
  type BotSession,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { botConversationList } from "./botConversations";
import { BotSidebarRow } from "./BotSidebarRow";

const BOT_ID = BotId.make("bot_alam");

function makeSession(id: string, title: string, minute: number): BotSession {
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    id: BotSessionId.make(id),
    title,
    messages: [],
    createdAt: IsoDateTime.make(`2026-12-24T09:${pad(minute)}:00.000Z`),
    updatedAt: IsoDateTime.make(`2026-12-24T10:${pad(minute)}:00.000Z`),
  };
}

function makeBot(sessions: readonly BotSession[]): BotRecord {
  const now = IsoDateTime.make("2026-12-24T09:00:00.000Z");
  return {
    id: BOT_ID,
    name: "Alam",
    roleTitle: "MX产品经理",
    avatarColor: "#0f766e",
    soul: "负责 MX Code 需求收敛。",
    primaryModel: "gemini-4-hydrogen",
    paused: false,
    workspaceDir: "/tmp/bot-alam",
    knowledgeFiles: [],
    triggers: [],
    memories: [],
    messages: [],
    sessions: [...sessions],
    createdAt: now,
    updatedAt: now,
  };
}

it("caps expanded sidebar sub-list to main + 5 recent items, keeps selected exposed, and resets on collapse", async () => {
  const main = makeSession("sess_main", "主对话", 0);
  const sides = Array.from({ length: 7 }, (_, i) =>
    makeSession(`sess_${i + 1}`, `支线 ${i + 1}`, i + 1),
  );
  const sessions = [main, ...sides];
  const bot = makeBot(sessions);
  const conversations = botConversationList(sessions, []);

  await using screen = await render(
    <ul>
      <BotSidebarRow
        bot={bot}
        summary="最近动态"
        latestAt={IsoDateTime.make("2026-12-24T10:07:00.000Z")}
        dispatches={[]}
        conversations={conversations}
        directory={[bot]}
        projects={new Map()}
        selectedId="sess_1"
        onOpenConversation={vi.fn()}
        active
        onOpen={vi.fn()}
      />
    </ul>,
  );

  const expandRowButton = screen.getByRole("button", { name: "对话列表 · Alam" });
  await userEvent.click(expandRowButton);

  // Main + top 5 (支线 7..3) + out-of-window selected (支线 1) = 7 visible, 1 hidden (支线 2).
  await expect.element(screen.getByRole("button", { name: "主对话" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /支线 7/ })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /支线 1/ })).toBeVisible();
  expect(screen.container.textContent).not.toContain("支线 2");

  const showMoreBtn = screen.getByRole("button", { name: "展开更多（剩余 1 条）" });
  await userEvent.click(showMoreBtn);
  await expect.element(screen.getByRole("button", { name: /支线 2/ })).toBeVisible();

  const collapseBtn = screen.getByRole("button", { name: "收起" });
  await userEvent.click(collapseBtn);
  expect(screen.container.textContent).not.toContain("支线 2");
  await expect.element(screen.getByRole("button", { name: "展开更多（剩余 1 条）" })).toBeVisible();

  // Expand all, then collapse and reopen the Bot row: show-more state resets cleanly.
  await userEvent.click(screen.getByRole("button", { name: "展开更多（剩余 1 条）" }));
  await expect.element(screen.getByRole("button", { name: /支线 2/ })).toBeVisible();

  await userEvent.click(expandRowButton);
  await userEvent.click(expandRowButton);
  expect(screen.container.textContent).not.toContain("支线 2");
  await expect.element(screen.getByRole("button", { name: "展开更多（剩余 1 条）" })).toBeVisible();
});
