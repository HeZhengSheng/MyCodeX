import type { ComponentProps, ReactNode } from "react";
import { ChevronRightIcon } from "lucide-react";
import { cn } from "../../lib/utils";

const tones = {
  muted: { label: "text-sidebar-muted-foreground" },
  emphasized: { label: "text-sidebar-foreground/80" },
  accent: { label: "text-primary" },
} as const;

export function CollapsibleSectionHeader({
  children,
  expanded,
  tone = "muted",
  variant = "default",
  accessory,
  ...buttonProps
}: Omit<ComponentProps<"button">, "className" | "style" | "aria-expanded"> & {
  expanded: boolean;
  tone?: keyof typeof tones;
  variant?: "default" | "panel";
  accessory?: ReactNode;
}) {
  return (
    <button
      {...buttonProps}
      type="button"
      aria-expanded={expanded}
      className={cn(
        "flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-md text-left text-xs font-normal hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        variant === "panel" ? "ps-2 pe-2.5" : "px-1.5",
        tones[tone].label,
      )}
    >
      <ChevronRightIcon
        aria-hidden
        className={cn("size-3 shrink-0 transition-transform", expanded && "rotate-90")}
      />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {accessory ? <span className="text-2xs font-normal tabular-nums">{accessory}</span> : null}
    </button>
  );
}

export function SectionHeaderStatus({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 text-3xs leading-none text-destructive-foreground">{children}</span>
  );
}
