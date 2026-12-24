import type { BotRecord } from "@t3tools/contracts";
import { BotIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import { botAccentRingStyle, resolveBotAccentColor } from "./botTheme";

export type BotAvatarIdentity = Pick<BotRecord, "name" | "avatar"> & {
  avatarColor?: string | undefined;
};

const avatarSizes = {
  default: "size-8 rounded-xl text-xs",
  compact: "size-5 rounded-md text-2xs",
  inline: "size-[1em] rounded-[3px]",
  md: "size-9 rounded-xl text-sm",
  lg: "size-12 rounded-2xl text-base",
  xl: "size-14 rounded-2xl text-lg",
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
  status = null,
  accentRing = false,
  className,
}: Partial<BotAvatarIdentity> & {
  size?: keyof typeof avatarSizes;
  status?: "running" | "needs_confirmation" | "paused" | null;
  accentRing?: boolean;
  className?: string;
}) {
  const mascot = avatar?.startsWith("mascot:") ? avatar.slice(7) : null;
  const mascotUrl = mascot ? mascotAssets[`./bot-mascots/${mascot}.svg`] : undefined;
  const imageUrl =
    typeof mascotUrl === "string" ? mascotUrl : isCustomBotAvatar(avatar) ? avatar : undefined;
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase();
  const accent = resolveBotAccentColor(avatarColor);

  const avatarNode = (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden bg-sidebar-row-selected leading-none font-semibold text-sidebar-foreground select-none transition-transform duration-150",
        avatarSizes[size],
        status === "running" && "animate-pulse",
        className,
      )}
      style={{
        ...(typeof imageUrl !== "string"
          ? { backgroundColor: accent, color: "white" }
          : {
              backgroundColor: `color-mix(in srgb, ${accent} 16%, var(--muted))`,
            }),
        ...(accentRing ? botAccentRingStyle(accent) : undefined),
      }}
    >
      {typeof imageUrl === "string" ? (
        <img
          src={imageUrl}
          alt=""
          width={56}
          height={56}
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

  if (!status) {
    return avatarNode;
  }

  return (
    <span className="relative inline-flex shrink-0">
      {avatarNode}
      <span
        aria-hidden
        className={cn(
          "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-sidebar",
          status === "needs_confirmation" && "bg-warning",
          status === "running" && "bg-info",
          status === "paused" && "bg-muted-foreground/60",
        )}
      />
    </span>
  );
}
