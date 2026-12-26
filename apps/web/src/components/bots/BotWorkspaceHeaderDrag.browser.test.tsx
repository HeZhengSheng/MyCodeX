import "~/index.css";

import {
  BotId,
  BotSessionId,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  ThreadId,
  type BotDispatchRequest,
  type BotRecord,
  type BotSession,
  type ServerProvider,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";

const mockDirectory = vi.hoisted(() =>
  vi.fn<
    () => {
      readonly bots: ReadonlyArray<BotRecord>;
      readonly dispatches: ReadonlyArray<BotDispatchRequest>;
    }
  >(),
);
const mockCreateSession = vi.hoisted(() =>
  vi.fn(async () => ({ _tag: "Success" as const, value: {} })),
);
const mockRenameSession = vi.hoisted(() =>
  vi.fn(async () => ({ _tag: "Success" as const, value: {} })),
);
const mockDeleteSession = vi.hoisted(() =>
  vi.fn(async () => ({ _tag: "Success" as const, value: {} })),
);
const mockSetConversationArchived = vi.hoisted(() =>
  vi.fn(async () => ({ _tag: "Success" as const, value: {} })),
);
const mockNavigate = vi.hoisted(() => vi.fn());
const mockProviders = vi.hoisted(() => vi.fn<() => ReadonlyArray<ServerProvider>>(() => []));

vi.mock("~/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/env")>()),
  isElectron: true,
}));

vi.mock("./botMentions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./botMentions")>();
  return {
    ...actual,
    useBotDirectory: () => mockDirectory(),
  };
});

vi.mock("../../hooks/useSettings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../hooks/useSettings")>();
  return {
    ...actual,
    useEnvironmentSettings: () => DEFAULT_UNIFIED_SETTINGS,
  };
});

vi.mock("../../state/environments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/environments")>();
  return {
    ...actual,
    usePrimaryEnvironmentId: () => ENV_ID,
    useEnvironmentProviders: () => new Map([[ENV_ID, mockProviders()]]),
  };
});

vi.mock("../../state/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/server")>();
  const { Atom } = await import("effect/reactivity");
  const allow = Atom.make(true);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      sendBotMessage: { ...actual.serverEnvironment.sendBotMessage, permissionAtom: () => allow },
      interruptBotSession: {
        ...actual.serverEnvironment.interruptBotSession,
        permissionAtom: () => allow,
      },
      promoteBotQueuedMessage: {
        ...actual.serverEnvironment.promoteBotQueuedMessage,
        permissionAtom: () => allow,
      },
      updateBotQueuedMessage: {
        ...actual.serverEnvironment.updateBotQueuedMessage,
        permissionAtom: () => allow,
      },
      cancelBotQueuedMessage: {
        ...actual.serverEnvironment.cancelBotQueuedMessage,
        permissionAtom: () => allow,
      },
      setBotConversationArchived: {
        ...actual.serverEnvironment.setBotConversationArchived,
        permissionAtom: () => allow,
      },
    },
  };
});

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (cmd: { label?: string }) => {
    if (cmd?.label === "environment-data:server:bot:create-session") return mockCreateSession;
    if (cmd?.label === "environment-data:server:bot:rename-session") return mockRenameSession;
    if (cmd?.label === "environment-data:server:bot:delete-session") return mockDeleteSession;
    if (cmd?.label === "environment-data:server:bot:set-conversation-archived") {
      return mockSetConversationArchived;
    }
    return vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
  },
}));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ children, className }: { children?: React.ReactNode; className?: string }) => (
      <a className={className}>{children}</a>
    ),
    useNavigate: () => mockNavigate,
  };
});

import { BotCreateStudio } from "./BotCreateStudio";
import { BotWorkspacePanel } from "./BotWorkspacePanel";

const ENV_ID = EnvironmentId.make("local");
const BOT_ID = BotId.make("bot_alam");
const MAIN_SESSION_ID = BotSessionId.make("sess_main");

function getAppRegion(element: Element): string {
  return getComputedStyle(element).getPropertyValue("-webkit-app-region").trim();
}

function makeSession(
  id: string,
  title: string,
  offsetMinutes: number,
  options?: { empty?: boolean; archived?: boolean },
): BotSession {
  const timestamp = IsoDateTime.make(
    new Date(Date.parse("2026-12-24T09:00:00.000Z") + offsetMinutes * 60_000).toISOString(),
  );
  return {
    id: BotSessionId.make(id),
    title,
    messages: options?.empty
      ? []
      : [
          {
            id: `msg_${id}`,
            role: "user",
            sender: "我 (主人)",
            text: `${title} 内容`,
            createdAt: timestamp,
          },
        ],
    ...(options?.archived ? { archivedAt: timestamp } : {}),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function makeBot(sessions: ReadonlyArray<BotSession>): BotRecord {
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
    messages: sessions[0]?.messages ?? [],
    sessions: [...sessions],
    createdAt: now,
    updatedAt: now,
  };
}

it("keeps empty topbar space draggable while each interactive control opts out in desktop Electron", async () => {
  mockNavigate.mockReset();
  mockCreateSession.mockClear();
  mockRenameSession.mockClear();
  mockDeleteSession.mockClear();
  await page.viewport(1280, 720);

  const main = makeSession("sess_main", "主对话", 0);
  const side = makeSession("sess_side_1", "支线需求对齐", 10);
  mockDirectory.mockReturnValue({
    bots: [makeBot([main, side])],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        sessionId={BotSessionId.make("sess_side_1")}
      />
    </SidebarProvider>,
  );

  const header = screen.container.querySelector("header");
  expect(header).not.toBeNull();
  expect(header!.classList.contains("drag-region")).toBe(true);
  expect(getAppRegion(header!)).toBe("drag");

  // Outer wrapper and tabs strip must not blanket-block window dragging.
  const headerInner = header!.firstElementChild as HTMLElement;
  expect(headerInner.classList.contains("[-webkit-app-region:no-drag]")).toBe(false);
  expect(getAppRegion(headerInner)).not.toBe("no-drag");

  const tabButton = screen.getByRole("button", { name: "支线需求对齐" }).element();
  const tabPill = tabButton.parentElement as HTMLElement;
  const tabsStrip = tabPill.parentElement as HTMLElement;
  expect(tabsStrip.classList.contains("[-webkit-app-region:no-drag]")).toBe(false);
  expect(getAppRegion(tabsStrip)).not.toBe("no-drag");

  // Interactive controls individually declare no-drag and still respond cleanly.
  const avatarButton = screen.getByRole("button", { name: /Alam/ }).element();
  const newChatButton = screen.getByRole("button", { name: "新对话" }).element();
  const archiveButton = screen.getByRole("button", { name: "归档 支线需求对齐" }).element();

  // Top-right legacy dropdown and old copy are gone.
  expect(screen.container.querySelector('button[aria-label="全部对话、协作与归档"]')).toBeNull();
  expect(screen.container.querySelector('button[aria-label="新开支线对话"]')).toBeNull();

  // New chat button sits immediately after the tabs strip, borderless & shadowless.
  expect(
    Boolean(tabsStrip.compareDocumentPosition(newChatButton) & Node.DOCUMENT_POSITION_FOLLOWING),
  ).toBe(true);
  const newChatStyle = getComputedStyle(newChatButton);
  expect(newChatStyle.borderTopWidth).toBe("0px");
  expect(newChatStyle.boxShadow).toBe("none");

  // The large empty area to the right of the New Chat button remains draggable.
  const headerInnerRect = headerInner.getBoundingClientRect();
  const newChatRect = newChatButton.getBoundingClientRect();
  expect(headerInnerRect.right - newChatRect.right).toBeGreaterThan(200);
  const emptyPointX = newChatRect.right + (headerInnerRect.right - newChatRect.right) / 2;
  const emptyPointY = headerInnerRect.top + headerInnerRect.height / 2;
  const hitEmpty = document.elementFromPoint(emptyPointX, emptyPointY);
  expect(hitEmpty).toBe(headerInner);
  expect(getAppRegion(hitEmpty!)).not.toBe("no-drag");

  expect(getAppRegion(avatarButton)).toBe("no-drag");
  expect(getAppRegion(tabPill)).toBe("no-drag");
  expect(getAppRegion(tabButton)).toBe("no-drag");
  expect(getAppRegion(archiveButton)).toBe("no-drag");
  expect(getAppRegion(newChatButton)).toBe("no-drag");

  // Active tab uses soft background fill with no hard ring/border or shadow.
  expect(getComputedStyle(tabPill).boxShadow).toBe("none");
  expect(getComputedStyle(tabPill).borderTopWidth).toBe("0px");

  // Double-clicking a tab enters inline rename, whose wrapper & input are both no-drag and submit cleanly.
  await userEvent.dblClick(tabButton);
  const renameInput = screen.getByRole("textbox", { name: "重命名对话" }).element();
  expect(getAppRegion(renameInput)).toBe("no-drag");
  expect(getAppRegion(renameInput.parentElement!)).toBe("no-drag");
  await userEvent.clear(renameInput);
  await userEvent.type(renameInput, "需求评审结论{Enter}");
  expect(mockRenameSession).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: {
      botId: BOT_ID,
      sessionId: BotSessionId.make("sess_side_1"),
      title: "需求评审结论",
    },
  });

  // Fixed main tab appears before side tabs and opts out of drag.
  const mainTabButton = screen.getByRole("button", { name: "主对话" }).element();
  expect(getAppRegion(mainTabButton)).toBe("no-drag");
  expect(getComputedStyle(mainTabButton).boxShadow).toBe("none");
  expect(
    Boolean(mainTabButton.compareDocumentPosition(tabPill) & Node.DOCUMENT_POSITION_FOLLOWING),
  ).toBe(true);

  // Clicking avatar toggles the right Inspector drawer without navigating; clicking main tab switches back.
  mockNavigate.mockClear();
  expect(avatarButton.getAttribute("aria-expanded")).toBe("false");
  await userEvent.click(avatarButton);
  expect(avatarButton.getAttribute("aria-expanded")).toBe("true");
  expect(mockNavigate).not.toHaveBeenCalled();

  await userEvent.click(avatarButton);
  expect(avatarButton.getAttribute("aria-expanded")).toBe("false");
  expect(mockNavigate).not.toHaveBeenCalled();

  await userEvent.click(mainTabButton);
  expect(mockNavigate).toHaveBeenCalledWith({
    to: "/bots/$botId",
    params: { botId: BOT_ID },
    search: { environmentId: ENV_ID, sessionId: MAIN_SESSION_ID },
  });

  await userEvent.click(newChatButton);
  expect(mockCreateSession).toHaveBeenCalledTimes(1);
});

it("hides main tab when only the main chat exists and places borderless new chat button right after the identity divider", async () => {
  await page.viewport(1280, 720);
  const main = makeSession("sess_main", "主对话", 0);
  mockDirectory.mockReturnValue({
    bots: [makeBot([main])],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={MAIN_SESSION_ID} />
    </SidebarProvider>,
  );

  expect(screen.container.querySelector('button[aria-current="page"]')).toBeNull();
  expect(screen.container.querySelector('button[aria-label="全部对话、协作与归档"]')).toBeNull();
  const avatarButton = screen.getByRole("button", { name: /Alam/ }).element();
  const newChatButton = screen.getByRole("button", { name: "新对话" }).element();
  expect(getAppRegion(newChatButton)).toBe("no-drag");
  expect(
    newChatButton.getBoundingClientRect().left - avatarButton.getBoundingClientRect().right,
  ).toBeLessThan(40);
});

it("keeps overflowed tabs scrollable, clickable, and renamable while topbar gaps and collaboration/archived pills behave properly", async () => {
  mockNavigate.mockReset();
  mockRenameSession.mockClear();
  await page.viewport(640, 720);

  const main = makeSession("sess_main", "主对话", 0);
  const sideSessions = Array.from({ length: 6 }, (_, index) =>
    makeSession(`sess_side_${index}`, `长标签标题讨论问题_${index + 1}`, index + 1),
  );
  const archived = makeSession("sess_archived", "已归档旧对话", 0, { archived: true });
  const collabDispatch: BotDispatchRequest = {
    id: "disp_1",
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make("thread_collab_1"),
      messageId: "msg_src_1" as never,
    },
    botId: BOT_ID,
    botName: "Alam",
    mode: "ask",
    origin: "tool",
    summary: "协作讨论接口边界",
    request: "请确认接口边界",
    sourceTitle: "架构评审",
    sourceName: "MyCodeX",
    status: "completed",
    depth: 1,
    callChain: [BOT_ID],
    createdAt: IsoDateTime.make("2026-12-24T10:00:00.000Z"),
    updatedAt: IsoDateTime.make("2026-12-24T10:05:00.000Z"),
  };

  mockDirectory.mockReturnValue({
    bots: [makeBot([main, ...sideSessions, archived])],
    dispatches: [collabDispatch],
  });

  {
    await using screen = await render(
      <SidebarProvider>
        <BotWorkspacePanel
          botId={BOT_ID}
          environmentId={ENV_ID}
          sessionId={BotSessionId.make("sess_archived")}
        />
      </SidebarProvider>,
    );

    const header = screen.container.querySelector("header")!;
    expect(getAppRegion(header)).toBe("drag");

    // Top 5 side sessions are displayed: _6 .. _2
    const newestTabBtn = screen.getByRole("button", { name: "长标签标题讨论问题_6" }).element();
    const tabsStrip = newestTabBtn.parentElement!.parentElement as HTMLElement;
    expect(tabsStrip.scrollWidth).toBeGreaterThan(tabsStrip.clientWidth);

    // New chat button stays visible and inside the header on narrow overflow viewports.
    const narrowNewChat = screen.getByRole("button", { name: "新对话" }).element();
    expect(getAppRegion(narrowNewChat)).toBe("no-drag");
    expect(narrowNewChat.getBoundingClientRect().right).toBeLessThanOrEqual(
      header.getBoundingClientRect().right + 1,
    );

    // Fixed main tab is visible and opts out of drag in archived view.
    expect(getAppRegion(screen.getByRole("button", { name: "主对话" }).element())).toBe("no-drag");

    // Archived badge pill opts out of drag.
    const archivedText = screen.getByText("已归档旧对话").element();
    expect(getAppRegion(archivedText.parentElement!)).toBe("no-drag");

    // Horizontal scroll works and tabs remain clickable & renamable.
    tabsStrip.scrollLeft = 200;
    expect(tabsStrip.scrollLeft).toBeGreaterThan(0);

    const olderVisibleTabBtn = screen
      .getByRole("button", { name: "长标签标题讨论问题_2" })
      .element();
    await userEvent.click(olderVisibleTabBtn);
    expect(mockNavigate).toHaveBeenCalledWith({
      to: "/bots/$botId",
      params: { botId: BOT_ID },
      search: { environmentId: ENV_ID, sessionId: BotSessionId.make("sess_side_1") },
    });

    await userEvent.dblClick(olderVisibleTabBtn);
    expect(getAppRegion(screen.getByRole("textbox", { name: "重命名对话" }).element())).toBe(
      "no-drag",
    );
    await userEvent.keyboard("{Escape}");

    // Top gap between header top edge and the tab strip remains draggable.
    const headerRect = header.getBoundingClientRect();
    const stripRect = tabsStrip.getBoundingClientRect();
    expect(stripRect.top).toBeGreaterThan(headerRect.top + 2);
    const gapHit = document.elementFromPoint(
      stripRect.left + 40,
      headerRect.top + (stripRect.top - headerRect.top) / 2,
    );
    expect(gapHit).toBe(header);
    expect(getAppRegion(gapHit!)).toBe("drag");
  }

  // Collaboration pill also opts out of drag while leaving close button clickable.
  await using collabScreen = await render(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        collaborationId={JSON.stringify(["project", "proj_1", "thread_collab_1"])}
      />
    </SidebarProvider>,
  );
  const mainCollabTab = collabScreen.getByRole("button", { name: "主对话" }).element();
  expect(getAppRegion(mainCollabTab)).toBe("no-drag");
  const closeCollabBtn = collabScreen.getByRole("button", { name: "关闭协作标签" }).element();
  expect(getAppRegion(closeCollabBtn.parentElement!)).toBe("no-drag");
  expect(getAppRegion(closeCollabBtn)).toBe("no-drag");
});

it("keeps empty-state and bot-creation studio topbars draggable on blank space in Electron", async () => {
  await page.viewport(1280, 720);
  mockDirectory.mockReturnValue({
    bots: [],
    dispatches: [],
  });

  {
    await using emptyScreen = await render(
      <SidebarProvider>
        <BotWorkspacePanel botId={BotId.make("missing_bot")} environmentId={ENV_ID} />
      </SidebarProvider>,
    );

    const emptyHeader = emptyScreen.container.querySelector("header")!;
    expect(emptyHeader.classList.contains("drag-region")).toBe(true);
    expect(getAppRegion(emptyHeader)).toBe("drag");
    const emptyRect = emptyHeader.getBoundingClientRect();
    const emptyHit = document.elementFromPoint(
      emptyRect.left + emptyRect.width / 2,
      emptyRect.top + emptyRect.height / 2,
    );
    expect(emptyHit).toBe(emptyHeader);
    expect(getAppRegion(emptyHit!)).toBe("drag");
  }

  {
    await using studioScreen = await render(
      <SidebarProvider>
        <BotCreateStudio environmentId={ENV_ID} />
      </SidebarProvider>,
    );

    const studioHeader = studioScreen.container.querySelector("header")!;
    expect(studioHeader.classList.contains("drag-region")).toBe(true);
    expect(getAppRegion(studioHeader)).toBe("drag");
    const studioRect = studioHeader.getBoundingClientRect();
    const studioMidHit = document.elementFromPoint(
      studioRect.left + studioRect.width / 2,
      studioRect.top + studioRect.height / 2,
    );
    expect(studioMidHit).toBe(studioHeader);
    expect(getAppRegion(studioMidHit!)).toBe("drag");

    const backButton = studioScreen.getByRole("button", { name: "返回对话" }).element();
    expect(getAppRegion(backButton)).toBe("no-drag");
  }
});
