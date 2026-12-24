import { createMemoryHistory } from "@tanstack/react-router";
import { ProviderInstanceId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// Its own file: the app's server config subscription outlives a test, and it must offer Antigravity slash commands and skills.
it("shows provider slash commands alongside skills at prompt start and only skills inline", async () => {
  const antigravityId = ProviderInstanceId.make("antigravity");
  const thread = threadWithHistory("agy-slash-menu", 2, {
    instanceId: antigravityId,
    model: "gemini-3-pro",
  });
  using _environment = installFakeEnvironment([thread], {
    providers: [
      {
        instanceId: "antigravity",
        driver: "antigravity",
        enabled: true,
        installed: true,
        version: "1.0.0",
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: "2026-03-17T19:12:28.000Z",
        models: [
          { slug: "gemini-3-pro", name: "Gemini 3 Pro", isCustom: false, capabilities: null },
        ],
        slashCommands: [
          { name: "goal", description: "Run until goal is met" },
          { name: "plan", description: "Plan before editing" },
          { name: "skill:deep-research", description: "Duplicate skill command" },
        ],
        skills: [
          {
            name: "deep-research",
            path: "/workspace/.agents/skills/deep-research/SKILL.md",
            enabled: true,
            scope: "user",
            description: "Multi-agent research",
          },
        ],
      },
    ],
    settings: {
      providerInstances: {
        antigravity: {
          driver: "antigravity",
          enabled: true,
        },
      },
    },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });

  const editor = page.getByTestId("composer-editor");
  await expect.element(page.getByText(`Answer 1 for ${thread.id}.`)).toBeVisible();
  await userEvent.type(editor, "/");

  await expect.element(page.getByRole("option", { name: /^\/model/ })).toBeVisible();
  const options = Array.from(document.querySelectorAll('[role="option"]'), (el) => el.textContent);
  expect(options).toEqual(
    expect.arrayContaining([
      expect.stringContaining("/goal"),
      expect.stringContaining("/plan"),
      expect.stringContaining("/model"),
      expect.stringMatching(/deep-research/i),
    ]),
  );
  await expect.element(page.getByRole("option", { name: /^\/goal/ })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /^\/plan/ })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /^\/model/ })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /deep-research/i })).toBeVisible();
  expect(page.getByRole("option", { name: /^\/skill:deep-research/ }).query()).toBeNull();
  await expect.element(page.getByText("Commands", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Skills", { exact: true })).toBeVisible();

  await page.getByRole("option", { name: /^\/goal/ }).click();
  await expect.element(editor).toHaveTextContent("/goal");

  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
  await userEvent.type(editor, "Help me /");
  await expect.element(page.getByRole("option", { name: /deep-research/i })).toBeVisible();
  expect(page.getByRole("option", { name: /^\/goal/ }).query()).toBeNull();
  expect(page.getByRole("option", { name: /^\/plan/ }).query()).toBeNull();
  expect(page.getByRole("option", { name: /^\/model/ }).query()).toBeNull();
});
