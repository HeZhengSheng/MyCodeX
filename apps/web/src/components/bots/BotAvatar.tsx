import type { BotRecord } from "@t3tools/contracts";
import { BotIcon, PauseIcon, UserIcon } from "lucide-react";
import { type CSSProperties, useState } from "react";
import { cn } from "~/lib/utils";
import { useUserProfile } from "../../state/userProfile";
import { resolveBotAccentColor } from "./botTheme";

export type BotAvatarIdentity = Pick<BotRecord, "name" | "avatar"> & {
  avatarColor?: string | undefined;
};

const avatarSizes = {
  inline: "size-[1em] rounded-[3px] text-3xs",
  xs: "size-5 rounded-md text-3xs",
  compact: "size-6 rounded-lg text-2xs",
  sm: "size-6.5 rounded-lg text-2xs",
  chat: "size-8 rounded-full text-xs",
  default: "size-9.5 rounded-xl text-sm",
  md: "size-9.5 rounded-xl text-sm",
  lg: "size-14 rounded-2xl text-xl",
  xl: "size-17 rounded-3xl text-2xl",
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
  unreadCount = 0,
  accentRing = false,
  className,
}: Partial<BotAvatarIdentity> & {
  size?: keyof typeof avatarSizes;
  status?: "running" | "needs_confirmation" | "paused" | null;
  unreadCount?: number;
  accentRing?: boolean;
  className?: string;
}) {
  const mascot = avatar?.startsWith("mascot:") ? avatar.slice(7) : null;
  const mascotUrl = mascot ? mascotAssets[`./bot-mascots/${mascot}.svg`] : undefined;
  const imageUrl =
    typeof mascotUrl === "string" ? mascotUrl : isCustomBotAvatar(avatar) ? avatar : undefined;
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase();
  const accent = resolveBotAccentColor(avatarColor);

  const avatarStyle: CSSProperties & { "--bot-avatar-color": string } = {
    "--bot-avatar-color": accent,
    ...(typeof imageUrl !== "string"
      ? { backgroundColor: accent, color: "#ffffff" }
      : {
          backgroundColor: `color-mix(in srgb, ${accent} 26%, var(--card))`,
          border: `1px solid color-mix(in srgb, ${accent} 35%, transparent)`,
        }),
    ...(status === "running"
      ? { boxShadow: `0 0 0 2px var(--sidebar), 0 0 0 3.5px ${accent}` }
      : accentRing
        ? {
            boxShadow: `0 0 0 2px var(--background), 0 0 0 3.5px color-mix(in srgb, ${accent} 70%, transparent)`,
          }
        : undefined),
  };

  const avatarNode = (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden leading-none font-bold select-none",
        avatarSizes[size],
        status === "paused" && "grayscale-65 brightness-90",
        className,
      )}
      style={avatarStyle}
    >
      {typeof imageUrl === "string" ? (
        <img
          src={imageUrl}
          alt=""
          width={64}
          height={64}
          className="size-full object-cover"
          draggable={false}
        />
      ) : initial ? (
        initial
      ) : (
        <BotIcon className={size === "default" || size === "md" ? "size-4" : "size-3.5"} />
      )}
    </span>
  );

  const showBadge = Boolean(status) || unreadCount > 0;
  if (!showBadge) {
    return avatarNode;
  }

  return (
    <span className="relative inline-flex shrink-0">
      {avatarNode}
      {status === "needs_confirmation" ? (
        <span
          aria-hidden
          className="absolute -right-0.5 -bottom-0.5 grid size-4 place-items-center rounded-full bg-warning text-3xs leading-none font-bold text-warning-foreground ring-2 ring-sidebar"
        >
          !
        </span>
      ) : status === "running" ? (
        <span
          aria-hidden
          className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full bg-info ring-2 ring-sidebar"
        />
      ) : status === "paused" ? (
        <span
          aria-hidden
          className="absolute -right-0.5 -bottom-0.5 grid size-4 place-items-center rounded-full bg-muted text-muted-foreground ring-2 ring-sidebar"
        >
          <PauseIcon className="size-2.5" />
        </span>
      ) : unreadCount > 0 ? (
        <span
          aria-hidden
          style={{ backgroundColor: accent }}
          className="absolute -right-1 -bottom-1 grid h-4 min-w-4 place-items-center rounded-full px-1 text-3xs leading-none font-bold text-white tabular-nums ring-2 ring-sidebar"
        >
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>
      ) : null}
    </span>
  );
}

export function BotUserAvatar({
  size = "chat",
  className,
}: {
  size?: keyof typeof avatarSizes;
  className?: string;
}) {
  const profile = useUserProfile();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const imageUrl = profile?.imageUrl && failedUrl !== profile.imageUrl ? profile.imageUrl : null;
  const initial = profile?.displayName
    ? Array.from(profile.displayName.trim())[0]?.toLocaleUpperCase()
    : undefined;

  return (
    <span
      aria-hidden
      data-slot="bot-user-avatar"
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden bg-muted leading-none font-semibold text-muted-foreground ring-1 ring-border/70 select-none",
        avatarSizes[size],
        className,
      )}
    >
      {imageUrl ? (
        <img
          src={imageUrl}
          alt=""
          width={64}
          height={64}
          className="size-full object-cover"
          draggable={false}
          onError={() => setFailedUrl(imageUrl)}
        />
      ) : initial ? (
        initial
      ) : (
        <UserIcon className="size-4" />
      )}
    </span>
  );
}
