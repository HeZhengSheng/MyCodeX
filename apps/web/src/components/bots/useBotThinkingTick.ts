import { useEffect, useState } from "react";

const THINKING_ROTATION_INTERVAL_MS = 5_500;

export function useBotThinkingTick(active: boolean): number {
  const [tick, setTick] = useState(0);

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- advances persona thinking phrase rotation timer only while in thinking phase
  useEffect(() => {
    if (!active) {
      return;
    }
    const timer = window.setInterval(() => {
      setTick((prev) => prev + 1);
    }, THINKING_ROTATION_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [active]);

  return active ? tick : 0;
}
