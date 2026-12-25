import type {
  BotRecord,
  BotStatusPhrases,
  BotUpsertInput,
  ProviderOptionSelection,
} from "@t3tools/contracts";
import { msg } from "gt-react";
import type { CSSProperties } from "react";

export interface BotAccentOption {
  readonly id: string;
  readonly label: string;
  readonly color: string;
}

export const BOT_ACCENT_PALETTE: readonly BotAccentOption[] = [
  { id: "teal", label: msg("碧青"), color: "#0f766e" },
  { id: "cobalt", label: msg("钴蓝"), color: "#2563eb" },
  { id: "indigo", label: msg("靛青"), color: "#4f46e5" },
  { id: "plum", label: msg("紫罗兰"), color: "#7c3aed" },
  { id: "rose", label: msg("绯红"), color: "#e11d48" },
  { id: "amber", label: msg("琥珀"), color: "#d97706" },
  { id: "cyan", label: msg("湖蓝"), color: "#0891b2" },
  { id: "forest", label: msg("森绿"), color: "#15803d" },
  { id: "coral", label: msg("珊瑚橙"), color: "#ea580c" },
  { id: "slate", label: msg("岩灰"), color: "#475569" },
] as const;

const DEFAULT_BOT_ACCENT_COLOR = "#0f766e";

export function resolveBotAccentColor(avatarColor: string | undefined): string {
  const trimmed = avatarColor?.trim();
  if (!trimmed) return DEFAULT_BOT_ACCENT_COLOR;
  return trimmed;
}

export function botUserBubbleStyle(avatarColor: string | undefined): CSSProperties {
  const accent = resolveBotAccentColor(avatarColor);
  return {
    backgroundColor: `color-mix(in srgb, ${accent} 13%, var(--card))`,
    borderColor: `color-mix(in srgb, ${accent} 26%, var(--border))`,
  };
}

/**
 * Builds a complete `BotUpsertInput` from an existing `BotRecord` + partial patch so
 * inline auto-save or top-bar model changes never drop `fallbackModel`, `reflectionModel`,
 * `roleTitle`, `avatar`, or `avatarColor`.
 */
export function buildBotUpsertInput(
  bot: BotRecord,
  patch: Partial<{
    readonly name: string;
    readonly roleTitle: string | null;
    readonly avatarColor: string;
    readonly avatar: string;
    readonly soul: string;
    readonly statusPhrases: BotStatusPhrases | null;
    readonly primaryModel: string;
    readonly primaryModelOptions: ReadonlyArray<ProviderOptionSelection> | null;
    readonly fallbackModel: string | null;
    readonly reflectionModel: string | null;
    readonly autoEvolutionEnabled: boolean;
  }>,
): BotUpsertInput {
  const nextRoleTitle = patch.roleTitle === undefined ? bot.roleTitle : patch.roleTitle;
  const nextPrimaryModel = patch.primaryModel ?? bot.primaryModel;
  const nextPrimaryModelOptions =
    patch.primaryModelOptions !== undefined
      ? patch.primaryModelOptions
      : nextPrimaryModel !== bot.primaryModel
        ? null
        : bot.primaryModelOptions;
  const nextFallbackModel =
    patch.fallbackModel === undefined ? bot.fallbackModel : patch.fallbackModel;
  const nextReflectionModel =
    patch.reflectionModel === undefined ? bot.reflectionModel : patch.reflectionModel;
  const nextAvatar = patch.avatar === undefined ? bot.avatar : patch.avatar;
  const nextStatusPhrases =
    patch.statusPhrases === undefined ? bot.statusPhrases : patch.statusPhrases;

  return {
    id: bot.id,
    name: patch.name ?? bot.name,
    ...(nextRoleTitle !== undefined ? { roleTitle: nextRoleTitle } : {}),
    avatarColor: patch.avatarColor ?? bot.avatarColor,
    ...(nextAvatar !== undefined ? { avatar: nextAvatar } : {}),
    soul: patch.soul ?? bot.soul,
    ...(nextStatusPhrases !== undefined ? { statusPhrases: nextStatusPhrases } : {}),
    primaryModel: nextPrimaryModel,
    ...(nextPrimaryModelOptions !== undefined
      ? { primaryModelOptions: nextPrimaryModelOptions }
      : {}),
    ...(nextFallbackModel ? { fallbackModel: nextFallbackModel } : {}),
    ...(nextReflectionModel !== undefined ? { reflectionModel: nextReflectionModel } : {}),
    autoEvolutionEnabled: patch.autoEvolutionEnabled ?? bot.autoEvolutionEnabled ?? true,
  };
}
