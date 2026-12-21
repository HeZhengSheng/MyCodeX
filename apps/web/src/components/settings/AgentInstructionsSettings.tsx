import {
  AuthFilesystemWriteScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ServerAgentInstructions,
} from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection, SettingResetButton } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";

interface InstructionTarget {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot?: string;
}

const instructionTargetsAtom = Atom.family((targetsKey: string) => {
  const targets = JSON.parse(targetsKey) as ReadonlyArray<InstructionTarget>;
  return Atom.make((get) =>
    targets.map((target) => ({
      target,
      result: get(
        serverEnvironment.agentInstructions({
          environmentId: target.environmentId,
          input: target.workspaceRoot === undefined ? {} : { workspaceRoot: target.workspaceRoot },
        }),
      ),
    })),
  ).pipe(Atom.withLabel(`web-settings-agent-instructions:${targetsKey}`));
});

function uniqueInstructionTargets(
  targets: ReadonlyArray<InstructionTarget>,
): ReadonlyArray<InstructionTarget> {
  const seen = new Set<string>();
  const unique: Array<InstructionTarget> = [];
  for (const target of targets) {
    const key = `${target.environmentId}\u0000${target.workspaceRoot ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(target);
  }
  return unique;
}

function summarizeValues(
  items: ReadonlyArray<ServerAgentInstructions>,
  pick: (item: ServerAgentInstructions) => string,
): { readonly value: string; readonly mixed: boolean } {
  if (items.length === 0) return { value: "", mixed: false };
  const first = pick(items[0]!);
  const mixed = items.some((item) => pick(item) !== first);
  return { value: mixed ? "" : first, mixed };
}

function AgentInstructionFileRow({
  field,
  searchId,
  targetsKey,
  value,
  mixed,
  paths,
  rows,
  canWrite,
  isLoading,
  isSaving,
  hasTargets,
  description,
  ariaLabel,
  resetAriaLabel,
  placeholder,
  fileLabel,
  onSave,
}: {
  readonly field: "agents" | "soul";
  readonly searchId: "agent-instructions-agents" | "agent-instructions-soul";
  readonly targetsKey: string;
  readonly value: string;
  readonly mixed: boolean;
  readonly paths: ReadonlyArray<string>;
  readonly rows: number;
  readonly canWrite: boolean;
  readonly isLoading: boolean;
  readonly isSaving: boolean;
  readonly hasTargets: boolean;
  readonly description: string;
  readonly ariaLabel: string;
  readonly resetAriaLabel: string;
  readonly placeholder: string;
  readonly fileLabel: string;
  readonly onSave: (field: "agents" | "soul", nextValue: string) => Promise<void>;
}) {
  const searchableSetting = useSearchableSetting();
  const edited = useRef(false);

  return (
    <SettingsRow
      {...searchableSetting(searchId)}
      mixed={mixed}
      description={description}
      resetAction={
        canWrite && (mixed || value !== "") ? (
          <SettingResetButton
            ariaLabel={resetAriaLabel}
            onClick={() => {
              edited.current = false;
              void onSave(field, "");
            }}
          />
        ) : null
      }
    >
      <div className="mt-3 max-w-2xl space-y-2 pb-3.5">
        <Textarea
          key={`${field}:${targetsKey}:${mixed}:${value}`}
          aria-label={ariaLabel}
          disabled={!canWrite || isLoading || isSaving || !hasTargets}
          onChange={() => {
            edited.current = true;
          }}
          rows={rows}
          defaultValue={mixed ? "" : value}
          placeholder={placeholder}
          onBlur={(event) => {
            const nextValue = event.target.value;
            if (edited.current && (mixed || nextValue !== value)) {
              void onSave(field, nextValue);
            }
            edited.current = false;
          }}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
              event.preventDefault();
              const nextValue = event.currentTarget.value;
              if (mixed || nextValue !== value) {
                edited.current = false;
                void onSave(field, nextValue);
              }
            }
          }}
        />
        {paths.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>{fileLabel}</span>
            {paths.map((filePath) => (
              <code
                key={filePath}
                className="rounded bg-muted px-1.5 py-0.5 font-mono text-2xs select-all"
              >
                {filePath}
              </code>
            ))}
          </div>
        ) : null}
      </div>
    </SettingsRow>
  );
}

export function AgentInstructionsSettings() {
  const gt = useGT();
  const resolveMessage = useMessages();
  const { scope, connectedEnvironments } = useSettingsScope();
  const isProjectScope = scope.kind === "project" || scope.kind === "checkout";
  const connectedIds = new Set(connectedEnvironments.map((env) => env.environmentId));

  const instructionTargets = uniqueInstructionTargets(
    isProjectScope
      ? scope.members
          .filter((member) => connectedIds.has(member.environmentId))
          .map((member) => ({
            environmentId: member.environmentId,
            workspaceRoot: member.workspaceRoot,
          }))
      : connectedEnvironments.map((env) => ({
          environmentId: env.environmentId,
        })),
  );
  const targetsKey = JSON.stringify(instructionTargets);
  const entries = useAtomValue(instructionTargetsAtom(targetsKey));

  const settingsWritableIds = useEnvironmentsWithScope(
    connectedEnvironments,
    AuthSettingsWriteScope,
  );
  const filesystemWritableIds = useEnvironmentsWithScope(
    connectedEnvironments,
    AuthFilesystemWriteScope,
  );
  const canWrite =
    instructionTargets.length > 0 &&
    instructionTargets.every(
      (target) =>
        settingsWritableIds.has(target.environmentId) &&
        (!isProjectScope || filesystemWritableIds.has(target.environmentId)),
    );

  const saveCommand = useAtomCommand(serverEnvironment.saveAgentInstructions, {
    reportFailure: false,
  });
  const [savingField, setSavingField] = useState<"agents" | "soul" | null>(null);

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- Keeps open instruction editors in step with external disk edits when the window regains focus.
  useEffect(() => {
    const targets = JSON.parse(targetsKey) as ReadonlyArray<InstructionTarget>;
    const refreshTargets = () => {
      for (const target of targets) {
        appAtomRegistry.refresh(
          serverEnvironment.agentInstructions({
            environmentId: target.environmentId,
            input:
              target.workspaceRoot === undefined ? {} : { workspaceRoot: target.workspaceRoot },
          }),
        );
      }
    };
    window.addEventListener("focus", refreshTargets);
    return () => window.removeEventListener("focus", refreshTargets);
  }, [targetsKey]);

  const loadedItems = entries.flatMap((entry) => {
    const value = AsyncResult.getOrElse(entry.result, () => null);
    return value === null ? [] : [value];
  });
  const failedEntry = entries.find((entry) => AsyncResult.isFailure(entry.result));
  const hasLoadError = failedEntry !== undefined;
  const loadErrorReason =
    failedEntry && AsyncResult.isFailure(failedEntry.result)
      ? Cause.squash(failedEntry.result.cause)
      : null;
  const loadErrorMessage =
    loadErrorReason instanceof Error
      ? (errorDisplayMessage(loadErrorReason, resolveMessage) ?? loadErrorReason.message)
      : loadErrorReason === null
        ? null
        : String(loadErrorReason);
  const isLoading =
    instructionTargets.length > 0 &&
    loadedItems.length === 0 &&
    entries.some((entry) => entry.result.waiting);

  const agentsSummary = summarizeValues(loadedItems, (item) => item.agents);
  const soulSummary = summarizeValues(loadedItems, (item) => item.soul);
  const agentsPaths = [...new Set(loadedItems.map((item) => item.agentsPath))];
  const soulPaths = [...new Set(loadedItems.map((item) => item.soulPath))];

  const persistField = async (field: "agents" | "soul", nextValue: string) => {
    if (!canWrite || hasLoadError || instructionTargets.length === 0) return;
    setSavingField(field);
    try {
      const results = await Promise.all(
        instructionTargets.map((target) =>
          saveCommand({
            environmentId: target.environmentId,
            input: {
              ...(target.workspaceRoot === undefined
                ? {}
                : { workspaceRoot: target.workspaceRoot }),
              ...(field === "agents" ? { agents: nextValue } : { soul: nextValue }),
            },
          }),
        ),
      );
      const failed = results.filter((result) => result._tag === "Failure");
      if (failed.length > 0) {
        toastManager.add({
          type: "error",
          title: gt("Could not save {file}", {
            file: field === "agents" ? "AGENTS.md" : "SOUL.md",
          }),
          description: gt("One or more target environments rejected the update."),
        });
      }
    } finally {
      setSavingField((current) => (current === field ? null : current));
    }
  };

  const hasTargets = instructionTargets.length > 0;
  const fileLabel = gt("File:");
  const mixedPlaceholder = gt("Mixed across selected targets. Enter text to apply to all.");

  return (
    <SettingsSection id="agent-instructions" title={gt("Unified instructions & persona")}>
      <AgentInstructionFileRow
        field="agents"
        searchId="agent-instructions-agents"
        targetsKey={targetsKey}
        value={agentsSummary.value}
        mixed={agentsSummary.mixed}
        paths={agentsPaths}
        rows={6}
        canWrite={canWrite && !hasLoadError}
        isLoading={isLoading}
        isSaving={savingField === "agents"}
        hasTargets={hasTargets}
        description={
          isProjectScope
            ? gt(
                "Appended after global AGENTS.md for this project. Overrides conflicting global rules.",
              )
            : gt("Global workflow rules and coding conventions applied across all providers.")
        }
        ariaLabel={gt("Unified AGENTS.md instructions")}
        resetAriaLabel={gt("Clear AGENTS.md")}
        placeholder={
          !hasTargets
            ? gt("Connect an environment to edit AGENTS.md.")
            : agentsSummary.mixed
              ? mixedPlaceholder
              : isProjectScope
                ? gt("Project-specific rules, architecture notes, and overrides...")
                : gt("Global rules, preferred coding style, and workflow conventions...")
        }
        fileLabel={fileLabel}
        onSave={persistField}
      />

      <AgentInstructionFileRow
        field="soul"
        searchId="agent-instructions-soul"
        targetsKey={targetsKey}
        value={soulSummary.value}
        mixed={soulSummary.mixed}
        paths={soulPaths}
        rows={5}
        canWrite={canWrite && !hasLoadError}
        isLoading={isLoading}
        isSaving={savingField === "soul"}
        hasTargets={hasTargets}
        description={
          isProjectScope
            ? gt(
                "Appended after global SOUL.md for this project. Overrides conflicting global persona rules.",
              )
            : gt("Global persona, tone, and communication style applied across all providers.")
        }
        ariaLabel={gt("Unified SOUL.md persona")}
        resetAriaLabel={gt("Clear SOUL.md")}
        placeholder={
          !hasTargets
            ? gt("Connect an environment to edit SOUL.md.")
            : soulSummary.mixed
              ? mixedPlaceholder
              : isProjectScope
                ? gt("Project-specific persona, tone, or role overrides...")
                : gt("Global persona, tone, how to address you, and response style...")
        }
        fileLabel={fileLabel}
        onSave={persistField}
      />
      {loadErrorMessage ? (
        <p className="px-3 pb-3 text-xs text-destructive sm:px-4">{loadErrorMessage}</p>
      ) : null}
    </SettingsSection>
  );
}
