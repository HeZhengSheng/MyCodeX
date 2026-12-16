import { MAX_TYPE_CHARS, parseKeyCombo } from "./commands.ts";

const REPEAT_WINDOW_MS = 15_000;
const NOTCH_PX = 120;
const DEFAULT_NOTCHES = 3;
const MAX_NOTCHES = 30;
const PAGE_FRACTION = 0.85;
const MAX_PAGES = 10;
const MAX_OPEN_CHARS = 60;

export interface InstantContext {
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly pointerX: number;
  readonly pointerY: number;
  readonly isBrowser: boolean;
  readonly lastScroll?:
    | { readonly dx: number; readonly dy: number; readonly atMs: number }
    | undefined;
  readonly nowMs: number;
}

export interface InstantMatch {
  readonly lines: ReadonlyArray<string>;
  readonly scrollDelta?: { readonly dx: number; readonly dy: number };
}

const POLITE_RE =
  /^(?:please\s+|hey\s+(?:freefall|mx\s*code)[,\s]+|(?:freefall|mx\s*code)[,\s]+|can you\s+|could you\s+)+/i;
const PLEASE_SUFFIX_RE = /\s+please[.!]*$/i;
const TASKY_RE =
  /\b(and|then|in|into|on|onto|to|with|for|from|at|about|after|before|until|so|that|which|if)\b|[,;:!?]/i;

const NUM_WORDS: Record<string, number> = {
  a: 1,
  one: 1,
  "1": 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
};

const BROWSER_PROCESS_RE = /(?:msedge|chrome|firefox|brave|arc|opera|vivaldi|electron)/i;

export function isBrowserProcess(processName: string | null | undefined): boolean {
  return Boolean(processName && BROWSER_PROCESS_RE.test(processName));
}

function clampCoord(v: number, max: number): number {
  return Math.max(0, Math.min(Math.max(1, max) - 1, Math.round(v)));
}

export function matchInstantCommand(rawText: string, ctx: InstantContext): InstantMatch | null {
  const cleaned = rawText
    .trim()
    .replace(POLITE_RE, "")
    .replace(PLEASE_SUFFIX_RE, "")
    .replace(/[.。!！]+$/, "")
    .trim();
  if (!cleaned) return null;

  const px = clampCoord(ctx.pointerX, ctx.frameWidth);
  const py = clampCoord(ctx.pointerY, ctx.frameHeight);

  // Chinese instant commands
  if (/^(?:向下|往下)(?:滚动|滑|滚)$/.test(cleaned)) {
    const dy = -DEFAULT_NOTCHES * NOTCH_PX;
    return { lines: [`scroll ${px} ${py} 0 ${dy}`], scrollDelta: { dx: 0, dy } };
  }
  if (/^(?:向上|往上)(?:滚动|滑|滚)$/.test(cleaned)) {
    const dy = DEFAULT_NOTCHES * NOTCH_PX;
    return { lines: [`scroll ${px} ${py} 0 ${dy}`], scrollDelta: { dx: 0, dy } };
  }
  if (/^(?:下一个标签页?|切到下一个标签)$/.test(cleaned)) {
    return { lines: ["press ctrl+tab"] };
  }
  if (/^(?:上一个标签页?|切到上一个标签)$/.test(cleaned)) {
    return { lines: ["press ctrl+shift+tab"] };
  }
  if (/^(?:放大)$/.test(cleaned)) return { lines: ["press ctrl+="] };
  if (/^(?:缩小)$/.test(cleaned)) return { lines: ["press ctrl+-"] };
  if (/^(?:撤销)$/.test(cleaned)) return { lines: ["press ctrl+z"] };
  if (ctx.isBrowser && /^(?:刷新|重新加载)$/.test(cleaned)) return { lines: ["press ctrl+r"] };
  if (ctx.isBrowser && /^(?:新建标签页?)$/.test(cleaned)) return { lines: ["press ctrl+t"] };
  if (ctx.isBrowser && /^(?:查找|搜索页面)$/.test(cleaned)) return { lines: ["press ctrl+f"] };
  if (/^(?:双击)$/.test(cleaned)) return { lines: [`double ${px} ${py}`] };
  if (/^(?:右键|右击)$/.test(cleaned)) return { lines: [`click ${px} ${py} right`] };
  if (/^(?:点击|左键)$/.test(cleaned)) return { lines: [`click ${px} ${py}`] };

  const zhOpen = /^打开\s+(.+)$/.exec(cleaned);
  if (zhOpen && !/[，,。；;]/.test(zhOpen[1]!) && zhOpen[1]!.length <= MAX_OPEN_CHARS) {
    return { lines: [`open ${JSON.stringify(zhOpen[1]!.trim())}`] };
  }
  const zhType = /^输入\s+(.+)$/.exec(cleaned);
  if (zhType && zhType[1]!.length <= MAX_TYPE_CHARS) {
    return { lines: [`type ${JSON.stringify(zhType[1]!)}`] };
  }

  // English repeat scroll ("again", "a little more", "another page")
  if (
    ctx.lastScroll &&
    ctx.nowMs - ctx.lastScroll.atMs <= REPEAT_WINDOW_MS &&
    /^(?:again|a\s+little\s+more)$/i.test(cleaned)
  ) {
    const half = /little/i.test(cleaned);
    const dx = half ? Math.round(ctx.lastScroll.dx / 2) : ctx.lastScroll.dx;
    const dy = half ? Math.round(ctx.lastScroll.dy / 2) : ctx.lastScroll.dy;
    return { lines: [`scroll ${px} ${py} ${dx} ${dy}`], scrollDelta: { dx, dy } };
  }
  if (
    /^(?:another|one\s+more|next)\s+(?:full\s+)?(?:page|screen)$|^another(?:\s+one)?$/i.test(
      cleaned,
    )
  ) {
    if (ctx.lastScroll && ctx.nowMs - ctx.lastScroll.atMs <= REPEAT_WINDOW_MS) {
      return {
        lines: [`scroll ${px} ${py} ${ctx.lastScroll.dx} ${ctx.lastScroll.dy}`],
        scrollDelta: { dx: ctx.lastScroll.dx, dy: ctx.lastScroll.dy },
      };
    }
    const dy = -Math.round(ctx.frameHeight * PAGE_FRACTION);
    return { lines: [`scroll ${px} ${py} 0 ${dy}`], scrollDelta: { dx: 0, dy } };
  }

  // Explicit type / press are checked before TASKY_RE so `type hello and bye` or `press ctrl+t` work cleanly.
  const typeMatch = /^type\s+(.+)$/i.exec(cleaned);
  if (typeMatch) {
    const text = typeMatch[1]!;
    if (text.length <= MAX_TYPE_CHARS && !/^a\s+reply\b/i.test(text)) {
      return { lines: [`type ${JSON.stringify(text)}`] };
    }
  }
  const pressMatch = /^press\s+(.+)$/i.exec(cleaned);
  if (pressMatch) {
    const combo = parseKeyCombo(pressMatch[1]!);
    if (combo) return { lines: [`press ${combo.join("+")}`] };
  }

  if (TASKY_RE.test(cleaned)) return null;

  const pageScroll =
    /^(?:scroll|go|move)\s+(up|down)\s+(?:by\s+)?(?:(half)\s+(?:a\s+|of\s+a\s+)?|(a|one|two|three|four|five|\d{1,2})\s+(?:full\s+|whole\s+|entire\s+)?)(?:page|screen)s?$/i.exec(
      cleaned,
    );
  if (pageScroll) {
    const sign = pageScroll[1]!.toLowerCase() === "up" ? 1 : -1;
    const pages = pageScroll[2]
      ? 0.5
      : Math.min(MAX_PAGES, NUM_WORDS[pageScroll[3]!.toLowerCase()] ?? Number(pageScroll[3]));
    const dy = sign * Math.round(ctx.frameHeight * PAGE_FRACTION * pages);
    return { lines: [`scroll ${px} ${py} 0 ${dy}`], scrollDelta: { dx: 0, dy } };
  }
  const pageKey = /^page\s+(up|down)$/i.exec(cleaned);
  if (pageKey) {
    const sign = pageKey[1]!.toLowerCase() === "up" ? 1 : -1;
    const dy = sign * Math.round(ctx.frameHeight * PAGE_FRACTION);
    return { lines: [`scroll ${px} ${py} 0 ${dy}`], scrollDelta: { dx: 0, dy } };
  }

  // Scroll notches
  const scrollMatch =
    /^scroll\s+(up|down)(?:\s+(?:by\s+)?(\d{1,3})(?:\s+(?:times|notches|steps|lines))?|\s+(a\s+(?:little\s+)?bit|a\s+little|a\s+lot|more))?$/i.exec(
      cleaned,
    );
  if (scrollMatch) {
    const sign = scrollMatch[1]!.toLowerCase() === "up" ? 1 : -1;
    let notches = DEFAULT_NOTCHES;
    if (scrollMatch[2]) {
      notches = Math.max(1, Math.min(MAX_NOTCHES, Number(scrollMatch[2])));
    } else if (scrollMatch[3]) {
      notches = /lot/i.test(scrollMatch[3]) ? 6 : 1;
    }
    const dy = sign * notches * NOTCH_PX;
    return { lines: [`scroll ${px} ${py} 0 ${dy}`], scrollDelta: { dx: 0, dy } };
  }

  // Tabs / zoom / undo / browser shortcuts
  const tabMatch = /^(?:(?:go|switch)\s+to\s+)?(?:the\s+)?(next|previous|prev)\s+tab$/i.exec(
    cleaned,
  );
  if (tabMatch) {
    const dir = tabMatch[1]!.toLowerCase();
    return { lines: [dir === "next" ? "press ctrl+tab" : "press ctrl+shift+tab"] };
  }
  const zoomMatch = /^zoom\s+(in|out)$/i.exec(cleaned);
  if (zoomMatch) {
    return { lines: [zoomMatch[1]!.toLowerCase() === "in" ? "press ctrl+=" : "press ctrl+-"] };
  }
  if (/^undo$/i.test(cleaned)) return { lines: ["press ctrl+z"] };

  if (ctx.isBrowser) {
    if (
      /^(?:find|find\s+(?:this|the)\s+page|(?:open|show)\s+(?:the\s+)?find(?:\s+bar)?)$/i.test(
        cleaned,
      )
    ) {
      return { lines: ["press ctrl+f"] };
    }
    if (/^(?:go\s+)?back$/i.test(cleaned)) return { lines: ["press alt+left"] };
    if (/^go\s+forward$/i.test(cleaned)) return { lines: ["press alt+right"] };
    if (/^(?:reload|refresh)(?:\s+(?:the|this)\s+page)?$/i.test(cleaned)) {
      return { lines: ["press ctrl+r"] };
    }
    if (/^(?:open\s+)?(?:a\s+)?new\s+tab$/i.test(cleaned)) return { lines: ["press ctrl+t"] };
  }

  // Click / double / right click
  const clickMatch = /^(?:(double|right)[\s-]+)?click(?:\s+(?:here|there|it|that))?$/i.exec(
    cleaned,
  );
  if (clickMatch) {
    const kind = clickMatch[1]?.toLowerCase();
    if (kind === "double") return { lines: [`double ${px} ${py}`] };
    if (kind === "right") return { lines: [`click ${px} ${py} right`] };
    return { lines: [`click ${px} ${py}`] };
  }

  // Open <app or URL>
  const openMatch = /^open\s+(.+)$/i.exec(cleaned);
  if (openMatch) {
    const target = openMatch[1]!.replace(/^(?:the|my|a|an)\s+/i, "").trim();
    if (
      target.length > 0 &&
      target.length <= MAX_OPEN_CHARS &&
      (/^https?:\/\//i.test(target) || /^[\w .'&+~/-]+$/.test(target))
    ) {
      return { lines: [`open ${JSON.stringify(target)}`] };
    }
  }

  return null;
}
