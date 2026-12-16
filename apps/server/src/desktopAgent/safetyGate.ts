import type { DesktopAgentMode } from "@t3tools/contracts";
import {
  GUIDE_ALLOWED_VERBS,
  MAX_STROKES_PER_TURN,
  MAX_STROKE_POINTS,
  type ParsedCommand,
} from "./commands.ts";

export type GateAction = "allow" | "confirm" | "deny";

export interface SafetyVerdict {
  readonly action: GateAction;
  readonly reason: string;
  readonly risk: "low" | "medium" | "high";
}

const TYPED_LINE_CAP = 512;
const CHORD_MODIFIERS = new Set(["ctrl", "cmd", "alt"]);

const DESTRUCTIVE_TEXT_RULES: ReadonlyArray<{
  readonly re: RegExp;
  readonly action: GateAction;
  readonly reason: string;
}> = [
  {
    re: /\b(?:rm\s+-rf|del\s+\/[fq]|rmdir\s+\/s|remove-item\s+.*-recurse|format\s+[a-z]:|diskpart|cipher\s+\/w)\b/i,
    action: "deny",
    reason: "destructive filesystem command blocked",
  },
  {
    re: /\b(?:shutdown|restart-computer|bcdedit|reg\s+delete)\b/i,
    action: "confirm",
    reason: "system-modifying command requires confirmation",
  },
  {
    re: /\b(?:curl|wget|irm|iwr)\b[^|\n]*\|\s*(?:sh|bash|powershell|pwsh|iex)\b/i,
    action: "deny",
    reason: "piped remote script execution blocked",
  },
];

const RISKY_WORD_RE =
  /\b(?:send|submit|delete|remove|erase|trash|purge|uninstall|pay|purchase|checkout|buy|transfer|wire|confirm\s+order|password|passcode|credential|secret|token|sign\s*out|log\s*out)\b/i;

export function redactSecrets(text: string, secrets: ReadonlyArray<string>): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 6) {
      out = out.split(s).join("[REDACTED]");
    }
  }
  out = out
    .replace(
      /\b(sk-[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,})\b/g,
      "[REDACTED]",
    )
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [REDACTED]")
    .replace(/(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, "$1[REDACTED]:[REDACTED]@");
  return out;
}

export class SafetyGate {
  private readonly heldKeys = new Set<string>();
  private typedLine = "";
  private typedOverflow = false;
  private strokeCount = 0;
  private strokePoints = 0;
  private mouseHeld = false;

  resetTurn(): void {
    this.strokeCount = 0;
    this.strokePoints = 0;
  }

  resetAll(): void {
    this.heldKeys.clear();
    this.typedLine = "";
    this.typedOverflow = false;
    this.strokeCount = 0;
    this.strokePoints = 0;
    this.mouseHeld = false;
  }

  private closesShortcut(keys: ReadonlySet<string>): string | null {
    const hasCtrl = keys.has("ctrl");
    const hasAlt = keys.has("alt");
    const hasCmd = keys.has("cmd");
    if ((hasCtrl && keys.has("w")) || (hasCtrl && keys.has("q")) || (hasAlt && keys.has("f4"))) {
      return `closes window or quits app (${[...keys].sort().join("+")})`;
    }
    if ((hasCtrl || hasCmd) && keys.has("shift") && keys.has("delete")) {
      return `permanent delete shortcut (${[...keys].sort().join("+")})`;
    }
    return null;
  }

  private keysDown(cmd: ParsedCommand): Set<string> {
    const set = new Set(this.heldKeys);
    if (cmd.verb === "press") {
      for (const k of (cmd.args.keys as string[] | undefined) ?? []) {
        set.add(k);
      }
    } else if (cmd.verb === "hold") {
      const k = cmd.args.key as string | undefined;
      if (k && !k.startsWith("mouse_")) set.add(k);
    }
    return set;
  }

  private entersLine(cmd: ParsedCommand): boolean {
    if (cmd.verb === "press") {
      const keys = (cmd.args.keys as string[] | undefined) ?? [];
      return keys.includes("return");
    }
    if (cmd.verb === "type" || cmd.verb === "el_type") {
      const text = (cmd.args.text as string | undefined) ?? "";
      return text.includes("\n") || text.includes("\r");
    }
    return false;
  }

  private checkTextRules(text: string): SafetyVerdict | null {
    for (const rule of DESTRUCTIVE_TEXT_RULES) {
      if (rule.re.test(text)) {
        return {
          action: rule.action,
          reason: rule.reason,
          risk: rule.action === "deny" ? "high" : "medium",
        };
      }
    }
    return null;
  }

  assess(
    cmd: ParsedCommand,
    options: {
      readonly mode: DesktopAgentMode;
      readonly confirmations: boolean;
      readonly allowDriveMode: boolean;
      readonly targetElementSummary?: string | undefined;
    },
  ): SafetyVerdict {
    if (options.mode === "guide" && !GUIDE_ALLOWED_VERBS.has(cmd.verb)) {
      return {
        action: "deny",
        reason: `Guide mode is read-only and refuses '${cmd.verb}'`,
        risk: "low",
      };
    }

    if (options.mode === "drive" && !options.allowDriveMode) {
      return {
        action: "deny",
        reason: "Drive mode is disabled in Settings > Desktop Agent",
        risk: "medium",
      };
    }

    // Stroke limits for mouse drawing
    if (cmd.verb === "drag") {
      if (this.strokeCount >= MAX_STROKES_PER_TURN) {
        return { action: "deny", reason: "max mouse strokes per turn exceeded", risk: "low" };
      }
      this.strokeCount += 1;
    } else if (cmd.verb === "hold" && cmd.args.key === "mouse_left") {
      if (this.strokeCount >= MAX_STROKES_PER_TURN) {
        return { action: "deny", reason: "max mouse strokes per turn exceeded", risk: "low" };
      }
      this.strokeCount += 1;
      this.mouseHeld = true;
    } else if (cmd.verb === "move" && this.mouseHeld) {
      this.strokePoints += 1;
      if (this.strokePoints > MAX_STROKE_POINTS) {
        return { action: "deny", reason: "max points in held stroke exceeded", risk: "low" };
      }
    } else if (
      cmd.verb === "release" &&
      (cmd.args.key === "mouse_left" || cmd.args.key === "all")
    ) {
      this.mouseHeld = false;
    }

    // Never check confirmations against dry-run / guide display lines
    if (options.mode === "dry-run" || options.mode === "guide") {
      return { action: "allow", reason: `${options.mode} mode`, risk: "low" };
    }

    const keys = this.keysDown(cmd);
    const closeReason = this.closesShortcut(keys);
    if (closeReason) {
      return { action: "confirm", reason: closeReason, risk: "high" };
    }

    if (cmd.verb === "type" || cmd.verb === "el_type") {
      const text = (cmd.args.text as string | undefined) ?? "";
      const textVerdict = this.checkTextRules(text);
      if (textVerdict) return textVerdict;
      if ([...this.heldKeys].some((k) => CHORD_MODIFIERS.has(k))) {
        return {
          action: "confirm",
          reason: "typing while a modifier key is held down",
          risk: "medium",
        };
      }
    }

    if (this.entersLine(cmd)) {
      const fullLine =
        this.typedLine +
        (cmd.verb === "type" || cmd.verb === "el_type" ? (cmd.args.text as string) : "");
      if (fullLine) {
        const lineVerdict = this.checkTextRules(fullLine);
        if (lineVerdict) return lineVerdict;
        if (this.typedOverflow) {
          return {
            action: "confirm",
            reason: `typed line exceeds ${TYPED_LINE_CAP} chars before Enter`,
            risk: "medium",
          };
        }
      }
    }

    if (options.confirmations) {
      if (
        (cmd.verb === "el_press" || cmd.verb === "click") &&
        options.targetElementSummary &&
        RISKY_WORD_RE.test(options.targetElementSummary)
      ) {
        return {
          action: "confirm",
          reason: `target action looks irreversible (${options.targetElementSummary})`,
          risk: "high",
        };
      }
      if (
        cmd.verb === "el_type" &&
        options.targetElementSummary &&
        /password|passcode|pin/i.test(options.targetElementSummary)
      ) {
        return {
          action: "deny",
          reason: "typing into credential/password fields is blocked",
          risk: "high",
        };
      }
    }

    return { action: "allow", reason: "ok", risk: "low" };
  }

  recordExecuted(cmd: ParsedCommand): void {
    if (cmd.verb === "hold") {
      const k = cmd.args.key as string | undefined;
      if (k && !k.startsWith("mouse_")) this.heldKeys.add(k);
    } else if (cmd.verb === "release") {
      const k = cmd.args.key as string | undefined;
      if (k === "all") this.heldKeys.clear();
      else if (k) this.heldKeys.delete(k);
    }

    if (cmd.verb === "type" || cmd.verb === "el_type") {
      const text = (cmd.args.text as string | undefined) ?? "";
      const next = this.typedLine + text;
      const lastNl = Math.max(next.lastIndexOf("\n"), next.lastIndexOf("\r"));
      const after = lastNl >= 0 ? next.slice(lastNl + 1) : next;
      if (after.length > TYPED_LINE_CAP) {
        this.typedLine = after.slice(-TYPED_LINE_CAP);
        this.typedOverflow = true;
      } else {
        this.typedLine = after;
        this.typedOverflow = false;
      }
    } else if (this.entersLine(cmd)) {
      if (!this.typedLine.endsWith("\\")) {
        this.typedLine = "";
        this.typedOverflow = false;
      }
    } else if (cmd.verb === "press") {
      const keys = (cmd.args.keys as string[] | undefined) ?? [];
      if (keys.length === 1 && keys[0] === "backspace") {
        this.typedLine = this.typedLine.slice(0, -1);
      }
    }
  }
}
