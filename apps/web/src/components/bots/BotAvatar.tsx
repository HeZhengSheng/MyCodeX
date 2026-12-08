import type { BotRecord } from "@t3tools/contracts";
import { BotIcon } from "lucide-react";

const mascotAssets = import.meta.glob("./bot-mascots/*.svg", {
  eager: true,
  import: "default",
  query: "?url",
});

export const BOT_MASCOT_IDS = Object.keys(mascotAssets)
  .map((path) => path.slice("./bot-mascots/".length, -".svg".length))
  .sort();

const CUSTOM_AVATAR_DATA_URL_RE = /^data:image\/(?:webp|png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/i;

export function isCustomBotAvatar(avatar: string | undefined): avatar is string {
  return Boolean(avatar && CUSTOM_AVATAR_DATA_URL_RE.test(avatar));
}

export function BotAvatar({
  name,
  avatar,
  avatarColor,
}: Pick<BotRecord, "name" | "avatar"> & { avatarColor?: string | undefined }) {
  const mascot = avatar?.startsWith("mascot:") ? avatar.slice(7) : null;
  const mascotUrl = mascot ? mascotAssets[`./bot-mascots/${mascot}.svg`] : undefined;
  const imageUrl =
    typeof mascotUrl === "string" ? mascotUrl : isCustomBotAvatar(avatar) ? avatar : undefined;
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase();
  return (
    <span
      aria-hidden
      className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-sidebar-row-selected text-xs font-semibold text-sidebar-foreground"
      style={
        typeof imageUrl !== "string" && avatarColor
          ? { backgroundColor: avatarColor, color: "white" }
          : undefined
      }
    >
      {typeof imageUrl === "string" ? (
        <img
          src={imageUrl}
          alt=""
          width={32}
          height={32}
          className="size-full object-cover"
          draggable={false}
        />
      ) : initial ? (
        initial
      ) : (
        <BotIcon className="size-4" />
      )}
    </span>
  );
}
