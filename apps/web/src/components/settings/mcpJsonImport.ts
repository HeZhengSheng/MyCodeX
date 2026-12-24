import { McpServerConfig, McpServerName, type McpServerVariable } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decodeConfig = Schema.decodeUnknownOption(McpServerConfig);
export const decodeServerName = Schema.decodeUnknownOption(McpServerName);

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected an object");
  }
  return Object.fromEntries(Object.entries(value));
}

function variables(value: unknown): McpServerVariable[] {
  if (value === undefined) return [];
  return Object.entries(record(value)).map(([name, entry]) => {
    if (typeof entry !== "string") throw new Error("Expected a string value");
    return {
      name,
      value: entry,
      sensitive: /token|key|secret|password|authorization|cookie/i.test(name),
    };
  });
}

export function parseMcpImport(json: string): Array<{ name: string; config: McpServerConfig }> {
  const root = record(JSON.parse(json));
  const entries = Object.hasOwn(root, "mcpServers")
    ? Object.entries(record(root.mcpServers))
    : [["", root] as const];
  if (entries.length === 0) throw new Error("No servers");
  return entries.map(([name, raw]) => {
    const server = record(raw);
    const oauth = server.oauth === undefined ? undefined : record(server.oauth);
    const config = decodeConfig({
      enabled: server.enabled,
      ...(typeof server.description === "string" ? { description: server.description } : {}),
      transport:
        server.command !== undefined
          ? {
              type: "stdio",
              command: server.command,
              args: server.args,
              env: variables(server.env),
            }
          : {
              type: "http",
              url: server.url,
              headers: variables(server.headers),
              ...(oauth
                ? {
                    oauth: {
                      clientId: oauth.clientId,
                      ...(oauth.clientSecret === undefined
                        ? {}
                        : { clientSecret: { value: oauth.clientSecret, sensitive: true } }),
                    },
                  }
                : {}),
            },
    });
    if (Option.isNone(config)) throw new Error("Invalid server");
    return { name, config: config.value };
  });
}
