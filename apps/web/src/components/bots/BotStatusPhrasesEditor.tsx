import {
  BOT_WORK_PHASES,
  type BotRecord,
  type BotStatusPhrases,
  type BotWorkPhase,
} from "@t3tools/contracts";
import {
  normalizeBotStatusPhrases,
  resolveEffectiveStatusPhrases,
} from "@t3tools/shared/botWorkStatus";
import { T, useGT } from "gt-react";
import { ChevronRightIcon, RefreshCwIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";

function serializePhaseDraft(bot: BotRecord, phase: BotWorkPhase): string {
  return resolveEffectiveStatusPhrases(bot, phase).join("、");
}

function buildDraftMap(bot: BotRecord): Record<BotWorkPhase, string> {
  return {
    starting: serializePhaseDraft(bot, "starting"),
    reading: serializePhaseDraft(bot, "reading"),
    editing: serializePhaseDraft(bot, "editing"),
    running_command: serializePhaseDraft(bot, "running_command"),
    thinking: serializePhaseDraft(bot, "thinking"),
    writing: serializePhaseDraft(bot, "writing"),
  };
}

function parseDraftMap(drafts: Record<BotWorkPhase, string>): BotStatusPhrases | undefined {
  const raw: Partial<Record<BotWorkPhase, string[]>> = {};
  for (const phase of BOT_WORK_PHASES) {
    const items = drafts[phase]
      .split(/[、，,;/\n]+/u)
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (items.length > 0) {
      raw[phase] = items;
    }
  }
  return normalizeBotStatusPhrases(raw);
}

export function BotStatusPhrasesEditor({
  bot,
  canEdit,
  onSave,
  onRegenerate,
}: {
  readonly bot: BotRecord;
  readonly canEdit: boolean;
  readonly onSave: (statusPhrases: BotStatusPhrases | null) => Promise<boolean>;
  readonly onRegenerate?:
    | (() => Promise<{ readonly ok: boolean; readonly error?: string }>)
    | undefined;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"idle" | "saving" | "resetting" | "regenerating">("idle");
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<BotWorkPhase, string>>(() => buildDraftMap(bot));
  const stamp = JSON.stringify([bot.id, bot.roleTitle ?? "", bot.statusPhrases ?? null]);
  const [syncedStamp, setSyncedStamp] = useState(stamp);
  if (stamp !== syncedStamp) {
    setSyncedStamp(stamp);
    setDrafts(buildDraftMap(bot));
    setError(null);
  }

  const phaseLabels: Record<BotWorkPhase, string> = {
    starting: gt("启动准备"),
    reading: gt("查阅资料"),
    editing: gt("修改内容"),
    running_command: gt("运行检查"),
    thinking: gt("思考推演"),
    writing: gt("撰写回复"),
  };

  const hasCustom = Boolean(bot.statusPhrases && Object.keys(bot.statusPhrases).length > 0);
  const baseline = buildDraftMap(bot);
  const dirty = BOT_WORK_PHASES.some((phase) => drafts[phase].trim() !== baseline[phase].trim());

  const handleSave = async () => {
    if (!canEdit || busy !== "idle") return;
    setError(null);
    const parsed = parseDraftMap(drafts);
    if (!parsed) {
      setError(gt("请至少保留一条有效状态文案。"));
      return;
    }
    setBusy("saving");
    const ok = await onSave(parsed);
    if (!ok) {
      setError(gt("保存状态文案失败，请重试。"));
    }
    setBusy("idle");
  };

  const handleReset = async () => {
    if (!canEdit || busy !== "idle") return;
    setError(null);
    setBusy("resetting");
    const ok = await onSave(null);
    if (!ok) {
      setError(gt("恢复角色默认失败，请重试。"));
    }
    setBusy("idle");
  };

  const handleRegenerate = async () => {
    if (!onRegenerate || busy !== "idle") return;
    setError(null);
    setBusy("regenerating");
    const result = await onRegenerate();
    if (!result.ok) {
      setError(result.error || gt("生成状态文案失败，请检查模型配置后重试。"));
    }
    setBusy("idle");
  };

  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="group/status-phrases px-3 py-2.5"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-2xs text-muted-foreground select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-1.5 font-medium">
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
          />
          <span>
            <T>工作状态文案</T>
          </span>
        </span>
        <span className="rounded-sm border border-border/70 bg-background px-1.5 py-0.5 text-3xs leading-none text-muted-foreground">
          {hasCustom ? <T>专属词库</T> : <T>角色默认</T>}
        </span>
      </summary>

      <div className="mt-2.5 space-y-2">
        <p className="text-3xs leading-relaxed text-muted-foreground">
          <T>每阶段填写 1~3 条短句，用「、」或逗号分隔；运行中会按真实动作自动匹配。</T>
        </p>

        <div className="space-y-1.5">
          {BOT_WORK_PHASES.map((phase) => {
            const inputId = `inspector-status-phrase-${phase}`;
            return (
              <div key={phase} className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-2">
                <label htmlFor={inputId} className="text-3xs text-muted-foreground">
                  {phaseLabels[phase]}
                </label>
                <input
                  id={inputId}
                  type="text"
                  disabled={!canEdit || busy !== "idle"}
                  value={drafts[phase]}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setDrafts((prev) => ({ ...prev, [phase]: value }));
                  }}
                  className="w-full min-w-0 rounded-md border border-border/70 bg-background px-2 py-1 text-2xs text-foreground outline-none focus:border-ring disabled:opacity-60"
                />
              </div>
            );
          })}
        </div>

        {error ? (
          <p role="alert" className="text-3xs text-destructive">
            {error}
          </p>
        ) : null}

        {canEdit ? (
          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
            {onRegenerate ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy !== "idle"}
                onClick={() => void handleRegenerate()}
              >
                <RefreshCwIcon className="size-3" />
                {busy === "regenerating" ? <T>生成中…</T> : <T>按当前人设重新生成</T>}
              </Button>
            ) : null}
            {hasCustom ? (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy !== "idle"}
                onClick={() => void handleReset()}
              >
                <RotateCcwIcon className="size-3" />
                {busy === "resetting" ? <T>恢复中…</T> : <T>恢复角色默认</T>}
              </Button>
            ) : null}
            <Button
              size="xs"
              disabled={!dirty || busy !== "idle"}
              onClick={() => void handleSave()}
            >
              {busy === "saving" ? <T>保存中…</T> : <T>保存文案</T>}
            </Button>
          </div>
        ) : null}
      </div>
    </details>
  );
}
