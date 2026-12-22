import type {
  AgentToolsList,
  ProviderInstanceId,
  ProviderToolSwitches,
  ThreadToolOverrides,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Switch } from "../ui/switch";
import type { EnvironmentQueryView } from "../../state/query";
import { withProviderToolSwitch, withThreadToolOverride } from "@t3tools/shared/agentTools";

export function ThreadToolsDialog({
  query,
  overrides,
  writable,
  close,
  save,
}: {
  query: EnvironmentQueryView<AgentToolsList>;
  overrides: ThreadToolOverrides | undefined;
  writable: boolean;
  close: () => void;
  save: (overrides: ThreadToolOverrides) => Promise<string | null>;
}) {
  const gt = useGT();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  function rows(kind: keyof ProviderToolSwitches, tools: AgentToolsList[keyof AgentToolsList]) {
    return tools.flatMap((tool) => {
      const switches: ReadonlyArray<{
        id?: ProviderInstanceId;
        label?: string;
        settingsEnabled: boolean;
        enabled: boolean;
      }> = [
        { settingsEnabled: tool.settingsEnabled, enabled: tool.enabled },
        ...(tool.providerStates ?? []),
      ];
      return switches.map(({ id, label, settingsEnabled, enabled }) => {
        const source = id === undefined ? overrides : overrides?.providers?.[id];
        const entry = Object.entries(source?.[kind] ?? {}).find(([name]) =>
          kind === "skills" ? name.toLowerCase() === tool.name.toLowerCase() : name === tool.name,
        );
        const defaultEntry = Object.entries(overrides?.[kind] ?? {}).find(([name]) =>
          kind === "skills" ? name.toLowerCase() === tool.name.toLowerCase() : name === tool.name,
        );
        const inherited =
          id === undefined ? settingsEnabled : (defaultEntry?.[1] ?? settingsEnabled);
        const change = async (enabled: boolean) => {
          setBusy(true);
          try {
            const error = await save(
              id === undefined
                ? {
                    ...withThreadToolOverride(overrides, kind, tool.name, enabled, settingsEnabled),
                    ...(overrides?.providers ? { providers: overrides.providers } : {}),
                  }
                : {
                    ...overrides,
                    providers: withProviderToolSwitch(
                      overrides?.providers,
                      id,
                      kind,
                      tool.name,
                      enabled === inherited ? null : enabled,
                    ),
                  },
            );
            setError(error ?? "");
          } finally {
            setBusy(false);
          }
        };
        return (
          <div
            key={JSON.stringify([tool.name, id])}
            className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm last:border-0"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">
                {id === undefined
                  ? tool.name
                  : gt("{name} · {provider}", { name: tool.name, provider: label ?? id })}
              </p>
              <p className="text-xs text-muted-foreground">
                {entry ? gt("Conversation override") : gt("Follows settings")}
              </p>
            </div>
            <Switch
              aria-label={gt("Enable {name}", { name: tool.name })}
              checked={entry?.[1] ?? enabled}
              disabled={!writable || busy}
              onCheckedChange={(enabled) => void change(enabled)}
            />
            {entry && (
              <Button
                variant="ghost"
                size="xs"
                disabled={!writable || busy}
                onClick={() => void change(inherited)}
              >
                <T>Restore inheritance</T>
              </Button>
            )}
          </div>
        );
      });
    });
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup className="max-h-[calc(100dvh-4rem)] overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>
            <T>MCP & Skills</T>
          </DialogTitle>
          <DialogDescription>
            <T>Changes apply to this conversation from its next session.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Link to="/settings/tools" className="text-sm underline" onClick={close}>
            <T>Manage MCP and Skills in Settings</T>
          </Link>
          {(query.error || error) && (
            <p role="alert" className="text-sm text-destructive">
              {error || query.error}
            </p>
          )}
          {query.isPending && (
            <p className="text-sm text-muted-foreground">
              <T>Loading tools…</T>
            </p>
          )}
          {!writable && (
            <p className="text-sm text-muted-foreground">
              <T>Wait for the current turn to finish or check your connection permissions.</T>
            </p>
          )}
          {query.data && (
            <>
              <section>
                <h3 className="text-sm font-medium">
                  <T>MCP servers</T>
                </h3>
                {query.data.mcpServers.length ? (
                  rows("mcpServers", query.data.mcpServers)
                ) : (
                  <p className="text-sm text-muted-foreground">
                    <T>No MCP servers found.</T>
                  </p>
                )}
              </section>
              <section>
                <h3 className="text-sm font-medium">
                  <T>Skills</T>
                </h3>
                {query.data.skills.length ? (
                  rows("skills", query.data.skills)
                ) : (
                  <p className="text-sm text-muted-foreground">
                    <T>No skills found.</T>
                  </p>
                )}
              </section>
            </>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
