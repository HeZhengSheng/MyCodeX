import type { AgentToolsManageInput, AgentToolsManageResult } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { FolderUpIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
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

export type ManageAgentTools = (
  input: AgentToolsManageInput,
) => Promise<AgentToolsManageResult | null>;

function readEncodedSkillFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return reject(new Error("Missing skill file."));
      resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function ImportManagedSkillButton({
  manage,
  imported,
  error,
  disabled,
  compact = false,
}: {
  manage: ManageAgentTools;
  imported: (name: string) => void;
  error: (message: string) => void;
  disabled: boolean;
  compact?: boolean;
}) {
  const gt = useGT();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  return (
    <>
      {compact ? (
        <SharedTooltipTrigger
          label={<T>Import skill folder</T>}
          render={
            <Button
              size="icon-sm"
              variant="outline"
              aria-label={gt("Import skill folder")}
              disabled={disabled || reading}
              onClick={() => input.current?.click()}
            >
              <FolderUpIcon />
            </Button>
          }
        />
      ) : (
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || reading}
          onClick={() => input.current?.click()}
        >
          <T>Import skill folder</T>
        </Button>
      )}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        {...{ webkitdirectory: "" }}
        onChange={async (event) => {
          const files = [...(event.currentTarget.files ?? [])].filter(
            (file) =>
              !file.webkitRelativePath
                .split("/")
                .slice(1)
                .some((part) => part.startsWith(".")),
          );
          event.currentTarget.value = "";
          if (files.length === 0) return;
          if (
            files.length > 100 ||
            files.some((file) => file.size > 750_000) ||
            files.reduce((total, file) => total + file.size, 0) > 4_000_000
          ) {
            error(gt("This skill folder is too large to import."));
            return;
          }
          setReading(true);
          let encoded: Array<{ path: string; text: string; encoding: "base64" }> | null = null;
          try {
            encoded = await Promise.all(
              files.map(async (file) => ({
                path: file.webkitRelativePath.split("/").slice(1).join("/"),
                text: await readEncodedSkillFile(file),
                encoding: "base64" as const,
              })),
            );
          } catch {
            error(gt("This skill folder could not be read."));
            setReading(false);
            return;
          }
          const result = await manage({ operation: "create", files: encoded });
          setReading(false);
          if (result?.skillName) imported(result.skillName);
        }}
      />
    </>
  );
}

export function ManagedSkillEditor({
  name,
  text,
  files,
  busy,
  writable,
  manage,
}: {
  name: string;
  text: string;
  files: ReadonlyArray<string>;
  busy: boolean;
  writable: boolean;
  manage: ManageAgentTools;
}) {
  const gt = useGT();
  const [saved, setSaved] = useState(text);
  const [draft, setDraft] = useState(text);
  return (
    <section className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">
            <T>Skill files</T>
          </h3>
          {saved !== draft && (
            <Badge variant="warning" size="sm">
              <T>Unsaved changes</T>
            </Badge>
          )}
        </div>
        <Button
          size="xs"
          disabled={!writable || busy || saved === draft}
          onClick={async () => {
            if (await manage({ operation: "save", name, text: draft })) setSaved(draft);
          }}
        >
          <T>Save</T>
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-[minmax(7rem,1fr)_minmax(0,3fr)]">
        <ul className="max-h-72 space-y-1 overflow-auto text-xs text-muted-foreground">
          {files.map((file) => (
            <li
              key={file}
              className={
                file === "SKILL.md" ? "break-all font-semibold text-foreground" : "break-all"
              }
            >
              {file}
            </li>
          ))}
        </ul>
        <Textarea
          aria-label={gt("Skill instructions")}
          className="min-h-72"
          readOnly={!writable}
          spellCheck={false}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </div>
    </section>
  );
}

export function CreateManagedSkillDialog({
  manage,
  close,
  created,
  busy,
  error,
}: {
  manage: ManageAgentTools;
  close: () => void;
  created: (name: string) => void;
  busy: boolean;
  error: string;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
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
            <T>New skill</T>
          </DialogTitle>
          <DialogDescription>
            <T>Describe when the skill applies and what the agent should do.</T>
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const text = [
              "---",
              `name: ${name}`,
              `description: ${JSON.stringify(description.trim())}`,
              "---",
              "",
              instructions.trim(),
              "",
            ].join("\n");
            if (await manage({ operation: "create", name, files: [{ path: "SKILL.md", text }] }))
              created(name);
          }}
        >
          <DialogPanel>
            <div className="space-y-3">
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <label className="block space-y-1.5 text-sm">
                <span>
                  <T>Skill name</T>
                </span>
                <Input
                  required
                  pattern="[a-z][a-z0-9_\-]{0,63}"
                  maxLength={64}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <label className="block space-y-1.5 text-sm">
                <span>
                  <T>Description</T>
                </span>
                <Input
                  required
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </label>
              <label className="block space-y-1.5 text-sm">
                <span>
                  <T>Skill instructions</T>
                </span>
                <Textarea
                  required
                  value={instructions}
                  onChange={(event) => setInstructions(event.target.value)}
                />
              </label>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              disabled={busy || description.trim() === "" || instructions.trim() === ""}
            >
              <T>Create skill</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
