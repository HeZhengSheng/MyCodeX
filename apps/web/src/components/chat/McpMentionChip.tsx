import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { ServerIcon } from "lucide-react";

import { serverEnvironment } from "~/state/server";
import { ContextChipPopover } from "../contextChipParts";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { PopoverClose } from "../ui/popover";
import type { McpMentionCandidate } from "./matchChatMentions";

interface McpMentionPresentation {
  readonly enabled: boolean;
  readonly description: string;
}

const mcpMentionPresentationAtom = Atom.family((key: string) =>
  Atom.make((get): McpMentionPresentation | null => {
    const [environmentId, name] = key.split("\u0000") as [string, string];
    if (!environmentId || !name) return null;
    const settings = get(serverEnvironment.settingsValueAtom(environmentId as EnvironmentId));
    const configured =
      settings?.mcpServers[name] ??
      Object.values(settings?.projectSettingsOverrides ?? {}).find(
        (entry) => entry.mcpServers?.[name]?.transport !== undefined,
      )?.mcpServers?.[name];
    if (!configured) return null;
    const next: McpMentionPresentation = {
      enabled: configured.enabled,
      description: configured.description?.trim() ?? "",
    };
    const previous = Option.getOrNull(get.self<McpMentionPresentation | null>());
    return previous &&
      previous.enabled === next.enabled &&
      previous.description === next.description
      ? previous
      : next;
  }).pipe(Atom.withLabel("mcp-mention-presentation")),
);

export function McpMentionChip(props: {
  environmentId: EnvironmentId | null;
  name: string;
  source: string;
  server?: McpMentionCandidate | undefined;
  inComposer?: boolean | undefined;
  onManageTools?: (() => void) | undefined;
}) {
  const gt = useGT();
  const resolved = useAtomValue(
    mcpMentionPresentationAtom(
      props.server !== undefined ? "" : `${props.environmentId ?? ""}\u0000${props.name}`,
    ),
  );
  const server = props.server ?? resolved;
  if (!server) return props.source;
  const description = server.description?.trim() || gt("No description");
  const statusLabel = server.enabled
    ? gt("Enabled")
    : props.inComposer
      ? gt("Enable on send")
      : gt("Not enabled");
  return (
    <ContextChipPopover
      kind="mcp"
      icon={<ServerIcon aria-hidden="true" />}
      label={props.name}
      accessibleLabel={gt("MCP server {name}", { name: props.name })}
      copyMarkdown={props.source}
    >
      <div className="space-y-2 p-2 text-sm">
        <div className="flex items-center justify-between gap-3">
          <p className="font-medium">{props.name}</p>
          <Badge variant={server.enabled ? "success" : props.inComposer ? "info" : "outline"}>
            {statusLabel}
          </Badge>
        </div>
        <p className="text-muted-foreground">{description}</p>
        <p className="font-mono text-xs text-muted-foreground">{props.source}</p>
        {props.onManageTools ? (
          <PopoverClose
            render={<Button variant="outline" size="sm" />}
            onClick={props.onManageTools}
          >
            {gt("Manage tools")}
          </PopoverClose>
        ) : null}
      </div>
    </ContextChipPopover>
  );
}
