import {
  type McpServerConfig,
  type McpServerTransport,
  type McpServerVariable,
} from "@t3tools/contracts";
import { useId, useRef, useState } from "react";
import { T, useGT } from "gt-react";
import * as Option from "effect/Option";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SecretInput } from "./SecretInput";
import { decodeServerName, parseMcpImport } from "./mcpJsonImport";

const stdio = { type: "stdio", command: "", args: [], env: [] } as const;
const http = { type: "http", url: "", headers: [] } as const;

export type McpEditorEntry = { name: string; config: McpServerConfig };

export function McpServerDialog({
  initial,
  inherited,
  names,
  onClose,
  onSave,
}: {
  initial?: McpEditorEntry;
  inherited: boolean;
  names: readonly string[];
  onClose: () => void;
  onSave: (value: McpEditorEntry) => Promise<boolean>;
}) {
  const gt = useGT();
  const id = useId();
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.config.description ?? "");
  const [enabled, setEnabled] = useState(initial?.config.enabled ?? true);
  const [transport, setTransport] = useState<McpServerTransport>(
    initial?.config.transport ?? stdio,
  );
  const [fieldIds, setFieldIds] = useState(() =>
    (transport.type === "stdio" ? transport.env : transport.headers).map((_, index) => index),
  );
  const nextFieldId = useRef(fieldIds.length);
  const [args, setArgs] = useState(
    initial?.config.transport.type === "stdio" ? initial.config.transport.args.join("\n") : "",
  );
  const [json, setJson] = useState("");
  const [imports, setImports] = useState<McpEditorEntry[]>([]);
  const [importIndex, setImportIndex] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function selectImport(entry: McpEditorEntry) {
    setName(entry.name);
    setDescription(entry.config.description ?? "");
    setEnabled(entry.config.enabled);
    setTransport(entry.config.transport);
    setFieldIds(
      (entry.config.transport.type === "stdio"
        ? entry.config.transport.env
        : entry.config.transport.headers
      ).map(() => nextFieldId.current++),
    );
    setArgs(entry.config.transport.type === "stdio" ? entry.config.transport.args.join("\n") : "");
    setError("");
  }

  const values = transport.type === "stdio" ? transport.env : transport.headers;
  const oauth = transport.type === "http" ? transport.oauth : undefined;
  const updateValues = (next: readonly McpServerVariable[]) =>
    setTransport(
      transport.type === "stdio" ? { ...transport, env: next } : { ...transport, headers: next },
    );

  function relocate(variable: McpServerVariable): McpServerVariable {
    const key = variable.name.trim();
    return {
      ...variable,
      name: key,
      ...(initial &&
      variable.valueRedacted &&
      !inherited &&
      (initial.name !== name.trim() || variable.storedAs !== undefined)
        ? { storedAs: { server: initial.name, variable: variable.storedAs?.variable ?? key } }
        : {}),
    };
  }

  async function save() {
    const validName = decodeServerName(name.trim());
    if (Option.isNone(validName)) {
      setError(
        gt(
          "Use a lowercase name starting with a letter, up to 48 characters. Hyphens, digits and underscores are allowed. MX Code names are reserved.",
        ),
      );
      return;
    }
    if (name.trim() !== initial?.name && names.includes(validName.value)) {
      setError(gt("A server with this name already exists."));
      return;
    }
    const keys = values.map((value) => value.name.trim());
    if (keys.includes("") || new Set(keys).size !== keys.length) {
      setError(gt("Enter a unique name for each variable or header."));
      return;
    }
    if (
      inherited &&
      (values.some((entry) => entry.valueRedacted && entry.value === "") ||
        (oauth?.clientSecret?.valueRedacted && oauth.clientSecret.value === ""))
    ) {
      setError(gt("Re-enter stored secrets to save a separate project configuration."));
      return;
    }
    const fields = values.map((value) => relocate(value));
    let next: McpServerTransport;
    if (transport.type === "stdio") {
      if (!transport.command.trim()) {
        setError(gt("Enter the command to start this server."));
        return;
      }
      next = {
        ...transport,
        command: transport.command.trim(),
        args: args === "" ? [] : args.split("\n"),
        env: fields,
      };
    } else {
      const url = URL.canParse(transport.url.trim()) ? new URL(transport.url.trim()) : null;
      if (url === null || !["http:", "https:"].includes(url.protocol)) {
        setError(gt("Enter an HTTP or HTTPS URL."));
        return;
      }
      if (oauth && !oauth.clientId.trim()) {
        setError(gt("Enter the OAuth client ID."));
        return;
      }
      next = {
        type: "http",
        url: transport.url.trim(),
        headers: fields,
        ...(oauth
          ? {
              oauth: {
                ...oauth,
                clientId: oauth.clientId.trim(),
                ...(oauth.clientSecret?.valueRedacted && initial && initial.name !== validName.value
                  ? { clientSecret: { ...oauth.clientSecret, storedAs: { server: initial.name } } }
                  : {}),
              },
            }
          : {}),
      };
    }
    setSaving(true);
    setError("");
    const saved = await onSave({
      name: validName.value,
      config: {
        enabled,
        transport: next,
        ...(description.trim() ? { description: description.trim() } : {}),
      },
    });
    setSaving(false);
    if (saved) onClose();
    else setError(gt("Changes could not be saved."));
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-h-[calc(100dvh-4rem)] overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{initial ? gt("Edit MCP server") : gt("Add MCP server")}</DialogTitle>
          <DialogDescription>
            {inherited
              ? gt("Saving creates a custom configuration for this project.")
              : gt("Choose how MX Code connects to this server.")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {!initial && (
            <details>
              <summary className="cursor-pointer text-sm">
                <T>Import JSON</T>
              </summary>
              <div className="mt-2 space-y-2">
                <Textarea
                  aria-label={gt("MCP configuration JSON")}
                  value={json}
                  onChange={(event) => setJson(event.target.value)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    try {
                      const parsed = parseMcpImport(json);
                      setImports(parsed);
                      setImportIndex(0);
                      selectImport(parsed[0]!);
                      setJson("");
                    } catch {
                      setError(gt("Enter a valid MCP configuration as JSON."));
                    }
                  }}
                >
                  <T>Fill form</T>
                </Button>
                {imports.length > 1 && (
                  <Select
                    value={importIndex}
                    onValueChange={(index) => {
                      if (index === null) return;
                      setImportIndex(index);
                      selectImport(imports[index]!);
                    }}
                  >
                    <SelectTrigger aria-label={gt("Server to import")}>
                      <SelectValue>{imports[importIndex]?.name}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {imports.map((entry, index) => (
                        <SelectItem key={entry.name} value={index}>
                          {entry.name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                )}
              </div>
            </details>
          )}
          <label className="block space-y-1 text-sm">
            <T>Name</T>
            <Input
              value={name}
              disabled={inherited || saving}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="block space-y-1 text-sm">
            <T>Description</T>
            <Input
              value={description}
              disabled={saving}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <label className="flex items-center justify-between text-sm">
            <T>Enabled</T>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </label>
          <div className="space-y-1 text-sm">
            <span id={id}>
              <T>Connection</T>
            </span>
            <Select
              value={transport.type}
              onValueChange={(type) => {
                if (type !== null && type !== transport.type)
                  setTransport(type === "http" ? http : stdio);
                setFieldIds([]);
              }}
            >
              <SelectTrigger aria-labelledby={id}>
                <SelectValue>
                  {transport.type === "stdio"
                    ? gt("Local command (stdio)")
                    : gt("Remote server (HTTP)")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="stdio">
                  <T>Local command (stdio)</T>
                </SelectItem>
                <SelectItem value="http">
                  <T>Remote server (HTTP)</T>
                </SelectItem>
              </SelectPopup>
            </Select>
          </div>
          {transport.type === "stdio" ? (
            <>
              <label className="block space-y-1 text-sm">
                <T>Command</T>
                <Input
                  value={transport.command}
                  onChange={(event) => setTransport({ ...transport, command: event.target.value })}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <T>Arguments, one per line</T>
                <Textarea value={args} onChange={(event) => setArgs(event.target.value)} />
              </label>
            </>
          ) : (
            <label className="block space-y-1 text-sm">
              <T>URL</T>
              <Input
                value={transport.url}
                onChange={(event) => setTransport({ ...transport, url: event.target.value })}
              />
            </label>
          )}
          <div className="space-y-2">
            <p className="text-sm font-medium">
              {transport.type === "stdio" ? gt("Environment variables") : gt("HTTP headers")}
            </p>
            {values.map((field, index) => {
              const edit = (next: McpServerVariable) =>
                updateValues(values.map((value, i) => (i === index ? next : value)));
              return (
                <div key={fieldIds[index]} className="space-y-1">
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      aria-label={gt("Variable or header name")}
                      value={field.name}
                      onChange={(event) =>
                        edit({
                          ...field,
                          name: event.target.value,
                          ...(field.valueRedacted && initial
                            ? {
                                storedAs: field.storedAs ?? {
                                  server: initial.name,
                                  variable: field.name,
                                },
                              }
                            : {}),
                        })
                      }
                    />
                    {field.sensitive ? (
                      <SecretInput
                        aria-label={gt("Secret value")}
                        value={field.value}
                        configured={field.valueRedacted === true}
                        onChange={(event) => edit({ ...field, value: event.target.value })}
                      />
                    ) : (
                      <Input
                        aria-label={gt("Value")}
                        value={field.value}
                        onChange={(event) => edit({ ...field, value: event.target.value })}
                      />
                    )}
                  </div>
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-2 text-xs">
                      <Switch
                        checked={field.sensitive}
                        disabled={field.valueRedacted}
                        onCheckedChange={(sensitive) => edit({ ...field, sensitive })}
                      />
                      <T>Store as secret</T>
                    </label>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        updateValues(values.filter((_, i) => i !== index));
                        setFieldIds(fieldIds.filter((_, i) => i !== index));
                      }}
                    >
                      <T>Remove</T>
                    </Button>
                  </div>
                </div>
              );
            })}
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                updateValues([...values, { name: "", value: "", sensitive: true }]);
                setFieldIds([...fieldIds, nextFieldId.current++]);
              }}
            >
              <T>Add field</T>
            </Button>
          </div>
          {transport.type === "http" && (
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={oauth !== undefined}
                  onCheckedChange={(checked) => {
                    const { oauth: _removed, ...rest } = transport;
                    setTransport(checked ? { ...rest, oauth: { clientId: "" } } : rest);
                  }}
                />
                <T>Custom OAuth client</T>
              </label>
              {oauth && (
                <>
                  <label className="block space-y-1 text-sm">
                    <T>Client ID</T>
                    <Input
                      value={oauth.clientId}
                      onChange={(event) =>
                        setTransport({
                          ...transport,
                          oauth: { ...oauth, clientId: event.target.value },
                        })
                      }
                    />
                  </label>
                  <label className="block space-y-1 text-sm">
                    <T>Client secret</T>
                    <SecretInput
                      value={oauth.clientSecret?.value ?? ""}
                      configured={oauth.clientSecret?.valueRedacted === true}
                      onChange={(event) =>
                        setTransport({
                          ...transport,
                          oauth: {
                            ...oauth,
                            clientSecret: {
                              ...oauth.clientSecret,
                              value: event.target.value,
                              sensitive: true,
                            },
                          },
                        })
                      }
                    />
                  </label>
                </>
              )}
            </div>
          )}
        </DialogPanel>
        {error && (
          <div className="shrink-0 border-t px-6 py-2.5">
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          </div>
        )}
        <DialogFooter className="shrink-0">
          <Button variant="outline" disabled={saving} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button disabled={saving} onClick={() => void save()}>
            <T>Save</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
