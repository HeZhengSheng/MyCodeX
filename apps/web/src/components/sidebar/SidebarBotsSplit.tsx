import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { SidebarBotsSection } from "../bots/SidebarBotsSection";

const DEFAULT_LIMIT = 40;
const MIN_LIMIT = 12;
const MAX_LIMIT = 80;
const clampLimit = (limit: number) => Math.max(MIN_LIMIT, Math.min(MAX_LIMIT, Math.round(limit)));

export function SidebarBotsSplit() {
  const gt = useGT();
  const [expanded, setExpanded] = useLocalStorage("sidebar-bots-expanded", true, Schema.Boolean);
  const [limit, setLimit] = useLocalStorage(
    "sidebar-bots-height-percent",
    DEFAULT_LIMIT,
    Schema.Number,
  );
  const [dragLimit, setDragLimit] = useState<number | null>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; y: number; height: number; available: number } | null>(
    null,
  );
  const displayedLimit = clampLimit(dragLimit ?? limit);

  return (
    <>
      <div
        id="sidebar-bots-pane"
        ref={paneRef}
        className="flex min-h-0 flex-col"
        style={expanded ? { maxHeight: `max(4.5rem, ${displayedLimit}cqh)` } : undefined}
      >
        <SidebarBotsSection expanded={expanded} onExpandedChange={setExpanded} />
      </div>
      {expanded ? (
        <div
          role="separator"
          tabIndex={0}
          aria-label={gt("Resize Bots section")}
          aria-controls="sidebar-bots-pane"
          aria-orientation="horizontal"
          aria-valuemin={MIN_LIMIT}
          aria-valuemax={MAX_LIMIT}
          aria-valuenow={displayedLimit}
          className="group/resize flex h-2 touch-none cursor-row-resize items-center px-2.5 outline-none"
          onPointerDown={(event) => {
            if (event.button !== 0 || drag.current) return;
            const pane = paneRef.current;
            const container = pane?.closest("[data-sidebar-panes]");
            if (!pane || !container?.clientHeight) return;
            drag.current = {
              pointerId: event.pointerId,
              y: event.clientY,
              height: pane.offsetHeight,
              available: container.clientHeight,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (start?.pointerId !== event.pointerId) return;
            setDragLimit(
              clampLimit((100 * (start.height + event.clientY - start.y)) / start.available),
            );
          }}
          onPointerUp={(event) => {
            const start = drag.current;
            if (start?.pointerId !== event.pointerId) return;
            if (Math.abs(event.clientY - start.y) > 2) {
              setLimit(
                clampLimit((100 * (start.height + event.clientY - start.y)) / start.available),
              );
            }
            drag.current = null;
            setDragLimit(null);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
            setDragLimit(null);
          }}
          onDoubleClick={() => setLimit(DEFAULT_LIMIT)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setLimit(clampLimit(displayedLimit + (event.key === "ArrowDown" ? 5 : -5)));
            } else if (event.key === "Home") {
              event.preventDefault();
              setLimit(DEFAULT_LIMIT);
            }
          }}
        >
          <div className="h-px w-full bg-sidebar-border group-hover/resize:bg-primary/60 group-focus-visible/resize:bg-primary" />
        </div>
      ) : (
        <div className="mx-2.5 border-t border-sidebar-border" />
      )}
    </>
  );
}
