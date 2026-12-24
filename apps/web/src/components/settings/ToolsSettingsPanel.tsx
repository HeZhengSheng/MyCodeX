import type { ConnectionTarget } from "@t3tools/client-runtime/connection";
import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  mcpServerTransportSummary,
  type AgentToolsManageInput,
  type AgentToolsManageResult,
  type EnvironmentId,
  type LocalAgentTool,
  type McpServerConfig,
  type McpServerName,
  type McpServerProjectOverride,
  type ProjectId,
  type ProviderInstanceId,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, Var } from "gt-react";
import {
  ArrowLeftIcon,
  BookOpenIcon,
  CheckIcon,
  CopyIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  ServerIcon,
} from "lucide-react";
import { useState } from "react";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { isDesktopLocalConnectionTarget } from "../../connection/desktopLocal";
import { namedClipboardTarget, useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery, formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsGroup } from "./SettingsGroup";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { McpServerDialog, type McpEditorEntry } from "./McpServerDialog";
import { useSearchableSetting } from "./settingsSearch";
import {
  CreateManagedSkillDialog,
  ImportManagedSkillButton,
  ManagedSkillEditor,
  type ManageAgentTools,
  type ScopedManageAgentResult,
  type ScopedManageAgentTools,
} from "./ManagedSkillEditor";

type ToolKind = "mcpServers" | "skills";
type PendingSwitch =
  | { readonly kind: "select"; readonly name: string }
  | { readonly kind: "tab"; readonly tab: ToolKind }
  | { readonly kind: "search"; readonly value: string }
  | { readonly kind: "back" }
  | { readonly kind: "createSkill" };

function isLocalDesktopTarget(target: ConnectionTarget | undefined): boolean {
  if (typeof window === "undefined" || window.desktopBridge === undefined) return false;
  if (target === undefined) return false;
  return target._tag === "PrimaryConnectionTarget" || isDesktopLocalConnectionTarget(target);
}
type ProviderState = {
  readonly id: ProviderInstanceId;
  readonly settingsEnabled: boolean;
};
type McpTestState =
  | { readonly status: "loading" }
  | { readonly status: "ok"; readonly tools: NonNullable<AgentToolsManageResult["tools"]> }
  | { readonly status: "error"; readonly message: string };

export function ToolsSettingsPanel() {
  const { environment, scope } = useSettingsScope();
  if (!environment || environment.connection.phase !== "connected") {
    return (
      <SettingsPageContainer>
        <T>Connect an environment to manage its MCP servers and skills.</T>
      </SettingsPageContainer>
    );
  }
  const members =
    scope.kind === "project" || scope.kind === "checkout"
      ? scope.members.filter((member) => member.environmentId === environment.environmentId)
      : [];
  if (members.length > 1) {
    return (
      <SettingsPageContainer>
        <T>Select a checkout to manage its MCP servers and skills.</T>
      </SettingsPageContainer>
    );
  }
  const projectId = members[0]?.id;
  return (
    <EnvironmentTools
      key={JSON.stringify([environment.environmentId, projectId])}
      environmentId={environment.environmentId}
      environmentTarget={environment.entry?.target}
      projectId={projectId}
    />
  );
}

function EnvironmentTools({
  environmentId,
  environmentTarget,
  projectId,
}: {
  environmentId: EnvironmentId;
  environmentTarget: ConnectionTarget | undefined;
  projectId: ProjectId | undefined;
}) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canEditServers = canManageProviders && canWriteSettings;
  const canOpenSkillFolder =
    isLocalDesktopTarget(environmentTarget) &&
    (serverConfig?.availableEditors.includes("file-manager") ?? false);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const runManagement = useAtomCommand(serverEnvironment.manageTools, { reportFailure: false });
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    target: namedClipboardTarget("MCP connection"),
  });
  const [tab, setTab] = useState<ToolKind>("mcpServers");
  const [search, setSearch] = useState("");
  const [selected, select] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<"list" | "detail">("list");
  const [skillDirty, setSkillDirty] = useState(false);
  const [editorResetVersion, setEditorResetVersion] = useState(0);
  const [pendingSwitch, setPendingSwitch] = useState<PendingSwitch | null>(null);
  const [dialog, setDialog] = useState<{ name?: McpServerName } | null>(null);
  const [createSkill, setCreateSkill] = useState(false);
  const [scan, setScan] = useState<ReadonlyArray<LocalAgentTool> | null>(null);
  const [removing, setRemoving] = useState<{ name: string; kind: ToolKind } | null>(null);
  const [testStates, setTestStates] = useState<Record<string, McpTestState>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const scope = projectId === undefined ? {} : { projectId };
  const projectPatch = projectId === undefined ? {} : { project: { id: projectId } };
  const toolsQuery = useEnvironmentQuery(
    serverEnvironment.toolsList({ environmentId, input: scope }),
  );
  const project = settings && resolveProjectSettings(settings, projectId ?? null);
  const servers = project?.settings.mcpServers ?? {};
  const names = Object.keys(servers).toSorted();
  const allSkills = toolsQuery.data?.skills ?? [];
  const term = search.trim().toLowerCase();
  const mcpMatches = names.filter((name) => name.toLowerCase().includes(term));
  const skillMatches = allSkills.filter((skill) =>
    (skill.name + " " + (skill.description ?? "")).toLowerCase().includes(term),
  );
  const visibleNames = tab === "mcpServers" ? mcpMatches : skillMatches.map(({ name }) => name);
  const active = selected !== null && visibleNames.includes(selected) ? selected : visibleNames[0];
  const activeSkill = skillMatches.find(({ name }) => name === active);
  const activeMcp = toolsQuery.data?.mcpServers.find(({ name }) => name === active);
  const testKeyFor = (name: string) => `${projectId ?? "global"}:${name}`;
  const labelFor = (id: ProviderInstanceId) =>
    providers?.find((provider) => provider.instanceId === id)?.displayName ?? id;

  const isProviderOverridden = (kind: ToolKind, name: string, id: ProviderInstanceId) => {
    const rules = (
      projectId === undefined ? settings?.providerToolRules : project?.overrides.providerToolRules
    )?.[id];
    return Object.hasOwn(rules?.[kind] ?? {}, kind === "skills" ? name.toLowerCase() : name);
  };

  function applySwitch(action: PendingSwitch) {
    if (skillDirty) {
      setEditorResetVersion((version) => version + 1);
    }
    setSkillDirty(false);
    if (action.kind === "select") {
      select(action.name);
      setMobileView("detail");
      return;
    }
    if (action.kind === "tab") {
      setTab(action.tab);
      select(null);
      setSearch("");
      setMobileView("list");
      return;
    }
    if (action.kind === "search") {
      setSearch(action.value);
      return;
    }
    if (action.kind === "createSkill") {
      setCreateSkill(true);
      return;
    }
    setMobileView("list");
  }

  function requestSwitch(action: PendingSwitch) {
    if (action.kind === "select" && action.name === active) {
      setMobileView("detail");
      return;
    }
    if (action.kind === "tab" && action.tab === tab) return;
    if (skillDirty) {
      setPendingSwitch(action);
      return;
    }
    applySwitch(action);
  }

  async function save(patch: ServerSettingsPatch, options?: { readonly reportError?: boolean }) {
    setBusy(true);
    if (options?.reportError !== false) setError("");
    const result = await update({ environmentId, input: { patch } });
    setBusy(false);
    if (result._tag === "Success") return true;
    if (options?.reportError !== false) {
      setError(
        result._tag === "Failure"
          ? formatEnvironmentQueryError(result.cause)
          : gt("Changes could not be saved."),
      );
    }
    return false;
  }

  async function manageScoped(input: AgentToolsManageInput): Promise<ScopedManageAgentResult> {
    setBusy(true);
    const result = await runManagement({ environmentId, input });
    setBusy(false);
    if (result._tag === "Success") {
      if (
        input.operation === "create" ||
        input.operation === "delete" ||
        input.operation === "import" ||
        input.operation === "save"
      ) {
        toolsQuery.refresh();
      }
      return { ok: true, value: result.value };
    }
    return {
      ok: false,
      error:
        result._tag === "Failure"
          ? formatEnvironmentQueryError(result.cause)
          : gt("Changes could not be saved."),
    };
  }

  async function manage(input: AgentToolsManageInput) {
    setError("");
    const result = await manageScoped(input);
    if (result.ok) return result.value;
    setError(result.error);
    return null;
  }

  async function scanLocalConfiguration() {
    const result = await manage({ operation: "scan" });
    if (result) setScan(result.entries ?? []);
  }

  async function testServer(name: string) {
    const key = testKeyFor(name);
    setTestStates((previous) => ({ ...previous, [key]: { status: "loading" } }));
    const result = await runManagement({
      environmentId,
      input: {
        operation: "test",
        name,
        ...(projectId === undefined ? {} : { projectId }),
      },
    });
    if (result._tag === "Success") {
      setTestStates((previous) => ({
        ...previous,
        [key]: { status: "ok", tools: result.value.tools ?? [] },
      }));
      return;
    }
    setTestStates((previous) => ({
      ...previous,
      [key]: {
        status: "error",
        message:
          result._tag === "Failure"
            ? formatEnvironmentQueryError(result.cause)
            : gt("Connection test failed."),
      },
    }));
  }

  function clearTestStates(serverNames: ReadonlyArray<string>) {
    setTestStates((previous) => {
      const next = { ...previous };
      for (const serverName of serverNames) {
        delete next[testKeyFor(serverName)];
      }
      return next;
    });
  }

  async function saveServers(
    changes: Record<McpServerName, McpServerProjectOverride | null>,
    options?: { readonly reportError?: boolean },
  ) {
    const saved =
      projectId !== undefined
        ? await save({ agentTools: { project: { id: projectId, mcpServers: changes } } }, options)
        : await save(
            {
              mcpServers: Object.fromEntries(
                Object.entries(changes).flatMap<readonly [string, McpServerConfig | null]>(
                  ([name, entry]) =>
                    entry === null
                      ? [[name, null] as const]
                      : entry.transport
                        ? [[name, { enabled: entry.enabled, transport: entry.transport }] as const]
                        : [],
                ),
              ),
            },
            options,
          );
    if (saved) clearTestStates(Object.keys(changes));
    return saved;
  }

  function toggleProvider(
    kind: ToolKind,
    name: string,
    id: ProviderInstanceId,
    enabled: boolean | null,
  ) {
    return save({
      agentTools: {
        ...projectPatch,
        providerSwitch: { id, kind, name, enabled },
      },
    });
  }

  async function restoreAllProviders(
    kind: ToolKind,
    name: string,
    ids: ReadonlyArray<ProviderInstanceId>,
  ) {
    for (const id of ids) {
      const ok = await toggleProvider(kind, name, id, null);
      if (!ok) return;
    }
  }

  function toggleDefault(kind: ToolKind, name: string, enabled: boolean) {
    if (kind === "mcpServers") {
      const current = servers[name];
      if (!current) return;
      void saveServers({
        [name]: projectId === undefined ? { ...current, enabled } : { enabled },
      });
      return;
    }
    void save({
      agentTools: {
        ...projectPatch,
        skill: { name, enabled },
      },
    });
  }

  const editing = dialog?.name;
  const initial =
    editing !== undefined && servers[editing]
      ? { name: editing, config: servers[editing] }
      : undefined;
  const inherited =
    editing !== undefined &&
    projectId !== undefined &&
    !project?.overrides.mcpServers?.[editing]?.transport;
  const saveEntry = (entry: McpEditorEntry) =>
    saveServers(
      {
        ...(editing && editing !== entry.name ? { [editing]: null } : {}),
        [entry.name]: entry.config,
      },
      { reportError: false },
    );

  if (!settings || !project)
    return (
      <SettingsPageContainer>
        <T>Loading settings…</T>
      </SettingsPageContainer>
    );

  const ignoreExternal = project.settings.ignoreExternalAgentTools === true;
  const activeServer = active === undefined ? undefined : servers[active];
  const activeOverride = active === undefined ? undefined : project.overrides.mcpServers?.[active];
  const activeGlobal = active === undefined ? undefined : settings.mcpServers[active];
  const isEmpty = visibleNames.length === 0;
  const activeSummary =
    activeServer === undefined
      ? ""
      : (activeMcp?.summary ?? mcpServerTransportSummary(activeServer.transport));

  return (
    <SettingsPageContainer width="expanded">
      <SettingsSection
        {...setting("agent-tools")}
        variant="plain"
        headerAction={
          <Button
            size="xs"
            variant="outline"
            disabled={!canManageProviders || busy}
            onClick={() => void scanLocalConfiguration()}
          >
            <RefreshCwIcon />
            <T>Scan local configuration</T>
          </Button>
        }
      >
        <div className="space-y-4">
          <SettingsGroup>
            <SettingsRow
              title={
                <span className="flex flex-wrap items-center gap-2">
                  <span>
                    <T>Ignore external local settings</T>
                  </span>
                  {ignoreExternal && (
                    <Badge variant="warning" size="sm">
                      <T>Isolated · New session</T>
                    </Badge>
                  )}
                </span>
              }
              description={
                ignoreExternal ? (
                  <T>
                    Applies to Codex and Antigravity when a new session starts. External MCP
                    servers, local skills and plugins are skipped.
                  </T>
                ) : (
                  <T>
                    Combines with existing local Codex and Antigravity configs by default. Turn on
                    to isolate sessions to MX Code tools only.
                  </T>
                )
              }
              control={
                <Switch
                  aria-label={gt("Ignore external local settings")}
                  checked={ignoreExternal}
                  disabled={!canEditServers || busy}
                  onCheckedChange={(checked) =>
                    void save({ agentTools: { ...projectPatch, ignoreExternal: checked } })
                  }
                />
              }
              resetAction={
                projectId !== undefined &&
                project.overrides.ignoreExternalAgentTools !== undefined ? (
                  <SettingResetButton
                    ariaLabel={gt("Restore inheritance")}
                    tooltip={gt("Restore inheritance")}
                    disabled={!canEditServers || busy}
                    onClick={() =>
                      void save({ agentTools: { ...projectPatch, ignoreExternal: null } })
                    }
                  />
                ) : undefined
              }
            />
          </SettingsGroup>
          {(error || toolsQuery.error) && (
            <Alert variant="error">
              <AlertDescription>{error || toolsQuery.error}</AlertDescription>
            </Alert>
          )}
          <div className="grid min-h-96 gap-0 overflow-hidden rounded-xl border border-border/60 bg-card/40 shadow-xs/5 lg:grid-cols-[minmax(16.5rem,18rem)_minmax(0,1fr)]">
            <aside
              className={cn(
                "flex flex-col border-b border-border/60 lg:border-r lg:border-b-0",
                mobileView === "detail" && !isEmpty && "hidden lg:flex",
              )}
            >
              <div className="space-y-3 border-b border-border/60 p-3">
                <ToggleGroup
                  aria-label={gt("Tool category")}
                  className="w-full"
                  variant="segmented"
                  value={[tab]}
                  onValueChange={(next) => {
                    const value = next[0];
                    if (value === "mcpServers" || value === "skills") {
                      requestSwitch({ kind: "tab", tab: value });
                    }
                  }}
                >
                  <ToggleGroupItem className="flex-1" value="mcpServers">
                    <T>MCP servers</T>
                    <span className="text-2xs font-normal text-muted-foreground tabular-nums">
                      {names.length}
                    </span>
                  </ToggleGroupItem>
                  <ToggleGroupItem className="flex-1" value="skills">
                    <T>Skills</T>
                    <span className="text-2xs font-normal text-muted-foreground tabular-nums">
                      {allSkills.length}
                    </span>
                  </ToggleGroupItem>
                </ToggleGroup>
                <div className="flex items-center gap-1.5">
                  <div className="min-w-0 flex-1">
                    <Input
                      type="search"
                      aria-label={gt("Search tools")}
                      placeholder={gt("Search tools")}
                      value={search}
                      onChange={(event) => {
                        const nextSearch = event.target.value;
                        const nextTerm = nextSearch.trim().toLowerCase();
                        if (
                          tab === "skills" &&
                          skillDirty &&
                          activeSkill &&
                          !(activeSkill.name + " " + (activeSkill.description ?? ""))
                            .toLowerCase()
                            .includes(nextTerm)
                        ) {
                          setPendingSwitch({ kind: "search", value: nextSearch });
                          return;
                        }
                        setSearch(nextSearch);
                      }}
                    />
                  </div>
                  {tab === "mcpServers" ? (
                    <Button
                      size="sm"
                      aria-label={gt("Add MCP server")}
                      disabled={!canEditServers || busy}
                      onClick={() => setDialog({})}
                    >
                      <PlusIcon />
                      <T>Add</T>
                    </Button>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        aria-label={gt("New skill")}
                        disabled={!canManageProviders || busy}
                        onClick={() => requestSwitch({ kind: "createSkill" })}
                      >
                        <PlusIcon />
                        <T>New</T>
                      </Button>
                      <ImportManagedSkillButton
                        compact
                        manage={manage}
                        imported={(name) => {
                          setSkillDirty(false);
                          select(name);
                          setSearch("");
                          setMobileView("detail");
                        }}
                        error={setError}
                        disabled={!canManageProviders || busy}
                      />
                    </>
                  )}
                </div>
              </div>
              <div
                className={cn("max-h-[34rem] divide-y overflow-auto", isEmpty && "hidden lg:block")}
              >
                {visibleNames.map((name) => {
                  const skill = skillMatches.find((entry) => entry.name === name);
                  const server = toolsQuery.data?.mcpServers.find((entry) => entry.name === name);
                  const providerStates =
                    tab === "mcpServers" ? server?.providerStates : skill?.providerStates;
                  const defaultEnabled =
                    tab === "mcpServers"
                      ? (servers[name]?.enabled ?? false)
                      : (skill?.settingsEnabled ?? false);
                  const defaultDisabled =
                    busy ||
                    (tab === "mcpServers"
                      ? projectId === undefined
                        ? !canEditServers
                        : !canWriteSettings
                      : !canWriteSettings);
                  const overrideCount = (providerStates ?? []).filter(({ id }) =>
                    isProviderOverridden(tab, name, id),
                  ).length;
                  const testStatus =
                    tab === "mcpServers" ? testStates[testKeyFor(name)]?.status : undefined;
                  return (
                    <ToolListItem
                      key={name}
                      name={name}
                      kind={tab}
                      active={name === active}
                      defaultEnabled={defaultEnabled}
                      defaultDisabled={defaultDisabled}
                      providerStates={providerStates ?? []}
                      overrideCount={overrideCount}
                      {...(skill ? { managed: skill.managed === true } : {})}
                      {...(testStatus ? { testStatus } : {})}
                      onSelect={() => requestSwitch({ kind: "select", name })}
                      onToggleDefault={(enabled) => toggleDefault(tab, name, enabled)}
                    />
                  );
                })}
                {isEmpty && (
                  <p className="p-4 text-center text-xs text-muted-foreground">
                    {tab === "mcpServers" ? (
                      <T>No MCP servers found.</T>
                    ) : toolsQuery.isPending ? (
                      <T>Loading skills…</T>
                    ) : (
                      <T>No skills found.</T>
                    )}
                  </p>
                )}
              </div>
            </aside>
            <div
              className={cn(
                "min-w-0 space-y-5 p-4 sm:p-5",
                mobileView === "list" && !isEmpty && "hidden lg:block",
              )}
            >
              {!isEmpty && active && (
                <div className="flex items-center gap-2 border-b border-border/60 pb-3 lg:hidden">
                  <Button size="xs" variant="ghost" onClick={() => requestSwitch({ kind: "back" })}>
                    <ArrowLeftIcon />
                    <T>Back to list</T>
                  </Button>
                  <span className="min-w-0 truncate text-xs font-medium text-muted-foreground">
                    {active}
                  </span>
                </div>
              )}
              {isEmpty && (
                <Empty size="compact">
                  {tab === "skills" && toolsQuery.isPending ? (
                    <>
                      <Spinner size="sm" />
                      <EmptyHeader>
                        <EmptyTitle>
                          <T>Loading skills…</T>
                        </EmptyTitle>
                      </EmptyHeader>
                    </>
                  ) : term !== "" ? (
                    <>
                      <EmptyMedia variant="icon">
                        <SearchIcon />
                      </EmptyMedia>
                      <EmptyHeader>
                        <EmptyTitle>
                          {tab === "mcpServers" ? (
                            <T>No matching MCP servers</T>
                          ) : (
                            <T>No matching skills</T>
                          )}
                        </EmptyTitle>
                        <EmptyDescription>
                          <T>Try a different keyword or clear the search filter.</T>
                        </EmptyDescription>
                      </EmptyHeader>
                      <EmptyContent>
                        <Button size="sm" variant="outline" onClick={() => setSearch("")}>
                          <T>Clear search</T>
                        </Button>
                      </EmptyContent>
                    </>
                  ) : tab === "mcpServers" ? (
                    <>
                      <EmptyMedia variant="icon">
                        <ServerIcon />
                      </EmptyMedia>
                      <EmptyHeader>
                        <EmptyTitle>
                          <T>No MCP servers configured</T>
                        </EmptyTitle>
                        <EmptyDescription>
                          <T>
                            Add an MCP server manually or scan existing local configurations to
                            import one.
                          </T>
                        </EmptyDescription>
                      </EmptyHeader>
                      <EmptyContent>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <Button
                            size="sm"
                            disabled={!canEditServers || busy}
                            onClick={() => setDialog({})}
                          >
                            <PlusIcon />
                            <T>Add MCP server</T>
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!canManageProviders || busy}
                            onClick={() => void scanLocalConfiguration()}
                          >
                            <RefreshCwIcon />
                            <T>Scan local configuration</T>
                          </Button>
                        </div>
                      </EmptyContent>
                    </>
                  ) : (
                    <>
                      <EmptyMedia variant="icon">
                        <BookOpenIcon />
                      </EmptyMedia>
                      <EmptyHeader>
                        <EmptyTitle>
                          <T>No skills configured</T>
                        </EmptyTitle>
                        <EmptyDescription>
                          <T>
                            Create a managed skill or scan local configurations to bring existing
                            skills into MX Code.
                          </T>
                        </EmptyDescription>
                      </EmptyHeader>
                      <EmptyContent>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <Button
                            size="sm"
                            disabled={!canManageProviders || busy}
                            onClick={() => setCreateSkill(true)}
                          >
                            <PlusIcon />
                            <T>New skill</T>
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!canManageProviders || busy}
                            onClick={() => void scanLocalConfiguration()}
                          >
                            <RefreshCwIcon />
                            <T>Scan local configuration</T>
                          </Button>
                        </div>
                      </EmptyContent>
                    </>
                  )}
                </Empty>
              )}
              {tab === "mcpServers" && active && activeServer && (
                <>
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="break-all text-lg font-semibold">{active}</h3>
                          <Badge variant="secondary" size="sm">
                            {projectId === undefined
                              ? gt("Environment settings")
                              : activeOverride?.transport
                                ? gt("Project only")
                                : gt("Inherited from environment")}
                          </Badge>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={!canEditServers || busy}
                          onClick={() => setDialog({ name: active })}
                        >
                          <T>Edit</T>
                        </Button>
                        {activeOverride && activeGlobal && projectId !== undefined ? (
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={!canEditServers || busy}
                            onClick={() => void saveServers({ [active]: null })}
                          >
                            <T>Restore inheritance</T>
                          </Button>
                        ) : (
                          (projectId === undefined || activeOverride) && (
                            <Button
                              size="xs"
                              variant="ghost-destructive"
                              disabled={!canEditServers || busy}
                              onClick={() => setRemoving({ name: active, kind: tab })}
                            >
                              <T>Delete</T>
                            </Button>
                          )
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-1.5">
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <Badge variant="outline" size="sm">
                          {activeServer.transport.type.toUpperCase()}
                        </Badge>
                        <SharedTooltipTrigger
                          label={activeSummary}
                          render={
                            <code className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                              {activeSummary}
                            </code>
                          }
                        />
                      </div>
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={gt("Copy connection source")}
                        onClick={() => copyToClipboard(activeSummary, undefined)}
                      >
                        {isCopied ? <CheckIcon /> : <CopyIcon />}
                        {isCopied ? <T>Copied</T> : <T>Copy</T>}
                      </Button>
                    </div>
                  </div>
                  <EnablePolicySection
                    kind="mcpServers"
                    name={active}
                    defaultEnabled={activeServer.enabled}
                    defaultDisabled={
                      busy || (projectId === undefined ? !canEditServers : !canWriteSettings)
                    }
                    providerStates={activeMcp?.providerStates ?? []}
                    agentDisabled={busy || !canEditServers}
                    labelFor={labelFor}
                    isOverridden={(id) => isProviderOverridden("mcpServers", active, id)}
                    onToggleDefault={(enabled) => toggleDefault("mcpServers", active, enabled)}
                    onToggleProvider={(id, enabled) =>
                      void toggleProvider("mcpServers", active, id, enabled)
                    }
                    onRestoreAll={(ids) => void restoreAllProviders("mcpServers", active, ids)}
                  />
                  <McpConnectionCheck
                    key={active}
                    name={active}
                    state={testStates[testKeyFor(active)]}
                    canTest={canManageProviders}
                    onTest={() => void testServer(active)}
                  />
                </>
              )}
              {tab === "skills" && activeSkill && (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="break-all text-lg font-semibold">{activeSkill.name}</h3>
                        <Badge variant={activeSkill.managed ? "info" : "secondary"} size="sm">
                          {activeSkill.managed ? gt("Managed skill") : gt("Local skill")}
                        </Badge>
                      </div>
                      {activeSkill.description && (
                        <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">
                          {activeSkill.description}
                        </p>
                      )}
                    </div>
                    {activeSkill.managed && (
                      <div className="flex flex-wrap gap-1">
                        {canOpenSkillFolder && (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={!canManageProviders || busy}
                            onClick={() =>
                              void manage({ operation: "open", name: activeSkill.name })
                            }
                          >
                            <T>Open skill folder</T>
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="ghost-destructive"
                          disabled={!canManageProviders || busy}
                          onClick={() => setRemoving({ name: activeSkill.name, kind: tab })}
                        >
                          <T>Delete</T>
                        </Button>
                      </div>
                    )}
                  </div>
                  <EnablePolicySection
                    kind="skills"
                    name={activeSkill.name}
                    defaultEnabled={activeSkill.settingsEnabled}
                    defaultDisabled={!canWriteSettings || busy}
                    providerStates={activeSkill.providerStates ?? []}
                    agentDisabled={!canWriteSettings || busy}
                    labelFor={labelFor}
                    isOverridden={(id) => isProviderOverridden("skills", activeSkill.name, id)}
                    onToggleDefault={(enabled) =>
                      toggleDefault("skills", activeSkill.name, enabled)
                    }
                    onToggleProvider={(id, enabled) =>
                      void toggleProvider("skills", activeSkill.name, id, enabled)
                    }
                    onRestoreAll={(ids) =>
                      void restoreAllProviders("skills", activeSkill.name, ids)
                    }
                  />
                  {activeSkill.managed ? (
                    canManageProviders && (
                      <ManagedSkillContent
                        key={`${activeSkill.name}:${editorResetVersion}`}
                        environmentId={environmentId}
                        name={activeSkill.name}
                        busy={busy}
                        manage={manage}
                        onDirtyChange={setSkillDirty}
                      />
                    )
                  ) : (
                    <section className="space-y-2 border-t pt-4">
                      <h3 className="text-sm font-semibold">
                        <T>Skill source</T>
                      </h3>
                      <p className="rounded-md border border-dashed bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
                        <T>
                          This skill is loaded from a local directory (read-only). Use Scan local
                          configuration to import an editable managed copy.
                        </T>
                      </p>
                    </section>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </SettingsSection>
      {dialog !== null && (
        <McpServerDialog
          {...(initial ? { initial } : {})}
          inherited={inherited}
          names={names}
          onClose={() => setDialog(null)}
          onSave={saveEntry}
        />
      )}
      {createSkill && (
        <CreateManagedSkillDialog
          busy={busy}
          manage={manageScoped}
          close={() => setCreateSkill(false)}
          created={(name) => {
            setCreateSkill(false);
            setSkillDirty(false);
            select(name);
            setSearch("");
            setMobileView("detail");
          }}
        />
      )}
      {scan && (
        <LocalToolsImportDialog
          entries={scan}
          busy={busy}
          close={() => setScan(null)}
          manage={manageScoped}
        />
      )}
      {pendingSwitch !== null && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setPendingSwitch(null);
          }}
        >
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                <T>Discard unsaved changes?</T>
              </AlertDialogTitle>
              <AlertDialogDescription>
                <T>You have unsaved edits to this skill. Switching now will discard them.</T>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
                <T>Keep editing</T>
              </AlertDialogClose>
              <Button
                variant="destructive"
                onClick={() => {
                  const action = pendingSwitch;
                  setPendingSwitch(null);
                  applySwitch(action);
                }}
              >
                <T>Discard &amp; switch</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
      {removing && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setRemoving(null);
          }}
        >
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{gt("Delete {name}?", { name: removing.name })}</AlertDialogTitle>
              <AlertDialogDescription>
                {removing.kind === "mcpServers" ? (
                  <T>
                    This removes the MCP configuration and any secrets stored for it in this scope.
                  </T>
                ) : (
                  <T>This removes the managed skill and its files from the environment.</T>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button
                variant="destructive"
                disabled={busy}
                onClick={async () => {
                  const removed =
                    removing.kind === "mcpServers"
                      ? await saveServers({ [removing.name]: null })
                      : await manage({ operation: "delete", name: removing.name });
                  if (removed) {
                    if (removing.kind === "skills") setSkillDirty(false);
                    setMobileView("list");
                    setRemoving(null);
                  }
                }}
              >
                <T>Delete</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
    </SettingsPageContainer>
  );
}

function ToolListItem({
  name,
  kind,
  active,
  defaultEnabled,
  defaultDisabled,
  providerStates,
  overrideCount,
  managed,
  testStatus,
  onSelect,
  onToggleDefault,
}: {
  name: string;
  kind: ToolKind;
  active: boolean;
  defaultEnabled: boolean;
  defaultDisabled: boolean;
  providerStates: ReadonlyArray<ProviderState>;
  overrideCount: number;
  managed?: boolean;
  testStatus?: McpTestState["status"];
  onSelect: () => void;
  onToggleDefault: (enabled: boolean) => void;
}) {
  const gt = useGT();
  const enabledCount = providerStates.filter((entry) => entry.settingsEnabled).length;
  const totalCount = providerStates.length;

  return (
    <div
      className={
        active
          ? "relative cursor-pointer bg-primary/5 p-3 pl-3.5 transition-colors"
          : "relative cursor-pointer p-3 pl-3.5 transition-colors hover:bg-muted/50"
      }
      onClick={onSelect}
    >
      {active && (
        <span aria-hidden className="absolute inset-y-2 left-0.5 w-0.5 rounded-full bg-primary" />
      )}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {testStatus === "ok" && (
            <span
              aria-label={gt("Connection successful")}
              className="size-1.5 shrink-0 rounded-full bg-success"
            />
          )}
          {testStatus === "error" && (
            <span
              aria-label={gt("Connection failed")}
              className="size-1.5 shrink-0 rounded-full bg-destructive"
            />
          )}
          <button
            type="button"
            aria-pressed={active}
            className={
              active
                ? "min-w-0 flex-1 cursor-pointer truncate text-left text-sm font-semibold text-foreground"
                : "min-w-0 flex-1 cursor-pointer truncate text-left text-sm font-medium text-foreground"
            }
            onClick={(event) => {
              // Keep keyboard activation working without triggering the parent card twice.
              event.stopPropagation();
              onSelect();
            }}
          >
            {name}
          </button>
        </div>
        <div
          className="shrink-0"
          // Prevent quick-toggling default from switching the right-hand detail selection.
          onClick={(event) => event.stopPropagation()}
        >
          <Switch
            size="sm"
            aria-label={gt("Default enable {name}", { name })}
            checked={defaultEnabled}
            disabled={defaultDisabled}
            onCheckedChange={onToggleDefault}
          />
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {totalCount > 0 && (
          <span className="tabular-nums">
            <T>
              <Var>{enabledCount}</Var>/<Var>{totalCount}</Var> agents
            </T>
          </span>
        )}
        {overrideCount > 0 && (
          <Badge variant="warning" size="sm">
            <T>Custom</T>
          </Badge>
        )}
        {kind === "skills" && managed !== undefined && (
          <Badge variant={managed ? "info" : "secondary"} size="sm">
            {managed ? <T>Managed</T> : <T>Local</T>}
          </Badge>
        )}
      </div>
    </div>
  );
}

function EnablePolicySection({
  kind,
  name,
  defaultEnabled,
  defaultDisabled,
  providerStates,
  agentDisabled,
  labelFor,
  isOverridden,
  onToggleDefault,
  onToggleProvider,
  onRestoreAll,
}: {
  kind: ToolKind;
  name: string;
  defaultEnabled: boolean;
  defaultDisabled: boolean;
  providerStates: ReadonlyArray<ProviderState>;
  agentDisabled: boolean;
  labelFor: (id: ProviderInstanceId) => string;
  isOverridden: (id: ProviderInstanceId) => boolean;
  onToggleDefault: (enabled: boolean) => void;
  onToggleProvider: (id: ProviderInstanceId, enabled: boolean | null) => void;
  onRestoreAll: (ids: ReadonlyArray<ProviderInstanceId>) => void;
}) {
  const gt = useGT();
  const overriddenIds = providerStates.filter(({ id }) => isOverridden(id)).map(({ id }) => id);

  return (
    <section className="space-y-2.5 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          <T>Enable policy & applicable agents</T>
        </h3>
        {overriddenIds.length > 0 && (
          <Button
            size="xs"
            variant="ghost"
            disabled={agentDisabled}
            onClick={() => onRestoreAll(overriddenIds)}
          >
            <T>
              Restore all (<Var>{overriddenIds.length}</Var>)
            </T>
          </Button>
        )}
      </div>
      <div
        className={
          defaultDisabled
            ? "flex items-center justify-between gap-3 rounded-md border bg-muted/40 px-3 py-2.5 opacity-64"
            : "flex cursor-pointer items-center justify-between gap-3 rounded-md border bg-muted/40 px-3 py-2.5 transition-colors hover:border-primary/40"
        }
        onClick={() => {
          if (!defaultDisabled) onToggleDefault(!defaultEnabled);
        }}
      >
        <div className="min-w-0">
          <p className="text-sm font-medium">
            <T>Default</T>
          </p>
          <p className="text-xs text-muted-foreground">
            <T>Agents without a custom override follow this setting.</T>
          </p>
        </div>
        <div className="shrink-0" onClick={(event) => event.stopPropagation()}>
          <Switch
            size="sm"
            aria-label={gt("Enable {name}", { name })}
            checked={defaultEnabled}
            disabled={defaultDisabled}
            onCheckedChange={onToggleDefault}
          />
        </div>
      </div>
      {providerStates.length > 0 && (
        <div className="divide-y rounded-md border">
          {providerStates.map(({ id, settingsEnabled }) => {
            const provider = labelFor(id);
            const own = isOverridden(id);
            return (
              <div
                key={id}
                className={
                  agentDisabled
                    ? "flex items-center justify-between gap-3 px-3 py-2 opacity-64"
                    : "flex cursor-pointer items-center justify-between gap-3 px-3 py-2 transition-colors hover:bg-muted/40"
                }
                onClick={() => {
                  if (!agentDisabled) onToggleProvider(id, !settingsEnabled);
                }}
              >
                <span className="min-w-0 truncate text-sm font-medium">{provider}</span>
                <div className="flex shrink-0 items-center gap-2">
                  {own ? (
                    <>
                      <Badge variant="warning" size="sm">
                        <T>Custom</T>
                      </Badge>
                      <div onClick={(event) => event.stopPropagation()}>
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={agentDisabled}
                          onClick={() => onToggleProvider(id, null)}
                        >
                          <T>Restore inheritance</T>
                        </Button>
                      </div>
                    </>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      <T>Follows default</T>
                    </span>
                  )}
                  <div onClick={(event) => event.stopPropagation()}>
                    <Switch
                      size="sm"
                      aria-label={gt("Enable {name} for {provider} ({kind})", {
                        name,
                        provider,
                        kind,
                      })}
                      checked={settingsEnabled}
                      disabled={agentDisabled}
                      onCheckedChange={(enabled) => onToggleProvider(id, enabled)}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ManagedSkillContent({
  environmentId,
  name,
  busy,
  manage,
  onDirtyChange,
}: {
  environmentId: EnvironmentId;
  name: string;
  busy: boolean;
  manage: ManageAgentTools;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const query = useEnvironmentQuery(
    serverEnvironment.managedSkill({ environmentId, input: { name } }),
  );
  if (query.error)
    return (
      <Alert variant="error">
        <AlertDescription>{query.error}</AlertDescription>
      </Alert>
    );
  if (query.data?.text === undefined)
    return (
      <p className="text-sm text-muted-foreground">
        <T>Loading skills…</T>
      </p>
    );
  return (
    <ManagedSkillEditor
      name={name}
      text={query.data.text}
      files={query.data.files ?? []}
      busy={busy}
      writable
      manage={manage}
      onDirtyChange={onDirtyChange}
    />
  );
}

function McpConnectionCheck({
  name,
  state,
  canTest,
  onTest,
}: {
  name: string;
  state: McpTestState | undefined;
  canTest: boolean;
  onTest: () => void;
}) {
  const gt = useGT();
  const [filter, setFilter] = useState("");
  const loading = state?.status === "loading";
  const tools = state?.status === "ok" ? state.tools : undefined;
  const term = filter.trim().toLowerCase();
  const visibleTools = tools?.filter((tool) =>
    (tool.name + " " + (tool.description ?? "")).toLowerCase().includes(term),
  );

  return (
    <section className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">
            <T>Connection and available tools</T>
          </h3>
          {state === undefined && (
            <Badge variant="secondary" size="sm">
              <T>Not tested</T>
            </Badge>
          )}
          {state?.status === "loading" && (
            <Badge variant="info" size="sm">
              <Spinner size="xs" />
              <T>Testing…</T>
            </Badge>
          )}
          {state?.status === "ok" && (
            <Badge variant="success" size="sm">
              {gt("Connected · {count, plural, one {{count} tool} other {{count} tools}}", {
                count: state.tools.length,
              })}
            </Badge>
          )}
          {state?.status === "error" && (
            <Badge variant="error" size="sm">
              <T>Connection failed</T>
            </Badge>
          )}
        </div>
        <Button size="xs" variant="outline" disabled={!canTest || loading} onClick={onTest}>
          {state?.status === "ok" ? <T>Retest</T> : <T>Test connection</T>}
        </Button>
      </div>

      {state === undefined && (
        <p className="rounded-md border bg-muted/30 px-3 py-4 text-center text-xs text-muted-foreground">
          <T>Click Test connection to verify connectivity and list available tools.</T>
        </p>
      )}

      {state?.status === "loading" && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 rounded-md border bg-muted/30 px-3 py-4 text-xs text-muted-foreground"
        >
          <Spinner size="xs" />
          <T>
            Connecting to <Var>{name}</Var> and listing tools…
          </T>
        </div>
      )}

      {state?.status === "error" && (
        <Alert variant="error">
          <AlertDescription>{state.message}</AlertDescription>
          <AlertAction>
            <Button size="xs" variant="outline" disabled={!canTest} onClick={onTest}>
              <T>Retry</T>
            </Button>
          </AlertAction>
        </Alert>
      )}

      {tools && visibleTools && (
        <div role="status" className="space-y-2">
          {tools.length === 0 ? (
            <p className="rounded-md border bg-muted/30 px-3 py-4 text-center text-xs text-muted-foreground">
              <T>This server returned no tools.</T>
            </p>
          ) : (
            <div className="overflow-hidden rounded-md border">
              {tools.length > 4 && (
                <div className="border-b bg-muted/30 p-2">
                  <Input
                    type="search"
                    aria-label={gt("Filter tools")}
                    placeholder={gt("Filter tools")}
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                  />
                </div>
              )}
              {visibleTools.length === 0 ? (
                <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                  <T>No matching tools.</T>
                </p>
              ) : (
                <ul className="max-h-72 divide-y overflow-auto">
                  {visibleTools.map((tool) => (
                    <li key={tool.name} className="p-2.5 text-sm">
                      <span className="font-mono text-xs font-semibold">{tool.name}</span>
                      {tool.description && (
                        <p className="mt-0.5 text-xs text-muted-foreground">{tool.description}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function LocalToolsImportDialog({
  entries,
  busy,
  close,
  manage,
}: {
  entries: ReadonlyArray<LocalAgentTool>;
  busy: boolean;
  close: () => void;
  manage: ScopedManageAgentTools;
}) {
  const [selected, setSelected] = useState<Record<string, LocalAgentTool>>({});
  const [error, setError] = useState("");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Import local configuration</T>
          </DialogTitle>
          <DialogDescription>
            <T>Select MCP servers and skills to add to this environment.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {entries.length === 0 && (
            <p className="text-sm text-muted-foreground">
              <T>No local configuration found.</T>
            </p>
          )}
          <div className="max-h-80 divide-y overflow-auto">
            {entries.map((entry) => {
              const key = entry.kind + ":" + entry.name;
              const source = entry.source === "codex" ? "Codex" : "Antigravity";
              return (
                <label
                  key={entry.source + ":" + key}
                  className="flex cursor-pointer items-center gap-3 py-2 text-sm"
                >
                  <Checkbox
                    checked={selected[key]?.source === entry.source}
                    disabled={busy || entry.managed}
                    onCheckedChange={(checked) => {
                      const next = { ...selected };
                      if (checked) next[key] = entry;
                      else delete next[key];
                      setSelected(next);
                    }}
                  />
                  <span className="flex-1 break-all">{entry.name}</span>
                  <span className="text-xs text-muted-foreground">
                    <T>
                      From <Var>{source}</Var>
                    </T>
                  </span>
                  {entry.kind === "skill" ? <T>Skill</T> : "MCP"}
                  {entry.managed && (
                    <span className="text-xs text-muted-foreground">
                      <T>Already managed</T>
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        </DialogPanel>
        {error && (
          <div className="shrink-0 border-t px-6 py-2.5">
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            <T>Cancel</T>
          </Button>
          <Button
            disabled={busy || Object.keys(selected).length === 0}
            onClick={async () => {
              setError("");
              const result = await manage({
                operation: "import",
                entries: Object.values(selected),
              });
              if (result.ok) close();
              else setError(result.error);
            }}
          >
            <T>Import selected</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
