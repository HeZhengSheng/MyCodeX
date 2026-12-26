import {
  BotId,
  BotSessionId,
  EnvironmentId,
  IsoDateTime,
  ProviderDriverKind,
  ProviderInstanceId,
  type BotDispatchRequest,
  type BotRecord,
  type BotSession,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import type { SidebarProviderQuotaPresentations } from "../sidebar/sidebarProviderQuotas.logic";
import { SidebarContent, SidebarFooter, SidebarGroup, SidebarProvider } from "../ui/sidebar";
import {
  setBotLastConversation,
  setBotSidebarFilterMode,
  toggleBotUnreadFlag,
} from "./botSidebarPrefs";
import { useSidebarBotsController } from "./SidebarBotsSection";

const ENV_ID = EnvironmentId.make("env_1");
const mockNavigate = vi.fn();
const mockLocation = vi.fn(() => ({
  pathname: "/bots/bot_paused",
  search: { environmentId: ENV_ID, sessionId: "sess_side" } as Record<string, string | undefined>,
}));
const mockDirectories = vi.fn<
  () => ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly bots: ReadonlyArray<BotRecord>;
    readonly dispatches?: ReadonlyArray<BotDispatchRequest>;
  }>
>(() => []);

const mockPresentations = vi.fn<() => SidebarProviderQuotaPresentations>(() => new Map());
let mockCanArchive = true;
const mockSetConversationArchived = vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
const mockRenameSession = vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
const mockDeleteSession = vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
const mockConfirmDialog = vi.fn((..._args: unknown[]) => Promise.resolve(true));

vi.mock("../../confirmDialog", () => ({
  requestConfirmDialog: (...args: unknown[]) => mockConfirmDialog(...args),
}));

vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  useAtomValue: (atom: unknown) =>
    atom && typeof atom === "object" && "__mockPermission" in atom
      ? (atom as { __mockPermission: boolean }).__mockPermission
      : mockPresentations(),
}));

vi.mock("../../state/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/server")>();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      setBotConversationArchived: {
        ...actual.serverEnvironment.setBotConversationArchived,
        permissionAtom: () => ({ __mockPermission: mockCanArchive }),
      },
    },
  };
});

vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationsWithProvidersAtom: {} },
}));

vi.mock("../../hooks/useNowMinute", () => ({
  useNowMinute: () => "2026-12-25T10:00",
}));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useLocation: () => mockLocation(),
  };
});

vi.mock("./botMentions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./botMentions")>();
  return {
    ...actual,
    useBotDirectories: () => mockDirectories(),
  };
});

vi.mock("../../state/environments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/environments")>();
  return {
    ...actual,
    usePrimaryEnvironmentId: () => ENV_ID,
    useEnvironmentIdentities: () => [{ environmentId: ENV_ID, label: "Local" }],
  };
});

vi.mock("../../state/entities", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/entities")>();
  return {
    ...actual,
    useProjects: () => [],
  };
});

vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>()),
  isAtomCommandInterrupted: () => false,
  squashAtomCommandFailure: (res: unknown) => res,
}));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (cmd: { label?: string }) => {
    if (cmd?.label === "environment-data:server:bot:set-conversation-archived") {
      return mockSetConversationArchived;
    }
    if (cmd?.label === "environment-data:server:bot:rename-session") {
      return mockRenameSession;
    }
    if (cmd?.label === "environment-data:server:bot:delete-session") {
      return mockDeleteSession;
    }
    return vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
  },
}));

function makeSession(
  id: string,
  title: string,
  minute: number,
  overrides?: Partial<BotSession>,
): BotSession {
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    id: BotSessionId.make(id),
    title,
    messages: [],
    createdAt: IsoDateTime.make(`2026-12-25T09:${pad(minute)}:00.000Z`),
    updatedAt: IsoDateTime.make(`2026-12-25T10:${pad(minute)}:00.000Z`),
    ...overrides,
  };
}

function makeBot(
  id: string,
  name: string,
  paused: boolean,
  sessions: readonly BotSession[],
): BotRecord {
  const now = IsoDateTime.make("2026-12-25T09:00:00.000Z");
  return {
    id: BotId.make(id),
    name,
    roleTitle: "测试角色",
    avatarColor: "#0f766e",
    soul: "负责测试验证。",
    primaryModel: "gemini-4-hydrogen",
    paused,
    workspaceDir: `/tmp/${id}`,
    knowledgeFiles: [],
    triggers: [],
    memories: [],
    messages: [],
    sessions: [...sessions],
    createdAt: now,
    updatedAt: now,
  };
}

function SidebarBotsInner() {
  const bots = useSidebarBotsController({});
  return (
    <div className="flex h-80 w-72 flex-col bg-sidebar">
      <SidebarContent
        className="min-h-full"
        fixedFooter={bots.footer}
        fixedHeader={<SidebarGroup>{bots.searchField}</SidebarGroup>}
      >
        <SidebarGroup className="flex-1">{bots.list}</SidebarGroup>
      </SidebarContent>
      <SidebarFooter data-testid="quota-footer">
        <div className="h-7 rounded-md bg-sidebar-control-surface px-2 text-xs">A0 · 80%</div>
      </SidebarFooter>
    </div>
  );
}

function TestSidebarBots() {
  return (
    <SidebarProvider>
      <SidebarBotsInner />
    </SidebarProvider>
  );
}

it("groups filter menu with switch default on, shows active filter dot, recovers hidden paused bots on both tabs, and opens main chat on card click", async () => {
  globalThis.localStorage.clear();
  mockNavigate.mockClear();
  setBotSidebarFilterMode("all");

  const main = makeSession("sess_main", "主对话", 0);
  const side = makeSession("sess_side", "支线讨论", 5, {
    messages: [
      {
        id: "m_run",
        role: "bot",
        sender: "Alam",
        text: "",
        status: "running",
        createdAt: IsoDateTime.make("2026-12-25T10:05:00.000Z"),
      },
    ],
  });
  const pausedBot = makeBot("bot_paused", "Alam", true, [main, side]);
  setBotLastConversation(ENV_ID, pausedBot.id, { kind: "direct", sessionId: side.id });
  toggleBotUnreadFlag(pausedBot.id, true);

  mockDirectories.mockReturnValue([
    {
      environmentId: ENV_ID,
      bots: [pausedBot],
      dispatches: [],
    },
  ]);

  await using screen = await render(<TestSidebarBots />);

  // Default state: no active filter dot, paused bot is visible.
  expect(screen.container.querySelector('[data-filter-dot="active"]')).toBeNull();
  await expect.element(screen.getByText("Alam")).toBeVisible();

  // Clicking Bot main card opens main conversation (Scheme A), not the running/remembered side session.
  await userEvent.click(screen.getByRole("button", { name: /^Alam / }));
  expect(mockNavigate).toHaveBeenCalledWith({
    to: "/bots/$botId",
    params: { botId: pausedBot.id },
    search: { environmentId: ENV_ID, sessionId: main.id },
  });

  // Re-flag unread so 未读与待处理 tab also matches pausedBot.
  toggleBotUnreadFlag(pausedBot.id, true);

  // Open filter menu: verify 排序 / 显示 / 管理 sections and switch default checked.
  const filterBtn = screen.getByRole("button", { name: "Bot filters" });
  await userEvent.click(filterBtn);
  await expect.element(page.getByText("排序")).toBeVisible();
  await expect.element(page.getByText("显示", { exact: true })).toBeVisible();
  await expect.element(page.getByText("管理")).toBeVisible();
  const showPausedItem = page.getByRole("menuitemcheckbox", { name: "显示已暂停的 Bot" });
  await expect.element(showPausedItem).toHaveAttribute("aria-checked", "true");

  // Turn off 显示已暂停的 Bot -> active filter dot appears and empty state offers one-click recovery.
  await userEvent.click(showPausedItem);
  await userEvent.keyboard("{Escape}");
  expect(screen.container.querySelector('[data-filter-dot="active"]')).not.toBeNull();
  await expect.element(screen.getByText("已隐藏 1 个暂停的 Bot")).toBeVisible();

  // Switch to 未读与待处理 tab -> same hidden-paused empty state applies.
  await userEvent.click(screen.getByRole("tab", { name: /未读与待处理/ }));
  await expect.element(screen.getByText("已隐藏 1 个暂停的 Bot")).toBeVisible();

  // One-click 显示全部 restores paused bots and clears the active filter dot.
  await userEvent.click(screen.getByRole("button", { name: "显示全部" }));
  await expect.element(screen.getByText("Alam")).toBeVisible();
  expect(screen.container.querySelector('[data-filter-dot="active"]')).toBeNull();

  // Non-default sort (Name) lights the active filter dot; resetting to Recent activity clears it.
  await userEvent.click(filterBtn);
  await userEvent.click(page.getByRole("menuitemradio", { name: "Name" }));
  await userEvent.keyboard("{Escape}");
  expect(screen.container.querySelector('[data-filter-dot="active"]')).not.toBeNull();

  await userEvent.click(filterBtn);
  await userEvent.click(page.getByRole("menuitemradio", { name: "Recent activity" }));
  await userEvent.keyboard("{Escape}");
  expect(screen.container.querySelector('[data-filter-dot="active"]')).toBeNull();
});

it("removes persistent bottom action bar while keeping inline group creation from the header menu and bottom clearance above the quota footer", async () => {
  globalThis.localStorage.clear();
  mockNavigate.mockClear();
  setBotSidebarFilterMode("all");

  const bots = Array.from({ length: 8 }, (_, index) =>
    makeBot(`bot_${index}`, `员工${index}`, false, [makeSession(`sess_${index}`, "主对话", index)]),
  );
  mockDirectories.mockReturnValue([
    {
      environmentId: ENV_ID,
      bots,
      dispatches: [],
    },
  ]);

  await using screen = await render(<TestSidebarBots />);

  // No persistent bottom bar buttons outside the menu.
  expect(screen.container.textContent).not.toContain("批量配模型");
  expect(screen.container.textContent).not.toContain("新建分组");

  // Scroll to the very bottom and confirm the last row clears the quota footer without overlap.
  const viewport = screen.container.querySelector('[data-slot="scroll-area-viewport"]');
  expect(viewport).not.toBeNull();
  if (viewport) viewport.scrollTop = viewport.scrollHeight;
  const lastRow = screen.container.querySelectorAll("ul > li");
  const lastRowRect = lastRow[lastRow.length - 1]?.getBoundingClientRect();
  const quotaRect = screen.getByTestId("quota-footer").element().getBoundingClientRect();
  expect(lastRowRect).toBeDefined();
  expect((lastRowRect?.bottom ?? Infinity) <= quotaRect.top - 12).toBe(true);

  // Header menu keeps only 新建分组 and Bot settings (no duplicate 批量配模型).
  await userEvent.click(screen.getByRole("button", { name: "Bot filters" }));
  await expect.element(page.getByRole("menuitem", { name: "新建分组" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Bot settings" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: /批量配/ }).elements()).toHaveLength(0);

  // Clicking 新建分组 mounts the transient inline input; cancelling removes the footer bar again.
  await userEvent.click(page.getByRole("menuitem", { name: "新建分组" }));
  const input = screen.getByRole("textbox", { name: "新分组名称" });
  await expect.element(input).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(screen.container.querySelector('input[aria-label="新分组名称"]')).toBeNull();

  // Creating a group submits and collapses the transient bar back to null.
  await userEvent.click(screen.getByRole("button", { name: "Bot filters" }));
  await userEvent.click(page.getByRole("menuitem", { name: "新建分组" }));
  await userEvent.fill(screen.getByRole("textbox", { name: "新分组名称" }), "研发组");
  await userEvent.click(screen.getByRole("button", { name: "保存分组" }));
  expect(screen.container.querySelector('input[aria-label="新分组名称"]')).toBeNull();
  await expect.element(screen.getByText("研发组")).toBeVisible();
});

it("updates the main card provider badge immediately when primaryModel changes", async () => {
  globalThis.localStorage.clear();
  mockNavigate.mockClear();
  setBotSidebarFilterMode("all");
  mockPresentations.mockReturnValue(
    new Map([
      [
        ENV_ID,
        {
          entry: { target: { label: "Local" } },
          connection: { phase: "connected" },
          serverConfig: {
            providers: [
              {
                instanceId: ProviderInstanceId.make("antigravity_0"),
                driver: ProviderDriverKind.make("antigravity"),
                displayName: "Antigravity 0",
                enabled: true,
                installed: true,
                version: "1.0.0",
                status: "ready",
                auth: { status: "authenticated" },
                checkedAt: IsoDateTime.make("2026-12-25T09:55:00.000Z"),
                models: [],
                slashCommands: [],
                skills: [],
              },
              {
                instanceId: ProviderInstanceId.make("antigravity_3"),
                driver: ProviderDriverKind.make("antigravity"),
                displayName: "Antigravity 3",
                enabled: true,
                installed: true,
                version: "1.0.0",
                status: "ready",
                auth: { status: "authenticated" },
                checkedAt: IsoDateTime.make("2026-12-25T09:55:00.000Z"),
                models: [],
                slashCommands: [],
                skills: [],
              },
            ],
            settings: { providerInstances: {} },
          },
        },
      ],
    ]),
  );

  const main = makeSession("sess_main", "主对话", 0);
  const botA0 = {
    ...makeBot("bot_switch", "Ethan", false, [main]),
    primaryModel: "antigravity_0::gemini-4",
  };
  mockDirectories.mockReturnValue([{ environmentId: ENV_ID, bots: [botA0], dispatches: [] }]);

  await using screen = await render(<TestSidebarBots />);
  expect(
    screen.container
      .querySelector('[data-bot-provider-badge="provider"]')
      ?.getAttribute("data-bot-provider-label"),
  ).toBe("A0");

  // Simulate switching primaryModel via Bot settings or Bulk models dialog.
  const botA3 = { ...botA0, primaryModel: "antigravity_3::gemini-4" };
  mockDirectories.mockReturnValue([{ environmentId: ENV_ID, bots: [botA3], dispatches: [] }]);
  await screen.rerender(
    <SidebarProvider>
      <SidebarBotsInner />
    </SidebarProvider>,
  );
  expect(
    screen.container
      .querySelector('[data-bot-provider-badge="provider"]')
      ?.getAttribute("data-bot-provider-label"),
  ).toBe("A3");
});

it("archives active sub-conversations with fallback to main and batch-archives only idle seen conversations", async () => {
  globalThis.localStorage.clear();
  mockNavigate.mockClear();
  mockSetConversationArchived.mockClear();
  mockCanArchive = true;
  setBotSidebarFilterMode("all");

  const ts = IsoDateTime.make("2026-12-25T09:50:00.000Z");
  const userMsg = { id: "u1", role: "user" as const, sender: "Owner", text: "Hi", createdAt: ts };
  const main = makeSession("sess_main", "主对话", 0, { messages: [userMsg] });
  const selectedIdle = makeSession("sess_idle_1", "当前旧支线", 5, { messages: [userMsg] });
  const anotherIdle = makeSession("sess_idle_2", "另一旧支线", 4, { messages: [userMsg] });
  const running = makeSession("sess_run", "执行中支线", 6, {
    messages: [
      userMsg,
      { id: "r1", role: "bot", sender: "Ethan", text: "", status: "running", createdAt: ts },
    ],
  });
  const bot = makeBot("bot_arch", "Ethan", false, [main, selectedIdle, anotherIdle, running]);
  mockLocation.mockReturnValue({
    pathname: "/bots/bot_arch",
    search: { environmentId: ENV_ID, sessionId: selectedIdle.id },
  });
  mockDirectories.mockReturnValue([{ environmentId: ENV_ID, bots: [bot], dispatches: [] }]);

  await using screen = await render(<TestSidebarBots />);

  // Archiving the currently open sub-conversation falls back smoothly to main.
  const openBtn = screen.getByRole("button", { name: /^当前旧支线/ });
  await userEvent.hover(openBtn);
  await userEvent.click(screen.getByRole("button", { name: "归档 当前旧支线" }));
  expect(mockSetConversationArchived).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: {
      botId: bot.id,
      conversation: { kind: "direct", sessionId: selectedIdle.id },
      archived: true,
    },
  });
  expect(mockNavigate).toHaveBeenCalledWith({
    to: "/bots/$botId",
    params: { botId: bot.id },
    search: { environmentId: ENV_ID, sessionId: main.id },
  });

  // Batch archive from the bot card menu archives both eligible idle sessions and skips the running one.
  mockSetConversationArchived.mockClear();
  await userEvent.hover(screen.getByRole("button", { name: /^Ethan / }));
  await userEvent.click(screen.getByRole("button", { name: "更多操作 · Ethan" }));
  await userEvent.click(page.getByRole("menuitem", { name: "归档全部已看完的旧会话 (2)" }));
  await vi.waitFor(() => {
    expect(mockSetConversationArchived).toHaveBeenCalledTimes(2);
  });
  expect(
    mockSetConversationArchived.mock.calls.map(
      (call) =>
        (call as unknown as [{ input: { conversation: { sessionId: string } } }])[0].input
          .conversation.sessionId,
    ),
  ).toEqual([selectedIdle.id, anotherIdle.id]);
});

it("searches conversations, renames/deletes direct sessions, and restores archived entries from the left sidebar", async () => {
  globalThis.localStorage.clear();
  mockNavigate.mockClear();
  mockSetConversationArchived.mockClear();
  mockRenameSession.mockClear();
  mockDeleteSession.mockClear();
  mockConfirmDialog.mockClear();
  mockCanArchive = true;
  setBotSidebarFilterMode("all");

  const ts = IsoDateTime.make("2026-12-25T09:50:00.000Z");
  const userMsg = { id: "u1", role: "user" as const, sender: "Owner", text: "Hi", createdAt: ts };
  const main = makeSession("sess_main", "主对话", 0, { messages: [userMsg] });
  const sideNonEmpty = makeSession("sess_side", "接口对齐讨论", 5, { messages: [userMsg] });
  const sideEmpty = makeSession("sess_empty", "空白草稿", 4, { messages: [] });
  const archivedSession = makeSession("sess_arch", "去年复盘归档", 1, {
    messages: [userMsg],
    archivedAt: ts,
  });
  const bot = makeBot("bot_mgmt", "Ethan", false, [main, sideNonEmpty, sideEmpty, archivedSession]);
  mockLocation.mockReturnValue({
    pathname: "/bots/bot_mgmt",
    search: { environmentId: ENV_ID, sessionId: sideNonEmpty.id },
  });
  mockDirectories.mockReturnValue([{ environmentId: ENV_ID, bots: [bot], dispatches: [] }]);

  await using screen = await render(<TestSidebarBots />);

  // Sidebar search finds a bot by its archived conversation title and exposes Restore directly.
  const searchInput = screen.getByRole("textbox", { name: "Filter bots" });
  await userEvent.type(searchInput, "去年复盘");
  await expect
    .element(screen.getByRole("button", { name: "去年复盘归档", exact: true }))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "恢复 去年复盘归档" }));
  expect(mockSetConversationArchived).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: {
      botId: bot.id,
      conversation: { kind: "direct", sessionId: archivedSession.id },
      archived: false,
    },
  });

  // Clearing search restores the bot list; expand row to rename/delete sub-sessions.
  await userEvent.click(screen.getByRole("button", { name: "Close bot search" }));
  await userEvent.hover(screen.getByRole("button", { name: /^Ethan / }));
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Ethan" }));

  // Rename non-empty session inline via right-click menu.
  await userEvent.click(screen.getByRole("button", { name: /^接口对齐讨论/ }), {
    button: "right",
  });
  await userEvent.click(page.getByRole("menuitem", { name: "重命名" }));
  const renameInput = screen.getByRole("textbox", { name: "重命名对话" });
  await userEvent.clear(renameInput);
  await userEvent.type(renameInput, "新接口结论{Enter}");
  expect(mockRenameSession).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: { botId: bot.id, sessionId: sideNonEmpty.id, title: "新接口结论" },
  });

  // Delete empty session directly without confirm dialog.
  await userEvent.click(screen.getByRole("button", { name: /^空白草稿/ }), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "删除" }));
  expect(mockConfirmDialog).not.toHaveBeenCalled();
  expect(mockDeleteSession).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: { botId: bot.id, sessionId: sideEmpty.id },
  });

  // Delete active non-empty session prompts confirmation and falls back to main.
  mockDeleteSession.mockClear();
  await userEvent.click(screen.getByRole("button", { name: /^接口对齐讨论/ }), {
    button: "right",
  });
  await userEvent.click(page.getByRole("menuitem", { name: "删除" }));
  expect(mockConfirmDialog).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => {
    expect(mockDeleteSession).toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: { botId: bot.id, sessionId: sideNonEmpty.id },
    });
  });
  expect(mockNavigate).toHaveBeenCalledWith({
    to: "/bots/$botId",
    params: { botId: bot.id },
    search: { environmentId: ENV_ID, sessionId: main.id },
  });
});
