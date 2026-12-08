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

export function BotAvatar({
  name,
  avatar,
  avatarColor,
}: Pick<BotRecord, "name" | "avatar"> & { avatarColor?: string | undefined }) {
  const mascot = avatar?.startsWith("mascot:") ? avatar.slice(7) : null;
  const url = mascot ? mascotAssets[`./bot-mascots/${mascot}.svg`] : undefined;
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase();
  return (
    <span
      aria-hidden
      className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-sidebar-row-selected text-xs font-semibold text-sidebar-foreground"
      style={
        typeof url !== "string" && avatarColor
          ? { backgroundColor: avatarColor, color: "white" }
          : undefined
      }
    >
      {typeof url === "string" ? (
        <img src={url} alt="" width={32} height={32} draggable={false} />
      ) : initial ? (
        initial
      ) : (
        <BotIcon className="size-4" />
      )}
    </span>
  );
}
