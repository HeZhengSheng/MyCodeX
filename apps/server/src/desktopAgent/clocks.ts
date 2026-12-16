import type { DesktopAgentActionTiming } from "@t3tools/contracts";

function msDiff(a: number | undefined, b: number | undefined): number | null {
  if (a === undefined || b === undefined) return null;
  return Math.round((b - a) * 10) / 10;
}

export interface MutableTimingMark {
  readonly turn: number;
  readonly index: number;
  readonly command: string;
  frameMs?: number;
  requestMs?: number;
  headersMs?: number;
  lineStartMs?: number;
  lineDoneMs?: number;
  dispatchedMs?: number;
  appResponseMs?: number;
  feedbackMs?: number;
  ok: boolean;
  via: string;
  error?: string;
}

export function toActionTiming(mark: MutableTimingMark): DesktopAgentActionTiming {
  const headers = mark.headersMs ?? mark.requestMs;
  return {
    turn: mark.turn,
    index: mark.index,
    command: mark.command,
    observationMs: msDiff(mark.frameMs, mark.requestMs),
    transportMs: msDiff(mark.requestMs, mark.headersMs),
    inferenceMs: msDiff(headers, mark.lineStartMs),
    lineMs: msDiff(mark.lineStartMs, mark.lineDoneMs),
    dispatchMs: msDiff(mark.lineDoneMs, mark.dispatchedMs),
    appResponseMs: msDiff(mark.dispatchedMs, mark.appResponseMs),
    feedbackMs: msDiff(mark.appResponseMs, mark.feedbackMs),
    totalMs: msDiff(mark.frameMs, mark.dispatchedMs),
    ok: mark.ok,
    via: mark.via,
    ...(mark.error ? { error: mark.error } : {}),
  };
}
