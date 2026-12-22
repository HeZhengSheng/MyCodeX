import {
  type AgentToolsList,
  type AgentToolsMcpServer,
  type AgentToolsSkill,
  mcpServerTransportSummary,
  type ProjectId,
  type ProviderInstanceId,
  type ResolvedMcpServer,
  type ServerProvider,
  type ServerSettings,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import {
  applyThreadToolOverrides,
  effectiveAgentTools,
  isSkillDisabled,
} from "@t3tools/shared/agentTools";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";

import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";

/**
 * A thread's tools from secret-materialized settings: project overrides, then
 * the thread's own, disabled servers dropped. The fingerprint covers the full
 * config (a rotated secret counts) and is only compared, never sent.
 */
export function resolveAgentTools(
  settings: ServerSettings,
  projectId: ProjectId | null,
  threadOverrides?: ThreadToolOverrides,
  providerId?: ProviderInstanceId,
): McpProviderSessionTools {
  const rules = effectiveAgentTools(settings, projectId, threadOverrides, providerId);
  const servers: ResolvedMcpServer[] = Object.entries(rules.mcpServers)
    .filter(([, server]) => server.enabled)
    .map(([name, server]) => ({ name, transport: server.transport }))
    .toSorted((left, right) => left.name.localeCompare(right.name));
  return agentTools(servers, rules.disabledSkills, {
    ignoreExternal: rules.ignoreExternalAgentTools === true,
    managedMcpNames: Object.keys(rules.mcpServers),
  });
}

export function agentTools(
  servers: ReadonlyArray<ResolvedMcpServer>,
  skills: ReadonlyArray<string>,
  options: Pick<McpProviderSessionTools, "ignoreExternal" | "managedMcpNames"> = {},
): McpProviderSessionTools {
  const disabledSkills = [...new Set(skills)].toSorted();
  const fingerprint =
    servers.length === 0 &&
    disabledSkills.length === 0 &&
    !options.ignoreExternal &&
    !options.managedMcpNames?.length
      ? ""
      : JSON.stringify({ servers, disabledSkills, ...options });
  return { servers, disabledSkills, ...options, fingerprint };
}

const byName = (left: { readonly name: string }, right: { readonly name: string }) =>
  left.name.localeCompare(right.name);

/**
 * What a thread's sessions get, for a client to show. Skills come from the
 * providers' own scans; one a provider's config already turns off is left out,
 * since T3 can only add "off" rules.
 */
export function listAgentTools(input: {
  readonly settings: ServerSettings;
  readonly projectId: ProjectId | null;
  readonly overrides: ThreadToolOverrides | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  /** The folder the thread's agents work in; its scanned skills replace the machine's, as in the composer. */
  readonly cwd?: string | undefined;
  readonly managedSkills?: ReadonlyArray<{
    readonly name: string;
    readonly description: string;
    readonly managedPath: string;
  }>;
}): AgentToolsList {
  const project = resolveProjectSettings(input.settings, input.projectId).settings;
  const effective = applyThreadToolOverrides(project, input.overrides);
  const supported = input.providers.filter(
    ({ driver }) => driver === "codex" || driver === "antigravity",
  );
  const providerTools = supported.map(({ instanceId: id, displayName }) => ({
    id,
    ...(displayName === undefined ? {} : { label: displayName }),
    settings: resolveAgentTools(input.settings, input.projectId, undefined, id),
    thread: resolveAgentTools(input.settings, input.projectId, input.overrides, id),
  }));
  const projectEntries =
    input.projectId === null
      ? undefined
      : input.settings.projectSettingsOverrides[input.projectId]?.mcpServers;
  const mcpServers = Object.entries(project.mcpServers)
    .map(([name, server]): AgentToolsMcpServer => {
      const own = projectEntries !== undefined && Object.hasOwn(projectEntries, name);
      return {
        name,
        summary: mcpServerTransportSummary(server.transport),
        definedBy: own && projectEntries[name]!.transport !== undefined ? "project" : "settings",
        settingsEnabled: server.enabled,
        enabled: effective.mcpServers[name]!.enabled,
        ...(providerTools.length === 0
          ? {}
          : {
              providerStates: providerTools.map(({ id, label, settings, thread }) => ({
                id,
                ...(label === undefined ? {} : { label }),
                settingsEnabled: settings.servers.some((entry) => entry.name === name),
                enabled: thread.servers.some((entry) => entry.name === name),
              })),
            }),
      };
    })
    .toSorted(byName);
  const skills = new Map<
    string,
    {
      name: string;
      description?: string;
      providers: ProviderInstanceId[];
      managed?: boolean;
      managedPath?: string;
    }
  >();
  for (const skill of input.managedSkills ?? []) {
    skills.set(skill.name.toLowerCase(), {
      ...skill,
      managed: true,
      providers: supported.map((provider) => provider.instanceId),
    });
  }
  for (const provider of input.providers) {
    const workspace = provider.workspaceSnapshots?.find((snapshot) => snapshot.cwd === input.cwd);
    for (const skill of workspace?.skills ?? provider.skills) {
      if (!skill.enabled) continue;
      const key = skill.name.toLowerCase();
      const entry = skills.get(key) ?? {
        name: skill.name,
        ...(skill.description === undefined ? {} : { description: skill.description }),
        providers: [],
      };
      if (!entry.providers.includes(provider.instanceId)) entry.providers.push(provider.instanceId);
      skills.set(key, entry);
    }
  }
  return {
    mcpServers,
    skills: [...skills.values()]
      .map((skill): AgentToolsSkill => ({
        ...skill,
        settingsEnabled: !isSkillDisabled(project.disabledSkills, skill.name),
        enabled: !isSkillDisabled(effective.disabledSkills, skill.name),
        ...(providerTools.length === 0
          ? {}
          : {
              providerStates: providerTools
                .filter(({ id }) => skill.providers.includes(id))
                .map(({ id, label, settings, thread }) => ({
                  id,
                  ...(label === undefined ? {} : { label }),
                  settingsEnabled: !isSkillDisabled(settings.disabledSkills, skill.name),
                  enabled: !isSkillDisabled(thread.disabledSkills, skill.name),
                })),
            }),
      }))
      .toSorted(byName),
  };
}
