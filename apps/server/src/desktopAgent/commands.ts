import type {
  DesktopAgentAxElement,
  DesktopAgentDrawingKind,
  DesktopAgentDrawingPrimitive,
} from "@t3tools/contracts";

export const MAX_TYPE_CHARS = 500;
const MAX_WAIT_MS = 10_000;
const MAX_OPEN_CHARS = 512;
export const MAX_STROKES_PER_TURN = 6;
export const MAX_STROKE_POINTS = 40;
const MAX_DRAW_STROKE_POINTS = 48;
const MAX_INK_MOVES = 64;
const MAX_STEP = 99;
const MAX_LABEL_CHARS = 120;
const MAX_CARD_CHARS = 600;
const MAX_ANSWER_CHARS = 4000;

export type MouseButton = "left" | "right" | "middle";

const DRAW_VERBS = new Set<string>([
  "box",
  "highlight",
  "circle",
  "ellipse",
  "line",
  "arrow",
  "stroke",
  "step",
  "label",
  "card",
  "text",
  "pen",
  "marker",
  "erase",
  "answer",
  "clear",
]);

const DRAW_ALIASES: Record<string, string> = {
  rect: "box",
  rectangle: "box",
  oval: "ellipse",
  polyline: "stroke",
  highlighter: "marker",
  badge: "step",
  eraser: "erase",
  callout: "card",
};

const VERB_ALIASES: Record<string, string> = {
  doubleclick: "double",
  double_click: "double",
  dblclick: "double",
  rightclick: "right_click_alias",
  right_click: "right_click_alias",
  mouse_move: "move",
  hover: "move",
  key: "press",
  hotkey: "press",
  keypress: "press",
  sleep: "wait",
  finish: "done",
  write: "type",
  ...DRAW_ALIASES,
};

export const GUIDE_ALLOWED_VERBS = new Set([
  "say",
  "done",
  "note",
  "task",
  "wait",
  "inspect",
  "point_at",
  "el_point",
  ...DRAW_VERBS,
  "el_box",
  "el_highlight",
  "el_circle",
  "el_ellipse",
  "el_arrow",
  "el_step",
  "el_label",
  "el_card",
  "el_answer",
]);

const ASKS_SECRET_RE =
  /\b(?:enter|type|give|send|share|tell|provide|paste|input|write|re-?enter|confirm|submit|say|read out|what(?:'s| is))\b[^.\n]{0,30}?\b(?:password|passcode|passphrase|pin|(?:verification|security|one[- ]time|2fa|login|sms|authentication) code)s?\b/i;

export function asksForSecret(text: string): boolean {
  return ASKS_SECRET_RE.test(text);
}

export function stripMarkdownLinks(text: string): string {
  return text
    .replace(/\[([^\]\n]*)\]\(([^)\n]*)\)/g, "$1")
    .replace(/<([a-zA-Z][a-zA-Z0-9+.-]*:[^>\s]*)>/g, "$1");
}

export interface ParsedCommand {
  readonly raw: string;
  readonly verb: string;
  readonly args: Record<string, unknown>;
}

export type ParseResult =
  | { readonly kind: "command"; readonly command: ParsedCommand }
  | { readonly kind: "prose"; readonly text: string }
  | { readonly kind: "rejected"; readonly raw: string; readonly reason: string };

const KNOWN_VERBS = new Set([
  "move",
  "click",
  "double",
  "drag",
  "scroll",
  "type",
  "press",
  "hold",
  "release",
  "wait",
  "inspect",
  "say",
  "done",
  "task",
  "note",
  "point",
  "focus",
  "open",
  "copy",
  "ink",
  ...DRAW_VERBS,
  ...Object.keys(VERB_ALIASES),
]);

function stripFormatting(raw: string): string {
  let s = raw.trim();
  if (s.startsWith("`") && s.endsWith("`") && s.length >= 2) {
    s = s.slice(1, -1).trim();
  }
  s = s
    .replace(/^[-*•]\s+/, "")
    .replace(/^\d+[.)]\s+/, "")
    .trim();
  return s;
}

function unquoteText(raw: string): string | null {
  const normalized = raw
    .trim()
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");
  if (!normalized) return null;
  const q = normalized[0];
  if ((q === '"' || q === "'") && normalized.length >= 2 && normalized.endsWith(q)) {
    const inner = normalized.slice(1, -1);
    return inner
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\'/g, "'")
      .replace(/\\\\/g, "\\");
  }
  if (q === '"' || q === "'") return null;
  return normalized;
}

function splitTokens(rest: string): string[] {
  const s = rest.trim();
  const unwrapped = s.startsWith("(") && s.endsWith(")") ? s.slice(1, -1) : s;
  const tokens: string[] = [];
  let current = "";
  let quote: string | null = null;
  let escape = false;
  for (const ch of unwrapped) {
    if (escape) {
      current += ch;
      escape = false;
      continue;
    }
    if (ch === "\\" && quote !== null) {
      current += ch;
      escape = true;
      continue;
    }
    if (quote !== null) {
      current += ch;
      if (
        ch === quote ||
        (quote === '"' && ch === "\u201D") ||
        (quote === "'" && ch === "\u2019")
      ) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "\u201C" || ch === "\u2018") {
      quote = ch === "\u201C" ? '"' : ch === "\u2018" ? "'" : ch;
      current += quote;
      continue;
    }
    if (/[\s,]/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

function parseIntStrict(tok: string): number | null {
  const clean = tok.trim().replace(/[,;]+$/, "");
  if (!clean || /[eE]/.test(clean)) return null;
  const num = Number(clean);
  if (!Number.isFinite(num)) return null;
  return Math.round(num);
}

function parseElementId(tok: string): number | null {
  if (!tok.startsWith("#")) return null;
  const n = Number(tok.slice(1));
  if (!Number.isInteger(n) || n < 1) return null;
  return n;
}

function normalizeKeyName(raw: string): string | null {
  const k = raw.trim().toLowerCase();
  if (!k) return null;
  switch (k) {
    case "control":
    case "ctrl":
    case "ctl":
      return "ctrl";
    case "command":
    case "cmd":
    case "super":
    case "win":
    case "windows":
    case "meta":
      return "cmd";
    case "option":
    case "alt":
    case "opt":
      return "alt";
    case "enter":
    case "return":
      return "return";
    case "esc":
    case "escape":
      return "escape";
    case "backspace":
    case "bksp":
      return "backspace";
    case "del":
    case "delete":
      return "delete";
    case "space":
    case "spacebar":
      return "space";
    case "pageup":
    case "page_up":
    case "pgup":
      return "page_up";
    case "pagedown":
    case "page_down":
    case "pgdn":
      return "page_down";
    case "arrowup":
      return "up";
    case "arrowdown":
      return "down";
    case "arrowleft":
      return "left";
    case "arrowright":
      return "right";
    default:
      return /^[a-z0-9_;=,\-./`[\]\\'+]$/.test(k) ||
        /^(shift|tab|home|end|insert|caps_lock|f[1-9]|f1[0-2]|up|down|left|right|plus|comma|minus|period|slash)$/.test(
          k,
        )
        ? k
        : null;
  }
}

export function parseKeyCombo(raw: string): string[] | null {
  const cleaned = raw.trim().replace(/\s*\+\s*/g, "+");
  if (!cleaned) return null;
  const keys: string[] = [];
  let buf = "";
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]!;
    if (ch === "+") {
      if (!buf) {
        if (i === cleaned.length - 1 && keys.length > 0) {
          keys.push("+");
          break;
        }
        return null;
      }
      const norm = normalizeKeyName(buf);
      if (!norm) return null;
      keys.push(norm);
      buf = "";
      if (cleaned[i + 1] === "+") {
        i += 1;
        if (i === cleaned.length - 1) {
          keys.push("+");
          break;
        }
        return null;
      }
    } else {
      buf += ch;
    }
  }
  if (buf) {
    const norm = normalizeKeyName(buf);
    if (!norm) return null;
    keys.push(norm);
  }
  return keys.length > 0 ? keys : null;
}

function parseDrawOptions(tokens: string[]): {
  readonly rest: string[];
  readonly id?: string;
  readonly color?: string;
  readonly width?: number;
  readonly speed?: number;
  readonly keep?: boolean;
  readonly straight?: boolean;
  readonly icon?: string;
} {
  const rest: string[] = [];
  let id: string | undefined;
  let color: string | undefined;
  let width: number | undefined;
  let speed: number | undefined;
  let keep: boolean | undefined;
  let straight: boolean | undefined;
  let icon: string | undefined;

  for (const tok of tokens) {
    if (tok.startsWith("@") && /^@[A-Za-z0-9_-]{1,24}$/.test(tok)) {
      id = tok.slice(1);
    } else if (tok.startsWith("id=")) {
      id = tok.slice(3);
    } else if (tok.startsWith("color=")) {
      color = tok.slice(6);
    } else if (tok.startsWith("width=")) {
      const w = Number(tok.slice(6));
      if (Number.isFinite(w) && w >= 1 && w <= 24) width = w;
    } else if (tok.startsWith("speed=")) {
      const val = tok.slice(6).toLowerCase();
      speed = val === "slow" ? 300 : val === "normal" ? 700 : val === "fast" ? 1600 : Number(val);
    } else if (tok === "keep") {
      keep = true;
    } else if (tok === "straight") {
      straight = true;
    } else if (tok.startsWith("icon=")) {
      icon = tok.slice(5);
    } else {
      rest.push(tok);
    }
  }
  return {
    rest,
    ...(id ? { id } : {}),
    ...(color ? { color } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(speed !== undefined && Number.isFinite(speed) ? { speed } : {}),
    ...(keep ? { keep } : {}),
    ...(straight ? { straight } : {}),
    ...(icon ? { icon } : {}),
  };
}

export function parseLine(
  rawLine: string,
  options?: {
    readonly elements?: ReadonlyArray<DesktopAgentAxElement>;
    readonly width?: number;
    readonly height?: number;
    readonly allowProse?: boolean;
  },
): ParseResult {
  const s = stripFormatting(rawLine);
  if (!s || s.startsWith("```")) {
    return { kind: "prose", text: rawLine };
  }

  const m = /^([a-zA-Z_]+)(?:[\s:(]+(.*))?$/.exec(s);
  if (!m) {
    return options?.allowProse
      ? { kind: "prose", text: s }
      : { kind: "rejected", raw: rawLine, reason: "not a command line" };
  }

  const rawVerb = m[1]!.toLowerCase();
  if (!KNOWN_VERBS.has(rawVerb)) {
    return options?.allowProse
      ? { kind: "prose", text: s }
      : { kind: "rejected", raw: rawLine, reason: `unknown verb '${rawVerb}'` };
  }

  let verb = VERB_ALIASES[rawVerb] ?? rawVerb;
  let rest = (m[2] ?? "").trim();
  if (s.includes("(") && rest.endsWith(")")) {
    rest = rest.slice(0, -1).trim();
  }
  if (rest.startsWith(":")) {
    rest = rest.slice(1).trim();
  }

  if (verb === "ink") {
    const subMatch = /^([a-zA-Z_]+)(?:\s+(.*))?$/.exec(rest);
    if (!subMatch) {
      return { kind: "rejected", raw: rawLine, reason: "ink expects a drawing verb" };
    }
    const subVerb = VERB_ALIASES[subMatch[1]!.toLowerCase()] ?? subMatch[1]!.toLowerCase();
    if (!DRAW_VERBS.has(subVerb)) {
      return { kind: "rejected", raw: rawLine, reason: `unknown ink verb '${subVerb}'` };
    }
    verb = subVerb;
    rest = (subMatch[2] ?? "").trim();
  }

  const forcedButton = verb === "right_click_alias" ? "right" : undefined;
  if (verb === "right_click_alias") verb = "click";

  const tokens = splitTokens(rest);
  const checkBounds = (x: number, y: number): string | null => {
    if (options?.width && (x < 0 || x >= options.width)) {
      return `x=${x} outside frame width ${options.width}`;
    }
    if (options?.height && (y < 0 || y >= options.height)) {
      return `y=${y} outside frame height ${options.height}`;
    }
    return null;
  };
  const hasElement = (n: number) =>
    !options?.elements || options.elements.some((el) => el.id === n);

  switch (verb) {
    case "move": {
      if (tokens.length !== 2)
        return { kind: "rejected", raw: rawLine, reason: "move expects X Y" };
      const x = parseIntStrict(tokens[0]!);
      const y = parseIntStrict(tokens[1]!);
      if (x === null || y === null)
        return { kind: "rejected", raw: rawLine, reason: "invalid coordinates" };
      const err = checkBounds(x, y);
      if (err) return { kind: "rejected", raw: rawLine, reason: err };
      return { kind: "command", command: { raw: `move ${x} ${y}`, verb: "move", args: { x, y } } };
    }
    case "double": {
      if (tokens.length !== 2)
        return { kind: "rejected", raw: rawLine, reason: "double expects X Y" };
      const x = parseIntStrict(tokens[0]!);
      const y = parseIntStrict(tokens[1]!);
      if (x === null || y === null)
        return { kind: "rejected", raw: rawLine, reason: "invalid coordinates" };
      const err = checkBounds(x, y);
      if (err) return { kind: "rejected", raw: rawLine, reason: err };
      return {
        kind: "command",
        command: { raw: `double ${x} ${y}`, verb: "double", args: { x, y } },
      };
    }
    case "click": {
      if (tokens.length === 0)
        return { kind: "rejected", raw: rawLine, reason: "click expects target" };
      const elId = parseElementId(tokens[0]!);
      if (elId !== null) {
        if (forcedButton || tokens.length !== 1) {
          return { kind: "rejected", raw: rawLine, reason: "click #N takes no modifiers" };
        }
        if (!hasElement(elId)) {
          return { kind: "rejected", raw: rawLine, reason: `unknown element #${elId}` };
        }
        return {
          kind: "command",
          command: { raw: `press #${elId}`, verb: "el_press", args: { elementId: elId } },
        };
      }
      if (tokens.length < 2) return { kind: "rejected", raw: rawLine, reason: "click expects X Y" };
      const x = parseIntStrict(tokens[0]!);
      const y = parseIntStrict(tokens[1]!);
      if (x === null || y === null)
        return { kind: "rejected", raw: rawLine, reason: "invalid coordinates" };
      const err = checkBounds(x, y);
      if (err) return { kind: "rejected", raw: rawLine, reason: err };
      let button: MouseButton = forcedButton ?? "left";
      let count = 1;
      for (const tok of tokens.slice(2)) {
        const low = tok.toLowerCase();
        if (low.startsWith("x")) {
          const c = Number(low.slice(1));
          if (!Number.isInteger(c) || c < 1 || c > 3) {
            return { kind: "rejected", raw: rawLine, reason: `invalid click repeat '${tok}'` };
          }
          count = c;
        } else if (low === "left" || low === "right" || low === "middle") {
          button = low;
        } else {
          return { kind: "rejected", raw: rawLine, reason: `unknown click arg '${tok}'` };
        }
      }
      const rawOut = `click ${x} ${y}${button !== "left" ? ` ${button}` : ""}${count > 1 ? ` x${count}` : ""}`;
      return {
        kind: "command",
        command: { raw: rawOut, verb: "click", args: { x, y, button, count } },
      };
    }
    case "drag": {
      if (tokens.length !== 4)
        return { kind: "rejected", raw: rawLine, reason: "drag expects X1 Y1 X2 Y2" };
      const nums = tokens.map(parseIntStrict);
      if (nums.some((n) => n === null))
        return { kind: "rejected", raw: rawLine, reason: "invalid coordinates" };
      const [x1, y1, x2, y2] = nums as [number, number, number, number];
      const err = checkBounds(x1, y1) ?? checkBounds(x2, y2);
      if (err) return { kind: "rejected", raw: rawLine, reason: err };
      return {
        kind: "command",
        command: { raw: `drag ${x1} ${y1} ${x2} ${y2}`, verb: "drag", args: { x1, y1, x2, y2 } },
      };
    }
    case "scroll": {
      if (tokens.length !== 4)
        return { kind: "rejected", raw: rawLine, reason: "scroll expects X Y DX DY" };
      const nums = tokens.map(parseIntStrict);
      if (nums.some((n) => n === null))
        return { kind: "rejected", raw: rawLine, reason: "invalid scroll numbers" };
      const [x, y, dx, dy] = nums as [number, number, number, number];
      const err = checkBounds(x, y);
      if (err) return { kind: "rejected", raw: rawLine, reason: err };
      return {
        kind: "command",
        command: { raw: `scroll ${x} ${y} ${dx} ${dy}`, verb: "scroll", args: { x, y, dx, dy } },
      };
    }
    case "inspect":
    case "copy": {
      if (tokens.length !== 4)
        return { kind: "rejected", raw: rawLine, reason: `${verb} expects X Y W H` };
      const nums = tokens.map(parseIntStrict);
      if (nums.some((n) => n === null))
        return { kind: "rejected", raw: rawLine, reason: "invalid rect" };
      const [x, y, w, h] = nums as [number, number, number, number];
      if (w <= 0 || h <= 0)
        return { kind: "rejected", raw: rawLine, reason: "width and height must be positive" };
      return {
        kind: "command",
        command: { raw: `${verb} ${x} ${y} ${w} ${h}`, verb, args: { x, y, w, h } },
      };
    }
    case "type": {
      if (rest.startsWith("#")) {
        const parts = rest.split(/\s+/);
        const elId = parseElementId(parts[0] ?? "");
        if (elId === null) return { kind: "rejected", raw: rawLine, reason: "invalid element id" };
        if (!hasElement(elId))
          return { kind: "rejected", raw: rawLine, reason: `unknown element #${elId}` };
        const textPart = rest.slice(parts[0]!.length).trim();
        const text = unquoteText(textPart);
        if (!text || text.length > MAX_TYPE_CHARS) {
          return { kind: "rejected", raw: rawLine, reason: "invalid type #N text" };
        }
        return {
          kind: "command",
          command: {
            raw: `type #${elId} ${JSON.stringify(text)}`,
            verb: "el_type",
            args: { elementId: elId, text },
          },
        };
      }
      const text = unquoteText(rest);
      if (!text || text.length > MAX_TYPE_CHARS) {
        return { kind: "rejected", raw: rawLine, reason: "invalid or empty type text" };
      }
      return {
        kind: "command",
        command: { raw: `type ${JSON.stringify(text)}`, verb: "type", args: { text } },
      };
    }
    case "press": {
      if (tokens.length === 1 && tokens[0]!.startsWith("#")) {
        const elId = parseElementId(tokens[0]!);
        if (elId === null) return { kind: "rejected", raw: rawLine, reason: "invalid element id" };
        if (!hasElement(elId))
          return { kind: "rejected", raw: rawLine, reason: `unknown element #${elId}` };
        return {
          kind: "command",
          command: { raw: `press #${elId}`, verb: "el_press", args: { elementId: elId } },
        };
      }
      const keys = parseKeyCombo(rest);
      if (!keys) return { kind: "rejected", raw: rawLine, reason: "invalid key combo" };
      return {
        kind: "command",
        command: { raw: `press ${keys.join("+")}`, verb: "press", args: { keys } },
      };
    }
    case "focus": {
      if (tokens.length !== 1)
        return { kind: "rejected", raw: rawLine, reason: "focus expects #N" };
      const elId = parseElementId(tokens[0]!);
      if (elId === null) return { kind: "rejected", raw: rawLine, reason: "focus expects #N" };
      if (!hasElement(elId))
        return { kind: "rejected", raw: rawLine, reason: `unknown element #${elId}` };
      return {
        kind: "command",
        command: { raw: `focus #${elId}`, verb: "el_focus", args: { elementId: elId } },
      };
    }
    case "hold": {
      const low = rest.toLowerCase();
      if (low === "mouse" || low === "mouse left") {
        return {
          kind: "command",
          command: { raw: "hold mouse", verb: "hold", args: { key: "mouse_left" } },
        };
      }
      if (low === "mouse right") {
        return {
          kind: "command",
          command: { raw: "hold mouse right", verb: "hold", args: { key: "mouse_right" } },
        };
      }
      if (low === "mouse middle") {
        return {
          kind: "command",
          command: { raw: "hold mouse middle", verb: "hold", args: { key: "mouse_middle" } },
        };
      }
      const key = normalizeKeyName(rest);
      if (!key) return { kind: "rejected", raw: rawLine, reason: `unknown hold key '${rest}'` };
      return { kind: "command", command: { raw: `hold ${key}`, verb: "hold", args: { key } } };
    }
    case "release": {
      const low = rest.toLowerCase();
      if (low === "all") {
        return {
          kind: "command",
          command: { raw: "release all", verb: "release", args: { key: "all" } },
        };
      }
      if (low === "mouse" || low === "mouse left") {
        return {
          kind: "command",
          command: { raw: "release mouse", verb: "release", args: { key: "mouse_left" } },
        };
      }
      if (low === "mouse right") {
        return {
          kind: "command",
          command: { raw: "release mouse right", verb: "release", args: { key: "mouse_right" } },
        };
      }
      if (low === "mouse middle") {
        return {
          kind: "command",
          command: { raw: "release mouse middle", verb: "release", args: { key: "mouse_middle" } },
        };
      }
      const key = normalizeKeyName(rest);
      if (!key) return { kind: "rejected", raw: rawLine, reason: `unknown release key '${rest}'` };
      return {
        kind: "command",
        command: { raw: `release ${key}`, verb: "release", args: { key } },
      };
    }
    case "wait": {
      const msNum = Number(rest.replace(/ms$/i, "").trim());
      if (!Number.isFinite(msNum) || msNum < 0 || msNum > MAX_WAIT_MS) {
        return { kind: "rejected", raw: rawLine, reason: "wait ms must be 0..10000" };
      }
      const ms = Math.round(msNum);
      return { kind: "command", command: { raw: `wait ${ms}`, verb: "wait", args: { ms } } };
    }
    case "open": {
      const target = unquoteText(rest);
      if (!target || target.length > MAX_OPEN_CHARS || /[\r\n]/.test(target)) {
        return { kind: "rejected", raw: rawLine, reason: "invalid open target" };
      }
      return {
        kind: "command",
        command: { raw: `open ${JSON.stringify(target)}`, verb: "open", args: { target } },
      };
    }
    case "say":
    case "done":
    case "note": {
      const text = unquoteText(rest) ?? rest;
      return {
        kind: "command",
        command: { raw: `${verb} ${JSON.stringify(text)}`, verb, args: { text } },
      };
    }
    case "task": {
      const sub = tokens[0]?.toLowerCase();
      if (sub === "add" && tokens.length >= 2) {
        const text = unquoteText(rest.slice(3).trim()) ?? rest.slice(3).trim();
        return { kind: "command", command: { raw: s, verb: "task", args: { op: "add", text } } };
      }
      if ((sub === "activate" || sub === "done") && tokens.length === 2) {
        const taskId = Number(tokens[1]);
        if (!Number.isInteger(taskId)) {
          return { kind: "rejected", raw: rawLine, reason: "invalid task id" };
        }
        return { kind: "command", command: { raw: s, verb: "task", args: { op: sub, taskId } } };
      }
      return { kind: "rejected", raw: rawLine, reason: "invalid task command" };
    }
    case "point": {
      const elId = tokens[0] ? parseElementId(tokens[0]) : null;
      if (elId !== null) {
        if (!hasElement(elId))
          return { kind: "rejected", raw: rawLine, reason: `unknown element #${elId}` };
        const label = tokens[1] ? (unquoteText(tokens.slice(1).join(" ")) ?? undefined) : undefined;
        return {
          kind: "command",
          command: { raw: s, verb: "el_point", args: { elementId: elId, label } },
        };
      }
      const x = tokens[0] ? parseIntStrict(tokens[0]) : null;
      const y = tokens[1] ? parseIntStrict(tokens[1]) : null;
      if (x !== null && y !== null) {
        const label = tokens[2] ? (unquoteText(tokens.slice(2).join(" ")) ?? undefined) : undefined;
        return {
          kind: "command",
          command: { raw: s, verb: "point_at", args: { x, y, label } },
        };
      }
      const instruction = unquoteText(rest);
      if (!instruction)
        return {
          kind: "rejected",
          raw: rawLine,
          reason: "point expects instruction or coordinates",
        };
      return {
        kind: "command",
        command: {
          raw: `point ${JSON.stringify(instruction)}`,
          verb: "point",
          args: { instruction },
        },
      };
    }
    case "clear":
      return { kind: "command", command: { raw: "clear", verb: "clear", args: {} } };
    case "erase": {
      const opts = parseDrawOptions(tokens);
      if (opts.id) {
        return { kind: "command", command: { raw: s, verb: "erase", args: { id: opts.id } } };
      }
      if (opts.rest.length === 4) {
        const nums = opts.rest.map(parseIntStrict);
        if (nums.every((n) => n !== null)) {
          const [x, y, w, h] = nums as [number, number, number, number];
          return { kind: "command", command: { raw: s, verb: "erase", args: { x, y, w, h } } };
        }
      }
      return { kind: "rejected", raw: rawLine, reason: "erase expects @id or X Y W H" };
    }
    default: {
      if (!DRAW_VERBS.has(verb)) {
        return { kind: "rejected", raw: rawLine, reason: `unhandled verb '${verb}'` };
      }
      return parseDrawVerb(verb as DesktopAgentDrawingKind, tokens, rawLine, options?.elements);
    }
  }
}

function parseDrawVerb(
  kind: DesktopAgentDrawingKind,
  tokens: string[],
  rawLine: string,
  elements?: ReadonlyArray<DesktopAgentAxElement>,
): ParseResult {
  const opts = parseDrawOptions(tokens);
  const args = opts.rest;
  const checkText = (t: string, max: number): string | null => {
    if (asksForSecret(t)) return "drawing text cannot ask for secrets";
    if (t.length > max) return `text exceeds ${max} chars`;
    return null;
  };
  const common = {
    ...(opts.id ? { id: opts.id } : {}),
    ...(opts.color ? { color: opts.color } : {}),
    ...(opts.width !== undefined ? { width: opts.width } : {}),
    ...(opts.speed !== undefined ? { speed: opts.speed } : {}),
    ...(opts.keep ? { keep: opts.keep } : {}),
    ...(opts.straight ? { straight: opts.straight } : {}),
    ...(opts.icon ? { icon: opts.icon } : {}),
  };

  if (kind === "answer") {
    const firstEl = args[0] ? parseElementId(args[0]) : null;
    if (firstEl !== null && args.length >= 2) {
      if (elements && !elements.some((el) => el.id === firstEl)) {
        return { kind: "rejected", raw: rawLine, reason: `unknown element #${firstEl}` };
      }
      const rawText = unquoteText(args.slice(1).join(" ")) ?? args.slice(1).join(" ");
      const err = checkText(rawText, MAX_ANSWER_CHARS);
      if (err) return { kind: "rejected", raw: rawLine, reason: err };
      return {
        kind: "command",
        command: {
          raw: rawLine,
          verb: "el_answer",
          args: { ...common, kind, elementId: firstEl, text: stripMarkdownLinks(rawText) },
        },
      };
    }
    const maybeX = args[0] ? parseIntStrict(args[0]) : null;
    const maybeY = args[1] ? parseIntStrict(args[1]) : null;
    if (maybeX !== null && maybeY !== null && args.length >= 3) {
      const rawText = unquoteText(args.slice(2).join(" ")) ?? args.slice(2).join(" ");
      const err = checkText(rawText, MAX_ANSWER_CHARS);
      if (err) return { kind: "rejected", raw: rawLine, reason: err };
      return {
        kind: "command",
        command: {
          raw: rawLine,
          verb: "answer",
          args: { ...common, kind, x: maybeX, y: maybeY, text: stripMarkdownLinks(rawText) },
        },
      };
    }
    const rawText = unquoteText(args.join(" ")) ?? args.join(" ");
    const err = checkText(rawText, MAX_ANSWER_CHARS);
    if (err || !rawText)
      return { kind: "rejected", raw: rawLine, reason: err ?? "answer needs text" };
    return {
      kind: "command",
      command: {
        raw: rawLine,
        verb: "answer",
        args: { ...common, kind, text: stripMarkdownLinks(rawText) },
      },
    };
  }

  if (args[0] && parseElementId(args[0]) !== null) {
    const elId = parseElementId(args[0])!;
    if (elements && !elements.some((el) => el.id === elId)) {
      return { kind: "rejected", raw: rawLine, reason: `unknown element #${elId}` };
    }
    const text = args[1] ? (unquoteText(args.slice(1).join(" ")) ?? undefined) : undefined;
    if (text) {
      const err = checkText(text, kind === "card" ? MAX_CARD_CHARS : MAX_LABEL_CHARS);
      if (err) return { kind: "rejected", raw: rawLine, reason: err };
    }
    return {
      kind: "command",
      command: {
        raw: rawLine,
        verb: `el_${kind}`,
        args: { ...common, kind, elementId: elId, ...(text ? { text } : {}) },
      },
    };
  }

  if (kind === "step") {
    const stepNum = args[0] ? parseIntStrict(args[0]) : null;
    if (stepNum === null || stepNum < 1 || stepNum > MAX_STEP) {
      return { kind: "rejected", raw: rawLine, reason: "step number must be 1..99" };
    }
    const elId = args[1] ? parseElementId(args[1]) : null;
    if (elId !== null) {
      const text = args[2] ? (unquoteText(args.slice(2).join(" ")) ?? undefined) : undefined;
      return {
        kind: "command",
        command: {
          raw: rawLine,
          verb: "el_step",
          args: {
            ...common,
            kind,
            stepNumber: stepNum,
            elementId: elId,
            ...(text ? { text } : {}),
          },
        },
      };
    }
    const x = args[1] ? parseIntStrict(args[1]) : null;
    const y = args[2] ? parseIntStrict(args[2]) : null;
    if (x === null || y === null) {
      return { kind: "rejected", raw: rawLine, reason: "step expects K X Y" };
    }
    const text = args[3] ? (unquoteText(args.slice(3).join(" ")) ?? undefined) : undefined;
    return {
      kind: "command",
      command: {
        raw: rawLine,
        verb: "step",
        args: { ...common, kind, stepNumber: stepNum, x, y, ...(text ? { text } : {}) },
      },
    };
  }

  if (kind === "box" || kind === "highlight" || kind === "ellipse") {
    if (args.length < 4)
      return { kind: "rejected", raw: rawLine, reason: `${kind} expects X Y W H` };
    const [x, y, w, h] = args.slice(0, 4).map(parseIntStrict);
    if (
      x === null ||
      x === undefined ||
      y === null ||
      y === undefined ||
      w === null ||
      w === undefined ||
      h === null ||
      h === undefined ||
      w <= 0 ||
      h <= 0
    ) {
      return { kind: "rejected", raw: rawLine, reason: `invalid ${kind} rect` };
    }
    const text = args[4] ? (unquoteText(args.slice(4).join(" ")) ?? undefined) : undefined;
    if (text) {
      const err = checkText(text, MAX_LABEL_CHARS);
      if (err) return { kind: "rejected", raw: rawLine, reason: err };
    }
    return {
      kind: "command",
      command: {
        raw: rawLine,
        verb: kind,
        args: { ...common, kind, x, y, w, h, ...(text ? { text } : {}) },
      },
    };
  }

  if (kind === "circle") {
    if (args.length < 3) return { kind: "rejected", raw: rawLine, reason: "circle expects X Y R" };
    const [x, y, r] = args.slice(0, 3).map(parseIntStrict);
    if (
      x === null ||
      x === undefined ||
      y === null ||
      y === undefined ||
      r === null ||
      r === undefined ||
      r <= 0
    ) {
      return { kind: "rejected", raw: rawLine, reason: "invalid circle geometry" };
    }
    const text = args[3] ? (unquoteText(args.slice(3).join(" ")) ?? undefined) : undefined;
    return {
      kind: "command",
      command: {
        raw: rawLine,
        verb: kind,
        args: { ...common, kind, x, y, r, ...(text ? { text } : {}) },
      },
    };
  }

  if (kind === "line" || kind === "arrow") {
    if (args.length < 4)
      return { kind: "rejected", raw: rawLine, reason: `${kind} expects X1 Y1 X2 Y2` };
    const [x1, y1, x2, y2] = args.slice(0, 4).map(parseIntStrict);
    if (x1 === null || y1 === null || x2 === null || y2 === null) {
      return { kind: "rejected", raw: rawLine, reason: `invalid ${kind} coordinates` };
    }
    const text = args[4] ? (unquoteText(args.slice(4).join(" ")) ?? undefined) : undefined;
    return {
      kind: "command",
      command: {
        raw: rawLine,
        verb: kind,
        args: { ...common, kind, x1, y1, x2, y2, ...(text ? { text } : {}) },
      },
    };
  }

  if (kind === "label" || kind === "card" || kind === "text") {
    if (args.length < 3)
      return { kind: "rejected", raw: rawLine, reason: `${kind} expects X Y "text"` };
    const [x, y] = args.slice(0, 2).map(parseIntStrict);
    const text = unquoteText(args.slice(2).join(" ")) ?? args.slice(2).join(" ");
    if (x === null || y === null || !text) {
      return { kind: "rejected", raw: rawLine, reason: `invalid ${kind}` };
    }
    const err = checkText(text, kind === "card" ? MAX_CARD_CHARS : MAX_LABEL_CHARS);
    if (err) return { kind: "rejected", raw: rawLine, reason: err };
    return {
      kind: "command",
      command: {
        raw: rawLine,
        verb: kind,
        args: { ...common, kind, x, y, text: kind === "card" ? stripMarkdownLinks(text) : text },
      },
    };
  }

  if (kind === "stroke" || kind === "pen" || kind === "marker") {
    const nums = args.map(parseIntStrict);
    if (nums.length < 4 || nums.length % 2 !== 0 || nums.some((n) => n === null)) {
      return { kind: "rejected", raw: rawLine, reason: `${kind} expects coordinate pairs` };
    }
    const points: [number, number][] = [];
    const vals = nums as number[];
    if (kind === "stroke") {
      for (let i = 0; i < vals.length && points.length < MAX_DRAW_STROKE_POINTS; i += 2) {
        points.push([vals[i]!, vals[i + 1]!]);
      }
    } else {
      let cx = vals[0]!;
      let cy = vals[1]!;
      points.push([cx, cy]);
      for (let i = 2; i < vals.length && points.length <= MAX_INK_MOVES; i += 2) {
        cx += vals[i]!;
        cy += vals[i + 1]!;
        points.push([cx, cy]);
      }
    }
    return {
      kind: "command",
      command: { raw: rawLine, verb: kind, args: { ...common, kind, points } },
    };
  }

  return { kind: "rejected", raw: rawLine, reason: `unhandled draw verb '${kind}'` };
}

export function buildDrawingPrimitive(
  cmd: ParsedCommand,
  elements: ReadonlyArray<DesktopAgentAxElement>,
  nowMs: number,
  fallbackId: string,
): DesktopAgentDrawingPrimitive | null {
  const kind = cmd.args.kind as DesktopAgentDrawingKind | undefined;
  if (!kind) return null;
  let x = cmd.args.x as number | undefined;
  let y = cmd.args.y as number | undefined;
  let w = cmd.args.w as number | undefined;
  let h = cmd.args.h as number | undefined;
  const elementId = cmd.args.elementId as number | undefined;
  if (elementId !== undefined) {
    const el = elements.find((item) => item.id === elementId);
    if (el) {
      x = el.x;
      y = el.y;
      w = el.w;
      h = el.h;
    }
  }
  return {
    id: (cmd.args.id as string | undefined) ?? fallbackId,
    kind,
    ...(x !== undefined ? { x } : {}),
    ...(y !== undefined ? { y } : {}),
    ...(w !== undefined ? { w } : {}),
    ...(h !== undefined ? { h } : {}),
    ...(cmd.args.r !== undefined ? { r: cmd.args.r as number } : {}),
    ...(cmd.args.x1 !== undefined ? { x1: cmd.args.x1 as number } : {}),
    ...(cmd.args.y1 !== undefined ? { y1: cmd.args.y1 as number } : {}),
    ...(cmd.args.x2 !== undefined ? { x2: cmd.args.x2 as number } : {}),
    ...(cmd.args.y2 !== undefined ? { y2: cmd.args.y2 as number } : {}),
    ...(cmd.args.points !== undefined ? { points: cmd.args.points as [number, number][] } : {}),
    ...(cmd.args.stepNumber !== undefined ? { stepNumber: cmd.args.stepNumber as number } : {}),
    ...(cmd.args.text !== undefined ? { text: cmd.args.text as string } : {}),
    ...(cmd.args.color !== undefined ? { color: cmd.args.color as string } : {}),
    ...(cmd.args.width !== undefined ? { width: cmd.args.width as number } : {}),
    ...(cmd.args.speed !== undefined ? { speed: cmd.args.speed as number } : {}),
    ...(cmd.args.keep !== undefined ? { keep: cmd.args.keep as boolean } : {}),
    ...(cmd.args.straight !== undefined ? { straight: cmd.args.straight as boolean } : {}),
    ...(cmd.args.icon !== undefined ? { icon: cmd.args.icon as string } : {}),
    ...(elementId !== undefined ? { elementId } : {}),
    createdAt: nowMs,
  };
}

export class IncrementalLineParser {
  private buffer = "";
  readonly prose: string[] = [];

  pushChunk(chunk: string): ParseResult[] {
    this.buffer += chunk;
    const out: ParseResult[] = [];
    let nl = this.buffer.indexOf("\n");
    while (nl !== -1) {
      const line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 1);
      const parsed = parseLine(line, { allowProse: true });
      if (parsed.kind === "prose") {
        if (parsed.text.trim()) this.prose.push(parsed.text.trim());
      } else {
        out.push(parsed);
      }
      nl = this.buffer.indexOf("\n");
    }
    return out;
  }

  flush(): ParseResult[] {
    if (!this.buffer.trim()) {
      this.buffer = "";
      return [];
    }
    const line = this.buffer;
    this.buffer = "";
    const parsed = parseLine(line, { allowProse: true });
    if (parsed.kind === "prose") {
      if (parsed.text.trim()) this.prose.push(parsed.text.trim());
      return [];
    }
    return [parsed];
  }
}
