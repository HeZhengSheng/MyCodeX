import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

export function SidebarSectionHeader({
  title,
  expanded,
  onToggle,
  children,
}: {
  title: string;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-0.5">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-1 text-left text-xs font-semibold text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:outline-ring"
      >
        <ChevronDownIcon aria-hidden className={cn("size-3 shrink-0", !expanded && "-rotate-90")} />
        <span className="truncate">{title}</span>
      </button>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  );
}
