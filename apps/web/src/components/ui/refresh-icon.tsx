import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";

import { cn } from "~/lib/utils";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";

// No default size: inside a Button the parent's svg rule sizes the glyph.
const refreshIconVariants = cva("lucide", {
  variants: {
    size: {
      xs: "size-3",
      sm: "size-3.5",
      md: "size-4",
      lg: "size-5",
    },
  },
});

export function RefreshIcon({
  refreshing = false,
  className,
  size,
  strokeWidth = 2,
  ...props
}: Omit<React.SVGProps<SVGSVGElement>, "ref"> &
  VariantProps<typeof refreshIconVariants> & { refreshing?: boolean }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      ref={refreshing ? observeVisibleAnimation : undefined}
      className={cn(
        refreshIconVariants({ size }),
        refreshing && "motion-safe:visible-animate-spin",
        className,
      )}
      {...props}
    >
      <g>
        <path d="M3.5 12A8.5 8.5 0 0 1 19.5 8" />
        <path d="M19.8 4.5L19.5 8L16 7.7" />
        <path d="M20.5 12A8.5 8.5 0 0 1 4.5 16" />
        <path d="M4.2 19.5L4.5 16L8 16.3" />
      </g>
    </svg>
  );
}
