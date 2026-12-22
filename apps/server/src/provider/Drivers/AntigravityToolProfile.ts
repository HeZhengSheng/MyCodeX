import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Read symlink metadata and create Windows junctions at the same boundary.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The profile operation uses Node's Windows junction paths.
import * as NodePath from "node:path";
import { readNativeToolConfig } from "../../mcp/AgentToolsManagement.ts";
import { entriesIfPresent, listManagedSkills, readSkillMetadata } from "../../mcp/ManagedSkills.ts";

async function copyProfileEntries(
  from: string,
  to: string,
  omit: ReadonlySet<string>,
  linkType: "junction" | "dir",
) {
  await NodeFSP.mkdir(to, { recursive: true, mode: 0o700 });
  for (const { name } of await entriesIfPresent(from)) {
    if (omit.has(name) || name.startsWith(".t3-")) continue;
    const source = NodePath.join(from, name);
    const target = NodePath.join(to, name);
    const info = await NodeFSP.stat(source).catch(() => undefined);
    if (info?.isDirectory()) {
      await NodeFSP.symlink(source, target, linkType);
    } else if (info?.isFile()) {
      await NodeFSP.copyFile(source, target);
    }
  }
}

async function skillFolderName(directory: string, fallback: string) {
  try {
    const file = NodePath.join(directory, "SKILL.md");
    if ((await NodeFSP.stat(file)).size <= 1_000_000)
      return readSkillMetadata(await NodeFSP.readFile(file, "utf8")).name;
  } catch {
    return fallback.toLowerCase();
  }
  return fallback.toLowerCase();
}

const scopedProfiles = ".t3-tool-profiles";
export async function createAntigravityToolProfile(input: {
  readonly profile: string;
  readonly managedSkillsRoot: string;
  readonly tools: McpProviderSessionTools;
  readonly platform: NodeJS.Platform;
}): Promise<string | undefined> {
  const { profile, tools } = input;
  const copyEntries = (from: string, to: string, omit: ReadonlySet<string>) =>
    copyProfileEntries(from, to, omit, input.platform === "win32" ? "junction" : "dir");
  const managed = await listManagedSkills(input.managedSkillsRoot);
  if (
    !tools.ignoreExternal &&
    !tools.managedMcpNames?.length &&
    !tools.disabledSkills.length &&
    !managed.length
  )
    return;
  const profiles = NodePath.join(profile, scopedProfiles);
  await NodeFSP.mkdir(profiles, { recursive: true, mode: 0o700 });
  const scope = await NodeFSP.mkdtemp(NodePath.join(profiles, "session-"));
  try {
    // Share the existing ACP sign-in and session history, while this process reads its own tool files.
    await copyEntries(profile, scope, new Set(["config", "antigravity-cli", scopedProfiles]));
    const config = NodePath.join(profile, "config");
    const scopedConfig = NodePath.join(scope, "config");
    await copyEntries(
      config,
      scopedConfig,
      new Set([
        "mcp_config.json",
        "skills.json",
        "skills",
        ...(tools.ignoreExternal ? ["plugins"] : []),
      ]),
    );
    const cli = NodePath.join(profile, "antigravity-cli");
    await copyEntries(cli, NodePath.join(scope, "antigravity-cli"), new Set(["skills"]));

    const taken = new Set((tools.managedMcpNames ?? []).map((name) => name.toLowerCase()));
    const native = tools.ignoreExternal
      ? {}
      : await readNativeToolConfig(NodePath.join(config, "mcp_config.json"));
    const mcpServers = Object.fromEntries(
      Object.entries(native).filter(([name]) => !taken.has(name.toLowerCase())),
    );
    await NodeFSP.writeFile(
      NodePath.join(scopedConfig, "mcp_config.json"),
      JSON.stringify({ mcpServers }),
      {
        mode: 0o600,
      },
    );

    const disabled = new Set(tools.disabledSkills.map((name) => name.toLowerCase()));
    const excluded = new Set([...disabled, ...managed.map(({ name }) => name)]);
    const entries = managed
      .filter(({ name }) => !disabled.has(name))
      .map(({ name }) => ({
        path: NodePath.join(input.managedSkillsRoot, name),
      }));
    if (!tools.ignoreExternal) {
      for (const root of [NodePath.join(config, "skills"), NodePath.join(cli, "skills")]) {
        for (const { name } of await entriesIfPresent(root)) {
          const directory = NodePath.join(root, name);
          if (name.startsWith(".") || excluded.has(name.toLowerCase())) continue;
          if (excluded.has(await skillFolderName(directory, name))) continue;
          entries.push({ path: directory });
        }
      }
    }
    const skillsConfig = NodePath.join(config, "skills.json");
    const inherits =
      !tools.ignoreExternal &&
      (await NodeFSP.stat(skillsConfig).then(
        (info) => info.isFile(),
        () => false,
      ))
        ? [{ path: skillsConfig, exclude: [...excluded] }]
        : [];
    await NodeFSP.writeFile(
      NodePath.join(scopedConfig, "skills.json"),
      JSON.stringify({ entries, inherits }),
      { mode: 0o600 },
    );
    return scope;
  } catch (error) {
    await removeAntigravityToolProfile(scope);
    throw error;
  }
}

export function removeAntigravityToolProfile(scope: string | undefined) {
  return scope === undefined
    ? Promise.resolve()
    : NodeFSP.rm(scope, { recursive: true, force: true });
}
