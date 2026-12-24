import { render } from "../../../test/render";
import { RegistryProvider } from "@effect/atom-react";
import type { ConnectionTarget } from "@t3tools/client-runtime/connection";
import {
  DEFAULT_SERVER_SETTINGS,
  type AgentToolsList,
  type EditorId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

const state = vi.hoisted(() => ({
  settings: null as ServerSettings | null,
  tools: null as AgentToolsList | null,
  providers: [] as ReadonlyArray<ServerProvider>,
  availableEditors: ["file-manager"] as ReadonlyArray<EditorId>,
  environmentTarget: {
    _tag: "PrimaryConnectionTarget",
    label: "hank",
  } as unknown as ConnectionTarget,
  skillFiles: {} as Record<string, { text: string; files: ReadonlyArray<string> }>,
  update: vi.fn(),
  manage: vi.fn(),
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const settingsAtom = Atom.make(() => state.settings);
  const configAtom = Atom.make(() => ({ availableEditors: state.availableEditors }));
  const providersAtom = Atom.make(() => state.providers);
  const toolsAtom = Atom.make(() => AsyncResult.success(state.tools!));
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      settingsValueAtom: (() => settingsAtom) as never,
      configValueAtom: (() => configAtom) as never,
      providersValueAtom: (() => providersAtom) as never,
      toolsList: (() => toolsAtom) as never,
      managedSkill: (({ input }: { input: { name: string } }) =>
        Atom.make(() =>
          AsyncResult.success(
            state.skillFiles[input.name] ?? { text: "# Default", files: ["SKILL.md"] },
          ),
        )) as never,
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
      entry: { target: state.environmentTarget },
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
  SettingsSection: (({
    children,
    headerAction,
  }: {
    children: ReactNode;
    headerAction?: ReactNode;
  }) => (
    <>
      {headerAction}
      {children}
    </>
  )) as never,
}));

import { ToolsSettingsPanel } from "./ToolsSettingsPanel";

function withDesktopBridge(present: boolean) {
  const previous = window.desktopBridge;
  if (present) {
    Object.defineProperty(window, "desktopBridge", {
      value: {},
      configurable: true,
      writable: true,
    });
  } else {
    Object.defineProperty(window, "desktopBridge", {
      value: undefined,
      configurable: true,
      writable: true,
    });
  }
  return {
    [Symbol.dispose]() {
      Object.defineProperty(window, "desktopBridge", {
        value: previous,
        configurable: true,
        writable: true,
      });
    },
  };
}

function setup() {
  state.availableEditors = ["file-manager"];
  state.environmentTarget = {
    _tag: "PrimaryConnectionTarget",
    label: "hank",
  } as unknown as ConnectionTarget;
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
    skills: [
      {
        name: "alpha-skill",
        description: "First managed skill",
        managed: true,
        settingsEnabled: true,
        enabled: true,
        providerStates: [
          { id: "codex:default", settingsEnabled: true, enabled: true },
          { id: "antigravity:default", settingsEnabled: true, enabled: true },
        ],
      },
      {
        name: "beta-skill",
        description: "Second managed skill",
        managed: true,
        settingsEnabled: true,
        enabled: true,
        providerStates: [
          { id: "codex:default", settingsEnabled: true, enabled: true },
          { id: "antigravity:default", settingsEnabled: true, enabled: true },
        ],
      },
    ],
  } as unknown as AgentToolsList;
  state.skillFiles = {
    "alpha-skill": { text: "Alpha original", files: ["SKILL.md"] },
    "beta-skill": { text: "Beta original", files: ["SKILL.md"] },
  };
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
  await page.viewport(1280, 800);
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

it("guards unsaved skill edits on item switch, search, new skill, and tab switch", async () => {
  setup();
  await page.viewport(1280, 800);
  await using screen = await render(
    <RegistryProvider>
      <ToolsSettingsPanel />
    </RegistryProvider>,
  );

  await userEvent.click(screen.getByRole("button", { name: /Skills/ }));
  await expect.element(screen.getByRole("heading", { name: "alpha-skill" })).toBeVisible();

  const editor = screen.getByRole("textbox", { name: "Skill instructions" });
  await editor.fill("Unsaved alpha edit");

  // Switching to another skill prompts and Keep editing preserves the draft.
  await userEvent.click(screen.getByRole("button", { name: "beta-skill" }));
  await expect.element(page.getByText("Discard unsaved changes?")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Keep editing" }));
  await expect.element(screen.getByRole("heading", { name: "alpha-skill" })).toBeVisible();
  await expect.element(editor).toHaveValue("Unsaved alpha edit");

  // Searching away from the dirty skill prompts before unmounting the editor.
  await userEvent.fill(screen.getByRole("searchbox", { name: "Search tools" }), "beta");
  await expect.element(page.getByText("Discard unsaved changes?")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Keep editing" }));
  await expect.element(screen.getByRole("heading", { name: "alpha-skill" })).toBeVisible();
  await expect.element(editor).toHaveValue("Unsaved alpha edit");

  // Clicking New skill prompts; Keep editing keeps the draft, Discard & switch opens dialog and resets draft.
  await userEvent.click(screen.getByRole("button", { name: "New skill" }));
  await expect.element(page.getByText("Discard unsaved changes?")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Keep editing" }));
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(editor).toHaveValue("Unsaved alpha edit");

  await userEvent.click(screen.getByRole("button", { name: "New skill" }));
  await expect.element(page.getByText("Discard unsaved changes?")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Discard & switch" }));
  const createDialog = page.getByRole("dialog");
  await expect.element(createDialog).toBeVisible();
  await userEvent.click(createDialog.getByRole("button", { name: "Cancel" }));
  await expect.element(editor).toHaveValue("Alpha original");
  await expect.element(screen.getByText("Unsaved changes")).not.toBeInTheDocument();

  // Re-edit and verify switching category tabs prompts and Discard & switch completes the switch.
  await editor.fill("Unsaved alpha edit 2");
  await userEvent.click(screen.getByRole("button", { name: /MCP servers/ }));
  await expect.element(page.getByText("Discard unsaved changes?")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Discard & switch" }));
  await expect.element(screen.getByRole("heading", { name: "fdl_query" })).toBeVisible();
});

it("keeps dialog errors isolated from the parent page and uses Checkbox in local import", async () => {
  setup();
  await page.viewport(1280, 800);
  state.manage = vi.fn(async (arg: { input: { operation: string } }) => {
    if (arg.input.operation === "scan") {
      return {
        _tag: "Success",
        value: {
          entries: [
            {
              kind: "mcpServer",
              name: "local-mcp",
              source: "codex",
              managed: false,
            },
          ],
        },
      };
    }
    return { _tag: "Failure", cause: Cause.fail(new Error("Import failed on server")) };
  });

  await using screen = await render(
    <RegistryProvider>
      <ToolsSettingsPanel />
    </RegistryProvider>,
  );

  await userEvent.click(screen.getByRole("button", { name: "Scan local configuration" }));
  const dialog = page.getByRole("dialog");
  const checkbox = dialog.getByRole("checkbox");
  await expect.element(checkbox).toBeVisible();
  expect(checkbox.element().getAttribute("data-slot")).toBe("checkbox");
  await userEvent.click(checkbox);
  await userEvent.click(dialog.getByRole("button", { name: "Import selected" }));
  await expect.element(dialog.getByRole("alert")).toBeVisible();

  await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();

  // Create skill dialog error also stays scoped to the dialog.
  await userEvent.click(screen.getByRole("button", { name: /Skills/ }));
  await userEvent.click(screen.getByRole("button", { name: "New skill" }));
  const createDialog = page.getByRole("dialog");
  await userEvent.fill(createDialog.getByLabelText("Skill name"), "demo-skill");
  await userEvent.fill(createDialog.getByLabelText("Description"), "Demo desc");
  await userEvent.fill(createDialog.getByLabelText("Skill instructions"), "Do the thing");
  await userEvent.click(createDialog.getByRole("button", { name: "Create skill" }));
  await expect.element(createDialog.getByRole("alert")).toBeVisible();
  await userEvent.click(createDialog.getByRole("button", { name: "Cancel" }));
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
});

it("renders actionable Empty states for no search matches and empty lists", async () => {
  setup();
  await page.viewport(1280, 800);
  {
    await using screen = await render(
      <RegistryProvider>
        <ToolsSettingsPanel />
      </RegistryProvider>,
    );

    await userEvent.fill(screen.getByRole("searchbox", { name: "Search tools" }), "nonexistent");
    await expect.element(screen.getByText("No matching MCP servers")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    await expect.element(screen.getByRole("heading", { name: "fdl_query" })).toBeVisible();
  }

  state.settings = { ...DEFAULT_SERVER_SETTINGS, mcpServers: {} } as unknown as ServerSettings;
  state.tools = { mcpServers: [], skills: [] } as unknown as AgentToolsList;
  {
    await using screen = await render(
      <RegistryProvider>
        <ToolsSettingsPanel />
      </RegistryProvider>,
    );

    await expect.element(screen.getByText("No MCP servers configured")).toBeVisible();
    const addMcpCta = screen.getByText("Add MCP server", { exact: true });
    await expect.element(addMcpCta).toBeVisible();
    expect(addMcpCta.element().closest('[data-slot="empty"]')).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Skills/ }));
    await expect.element(screen.getByText("No skills configured")).toBeVisible();
    const newSkillCta = screen.getByText("New skill", { exact: true });
    await expect.element(newSkillCta).toBeVisible();
    expect(newSkillCta.element().closest('[data-slot="empty"]')).not.toBeNull();
  }
});

it("shows Open skill folder only for local desktop environments with file-manager capability", async () => {
  setup();
  await page.viewport(1280, 800);

  {
    using _bridge = withDesktopBridge(true);
    await using screen = await render(
      <RegistryProvider>
        <ToolsSettingsPanel />
      </RegistryProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Skills/ }));
    await expect.element(screen.getByRole("button", { name: "Open skill folder" })).toBeVisible();
  }

  // Remote environment on desktop hides Open skill folder.
  state.environmentTarget = {
    _tag: "BearerConnectionTarget",
    connectionId: "remote:env-2",
    label: "remote-box",
  } as unknown as ConnectionTarget;
  {
    using _bridge = withDesktopBridge(true);
    await using screen = await render(
      <RegistryProvider>
        <ToolsSettingsPanel />
      </RegistryProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Skills/ }));
    await expect
      .element(screen.getByRole("button", { name: "Open skill folder" }))
      .not.toBeInTheDocument();
  }

  // Web browser without desktopBridge also hides Open skill folder.
  state.environmentTarget = {
    _tag: "PrimaryConnectionTarget",
    label: "hank",
  } as unknown as ConnectionTarget;
  {
    using _bridge = withDesktopBridge(false);
    await using screen = await render(
      <RegistryProvider>
        <ToolsSettingsPanel />
      </RegistryProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Skills/ }));
    await expect
      .element(screen.getByRole("button", { name: "Open skill folder" }))
      .not.toBeInTheDocument();
  }

  // Local desktop without file-manager capability also hides Open skill folder.
  state.availableEditors = [];
  {
    using _bridge = withDesktopBridge(true);
    await using screen = await render(
      <RegistryProvider>
        <ToolsSettingsPanel />
      </RegistryProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Skills/ }));
    await expect
      .element(screen.getByRole("button", { name: "Open skill folder" }))
      .not.toBeInTheDocument();
  }
});

it("navigates between list and detail on narrow viewports and guards unsaved edits on back", async () => {
  setup();
  await page.viewport(640, 800);
  await using screen = await render(
    <RegistryProvider>
      <ToolsSettingsPanel />
    </RegistryProvider>,
  );

  // List starts visible and detail heading stays hidden until an item is selected.
  await expect.element(screen.getByRole("button", { name: "fdl_task" })).toBeVisible();
  await expect
    .element(screen.getByRole("heading", { name: "fdl_query", includeHidden: true }))
    .not.toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "fdl_task" }));
  await expect.element(screen.getByRole("heading", { name: "fdl_task" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Back to list" })).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Back to list" }));
  await expect.element(screen.getByRole("button", { name: "fdl_query" })).toBeVisible();

  // Switch to Skills, edit alpha-skill, and verify Back to list guards unsaved edits.
  await userEvent.click(screen.getByRole("button", { name: /Skills/ }));
  await userEvent.click(screen.getByRole("button", { name: "alpha-skill" }));
  await screen.getByRole("textbox", { name: "Skill instructions" }).fill("Narrow draft edit");
  await userEvent.click(screen.getByRole("button", { name: "Back to list" }));
  await expect.element(page.getByText("Discard unsaved changes?")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Discard & switch" }));
  await expect.element(screen.getByRole("button", { name: "alpha-skill" })).toBeVisible();

  // Re-opening alpha-skill must show the clean saved content with no stale dirty state.
  await userEvent.click(screen.getByRole("button", { name: "alpha-skill" }));
  await expect
    .element(screen.getByRole("textbox", { name: "Skill instructions" }))
    .toHaveValue("Alpha original");
  await expect.element(screen.getByText("Unsaved changes")).not.toBeInTheDocument();
});
