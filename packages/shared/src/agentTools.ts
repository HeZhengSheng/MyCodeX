import type {
  ProjectId,
  ProviderInstanceId,
  ProviderToolRules,
  ProviderToolSwitches,
  ServerSettings,
  ThreadToolOverrides,
} from "@t3tools/contracts";

import { mergeProjectDisabledSkills, resolveProjectSettings } from "./projectSettings.ts";

type EffectiveTools = Pick<ServerSettings, "disabledSkills" | "mcpServers">;
type OverrideKind = keyof ProviderToolSwitches;

export function isSkillDisabled(disabledSkills: ReadonlyArray<string>, name: string): boolean {
  const lowered = name.toLowerCase();
  return disabledSkills.some((entry) => entry.toLowerCase() === lowered);
}

function switchesEqual(
  left: Readonly<Record<string, boolean>> | undefined,
  right: Readonly<Record<string, boolean>> | undefined,
): boolean {
  const entries = Object.entries(left ?? {});
  const other = right ?? {};
  return (
    entries.length === Object.keys(other).length &&
    entries.every(([name, on]) => Object.hasOwn(other, name) && other[name] === on)
  );
}

/** Equal overrides whatever their key order; absent and empty read alike. */
export function threadToolOverridesEqual(
  left: ThreadToolOverrides | undefined,
  right: ThreadToolOverrides | undefined,
): boolean {
  return (
    switchesEqual(left?.mcpServers, right?.mcpServers) &&
    switchesEqual(left?.skills, right?.skills) &&
    [
      ...new Set([...Object.keys(left?.providers ?? {}), ...Object.keys(right?.providers ?? {})]),
    ].every((id) => {
      const a = left?.providers?.[id as ProviderInstanceId];
      const b = right?.providers?.[id as ProviderInstanceId];
      return switchesEqual(a?.mcpServers, b?.mcpServers) && switchesEqual(a?.skills, b?.skills);
    })
  );
}

/**
 * Settings' tools with a thread's overrides applied: the thread wins. A server
 * the settings don't define is skipped; skill names match ignoring case.
 */
export function applyThreadToolOverrides<Tools extends EffectiveTools>(
  effective: Tools,
  overrides: ThreadToolOverrides | undefined,
): Tools {
  const servers = overrides?.mcpServers ?? {};
  const skills = overrides?.skills ?? {};
  if (Object.keys(servers).length === 0 && Object.keys(skills).length === 0) return effective;
  const mcpServers = Object.fromEntries(
    Object.entries(effective.mcpServers).map(([name, server]) => [
      name,
      Object.hasOwn(servers, name) ? { ...server, enabled: servers[name]! } : server,
    ]),
  ) as Tools["mcpServers"];
  const disabledSkills = mergeProjectDisabledSkills(
    effective.disabledSkills,
    Object.fromEntries(Object.entries(skills).map(([name, on]) => [name, !on])),
  );
  return { ...effective, mcpServers, disabledSkills };
}

/**
 * A thread's overrides with one switch set. A switch that matches what
 * settings give is dropped, so the thread follows settings again.
 */
export function withThreadToolOverride(
  overrides: ThreadToolOverrides | undefined,
  kind: OverrideKind,
  name: string,
  on: boolean,
  settingsEnabled: boolean,
): ThreadToolOverrides {
  // Skill names match ignoring case, so a reset clears every spelling of one.
  const same = (key: string) =>
    kind === "skills" ? key.toLowerCase() === name.toLowerCase() : key === name;
  const rest = Object.fromEntries(
    Object.entries(overrides?.[kind] ?? {}).filter(([key]) => !same(key)),
  );
  const switches = on === settingsEnabled ? rest : { ...rest, [name]: on };
  const { [kind]: _kind, ...others } = overrides ?? {};
  return Object.keys(switches).length === 0 ? others : { ...others, [kind]: switches };
}

export function withProviderToolSwitch(
  rules: ProviderToolRules | undefined,
  id: ProviderInstanceId,
  kind: OverrideKind,
  name: string,
  enabled: boolean | null,
): ProviderToolRules {
  const { [id]: current, ...others } = rules ?? {};
  const { [kind]: switches, ...remaining } = current ?? {};
  const key = kind === "skills" ? name.toLowerCase() : name;
  const { [key]: _previous, ...rest } = switches ?? {};
  const next = enabled === null ? rest : { ...rest, [key]: enabled };
  const entry = Object.keys(next).length === 0 ? remaining : { ...remaining, [kind]: next };
  return Object.keys(entry).length === 0 ? others : { ...others, [id]: entry };
}

export function effectiveAgentTools(
  settings: ServerSettings,
  projectId: ProjectId | null,
  overrides: ThreadToolOverrides | undefined,
  providerId: ProviderInstanceId | undefined,
): ServerSettings {
  const project = resolveProjectSettings(settings, projectId);
  if (providerId === undefined) return applyThreadToolOverrides(project.settings, overrides);
  const global = settings.providerToolRules?.[providerId];
  const local = project.overrides.providerToolRules?.[providerId];
  const thread = overrides?.providers?.[providerId];
  const skillRules = (rules: ProviderToolSwitches["skills"]) =>
    Object.fromEntries(
      Object.entries(rules ?? {}).map(([name, enabled]) => [name.toLowerCase(), enabled]),
    );
  return applyThreadToolOverrides(project.settings, {
    mcpServers: {
      ...global?.mcpServers,
      ...Object.fromEntries(
        Object.entries(project.overrides.mcpServers ?? {}).map(([name, rule]) => [
          name,
          rule.enabled,
        ]),
      ),
      ...local?.mcpServers,
      ...overrides?.mcpServers,
      ...thread?.mcpServers,
    },
    skills: {
      ...skillRules(global?.skills),
      ...Object.fromEntries(
        Object.entries(project.overrides.disabledSkills ?? {}).map(([name, off]) => [
          name.toLowerCase(),
          !off,
        ]),
      ),
      ...skillRules(local?.skills),
      ...skillRules(overrides?.skills),
      ...skillRules(thread?.skills),
    },
  });
}
