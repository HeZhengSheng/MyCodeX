import {
  DEFAULT_USER_MESSAGE_CUSTOM_COLOR,
  type UserMessageColorPreset,
} from "@t3tools/contracts/settings";
import { msg } from "gt-react";
import { m, type MessageResolver } from "./i18n/messages";

interface UserMessageColorOption {
  readonly value: UserMessageColorPreset;
  readonly label: string;
  /** Swatch hex for preset dots; null for "default" (neutral) and "custom" (user hex). */
  readonly swatchHex: string | null;
}

export const USER_MESSAGE_COLOR_OPTIONS: ReadonlyArray<UserMessageColorOption> = [
  {
    value: "default",
    label: msg("Default", { $context: "user message bubble color" }),
    swatchHex: null,
  },
  {
    value: "blue",
    label: msg("Blue", { $context: "user message bubble color" }),
    swatchHex: "#2563eb",
  },
  {
    value: "green",
    label: msg("Green", { $context: "user message bubble color" }),
    swatchHex: "#22c55e",
  },
  {
    value: "yellow",
    label: msg("Yellow", { $context: "user message bubble color" }),
    swatchHex: "#eab308",
  },
  {
    value: "pink",
    label: msg("Pink", { $context: "user message bubble color" }),
    swatchHex: "#ec4899",
  },
  {
    value: "orange",
    label: msg("Orange", { $context: "user message bubble color" }),
    swatchHex: "#f97316",
  },
  {
    value: "purple",
    label: msg("Purple", { $context: "user message bubble color" }),
    swatchHex: "#8b5cf6",
  },
  {
    value: "black",
    label: msg("Black", { $context: "user message bubble color" }),
    swatchHex: "#18181b",
  },
  {
    value: "custom",
    label: msg("Custom", { $context: "user message bubble color" }),
    swatchHex: null,
  },
];

const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
const LIGHT_TEXT_HEX = "#fafafa";
const DARK_TEXT_HEX = "#18181b";
const WHITE_TEXT_HEX = "#ffffff";
const BLACK_TEXT_HEX = "#000000";

function hexChannelLuminance(channel: number): number {
  const normalized = channel / 255;
  return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

function relativeLuminanceFromHex(hex: string): number {
  const numeric = Number.parseInt(hex.slice(1), 16);
  const red = hexChannelLuminance((numeric >> 16) & 255);
  const green = hexChannelLuminance((numeric >> 8) & 255);
  const blue = hexChannelLuminance(numeric & 255);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatioFromLuminance(first: number, second: number): number {
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

const LIGHT_TEXT_LUMINANCE = relativeLuminanceFromHex(LIGHT_TEXT_HEX);
const DARK_TEXT_LUMINANCE = relativeLuminanceFromHex(DARK_TEXT_HEX);
const WHITE_TEXT_LUMINANCE = 1;
const BLACK_TEXT_LUMINANCE = 0;

export function normalizeUserMessageCustomColor(value: string): string {
  const trimmed = value.trim().toLowerCase();
  return HEX_COLOR_PATTERN.test(trimmed) ? trimmed : DEFAULT_USER_MESSAGE_CUSTOM_COLOR;
}

interface CustomUserMessageStyle {
  readonly background: string;
  readonly foreground: string;
  readonly tone: "light" | "dark";
  readonly edge: "light" | "dark" | null;
}

/**
 * Computes a high-contrast foreground and polarity metadata for a custom bubble background hex.
 */
export function resolveCustomUserMessageStyle(value: string): CustomUserMessageStyle {
  const background = normalizeUserMessageCustomColor(value);
  const luminance = relativeLuminanceFromHex(background);
  const lightContrast = contrastRatioFromLuminance(luminance, LIGHT_TEXT_LUMINANCE);
  const darkContrast = contrastRatioFromLuminance(luminance, DARK_TEXT_LUMINANCE);

  let foreground: string;
  if (Math.max(lightContrast, darkContrast) >= 4.5) {
    foreground = lightContrast >= darkContrast ? LIGHT_TEXT_HEX : DARK_TEXT_HEX;
  } else {
    const whiteContrast = contrastRatioFromLuminance(luminance, WHITE_TEXT_LUMINANCE);
    const blackContrast = contrastRatioFromLuminance(luminance, BLACK_TEXT_LUMINANCE);
    foreground = whiteContrast >= blackContrast ? WHITE_TEXT_HEX : BLACK_TEXT_HEX;
  }

  const tone = foreground === LIGHT_TEXT_HEX || foreground === WHITE_TEXT_HEX ? "dark" : "light";
  const edge = luminance < 0.03 ? "dark" : luminance > 0.88 ? "light" : null;

  return { background, foreground, tone, edge };
}

export function getUserMessageColorLabel(
  preset: UserMessageColorPreset,
  resolve: MessageResolver = m,
): string {
  const option = USER_MESSAGE_COLOR_OPTIONS.find((item) => item.value === preset);
  return option ? resolve(option.label) : resolve(USER_MESSAGE_COLOR_OPTIONS[0]!.label);
}

/** Applies or clears the user message bubble color override on the document root. */
export function applyUserMessageColor(
  root: HTMLElement,
  preset: UserMessageColorPreset,
  customColor: string,
): void {
  if (preset === "default") {
    delete root.dataset.userMessageColor;
    delete root.dataset.userMessageTone;
    delete root.dataset.userMessageEdge;
    root.style.removeProperty("--user-message-surface");
    root.style.removeProperty("--user-message-foreground");
    return;
  }

  if (preset === "custom") {
    const resolved = resolveCustomUserMessageStyle(customColor);
    root.dataset.userMessageColor = "custom";
    root.dataset.userMessageTone = resolved.tone;
    if (resolved.edge) {
      root.dataset.userMessageEdge = resolved.edge;
    } else {
      delete root.dataset.userMessageEdge;
    }
    root.style.setProperty("--user-message-surface", resolved.background);
    root.style.setProperty("--user-message-foreground", resolved.foreground);
    return;
  }

  root.dataset.userMessageColor = preset;
  delete root.dataset.userMessageTone;
  delete root.dataset.userMessageEdge;
  root.style.removeProperty("--user-message-surface");
  root.style.removeProperty("--user-message-foreground");
}
