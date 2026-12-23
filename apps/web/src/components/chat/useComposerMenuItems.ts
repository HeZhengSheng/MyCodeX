import { useGT } from "gt-react";
import type { EnvironmentId, ProviderDriverKind, ServerProvider } from "@t3tools/contracts";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";

import type { ComposerTrigger } from "../../composer-logic";
import type { DraftId } from "../../composerDraftStore";
import { getProviderSlashCommandsForSlashMenu } from "@t3tools/client-runtime/providerSkills";
import { searchProviderSkills } from "../../providerSkillSearch";
import type { ComposerCommandItem } from "./ComposerCommandMenu";
import { useBotDirectory } from "../bots/botMentions";
import { matchChatMentions } from "./matchChatMentions";
import {
  searchSlashCommandItems,
  slashCommandItemsForPromptPosition,
} from "./composerSlashCommandSearch";

export function useComposerMenuItems({
  composerTrigger,
  mcpServers = [],
  toolsAvailable = false,
  environmentId,
  sideChatAvailable,
  sideChatDisabledReason,
  freshSessionAvailable,
  compactSlashCommandAvailable,
  selectedProvider,
  selectedProviderSkills,
  selectedProviderSlashCommands,
  workspaceSkillsScanning,
  questionAttachmentTarget,
}: {
  readonly composerTrigger: ComposerTrigger | null;
  readonly mcpServers?: readonly { name: string; enabled: boolean }[];
  readonly toolsAvailable?: boolean;
  readonly environmentId: EnvironmentId;
  readonly sideChatAvailable: boolean;
  readonly sideChatDisabledReason: string | null;
  readonly freshSessionAvailable: boolean;
  readonly compactSlashCommandAvailable: boolean;
  readonly selectedProvider: ProviderDriverKind;
  readonly selectedProviderSkills: ServerProvider["skills"];
  readonly selectedProviderSlashCommands: ServerProvider["slashCommands"];
  readonly workspaceSkillsScanning: boolean;
  readonly questionAttachmentTarget: DraftId | null;
}) {
  const gt = useGT();
  const composerTriggerKind = composerTrigger?.kind ?? null;
  const { bots } = useBotDirectory(environmentId);
  const items = ((): ComposerCommandItem[] => {
    if (!composerTrigger) return [];
    if (composerTrigger.kind === "path") {
      if (questionAttachmentTarget !== null) return [];
      const matches = matchChatMentions(bots, mcpServers, composerTrigger.query);
      return [
        ...matches.bots.map((bot) => ({
          id: `bot:${bot.id}`,
          type: "bot" as const,
          mentionToken: bot.mentionToken,
          name: bot.name,
          avatar: bot.avatar,
          avatarColor: bot.avatarColor,
          label: `@${bot.name}`,
          description: bot.paused ? gt("已暂停") : gt("Bot"),
        })),
        ...matches.servers.map(({ name, enabled }) => ({
          id: `mcp:${name}`,
          type: "mcp" as const,
          name,
          label: `@mcp:${name}`,
          description: enabled
            ? gt("MCP server enabled")
            : gt("Enable this MCP server when sending"),
        })),
      ];
    }
    if (composerTrigger.kind === "slash-command") {
      const builtInSlashCommandItems = [
        ...(toolsAvailable ? (["mcp", "tools"] as const) : []).map((command) => ({
          id: `slash:${command}`,
          type: "slash-command" as const,
          command,
          label: `/${command}`,
          description: gt("Manage MCP servers and skills for this conversation"),
        })),
        {
          id: "slash:model",
          type: "slash-command",
          command: "model",
          label: "/model",
          description: gt("Switch response model for this thread"),
        },
        ...(sideChatAvailable
          ? ([
              {
                id: "slash:side",
                type: "slash-command",
                command: "side",
                label: "/side",
                description: sideChatDisabledReason ?? gt("Ask a side question in a new side chat"),
              },
              {
                id: "slash:btw",
                type: "slash-command",
                command: "btw",
                label: "/btw",
                description: sideChatDisabledReason ?? gt("Same as /side"),
              },
            ] as const)
          : []),
        ...(freshSessionAvailable
          ? ([
              {
                id: "slash:clear",
                type: "slash-command",
                command: "clear",
                label: "/clear",
                description: gt("Start a fresh session; earlier messages stay visible"),
              },
            ] as const)
          : []),
      ] satisfies ReadonlyArray<Extract<ComposerCommandItem, { type: "slash-command" }>>;
      const providerSlashCommandItems = getProviderSlashCommandsForSlashMenu(
        selectedProviderSlashCommands,
        selectedProviderSkills,
      ).map((command) => ({
        id: `provider-slash-command:${selectedProvider}:${command.name}`,
        type: "provider-slash-command" as const,
        provider: selectedProvider,
        command,
        label: `/${command.name}`,
        description: command.description ?? command.input?.hint ?? gt("Run provider command"),
      }));
      const query = composerTrigger.query.trim().toLowerCase();
      // T3's `/clear` replaces the provider's, which would clear a session T3 still treats as live.
      const visibleProviderSlashCommandItems = providerSlashCommandItems.filter(
        (item) =>
          (item.command.name !== "compact" || compactSlashCommandAvailable) &&
          (item.command.name !== "clear" || !freshSessionAvailable) &&
          (!toolsAvailable || (item.command.name !== "mcp" && item.command.name !== "tools")),
      );
      const slashCommandItems = slashCommandItemsForPromptPosition(
        [...builtInSlashCommandItems, ...visibleProviderSlashCommandItems],
        composerTrigger.rangeStart === 0,
      );
      return searchSlashCommandItems(slashCommandItems, query);
    }
    if (composerTrigger.kind === "skill") {
      return searchProviderSkills(selectedProviderSkills, composerTrigger.query).map((skill) => ({
        id: `skill:${selectedProvider}:${skill.name}`,
        type: "skill" as const,
        provider: selectedProvider,
        skill,
        label: formatProviderSkillDisplayName(skill),
        description:
          skill.shortDescription ??
          skill.description ??
          (skill.scope ? gt("{scope} skill", { scope: skill.scope }) : gt("Run provider skill")),
      }));
    }
    return [];
  })();
  const isLoading =
    (composerTriggerKind === "skill" || composerTriggerKind === "slash-command") &&
    workspaceSkillsScanning;
  const emptyState = (() => {
    if (composerTriggerKind === "skill") {
      return gt("No skills found. Try / to browse provider commands.");
    }
    return composerTriggerKind === "path" ? gt("No matches found.") : gt("No matching command.");
  })();

  return { items, isLoading, emptyState };
}
