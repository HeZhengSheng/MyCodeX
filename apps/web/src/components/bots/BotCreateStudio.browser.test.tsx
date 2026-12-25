import "~/index.css";

import {
  BotId,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  IsoDateTime,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";

const mockProviders = vi.hoisted(() => vi.fn<() => ReadonlyArray<ServerProvider>>(() => []));
const upsertBotSpy = vi.hoisted(() =>
  vi.fn(async (_args: unknown) => ({
    _tag: "Success" as const,
    value: { bot: { id: BotId.make("bot_new_1") } },
  })),
);
const navigateSpy = vi.hoisted(() => vi.fn());

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original()),
  useNavigate: () => navigateSpy,
}));

vi.mock("../../hooks/useSettings", async (original) => ({
  ...(await original()),
  useEnvironmentSettings: () => DEFAULT_UNIFIED_SETTINGS,
}));

vi.mock("../../state/environments", async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => EnvironmentId.make("env-test"),
  useEnvironmentProviders: () => new Map([[EnvironmentId.make("env-test"), mockProviders()]]),
}));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => upsertBotSpy,
}));

import { SidebarProvider } from "../ui/sidebar";
import { BotCreateStudio } from "./BotCreateStudio";

it("fills fields from role templates, updates accent color, and submits creation payload", async () => {
  upsertBotSpy.mockClear();
  navigateSpy.mockClear();

  await using _screen = await render(
    <SidebarProvider>
      <BotCreateStudio environmentId={EnvironmentId.make("env-test")} />
    </SidebarProvider>,
  );

  // Default first template is 数据开发工程师 -> 数仓小智
  await expect.element(page.getByLabelText("Bot 名称")).toHaveValue("数仓小智");
  await expect.element(page.getByLabelText("角色头衔（可选）")).toHaveValue("数据开发");

  // Switch template to BI 运维专员
  await page.getByRole("button", { name: /BI 运维专员/ }).click();
  await expect.element(page.getByLabelText("Bot 名称")).toHaveValue("BI 运维顾问");
  await expect.element(page.getByLabelText("角色头衔（可选）")).toHaveValue("BI 运维");

  // Fill fallback model input since providers are empty in test mock
  await userEvent.fill(page.getByPlaceholder("输入模型名（如 claude-sonnet）"), "gpt-5.4");
  await page.getByRole("button", { name: "紫罗兰" }).click();

  await page.getByRole("button", { name: "创建并开始对话" }).click();

  expect(upsertBotSpy).toHaveBeenCalledTimes(1);
  expect(upsertBotSpy).toHaveBeenCalledWith({
    environmentId: EnvironmentId.make("env-test"),
    input: expect.objectContaining({
      name: "BI 运维顾问",
      roleTitle: "BI 运维",
      avatarColor: "#7c3aed",
      primaryModel: expect.stringContaining("gpt-5.4"),
    }),
  });
  expect(navigateSpy).toHaveBeenCalledWith({
    to: "/bots/$botId",
    params: { botId: BotId.make("bot_new_1") },
    search: { environmentId: EnvironmentId.make("env-test") },
    replace: true,
  });
});

it("picks effort and Fast mode during Bot creation, persists primaryModelOptions, and clears stale options on model switch", async () => {
  upsertBotSpy.mockClear();
  navigateSpy.mockClear();
  const instanceId = ProviderInstanceId.make("claudeAgent");
  const now = IsoDateTime.make("2026-12-24T09:00:00.000Z");
  mockProviders.mockReturnValue([
    {
      instanceId,
      driver: ProviderDriverKind.make("claudeAgent"),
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
          slug: "claude-sonnet-4",
          name: "Claude Sonnet 4",
          isCustom: false,
          capabilities: {
            optionDescriptors: [
              {
                id: "effort",
                label: "Effort",
                type: "select",
                options: [
                  { id: "medium", label: "Medium", isDefault: true },
                  { id: "high", label: "High" },
                ],
              },
              {
                id: "fastMode",
                label: "Fast Mode",
                type: "boolean",
              },
            ],
          },
        },
        {
          slug: "claude-plain",
          name: "Claude Plain",
          isCustom: false,
          capabilities: { optionDescriptors: [] },
        },
      ],
    },
  ]);

  await using _screen = await render(
    <SidebarProvider>
      <BotCreateStudio environmentId={EnvironmentId.make("env-test")} />
    </SidebarProvider>,
  );

  const trigger = page.getByRole("button", { name: /Claude Sonnet 4/ });
  await expect.element(trigger).toBeVisible();
  expect(trigger.element().querySelector("svg.lucide-zap")).toBeNull();

  await userEvent.click(trigger);
  expect(document.querySelector("[data-composer-permissions-trigger]")).toBeNull();
  await userEvent.click(page.getByRole("radio", { name: "High" }));
  await userEvent.click(page.getByRole("radio", { name: "Fast" }));
  expect(
    page
      .getByRole("button", { name: /Claude Sonnet 4/ })
      .element()
      .querySelector("svg.lucide-zap"),
  ).not.toBeNull();

  await page.getByRole("button", { name: "创建并开始对话" }).click();
  expect(upsertBotSpy).toHaveBeenLastCalledWith({
    environmentId: EnvironmentId.make("env-test"),
    input: expect.objectContaining({
      primaryModel: `${instanceId}::claude-sonnet-4`,
      primaryModelOptions: expect.arrayContaining([
        { id: "effort", value: "high" },
        { id: "fastMode", value: true },
      ]),
    }),
  });

  // Re-open the picker after the outside click closed it, revert to Standard, then switch models.
  await userEvent.click(page.getByRole("button", { name: /Claude Sonnet 4/ }));
  await userEvent.click(page.getByRole("radio", { name: "Standard" }));
  expect(
    page
      .getByRole("button", { name: /Claude Sonnet 4/ })
      .element()
      .querySelector("svg.lucide-zap"),
  ).toBeNull();
  await userEvent.click(page.getByRole("option", { name: /Claude Plain/ }));
  await expect.element(page.getByRole("radio", { name: "Fast" })).not.toBeInTheDocument();

  await page.getByRole("button", { name: "创建并开始对话" }).click();
  const lastCall = upsertBotSpy.mock.calls.at(-1)?.[0] as
    | { input: Record<string, unknown> }
    | undefined;
  expect(lastCall?.input.primaryModel).toBe(`${instanceId}::claude-plain`);
  expect(lastCall?.input.primaryModelOptions).toBeUndefined();
  mockProviders.mockReturnValue([]);
});
