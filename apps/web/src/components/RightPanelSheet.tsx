import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { type ReactNode, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "./ui/sheet";

export function RightPanelSheet(props: {
  animationDurationMs: number;
  children: ReactNode;
  open: boolean;
  onClose: () => void;
  resizable?: boolean;
  storageKey?: string;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
}) {
  const gt = useGT();
  const minWidth = props.minWidth ?? 340;
  const maxWidth = props.maxWidth ?? 640;
  const defaultWidth = props.defaultWidth ?? 420;
  const [storedWidth, setStoredWidth] = useLocalStorage(
    props.storageKey ?? "right-panel-sheet-width",
    defaultWidth,
    Schema.Number,
  );
  const clampedWidth = Math.min(maxWidth, Math.max(minWidth, storedWidth));
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; width: number } | null>(null);

  const handleResizePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!props.resizable) return;
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    dragStartRef.current = { x: event.clientX, width: clampedWidth };
    setDragging(true);
  };

  const handleResizePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const delta = start.x - event.clientX;
    const next = Math.min(maxWidth, Math.max(minWidth, Math.round(start.width + delta)));
    setStoredWidth(next);
  };

  const handleResizePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    dragStartRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <Sheet
      open={props.open}
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        // Base UI's dismiss handler fires on held Esc repeats after a nested popup closes.
        if (eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
          return eventDetails.cancel();
        }
        props.onClose();
      }}
    >
      <SheetPopup
        transitionDurationMs={props.animationDurationMs}
        side="right"
        showCloseButton={false}
        keepMounted
        style={
          props.resizable ? ({ width: `${clampedWidth}px` } as React.CSSProperties) : undefined
        }
        className={cn(
          props.resizable
            ? "min-w-80 max-w-[85vw] max-[760px]:!w-[min(88vw,24rem)] max-[760px]:min-w-0"
            : "w-[min(42vw,28rem)] min-w-80 max-w-[28rem] max-[760px]:w-[min(88vw,24rem)] max-[760px]:min-w-0",
          "wco:mt-(--workspace-topbar-height) wco:h-[calc(100%-var(--workspace-topbar-height))] wco:max-h-[calc(100%-var(--workspace-topbar-height))]",
        )}
      >
        <SheetHeader className="sr-only">
          <SheetTitle>
            <T>Workspace panel</T>
          </SheetTitle>
        </SheetHeader>
        {props.resizable ? (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={gt("调整右侧面板宽度")}
            aria-valuemin={minWidth}
            aria-valuemax={maxWidth}
            aria-valuenow={clampedWidth}
            tabIndex={0}
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerEnd}
            onPointerCancel={handleResizePointerEnd}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft") {
                event.preventDefault();
                setStoredWidth(Math.min(maxWidth, clampedWidth + 24));
              } else if (event.key === "ArrowRight") {
                event.preventDefault();
                setStoredWidth(Math.max(minWidth, clampedWidth - 24));
              }
            }}
            className={cn(
              "absolute inset-y-0 left-0 z-20 hidden w-1.5 cursor-col-resize transition-colors min-[761px]:block",
              dragging ? "bg-primary/50" : "hover:bg-primary/30",
            )}
          />
        ) : null}
        {props.children}
      </SheetPopup>
    </Sheet>
  );
}
