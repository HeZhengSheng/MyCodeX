import "~/index.css";

import { BotId, EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";

const upsertBotSpy = vi.hoisted(() =>
  vi.fn(async () => ({
    _tag: "Success" as const,
    value: { bot: { id: BotId.make("bot_new_1") } },
  })),
);
const navigateSpy = vi.hoisted(() => vi.fn());

vi.mock("@effect/atom-react", async (original) => ({
  ...(await original()),
  useAtomValue: () => null,
}));

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original()),
  useNavigate: () => navigateSpy,
}));

vi.mock("../../hooks/useSettings", async (original) => ({
  ...(await original()),
  useEnvironmentSettings: () => ({}),
}));

vi.mock("../../state/environments", async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => EnvironmentId.make("env-test"),
  useEnvironmentProviders: () => new Map(),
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
