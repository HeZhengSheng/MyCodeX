import { BotUpsertInput, MAX_BOT_AVATAR_LENGTH } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { isCustomBotAvatar } from "../bots/BotAvatar";
import { MAX_BOT_AVATAR_FILE_BYTES, validateBotAvatarFile } from "./BotAvatarCropDialog";

describe("validateBotAvatarFile", () => {
  it("accepts png, jpeg, webp, and gif files within the 5 MB limit", () => {
    expect(validateBotAvatarFile(new File(["a"], "a.png", { type: "image/png" }))).toBeNull();
    expect(validateBotAvatarFile(new File(["a"], "a.jpg", { type: "image/jpeg" }))).toBeNull();
    expect(validateBotAvatarFile(new File(["a"], "a.webp", { type: "image/webp" }))).toBeNull();
    expect(validateBotAvatarFile(new File(["a"], "a.gif", { type: "image/gif" }))).toBeNull();
  });

  it("rejects unsupported MIME types and extensions", () => {
    expect(validateBotAvatarFile(new File(["a"], "a.svg", { type: "image/svg+xml" }))).toBe(
      "invalid-type",
    );
    expect(validateBotAvatarFile(new File(["a"], "a.txt", { type: "text/plain" }))).toBe(
      "invalid-type",
    );
    expect(validateBotAvatarFile(new File(["a"], "a.bmp", { type: "" }))).toBe("invalid-type");
  });

  it("rejects files larger than 5 MB", () => {
    const oversized = new File([new Uint8Array(MAX_BOT_AVATAR_FILE_BYTES + 1)], "big.png", {
      type: "image/png",
    });
    expect(validateBotAvatarFile(oversized)).toBe("file-too-large");
  });
});

describe("isCustomBotAvatar", () => {
  it("matches base64 raster data URLs and rejects presets or svg data URLs", () => {
    expect(isCustomBotAvatar("data:image/webp;base64,UklGRg==")).toBe(true);
    expect(isCustomBotAvatar("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(isCustomBotAvatar("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(isCustomBotAvatar("mascot:E1")).toBe(false);
    expect(isCustomBotAvatar("initials")).toBe(false);
    expect(isCustomBotAvatar(undefined)).toBe(false);
  });
});

describe("BotUpsertInput avatar length limit", () => {
  const decodeUpsert = Schema.decodeUnknownSync(BotUpsertInput);

  it("accepts avatars up to MAX_BOT_AVATAR_LENGTH and rejects oversized payloads", () => {
    const base = {
      name: "Bob",
      soul: "Helps the team",
      primaryModel: "gpt-5.4",
      imChannels: [] as const,
    };
    const validAvatar = `data:image/webp;base64,${"A".repeat(100)}`;
    expect(decodeUpsert({ ...base, avatar: validAvatar }).avatar).toBe(validAvatar);

    const tooLong = `data:image/webp;base64,${"A".repeat(MAX_BOT_AVATAR_LENGTH)}`;
    expect(() => decodeUpsert({ ...base, avatar: tooLong })).toThrow();
  });
});
