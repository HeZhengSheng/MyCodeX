import { FolderClosedIcon, FolderOpenIcon } from "lucide-react";
import { cn } from "~/lib/utils";

export function ProjectFolderIcon({
  className,
  open = false,
}: {
  className?: string | undefined;
  open?: boolean;
}) {
  const Icon = open ? FolderOpenIcon : FolderClosedIcon;
  return <Icon aria-hidden className={cn("size-3.5 shrink-0 text-icon-muted", className)} />;
}
