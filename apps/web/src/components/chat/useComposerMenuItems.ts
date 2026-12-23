import { useGT } from "gt-react";
import type { EnvironmentId, ProviderDriverKind, ServerProvider } from "@t3tools/contracts";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";

import type { ComposerTrigger } from "../../composer-logic";
import type { DraftId } from "../../composerDraftStore";
import { searchProviderSkills } from "../../providerSkillSearch";
import type { ComposerCommandItem } from "./ComposerCommandMenu";
import { useBotDirectory } from "../bots/botMentions";
import { matchChatMentions } from "./matchChatMentions";

export function useComposerMenuItems({
  composerTrigger,
  mcpServers = [],
  environmentId,
  selectedProvider,
  selectedProviderSkills,
  workspaceSkillsScanning,
  questionAttachmentTarget,
}: {
  readonly composerTrigger: ComposerTrigger | null;
  readonly mcpServers?: readonly { name: string; enabled: boolean }[];
  readonly environmentId: EnvironmentId;
  readonly selectedProvider: ProviderDriverKind;
  readonly selectedProviderSkills: ServerProvider["skills"];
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
  const isLoading = composerTriggerKind === "skill" && workspaceSkillsScanning;
  const emptyState =
    composerTriggerKind === "skill" ? gt("No skills found.") : gt("No matches found.");

  return { items, isLoading, emptyState };
}
