import {
  BotId,
  BotSessionId,
  EnvironmentId,
  IsoDateTime,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type BotDispatchRequest,
  type BotRecord,
  type ServerProvider,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { setUserProfile } from "../../state/userProfile";
import { SidebarProvider } from "../ui/sidebar";

const mockDirectory = vi.fn<
  () => {
    readonly bots: ReadonlyArray<BotRecord>;
    readonly dispatches: ReadonlyArray<BotDispatchRequest>;
  }
>();

const mockSendMessage = vi.fn();
const mockUpsertBot = vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
const mockProviders = vi.fn<() => ReadonlyArray<ServerProvider>>(() => []);

vi.mock("./botMentions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./botMentions")>();
  return {
    ...actual,
    useBotDirectory: () => mockDirectory(),
  };
});

vi.mock("../../state/environments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/environments")>();
  return {
    ...actual,
    useEnvironmentProviders: () => new Map([[ENV_ID, mockProviders()]]),
  };
});

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (cmd: { label?: string }) => {
    if (cmd?.label === "environment-data:server:bot:send-message") {
      return mockSendMessage;
    }
    if (cmd?.label === "environment-data:server:bot:upsert") {
      return mockUpsertBot;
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
    useNavigate: () => vi.fn(),
  };
});

import { BotWorkspacePanel } from "./BotWorkspacePanel";

const ENV_ID = EnvironmentId.make("local");
const BOT_ID = BotId.make("bot_alam");
const SESSION_ID = BotSessionId.make("sess_main");
const BOT_AVATAR =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";
const USER_AVATAR =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function makeBot(messages: BotRecord["messages"]): BotRecord {
  const now = IsoDateTime.make("2026-12-24T09:00:00.000Z");
  return {
    id: BOT_ID,
    name: "Alam",
    roleTitle: "MX产品经理",
    avatar: BOT_AVATAR,
    avatarColor: "#0f766e",
    soul: "负责 MX Code 需求收敛。",
    primaryModel: "gemini-4-hydrogen",
    paused: false,
    workspaceDir: "/tmp/bot-alam",
    knowledgeFiles: [],
    triggers: [],
    memories: [],
    messages,
    sessions: [
      {
        id: SESSION_ID,
        title: "主对话",
        messages,
        createdAt: now,
        updatedAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

function createProfileScope() {
  return {
    [Symbol.dispose]() {
      setUserProfile(null);
      mockSendMessage.mockReset();
      mockUpsertBot.mockClear();
      mockProviders.mockReset();
      mockProviders.mockReturnValue([]);
    },
  };
}

it("renders both user avatar from settings profile and bot avatar alongside messages and thinking process", async () => {
  using _scope = createProfileScope();
  const nowIso = IsoDateTime.make("2026-12-24T09:02:00.000Z");
  const doneIso = IsoDateTime.make("2026-12-24T09:02:12.000Z");
  const nowDt = DateTime.makeUnsafe("2026-12-24T09:02:00.000Z");
  const doneDt = DateTime.makeUnsafe("2026-12-24T09:02:12.000Z");
  const runId = RunId.make("run_direct_1");

  setUserProfile({
    imageUrl: USER_AVATAR,
    displayName: "Hank",
  });

  mockDirectory.mockReturnValue({
    bots: [
      makeBot([
        {
          id: "msg_user_1",
          role: "user",
          sender: "我 (主人)",
          text: "1+1",
          createdAt: nowIso,
        },
        {
          id: "msg_bot_1",
          role: "bot",
          sender: "Alam",
          text: "2。",
          status: "completed",
          providerDriver: ProviderDriverKind.make("antigravity"),
          startedAt: nowIso,
          completedAt: doneIso,
          turnItems: [
            {
              id: TurnItemId.make("reason_1"),
              threadId: ThreadId.make("bot:alam:1"),
              runId,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status: "completed",
              title: null,
              startedAt: nowDt,
              completedAt: doneDt,
              updatedAt: doneDt,
              type: "reasoning",
              text: "确认这是一道基础算术验证题，直接作答。",
              streaming: false,
            },
          ],
          createdAt: nowIso,
        },
      ]),
    ],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  // User avatar from settings/Clerk profile renders inside user message row.
  const userAvatarImg = screen.container.querySelector(
    '[data-slot="bot-user-avatar"] img',
  ) as HTMLImageElement | null;
  expect(userAvatarImg).not.toBeNull();
  expect(userAvatarImg?.getAttribute("src")).toBe(USER_AVATAR);

  // Bot avatar renders inside the bot message row (in addition to header).
  const botAvatarImgs = screen.container.querySelectorAll(`img[src="${BOT_AVATAR}"]`);
  expect(botAvatarImgs.length).toBeGreaterThanOrEqual(2);

  // Completed thinking trace renders as an expandable worklog above the answer.
  const worklog = screen.container.querySelector('[data-bot-message-worklog="msg_bot_1"]');
  expect(worklog).not.toBeNull();
  const foldButton = worklog?.querySelector("button") as HTMLButtonElement | null;
  expect(foldButton).not.toBeNull();
  await userEvent.click(foldButton!);
  await expect.element(screen.getByText(/基础算术验证题/)).toBeVisible();
});

it("clears the composer immediately and keeps editing responsive while the Bot is thinking", async () => {
  using _scope = createProfileScope();
  const nowIso = IsoDateTime.make("2026-12-24T09:02:00.000Z");
  const nowDt = DateTime.makeUnsafe("2026-12-24T09:02:00.000Z");

  const sendDeferred = Promise.withResolvers<{ _tag: "Success"; value: unknown }>();
  mockSendMessage.mockImplementation(() => sendDeferred.promise);

  mockDirectory.mockReturnValue({
    bots: [
      makeBot([
        {
          id: "msg_user_prev",
          role: "user",
          sender: "我 (主人)",
          text: "你好",
          createdAt: nowIso,
        },
      ]),
    ],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  const editor = screen.container.querySelector('[contenteditable="true"]') as HTMLElement | null;
  expect(editor).not.toBeNull();
  await userEvent.click(editor!);
  await userEvent.type(editor!, "帮我查一下数据");

  const sendBtn = screen.getByRole("button", { name: "发送" });
  await userEvent.click(sendBtn);

  // Composer clears immediately without waiting for the server turn to complete.
  await expect.poll(() => editor?.textContent?.trim() ?? "").toBe("");
  expect(mockSendMessage).toHaveBeenCalledTimes(1);

  // Simulate live running reply with thinking text arriving from server.
  mockDirectory.mockReturnValue({
    bots: [
      makeBot([
        {
          id: "msg_user_prev",
          role: "user",
          sender: "我 (主人)",
          text: "你好",
          createdAt: nowIso,
        },
        {
          id: "msg_bot_live",
          role: "bot",
          sender: "Alam",
          text: "",
          status: "running",
          providerDriver: ProviderDriverKind.make("antigravity"),
          startedAt: nowIso,
          turnItems: [
            {
              id: TurnItemId.make("reason_live_1"),
              threadId: ThreadId.make("bot:alam:live"),
              runId: RunId.make("run_live_1"),
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status: "running",
              title: null,
              startedAt: nowDt,
              completedAt: null,
              updatedAt: nowDt,
              type: "reasoning",
              text: "正在检索本地知识库与近期变更",
              streaming: true,
            },
          ],
          createdAt: nowIso,
        },
      ]),
    ],
    dispatches: [],
  });

  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  // Live thinking process is visible while running.
  await expect.element(screen.getByText(/正在检索本地知识库与近期变更/)).toBeVisible();

  // Composer remains editable (not frozen/disabled) while Bot is replying!
  expect(editor?.getAttribute("contenteditable")).toBe("true");
  await userEvent.click(editor!);
  await userEvent.type(editor!, "下一条草稿");
  await expect.poll(() => editor?.textContent ?? "").toContain("下一条草稿");

  sendDeferred.resolve({ _tag: "Success", value: {} });
});

it("uses the shared project composer surface with model selector in footer and removes top-right header controls", async () => {
  using _scope = createProfileScope();
  mockDirectory.mockReturnValue({
    bots: [makeBot([])],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  // Top-right inspector toggle button is removed from the header.
  expect(screen.container.querySelector('button[aria-label="Bot 配置与详情"]')).toBeNull();

  // Composer uses the shared ComposerSurface shell + footer with model control inside footer.
  const composerShell = screen.container.querySelector('[data-slot="composer-shell"]');
  expect(composerShell).not.toBeNull();
  const composerFooter = composerShell?.querySelector('[data-chat-composer-footer="true"]');
  expect(composerFooter).not.toBeNull();
  expect(composerFooter?.textContent).toContain("gemini-4-hydrogen");
});

it("lets users pick reasoning effort in the Bot composer model picker and persists primaryModelOptions", async () => {
  using _scope = createProfileScope();
  const instanceId = ProviderInstanceId.make("antigravity");
  const now = IsoDateTime.make("2026-12-24T09:00:00.000Z");
  mockProviders.mockReturnValue([
    {
      instanceId,
      driver: ProviderDriverKind.make("antigravity"),
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: now,
      slashCommands: [],
      skills: [],
      models: [
        {
          slug: "gemini-4-hydrogen",
          name: "Hydrogen",
          isCustom: false,
          capabilities: {
            optionDescriptors: [
              {
                id: "effort",
                label: "Effort",
                type: "select",
                options: [
                  { id: "low", label: "Low" },
                  { id: "medium", label: "Medium", isDefault: true },
                  { id: "high", label: "High" },
                ],
              },
            ],
          },
        },
      ],
    },
  ]);

  mockDirectory.mockReturnValue({
    bots: [
      {
        ...makeBot([]),
        primaryModel: `${instanceId}::gemini-4-hydrogen`,
      },
    ],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  const modelTrigger = screen.container.querySelector(
    '[data-chat-composer-footer="true"] button',
  ) as HTMLButtonElement | null;
  expect(modelTrigger).not.toBeNull();
  const pickerButton = screen.getByRole("button", { name: /Hydrogen/ });
  await userEvent.click(pickerButton);

  const highOption = page.getByRole("radio", { name: "High" });
  await expect.element(highOption).toBeVisible();
  await userEvent.click(highOption);

  expect(mockUpsertBot).toHaveBeenCalledWith(
    expect.objectContaining({
      environmentId: ENV_ID,
      input: expect.objectContaining({
        id: BOT_ID,
        primaryModel: `${instanceId}::gemini-4-hydrogen`,
        primaryModelOptions: [{ id: "effort", value: "high" }],
      }),
    }),
  );
});
