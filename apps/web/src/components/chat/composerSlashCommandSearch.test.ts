import { ProviderDriverKind } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ComposerCommandItem } from "./ComposerCommandMenu";
import {
  searchSlashCommandItems,
  slashCommandItemsForPromptPosition,
} from "./composerSlashCommandSearch";

type SlashSearchItem = Extract<
  ComposerCommandItem,
  { type: "slash-command" | "provider-slash-command" }
>;

const BUILTIN_MODEL: SlashSearchItem = {
  id: "slash:model",
  type: "slash-command",
  command: "model",
  label: "/model",
  description: "Switch response model for this thread",
};

const BUILTIN_CLEAR: SlashSearchItem = {
  id: "slash:clear",
  type: "slash-command",
  command: "clear",
  label: "/clear",
  description: "Start a fresh session; earlier messages stay visible",
};

const AGY_GOAL: SlashSearchItem = {
  id: "provider-slash-command:antigravity:goal",
  type: "provider-slash-command",
  provider: ProviderDriverKind.make("antigravity"),
  command: { name: "goal", description: "Run until goal is met" },
  label: "/goal",
  description: "Run until goal is met",
};

const AGY_GRILL_ME: SlashSearchItem = {
  id: "provider-slash-command:antigravity:grill-me",
  type: "provider-slash-command",
  provider: ProviderDriverKind.make("antigravity"),
  command: { name: "grill-me", description: "Interview to align on a plan" },
  label: "/grill-me",
  description: "Interview to align on a plan",
};

describe("slashCommandItemsForPromptPosition", () => {
  it("returns commands at prompt start and hides all commands inline", () => {
    const items = [BUILTIN_MODEL, BUILTIN_CLEAR, AGY_GOAL];
    expect(slashCommandItemsForPromptPosition(items, true).map((item) => item.id)).toEqual([
      "slash:model",
      "slash:clear",
      "provider-slash-command:antigravity:goal",
    ]);
    expect(slashCommandItemsForPromptPosition(items, false)).toEqual([]);
  });
});

describe("searchSlashCommandItems", () => {
  it("ranks exact and prefix command matches ahead of description matches", () => {
    const items = [BUILTIN_MODEL, BUILTIN_CLEAR, AGY_GOAL, AGY_GRILL_ME];
    expect(searchSlashCommandItems(items, "").map((item) => item.id)).toEqual([
      "slash:model",
      "slash:clear",
      "provider-slash-command:antigravity:goal",
      "provider-slash-command:antigravity:grill-me",
    ]);
    expect(searchSlashCommandItems(items, "/goal").map((item) => item.id)).toEqual([
      "provider-slash-command:antigravity:goal",
    ]);
    expect(searchSlashCommandItems(items, "interview").map((item) => item.id)).toEqual([
      "provider-slash-command:antigravity:grill-me",
    ]);
  });
});
