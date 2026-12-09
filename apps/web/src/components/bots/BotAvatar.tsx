import type { BotRecord } from "@t3tools/contracts";
import { BotIcon } from "lucide-react";
import { cn } from "~/lib/utils";

export type BotAvatarIdentity = Pick<BotRecord, "name" | "avatar"> & {
  avatarColor?: string | undefined;
};

const avatarSizes = {
  default: "size-8 rounded-lg text-xs",
  compact: "size-5 rounded-md text-2xs",
  inline: "size-[1em] rounded-[3px]",
} as const;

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
  name = "",
  avatar,
  avatarColor,
  size = "default",
}: Partial<BotAvatarIdentity> & { size?: keyof typeof avatarSizes }) {
  const mascot = avatar?.startsWith("mascot:") ? avatar.slice(7) : null;
  const mascotUrl = mascot ? mascotAssets[`./bot-mascots/${mascot}.svg`] : undefined;
  const imageUrl =
    typeof mascotUrl === "string" ? mascotUrl : isCustomBotAvatar(avatar) ? avatar : undefined;
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase();
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden bg-sidebar-row-selected leading-none font-semibold text-sidebar-foreground select-none",
        avatarSizes[size],
      )}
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
        <BotIcon className={size === "default" ? "size-4" : "size-3.5"} />
      )}
    </span>
  );
}
