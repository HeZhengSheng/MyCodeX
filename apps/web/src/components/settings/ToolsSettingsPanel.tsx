import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  mcpServerTransportSummary,
  type EnvironmentId,
  type McpServerName,
  type McpServerConfig,
  type McpServerProjectOverride,
  type ProjectId,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { isSkillDisabled } from "@t3tools/shared/agentTools";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { useEnvironmentQuery, formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { McpServerDialog, type McpEditorEntry } from "./McpServerDialog";
import { useSearchableSetting } from "./settingsSearch";

export function ToolsSettingsPanel() {
  const { environment, scope } = useSettingsScope();
  if (!environment || environment.connection.phase !== "connected") {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          <T>Connect an environment to manage its MCP servers and skills.</T>
        </p>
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
        <p className="text-sm text-muted-foreground">
          <T>Select a checkout to manage its MCP servers and skills.</T>
        </p>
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
  const canEditServers = canManageProviders && (projectId === undefined || canWriteSettings);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [tab, setTab] = useState("mcp");
  const [filter, setFilter] = useState("");
  const [providerFilter, setProviderFilter] = useState("");
  const [dialog, setDialog] = useState<{ name?: McpServerName } | null>(null);
  const [removing, setRemoving] = useState<McpServerName | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const skillsQuery = useEnvironmentQuery(
    tab === "skills"
      ? serverEnvironment.toolsList({
          environmentId,
          input: projectId === undefined ? {} : { projectId },
        })
      : null,
  );
  const project =
    projectId === undefined ? undefined : settings?.projectSettingsOverrides[projectId];
  const projectServers = project?.mcpServers ?? {};
  const servers = settings?.mcpServers ?? {};
  const globalByName = new Map(Object.entries(servers));
  const projectByName = new Map(Object.entries(projectServers));
  const names = [...new Set([...globalByName.keys(), ...projectByName.keys()])].sort();
  const normalizedFilter = filter.trim().toLowerCase();
  const skills =
    skillsQuery.data?.skills.filter(
      (skill) =>
        [skill.name, skill.description ?? ""].some((value) =>
          value.toLowerCase().includes(normalizedFilter),
        ) &&
        (providerFilter === "" || skill.providers.some((provider) => provider === providerFilter)),
    ) ?? [];
  const skillProviders = [...new Set(skillsQuery.data?.skills.flatMap((skill) => skill.providers))];
  const providerLabel = (id: string) =>
    providers?.find((provider) => provider.instanceId === id)?.displayName ?? id;

  async function save(patch: ServerSettingsPatch) {
    setBusy(true);
    setError("");
    const result = await update({ environmentId, input: { patch } });
    setBusy(false);
    if (result._tag !== "Success") {
      setError(
        result._tag === "Failure"
          ? formatEnvironmentQueryError(result.cause)
          : gt("Changes could not be saved."),
      );
      return false;
    }
    return true;
  }

  function saveServers(changes: Record<McpServerName, McpServerProjectOverride | null>) {
    if (projectId !== undefined) {
      return save({ agentTools: { project: { id: projectId, mcpServers: changes } } });
    }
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

  const editing = dialog?.name;
  const inherited =
    editing !== undefined && projectId !== undefined && !projectByName.get(editing)?.transport;
  const current =
    editing === undefined ? undefined : (projectByName.get(editing) ?? globalByName.get(editing));
  const editingTransport =
    editing === undefined
      ? undefined
      : (current?.transport ?? globalByName.get(editing)?.transport);
  const initial =
    editing !== undefined && current && editingTransport
      ? { name: editing, config: { enabled: current.enabled, transport: editingTransport } }
      : undefined;
  function saveEntry(entry: McpEditorEntry) {
    return saveServers({
      ...(editing && editing !== entry.name ? { [editing]: null } : {}),
      [entry.name]: entry.config,
    });
  }

  if (settings === null) {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          <T>Loading settings…</T>
        </p>
      </SettingsPageContainer>
    );
  }

  return (
    <SettingsPageContainer>
      <SettingsSection {...setting("agent-tools")} variant="plain">
        <div>
          <div className="flex gap-1">
            <Button
              size="sm"
              variant={tab === "mcp" ? "secondary" : "ghost"}
              aria-pressed={tab === "mcp"}
              onClick={() => {
                setTab("mcp");
                setFilter("");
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
                setFilter("");
              }}
            >
              <T>Skills</T>
            </Button>
          </div>
          <div className="my-4 flex flex-wrap items-center gap-2">
            <div className="min-w-36 flex-1">
              <Input
                type="search"
                aria-label={gt("Search tools")}
                placeholder={gt("Search tools")}
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
            </div>
            {tab === "mcp" && (
              <Button size="sm" disabled={!canEditServers || busy} onClick={() => setDialog({})}>
                <T>Add MCP server</T>
              </Button>
            )}
            {tab === "skills" && (
              <Link
                to="/settings/chat"
                hash="skills-in-slash-menu"
                className="text-sm text-muted-foreground underline"
              >
                <T>Slash menu settings</T>
              </Link>
            )}
          </div>
          {error && (
            <p role="alert" className="mb-3 text-sm text-destructive">
              {error}
            </p>
          )}
          {tab === "mcp" ? (
            <div>
              <div className="divide-y rounded-lg border">
                {names
                  .filter((name) => name.includes(normalizedFilter))
                  .map((name) => {
                    const override = projectByName.get(name);
                    const global = globalByName.get(name);
                    const active = override ?? global;
                    const transport = active?.transport ?? global?.transport;
                    if (!active) return null;
                    return (
                      <div
                        key={name}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{name}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {projectId !== undefined &&
                              (override
                                ? global
                                  ? gt("Project override")
                                  : gt("Project only")
                                : gt("Inherited from environment"))}
                            {projectId !== undefined && transport && " · "}
                            {transport
                              ? mcpServerTransportSummary(transport)
                              : gt("Server definition missing")}
                          </p>
                        </div>
                        <Switch
                          aria-label={gt("Enable {name}", { name })}
                          checked={active.enabled}
                          disabled={
                            busy ||
                            (projectId === undefined ? !canEditServers : !canWriteSettings) ||
                            !transport
                          }
                          onCheckedChange={(enabled) => {
                            void saveServers({
                              [name]:
                                projectId === undefined ? { ...global!, enabled } : { enabled },
                            });
                          }}
                        />
                        {transport && (
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={!canEditServers || busy}
                            onClick={() => setDialog({ name })}
                          >
                            <T>Edit</T>
                          </Button>
                        )}
                        {(projectId === undefined || override !== undefined) &&
                          (global && projectId !== undefined ? (
                            <Button
                              size="xs"
                              variant="ghost"
                              disabled={!canEditServers || busy}
                              onClick={() => void saveServers({ [name]: null })}
                            >
                              <T>Restore inheritance</T>
                            </Button>
                          ) : (
                            <Button
                              size="xs"
                              variant="ghost"
                              disabled={!canEditServers || busy}
                              onClick={() => setRemoving(name)}
                            >
                              <T>Delete</T>
                            </Button>
                          ))}
                      </div>
                    );
                  })}
              </div>
              {!names.some((name) => name.includes(normalizedFilter)) && (
                <p className="p-3 text-sm text-muted-foreground">
                  <T>No MCP servers found.</T>
                </p>
              )}
            </div>
          ) : (
            <div>
              <div className="mb-3 flex flex-wrap gap-1">
                {skillProviders.length > 1 &&
                  ["", ...skillProviders].map((id) => (
                    <Button
                      key={id}
                      size="xs"
                      variant={providerFilter === id ? "secondary" : "ghost"}
                      aria-pressed={providerFilter === id}
                      onClick={() => setProviderFilter(id)}
                    >
                      {id ? providerLabel(id) : gt("All providers")}
                    </Button>
                  ))}
              </div>
              {skillsQuery.error && (
                <p role="alert" className="text-sm text-destructive">
                  {skillsQuery.error}
                </p>
              )}
              {skillsQuery.isPending && (
                <p className="text-sm text-muted-foreground">
                  <T>Loading skills…</T>
                </p>
              )}
              <div className="divide-y rounded-lg border">
                {skills.map((skill) => {
                  const name = skill.name;
                  const override = Object.entries(project?.disabledSkills ?? {}).find(
                    ([key]) => key.toLowerCase() === name.toLowerCase(),
                  )?.[1];
                  const overridden = override !== undefined;
                  const disabled = override ?? isSkillDisabled(settings.disabledSkills, name);
                  const setSkill = (enabled: boolean | null) =>
                    void save({
                      agentTools: {
                        skill: { name, enabled },
                        ...(projectId === undefined ? {} : { project: { id: projectId } }),
                      },
                    });
                  return (
                    <div
                      key={name}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{name}</p>
                        {skill.description && (
                          <details className="text-xs text-muted-foreground">
                            <summary className="cursor-pointer">
                              <T>Description</T>
                            </summary>
                            <p className="whitespace-pre-wrap break-words">{skill.description}</p>
                          </details>
                        )}
                        <p className="text-xs text-muted-foreground">
                          {skill.providers.map(providerLabel).join(" · ")}
                          {projectId !== undefined && (
                            <>
                              {" "}
                              ·{" "}
                              {overridden
                                ? gt("Project override")
                                : gt("Inherited from environment")}
                            </>
                          )}
                        </p>
                      </div>
                      <Switch
                        aria-label={gt("Enable {name}", { name })}
                        checked={!disabled}
                        disabled={!canWriteSettings || busy}
                        onCheckedChange={setSkill}
                      />
                      {overridden && (
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={!canWriteSettings || busy}
                          onClick={() => setSkill(null)}
                        >
                          <T>Restore inheritance</T>
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
              {skillsQuery.isSuccess && skills.length === 0 && (
                <p className="p-3 text-sm text-muted-foreground">
                  <T>No skills found.</T>
                </p>
              )}
              <p className="mt-3 text-xs text-muted-foreground">
                <T>
                  Skill switches are applied by Codex, Claude and OpenCode. Other providers may
                  still load these skills.
                </T>
              </p>
            </div>
          )}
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
      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setRemoving(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt("Delete {name}?", { name: removing ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>
              <T>This removes the MCP configuration and any secrets stored for it in this scope.</T>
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
                if (removing !== null && (await saveServers({ [removing]: null })))
                  setRemoving(null);
              }}
            >
              <T>Delete</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SettingsPageContainer>
  );
}
