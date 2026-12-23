import { render } from "../../../test/render";
import { RegistryProvider } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  type AgentToolsList,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

const state = vi.hoisted(() => ({
  settings: null as ServerSettings | null,
  tools: null as AgentToolsList | null,
  providers: [] as ReadonlyArray<ServerProvider>,
  update: vi.fn(),
  manage: vi.fn(),
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const settingsAtom = Atom.make(() => state.settings);
  const providersAtom = Atom.make(() => state.providers);
  const toolsAtom = Atom.make(() => AsyncResult.success(state.tools!));
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      settingsValueAtom: (() => settingsAtom) as never,
      providersValueAtom: (() => providersAtom) as never,
      toolsList: (() => toolsAtom) as never,
      updateSettings: {
        ...actual.serverEnvironment.updateSettings,
        permissionAtom: () => Atom.make(true),
      },
      manageTools: {
        ...actual.serverEnvironment.manageTools,
        permissionAtom: () => Atom.make(true),
      },
    },
  };
});

vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));

vi.mock(import("../../state/use-atom-command"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useAtomCommand: ((command: { readonly label?: string }) =>
      command.label?.includes("manage-tools") ? state.manage : state.update) as never,
  };
});

vi.mock(import("./SettingsScopeContext"), async (original) => ({
  ...(await original()),
  useSettingsScope: (() => ({
    scope: { kind: "all" },
    environment: {
      environmentId: "env-1",
      label: "hank",
      connection: { phase: "connected" },
    },
    environments: [],
    connectedEnvironments: [],
    targets: [],
    target: null,
  })) as never,
}));

vi.mock(import("./settingsLayout"), async (original) => ({
  ...(await original()),
  SettingsPageContainer: (({ children }: { children: ReactNode }) => children) as never,
  SettingsSection: (({ children }: { children: ReactNode }) => children) as never,
}));

import { ToolsSettingsPanel } from "./ToolsSettingsPanel";

function setup() {
  state.settings = {
    ...DEFAULT_SERVER_SETTINGS,
    mcpServers: {
      fdl_query: {
        enabled: true,
        transport: { type: "stdio", command: "uvx", args: ["fdl-query-mcp"], env: [] },
      },
      fdl_task: {
        enabled: true,
        transport: { type: "http", url: "http://127.0.0.1:8780/mcp", headers: [] },
      },
    },
    providerToolRules: {
      "codex:default": {
        mcpServers: { fdl_task: false },
      },
    },
  } as unknown as ServerSettings;
  state.providers = [
    { instanceId: "codex:default", displayName: "Codex" },
    { instanceId: "antigravity:default", displayName: "Antigravity" },
  ] as unknown as ReadonlyArray<ServerProvider>;
  state.tools = {
    mcpServers: [
      {
        name: "fdl_query",
        summary: "uvx fdl-query-mcp",
        definedBy: "settings",
        settingsEnabled: true,
        enabled: true,
        providerStates: [
          { id: "codex:default", settingsEnabled: true, enabled: true },
          { id: "antigravity:default", settingsEnabled: true, enabled: true },
        ],
      },
      {
        name: "fdl_task",
        summary: "http://127.0.0.1:8780/mcp",
        definedBy: "settings",
        settingsEnabled: true,
        enabled: true,
        providerStates: [
          { id: "codex:default", settingsEnabled: false, enabled: false },
          { id: "antigravity:default", settingsEnabled: true, enabled: true },
        ],
      },
    ],
    skills: [],
  } as unknown as AgentToolsList;
  state.update = vi.fn(async () => ({ _tag: "Success", value: state.settings }));
  state.manage = vi.fn(async () => ({
    _tag: "Success",
    value: {
      tools: [{ name: "fdl_query_run", description: "Run readonly SQL" }],
    },
  }));
}

it("selects from the whole left card, keeps default switch isolated, and preserves test cache across switches", async () => {
  setup();
  await using screen = await render(
    <RegistryProvider>
      <ToolsSettingsPanel />
    </RegistryProvider>,
  );

  // Initially selects fdl_query and displays its transport summary inline.
  await expect.element(screen.getByRole("heading", { name: "fdl_query" })).toBeVisible();
  await expect.element(screen.getByText("uvx fdl-query-mcp")).toBeVisible();

  // Clicking the non-title summary text on the fdl_task card selects fdl_task.
  await userEvent.click(screen.getByText("1/2 agents"));
  await expect.element(screen.getByRole("heading", { name: "fdl_task" })).toBeVisible();
  await expect.element(screen.getByText("http://127.0.0.1:8780/mcp")).toBeVisible();
  await expect.element(screen.getByText("Restore all (1)")).toBeVisible();

  // Toggling Default on the unselected fdl_query card saves without changing right selection.
  await userEvent.click(screen.getByRole("switch", { name: "Default enable fdl_query" }));
  expect(state.update).toHaveBeenCalledWith(
    expect.objectContaining({
      environmentId: "env-1",
      input: {
        patch: {
          mcpServers: {
            fdl_query: expect.objectContaining({ enabled: false }),
          },
        },
      },
    }),
  );
  await expect.element(screen.getByRole("heading", { name: "fdl_task" })).toBeVisible();

  // Clicking an agent row in the right pane toggles that provider switch.
  await userEvent.click(screen.getByText("Antigravity"));
  expect(state.update).toHaveBeenCalledWith({
    environmentId: "env-1",
    input: {
      patch: {
        agentTools: {
          providerSwitch: {
            id: "antigravity:default",
            kind: "mcpServers",
            name: "fdl_task",
            enabled: false,
          },
        },
      },
    },
  });

  // Testing fdl_task caches its tools when switching away and back.
  await userEvent.click(screen.getByRole("button", { name: "Test connection" }));
  await expect.element(screen.getByText("fdl_query_run")).toBeVisible();

  await userEvent.click(screen.getByText("2/2 agents"));
  await expect.element(screen.getByRole("heading", { name: "fdl_query" })).toBeVisible();
  await expect.element(screen.getByText("Not tested")).toBeVisible();

  await userEvent.click(screen.getByText("1/2 agents"));
  await expect.element(screen.getByRole("heading", { name: "fdl_task" })).toBeVisible();
  await expect.element(screen.getByText("fdl_query_run")).toBeVisible();
});
