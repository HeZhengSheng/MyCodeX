import type {
  LocalAgentTool,
  McpServerConfig,
  ProjectId,
  ServerSettings,
} from "@t3tools/contracts";
import { McpServerName, mcpServerVariableRecord } from "@t3tools/contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- SDK and scan share a Promise boundary.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Native paths for the local configuration scan.
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import { parse } from "smol-toml";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { expandEnvironmentReferences } from "./mcpEnvironmentReferences.ts";
import { entriesIfPresent, listManagedSkills, readSkillMetadata } from "./ManagedSkills.ts";

type Source = LocalAgentTool["source"];
type Candidate = {
  readonly entry: LocalAgentTool;
} & ({ readonly config: McpServerConfig } | { readonly directory: string });

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const serverName = Schema.decodeUnknownOption(McpServerName);

export async function readNativeToolConfig(file: string): Promise<Record<string, unknown>> {
  let contents: string;
  try {
    if ((await NodeFSP.stat(file)).size > 2_000_000) return {};
    contents = await NodeFSP.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  if (contents.trim() === "") return {};
  return file.endsWith(".toml")
    ? record(parse(contents).mcp_servers)
    : record(record(JSON.parse(contents.replace(/^\uFEFF/, ""))).mcpServers);
}

function nativeMcpConfig(value: unknown): McpServerConfig | undefined {
  const data = record(value);
  const variables = (value: unknown) =>
    Object.entries(record(value)).flatMap(([name, value]) =>
      typeof value === "string" ? [{ name, value, sensitive: true }] : [],
    );
  const enabled = data.enabled !== false && data.disabled !== true;
  if (typeof data.command === "string" && data.command.trim()) {
    const args: unknown = data.args;
    if (args !== undefined && (!Array.isArray(args) || args.some((arg) => typeof arg !== "string")))
      return;
    return {
      enabled,
      transport: {
        type: "stdio",
        command: data.command,
        args: args ?? [],
        env: variables(data.env),
      },
    };
  }
  const url = data.url ?? data.httpUrl ?? data.serverUrl;
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return;
  const headers = variables(data.headers ?? data.http_headers);
  const bearer = data.bearer_token_env_var;
  if (
    typeof bearer === "string" &&
    !headers.some(({ name }) => name.toLowerCase() === "authorization")
  ) {
    headers.push({ name: "Authorization", value: "Bearer ${" + bearer + "}", sensitive: true });
  }
  return { enabled, transport: { type: "http", url, headers } };
}

export async function scanLocalAgentTools(input: {
  readonly home: string;
  readonly codexHome?: string;
  readonly root: string;
  readonly settings: ServerSettings;
}): Promise<ReadonlyArray<Candidate>> {
  const codex = input.codexHome || NodePath.join(input.home, ".codex");
  const gemini = NodePath.join(input.home, ".gemini");
  const sources = [
    {
      source: "codex",
      config: NodePath.join(codex, "config.toml"),
      skills: [NodePath.join(codex, "skills"), NodePath.join(input.home, ".agents", "skills")],
    },
    {
      source: "antigravity",
      config: NodePath.join(gemini, "config", "mcp_config.json"),
      skills: [
        NodePath.join(gemini, "config", "skills"),
        NodePath.join(gemini, "antigravity-cli", "skills"),
      ],
    },
  ] satisfies ReadonlyArray<{ source: Source; config: string; skills: string[] }>;
  const managed = new Set((await listManagedSkills(input.root)).map(({ name }) => name));
  const candidates: Candidate[] = [];
  for (const { source, config, skills } of sources) {
    for (const [rawName, raw] of Object.entries(await readNativeToolConfig(config))) {
      const name = serverName(rawName);
      const config = nativeMcpConfig(raw);
      if (name._tag === "None" || config === undefined) continue;
      candidates.push({
        entry: {
          source,
          kind: "mcp",
          name: name.value,
          managed: Object.hasOwn(input.settings.mcpServers, name.value),
        },
        config,
      });
    }
    const seen = new Set<string>();
    for (const root of skills) {
      for (const entry of await entriesIfPresent(root)) {
        if (entry.name.startsWith(".") || (!entry.isDirectory() && !entry.isSymbolicLink()))
          continue;
        const directory = NodePath.join(root, entry.name);
        const file = NodePath.join(directory, "SKILL.md");
        try {
          const info = await NodeFSP.stat(file);
          if (!info.isFile() || info.size > 1_000_000) continue;
          const { name } = readSkillMetadata(await NodeFSP.readFile(file, "utf8"));
          if (seen.has(name)) continue;
          seen.add(name);
          candidates.push({
            entry: { source, kind: "skill", name, managed: managed.has(name) },
            directory,
          });
        } catch {
          continue;
        }
      }
    }
  }
  return candidates;
}

export async function testManagedMcp(input: {
  readonly name: string;
  readonly projectId: ProjectId | null;
  readonly cwd?: string;
  readonly settings: ServerSettings;
  readonly signal: AbortSignal;
}) {
  const { mcpServers } = resolveProjectSettings(input.settings, input.projectId).settings;
  const config = Object.hasOwn(mcpServers, input.name) ? mcpServers[input.name] : undefined;
  if (!config) throw new Error("MCP server configuration could not be found.");
  const expanded = expandEnvironmentReferences(
    [{ name: input.name, transport: config.transport }],
    (name) => process.env[name],
  );
  const transport = expanded.servers[0]?.transport;
  if (!transport)
    throw new Error("An environment variable required by this MCP server is missing.");
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(12_000)]);
  const client = new Client({ name: "mx-code-connection-test", version: "1.0.0" });
  let connection;
  if (transport.type === "stdio") {
    connection = new StdioClientTransport({
      command: transport.command,
      args: [...transport.args],
      env: mcpServerVariableRecord(transport.env),
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
      stderr: "ignore",
    });
  } else {
    const url = new URL(transport.url);
    if (url.protocol !== "http:" && url.protocol !== "https:")
      throw new Error("MCP requires an HTTP or HTTPS address.");
    const options = {
      requestInit: {
        headers: mcpServerVariableRecord(transport.headers),
        signal,
        redirect: "error" as const,
      },
    };
    connection = new StreamableHTTPClientTransport(url, options);
    try {
      await client.connect(connection, { signal, timeout: 12_000 });
    } catch (error) {
      await connection.close();
      if (
        !(error instanceof StreamableHTTPError) ||
        (error.code !== 404 && error.code !== 405) ||
        signal.aborted
      )
        throw error;
      connection = new SSEClientTransport(url, options);
    }
  }
  const close = () => {
    void connection.close().catch(() => undefined);
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    signal.throwIfAborted();
    if (!client.getServerCapabilities())
      await client.connect(connection, { signal, timeout: 12_000 });
    if (!client.getServerCapabilities()?.tools) return [];
    const tools = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor === undefined ? undefined : { cursor }, {
        signal,
      });
      tools.push(
        ...page.tools.map(({ name, description }) => ({
          name,
          ...(description === undefined ? {} : { description }),
        })),
      );
      cursor = page.nextCursor;
      if (cursor !== undefined) {
        if (seen.has(cursor) || seen.size >= 100)
          throw new Error("The MCP server returned an invalid tools list.");
        seen.add(cursor);
      }
    } while (cursor !== undefined);
    return tools;
  } finally {
    signal.removeEventListener("abort", close);
    await connection.close();
  }
}
