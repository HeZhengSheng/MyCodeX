import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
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
import { useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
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
import { useEnvironmentQuery, formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { McpServerDialog, type McpEditorEntry } from "./McpServerDialog";
import { useSearchableSetting } from "./settingsSearch";
import {
  CreateManagedSkillDialog,
  ImportManagedSkillButton,
  ManagedSkillEditor,
  type ManageAgentTools,
} from "./ManagedSkillEditor";

type ToolKind = "mcpServers" | "skills";
type ProviderState = {
  readonly id: ProviderInstanceId;
  readonly settingsEnabled: boolean;
};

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
      projectId={projectId}
    />
  );
}

function EnvironmentTools({
  environmentId,
  projectId,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | undefined;
}) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canEditServers = canManageProviders && canWriteSettings;
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const runManagement = useAtomCommand(serverEnvironment.manageTools, { reportFailure: false });
  const [tab, setTab] = useState<ToolKind>("mcpServers");
  const [search, setSearch] = useState("");
  const [selected, select] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ name?: McpServerName } | null>(null);
  const [createSkill, setCreateSkill] = useState(false);
  const [scan, setScan] = useState<ReadonlyArray<LocalAgentTool> | null>(null);
  const [removing, setRemoving] = useState<{ name: string; kind: ToolKind } | null>(null);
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
  const term = search.trim().toLowerCase();
  const mcpMatches = names.filter((name) => name.includes(term));
  const skillMatches = (toolsQuery.data?.skills ?? []).filter((skill) =>
    (skill.name + " " + (skill.description ?? "")).toLowerCase().includes(term),
  );
  const visibleNames = tab === "mcpServers" ? mcpMatches : skillMatches.map(({ name }) => name);
  const active = selected !== null && visibleNames.includes(selected) ? selected : visibleNames[0];
  const activeSkill = skillMatches.find(({ name }) => name === active);
  const activeMcp = toolsQuery.data?.mcpServers.find(({ name }) => name === active);
  const labelFor = (id: ProviderInstanceId) =>
    providers?.find((provider) => provider.instanceId === id)?.displayName ?? id;

  async function save(patch: ServerSettingsPatch) {
    setBusy(true);
    setError("");
    try {
      const result = await update({ environmentId, input: { patch } });
      if (result._tag === "Success") return true;
      setError(
        result._tag === "Failure"
          ? formatEnvironmentQueryError(result.cause)
          : gt("Changes could not be saved."),
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function manage(input: AgentToolsManageInput) {
    setBusy(true);
    setError("");
    try {
      const result = await runManagement({ environmentId, input });
      if (result._tag === "Success") {
        if (
          input.operation === "create" ||
          input.operation === "delete" ||
          input.operation === "import" ||
          input.operation === "save"
        ) {
          toolsQuery.refresh();
        }
        return result.value;
      }
      setError(
        result._tag === "Failure"
          ? formatEnvironmentQueryError(result.cause)
          : gt("Changes could not be saved."),
      );
      return null;
    } finally {
      setBusy(false);
    }
  }

  function saveServers(changes: Record<McpServerName, McpServerProjectOverride | null>) {
    if (projectId !== undefined)
      return save({ agentTools: { project: { id: projectId, mcpServers: changes } } });
    return save({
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
    });
  }

  function providerControls(
    kind: ToolKind,
    name: string,
    states: ReadonlyArray<ProviderState> = [],
    compact = false,
  ) {
    return states.map(({ id, settingsEnabled }) => {
      const provider = labelFor(id);
      const rules = (
        projectId === undefined ? settings?.providerToolRules : project?.overrides.providerToolRules
      )?.[id];
      const own = Object.hasOwn(rules?.[kind] ?? {}, kind === "skills" ? name.toLowerCase() : name);
      const change = (enabled: boolean | null) =>
        void save({
          agentTools: {
            ...projectPatch,
            providerSwitch: { id, kind, name, enabled },
          },
        });
      return (
        <div key={id} className="flex items-center gap-2">
          <span className={compact ? "truncate text-xs text-muted-foreground" : "min-w-24 text-sm"}>
            {provider}
          </span>
          <Switch
            size="sm"
            aria-label={gt("Enable {name} for {provider}", { name, provider })}
            checked={settingsEnabled}
            disabled={busy || (kind === "mcpServers" ? !canEditServers : !canWriteSettings)}
            onCheckedChange={change}
          />
          {!compact && own && (
            <Button
              size="xs"
              variant="ghost"
              disabled={busy || !canWriteSettings || (kind === "mcpServers" && !canEditServers)}
              onClick={() => change(null)}
            >
              <T>Restore inheritance</T>
            </Button>
          )}
        </div>
      );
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
    saveServers({
      ...(editing && editing !== entry.name ? { [editing]: null } : {}),
      [entry.name]: entry.config,
    });

  if (!settings || !project)
    return (
      <SettingsPageContainer>
        <T>Loading settings…</T>
      </SettingsPageContainer>
    );

  const activeServer = active === undefined ? undefined : servers[active];
  const activeOverride = active === undefined ? undefined : project.overrides.mcpServers?.[active];
  const activeGlobal = active === undefined ? undefined : settings.mcpServers[active];
  return (
    <SettingsPageContainer width="expanded">
      <SettingsSection {...setting("agent-tools")} variant="plain">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Switch
                aria-label={gt("Ignore external local settings")}
                checked={project.settings.ignoreExternalAgentTools === true}
                disabled={!canEditServers || busy}
                onCheckedChange={(ignoreExternal) =>
                  void save({ agentTools: { ...projectPatch, ignoreExternal } })
                }
              />
              <span className="text-sm">
                <T>Ignore external local settings</T>
              </span>
              {projectId !== undefined &&
                project.overrides.ignoreExternalAgentTools !== undefined && (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!canEditServers || busy}
                    onClick={() =>
                      void save({ agentTools: { ...projectPatch, ignoreExternal: null } })
                    }
                  >
                    <T>Restore inheritance</T>
                  </Button>
                )}
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={!canManageProviders || busy}
              onClick={async () => {
                const result = await manage({ operation: "scan" });
                if (result) setScan(result.entries ?? []);
              }}
            >
              <T>Scan local configuration</T>
            </Button>
          </div>
          {project.settings.ignoreExternalAgentTools === true && (
            <p className="text-xs text-muted-foreground">
              <T>Applies to Codex and Antigravity when a new session starts.</T>
            </p>
          )}
          {(error || toolsQuery.error) && (
            <p role="alert" className="text-sm text-destructive">
              {error || toolsQuery.error}
            </p>
          )}
          <div className="grid min-h-96 gap-0 overflow-hidden rounded-lg border lg:grid-cols-[minmax(15rem,1fr)_minmax(0,2fr)]">
            <aside className="border-b lg:border-r lg:border-b-0">
              <div className="space-y-3 border-b p-3">
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    size="sm"
                    variant={tab === "mcpServers" ? "secondary" : "ghost"}
                    aria-pressed={tab === "mcpServers"}
                    onClick={() => {
                      setTab("mcpServers");
                      select(null);
                      setSearch("");
                    }}
                  >
                    <T>MCP servers</T>
                  </Button>
                  <Button
                    size="sm"
                    variant={tab === "skills" ? "secondary" : "ghost"}
                    aria-pressed={tab === "skills"}
                    onClick={() => {
                      setTab("skills");
                      select(null);
                      setSearch("");
                    }}
                  >
                    <T>Skills</T>
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <div className="min-w-24 flex-1">
                    <Input
                      type="search"
                      aria-label={gt("Search tools")}
                      placeholder={gt("Search tools")}
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                  </div>
                  {tab === "mcpServers" ? (
                    <Button
                      size="sm"
                      disabled={!canEditServers || busy}
                      onClick={() => setDialog({})}
                    >
                      <T>Add MCP server</T>
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      disabled={!canManageProviders || busy}
                      onClick={() => {
                        setError("");
                        setCreateSkill(true);
                      }}
                    >
                      <T>New skill</T>
                    </Button>
                  )}
                </div>
                {tab === "skills" && (
                  <ImportManagedSkillButton
                    manage={manage}
                    imported={(name) => {
                      select(name);
                      setSearch("");
                    }}
                    error={setError}
                    disabled={!canManageProviders || busy}
                  />
                )}
              </div>
              <div className="max-h-[34rem] divide-y overflow-auto">
                {visibleNames.map((name) => {
                  const skill = skillMatches.find((entry) => entry.name === name);
                  const server = toolsQuery.data?.mcpServers.find((entry) => entry.name === name);
                  return (
                    <div key={name} className={name === active ? "bg-muted/50 p-3" : "p-3"}>
                      <button
                        type="button"
                        aria-pressed={name === active}
                        className="block w-full truncate text-left text-sm font-medium"
                        onClick={() => select(name)}
                      >
                        {name}
                      </button>
                      {skill && !skill.managed && (
                        <span className="text-xs text-muted-foreground">
                          <T>Local skill</T>
                        </span>
                      )}
                      <div className="mt-1 flex flex-wrap gap-2">
                        {providerControls(
                          tab,
                          name,
                          tab === "mcpServers" ? server?.providerStates : skill?.providerStates,
                          true,
                        )}
                      </div>
                    </div>
                  );
                })}
                {visibleNames.length === 0 && (
                  <p className="p-3 text-sm text-muted-foreground">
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
            <div className="space-y-4 p-4">
              {tab === "mcpServers" && active && activeServer && (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="break-all text-lg font-semibold">{active}</h3>
                      <p className="text-xs text-muted-foreground">
                        {projectId === undefined
                          ? gt("Environment settings")
                          : activeOverride?.transport
                            ? gt("Project only")
                            : gt("Inherited from environment")}
                      </p>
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
                            variant="ghost"
                            disabled={!canEditServers || busy}
                            onClick={() => setRemoving({ name: active, kind: tab })}
                          >
                            <T>Delete</T>
                          </Button>
                        )
                      )}
                    </div>
                  </div>
                  <section className="space-y-2 border-t pt-4">
                    <h3 className="text-sm font-semibold">
                      <T>Applicable agents</T>
                    </h3>
                    {providerControls(tab, active, activeMcp?.providerStates)}
                    <div className="flex items-center gap-2">
                      <span className="min-w-24 text-sm">
                        <T>Default</T>
                      </span>
                      <Switch
                        size="sm"
                        aria-label={gt("Enable {name}", { name: active })}
                        checked={activeServer.enabled}
                        disabled={
                          busy || (projectId === undefined ? !canEditServers : !canWriteSettings)
                        }
                        onCheckedChange={(enabled) =>
                          void saveServers({
                            [active]:
                              projectId === undefined ? { ...activeServer, enabled } : { enabled },
                          })
                        }
                      />
                    </div>
                  </section>
                  <McpConnectionCheck
                    key={active}
                    name={active}
                    projectId={projectId}
                    busy={busy}
                    canTest={canManageProviders}
                    manage={manage}
                  />
                </>
              )}
              {tab === "skills" && activeSkill && (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="break-all text-lg font-semibold">{activeSkill.name}</h3>
                      <p className="text-xs text-muted-foreground">
                        {activeSkill.managed ? gt("Managed skill") : gt("Local skill")}
                      </p>
                      {activeSkill.description && (
                        <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">
                          {activeSkill.description}
                        </p>
                      )}
                    </div>
                    {activeSkill.managed && (
                      <div className="flex flex-wrap gap-1">
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={!canManageProviders || busy}
                          onClick={() => void manage({ operation: "open", name: activeSkill.name })}
                        >
                          <T>Open skill folder</T>
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={!canManageProviders || busy}
                          onClick={() => setRemoving({ name: activeSkill.name, kind: tab })}
                        >
                          <T>Delete</T>
                        </Button>
                      </div>
                    )}
                  </div>
                  <section className="space-y-2 border-t pt-4">
                    <h3 className="text-sm font-semibold">
                      <T>Applicable agents</T>
                    </h3>
                    {providerControls(tab, activeSkill.name, activeSkill.providerStates)}
                    {!activeSkill.managed && (
                      <div className="flex items-center gap-2">
                        <span className="min-w-24 text-sm">
                          <T>Default</T>
                        </span>
                        <Switch
                          size="sm"
                          aria-label={gt("Enable {name}", { name: activeSkill.name })}
                          checked={activeSkill.settingsEnabled}
                          disabled={!canWriteSettings || busy}
                          onCheckedChange={(enabled) =>
                            void save({
                              agentTools: {
                                ...projectPatch,
                                skill: { name: activeSkill.name, enabled },
                              },
                            })
                          }
                        />
                      </div>
                    )}
                  </section>
                  {activeSkill.managed && canManageProviders && (
                    <ManagedSkillContent
                      key={activeSkill.name}
                      environmentId={environmentId}
                      name={activeSkill.name}
                      busy={busy}
                      manage={manage}
                    />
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
          error={error}
          manage={manage}
          close={() => setCreateSkill(false)}
          created={(name) => {
            setCreateSkill(false);
            select(name);
            setSearch("");
          }}
        />
      )}
      {scan && (
        <LocalToolsImportDialog
          entries={scan}
          busy={busy}
          error={error}
          close={() => setScan(null)}
          manage={manage}
        />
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
                  if (removed) setRemoving(null);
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

function ManagedSkillContent({
  environmentId,
  name,
  busy,
  manage,
}: {
  environmentId: EnvironmentId;
  name: string;
  busy: boolean;
  manage: ManageAgentTools;
}) {
  const query = useEnvironmentQuery(
    serverEnvironment.managedSkill({ environmentId, input: { name } }),
  );
  if (query.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {query.error}
      </p>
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
    />
  );
}

function McpConnectionCheck({
  name,
  projectId,
  canTest,
  busy,
  manage,
}: {
  name: string;
  projectId: ProjectId | undefined;
  canTest: boolean;
  busy: boolean;
  manage: ManageAgentTools;
}) {
  const [tools, setTools] = useState<AgentToolsManageResult["tools"]>();
  return (
    <section className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          <T>Connection and available tools</T>
        </h3>
        <Button
          size="xs"
          variant="outline"
          disabled={!canTest || busy}
          onClick={async () => {
            setTools(undefined);
            const result = await manage({
              operation: "test",
              name,
              ...(projectId === undefined ? {} : { projectId }),
            });
            if (result) setTools(result.tools ?? []);
          }}
        >
          <T>Test connection</T>
        </Button>
      </div>
      {tools && (
        <div role="status" className="space-y-2">
          <p className="text-sm">
            <T>Connection successful</T>
          </p>
          {tools.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>This server returned no tools.</T>
            </p>
          ) : (
            <ul className="max-h-80 divide-y overflow-auto rounded-md border">
              {tools.map((tool) => (
                <li key={tool.name} className="p-2 text-sm">
                  <span className="font-medium">{tool.name}</span>
                  {tool.description && (
                    <p className="text-xs text-muted-foreground">{tool.description}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function LocalToolsImportDialog({
  entries,
  busy,
  error,
  close,
  manage,
}: {
  entries: ReadonlyArray<LocalAgentTool>;
  busy: boolean;
  error: string;
  close: () => void;
  manage: ManageAgentTools;
}) {
  const [selected, setSelected] = useState<Record<string, LocalAgentTool>>({});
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
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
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
                  className="flex items-center gap-3 py-2 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={selected[key]?.source === entry.source}
                    disabled={busy || entry.managed}
                    onChange={(event) => {
                      const { [key]: _sameName, ...rest } = selected;
                      setSelected(event.target.checked ? { ...rest, [key]: entry } : rest);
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
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            <T>Cancel</T>
          </Button>
          <Button
            disabled={busy || Object.keys(selected).length === 0}
            onClick={async () => {
              if (await manage({ operation: "import", entries: Object.values(selected) })) close();
            }}
          >
            <T>Import selected</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
