import type {
  BotEvolutionEvent,
  BotEvolutionEventSummary,
  BotMemoryCategory,
  BotMemoryEntry,
  BotUpsertMemoryInput,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { BrainIcon, ChevronRightIcon, HistoryIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";

export const memoryCategories = ["preference", "correction", "workflow", "fact"] as const;

export function useBotGrowthLabels() {
  const gt = useGT();
  return {
    categories: {
      preference: gt("Preference"),
      correction: gt("Correction"),
      workflow: gt("Workflow"),
      fact: gt("Fact"),
    },
    sources: {
      realtime_tool: gt("Learned in chat"),
      reflection: gt("Conversation reflection"),
      manual: gt("Manual"),
      seed: gt("System"),
    },
    triggers: {
      realtime_tool: gt("Learned in chat"),
      auto_reflection: gt("Automatic reflection"),
      manual_reflection: gt("Manual reflection"),
      manual_edit: gt("Manual edit"),
    },
  };
}

export function BotMemoryForm({
  memory,
  onCancel,
  onSave,
}: {
  readonly memory: BotMemoryEntry | null;
  readonly onCancel: () => void;
  readonly onSave: (input: Omit<BotUpsertMemoryInput, "botId">) => Promise<boolean>;
}) {
  const id = useId();
  const { categories } = useBotGrowthLabels();
  const [text, setText] = useState(memory?.text ?? "");
  const [category, setCategory] = useState<BotMemoryCategory>(memory?.category ?? "preference");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async () => {
    setSaving(true);
    const ok = await onSave({
      text: text.trim(),
      category,
      ...(memory ? { memoryId: memory.id } : {}),
    });
    setSaving(false);
    if (ok) onCancel();
    else setFailed(true);
  };

  return (
    <form
      className="space-y-2.5 rounded-2xl border border-border/80 bg-card p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim() && !saving) void save();
      }}
    >
      <div className="space-y-1">
        <Label htmlFor={id}>
          <T>Memory text</T>
        </Label>
        <Textarea
          id={id}
          value={text}
          required
          rows={3}
          maxLength={500}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={id + "-category"}>
          <T>Category</T>
        </Label>
        <select
          id={id + "-category"}
          value={category}
          className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-xs text-foreground outline-none focus-visible:border-ring"
          onChange={(event) =>
            setCategory(
              memoryCategories.find((value) => value === event.target.value) ?? "preference",
            )
          }
        >
          {memoryCategories.map((value) => (
            <option key={value} value={value}>
              {categories[value]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" size="xs" variant="ghost" disabled={saving} onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" size="xs" disabled={saving || !text.trim()}>
          <T>Save memory</T>
        </Button>
      </div>
      {failed && (
        <p role="alert" className="text-destructive">
          <T>Could not save the memory.</T>
        </p>
      )}
    </form>
  );
}

function GrowthChangeCount({ event }: { readonly event: BotEvolutionEventSummary }) {
  const gt = useGT();
  return (
    <span>
      {[
        event.memoryChanges > 0 && gt("{count} memory changes", { count: event.memoryChanges }),
        event.knowledgeChanges > 0 &&
          gt("{count} knowledge changes", { count: event.knowledgeChanges }),
        event.soulChanged && gt("SOUL update"),
      ]
        .filter(Boolean)
        .join(" · ")}
    </span>
  );
}

export function BotGrowthNotice({
  event,
  onView,
  onRevert,
}: {
  readonly event: BotEvolutionEventSummary;
  readonly onView: () => void;
  readonly onRevert?: () => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={onView}
        className="bot-growth-pill inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-xs text-foreground/85 transition-colors hover:text-foreground"
      >
        <BrainIcon
          aria-hidden
          style={{ color: "var(--bot-accent, var(--primary))" }}
          className="size-3.5 shrink-0"
        />
        <GrowthChangeCount event={event} />
        <ChevronRightIcon aria-hidden className="size-3 shrink-0 opacity-70" />
      </button>
      {event.revertedAt ? (
        <span className="text-2xs text-muted-foreground">
          <T>Reverted</T>
        </span>
      ) : (
        onRevert && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setFailed(false);
              void onRevert()
                .then((ok) => setFailed(!ok))
                .finally(() => setBusy(false));
            }}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            <RotateCcwIcon aria-hidden className="size-3" />
            <T>Undo growth change</T>
          </button>
        )
      )}
      {failed && (
        <p role="alert" className="basis-full text-xs text-destructive">
          <T>Could not undo the change. Check for newer changes to the same item.</T>
        </p>
      )}
    </div>
  );
}

function GrowthEventDetails({ event }: { readonly event: BotEvolutionEvent }) {
  const gt = useGT();
  return (
    <div className="space-y-2">
      {event.changes.map((change) => (
        <section key={change.target + change.id} className="space-y-1">
          <h3 className="text-2xs font-medium text-muted-foreground">
            {change.target === "memory" ? gt("Memory") : change.id}
          </h3>
          <div className="space-y-1 rounded-xl bg-background px-2.5 py-2 text-xs leading-relaxed">
            {change.before !== null && (
              <div className="whitespace-pre-wrap wrap-break-word text-destructive/85 line-through">
                {typeof change.before === "string" ? change.before : change.before.text}
              </div>
            )}
            {change.after !== null && (
              <div className="whitespace-pre-wrap wrap-break-word text-success">
                {typeof change.after === "string" ? change.after : change.after.text}
              </div>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

export function BotGrowthTimeline({
  events,
  requestedEventId,
  autoEnabled,
  evolvedSoul,
  onToggleAutoEvolution,
  onClearEvolvedSoul,
  onReflect,
  onRead,
  onRevert,
}: {
  readonly events: ReadonlyArray<BotEvolutionEventSummary>;
  readonly requestedEventId?: string;
  readonly autoEnabled: boolean;
  readonly evolvedSoul?: string | undefined;
  readonly onToggleAutoEvolution?: ((enabled: boolean) => Promise<boolean>) | undefined;
  readonly onClearEvolvedSoul?: (() => Promise<boolean>) | undefined;
  readonly onReflect?: () => Promise<boolean | null>;
  readonly onRead: (id: string) => Promise<BotEvolutionEvent | null>;
  readonly onRevert?: (id: string) => Promise<boolean>;
}) {
  const { triggers } = useBotGrowthLabels();
  const gt = useGT();
  const [working, setWorking] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [report, setReport] = useState<string>();
  const [opened, setOpened] = useState<string | undefined>(requestedEventId);

  const runReflect = async () => {
    if (!onReflect) return;
    setWorking(true);
    setReport(undefined);
    const result = await onReflect();
    setReport(
      result === null
        ? gt("Reflection failed. Check the selected model.")
        : result
          ? gt("Reflection saved its changes.")
          : gt("No new growth changes."),
    );
    setWorking(false);
  };

  return (
    <div className="space-y-4">
      {/* Prototype Card 1: Auto-Evolution Switch */}
      <div className="overflow-hidden rounded-2xl border border-border/70 bg-card">
        <div className="flex items-center justify-between gap-2.5 px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-6.5 shrink-0 place-items-center rounded-md border border-border/50 bg-background text-foreground/80">
              <HistoryIcon className="size-3.5" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-foreground">
                {autoEnabled ? <T>对话后自动反思与进化</T> : <T>自动反思与进化（已关闭）</T>}
              </div>
              <div className="truncate text-2xs text-muted-foreground">
                <T>自动提炼纠错与偏好写入长期规范</T>
              </div>
            </div>
          </div>
          {onToggleAutoEvolution ? (
            <Switch
              checked={autoEnabled}
              aria-label={gt("Automatic growth")}
              onCheckedChange={(checked) => void onToggleAutoEvolution(checked)}
            />
          ) : (
            <span className="shrink-0 text-2xs text-muted-foreground">
              {autoEnabled ? <T>已开启</T> : <T>已关闭</T>}
            </span>
          )}
        </div>
      </div>

      {/* Prototype Card 2: Evolved SOUL + Reflect Now */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 px-1.5">
          <span className="text-2xs font-semibold text-muted-foreground">
            <T>已学习的隐式规范（Evolved SOUL）</T>
          </span>
          <div className="flex items-center gap-1.5">
            {evolvedSoul && onClearEvolvedSoul ? (
              <button
                type="button"
                disabled={clearing}
                onClick={async () => {
                  setClearing(true);
                  await onClearEvolvedSoul();
                  setClearing(false);
                }}
                className="h-6 cursor-pointer rounded-full px-2 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
              >
                <T>清空</T>
              </button>
            ) : null}
            {onReflect ? (
              <button
                type="button"
                disabled={working}
                onClick={() => void runReflect()}
                className="h-6 cursor-pointer rounded-full bg-accent px-2.5 text-2xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
              >
                {working ? <T>Reflecting…</T> : <T>Reflect now</T>}
              </button>
            ) : null}
          </div>
        </div>
        <div className="rounded-2xl border border-border/70 bg-card px-3 py-2.5 text-xs leading-relaxed">
          {evolvedSoul ? (
            <div className="whitespace-pre-wrap text-foreground/90">{evolvedSoul}</div>
          ) : (
            <div className="text-muted-foreground/75">
              <T>尚未沉淀自动学习规范</T>
            </div>
          )}
        </div>
        {report && (
          <p role="status" className="px-1.5 text-2xs text-muted-foreground">
            {report}
          </p>
        )}
      </div>

      {/* Prototype Card 3: Growth History Timeline */}
      <div className="space-y-1.5">
        <div className="px-1.5 text-2xs font-semibold text-muted-foreground">
          <T>成长记录时间线</T>
        </div>
        <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/70 bg-card">
          {events.length === 0 ? (
            <p className="px-3 py-6 text-center text-muted-foreground/80">
              <T>No growth history yet.</T>
            </p>
          ) : (
            events.map((event) => {
              const isOpen = opened === event.id;
              return (
                <div className="px-3 py-2.5" key={event.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpened(isOpen ? undefined : event.id)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
                  >
                    <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                      <ChevronRightIcon
                        className={cn(
                          "size-3.5 shrink-0 text-muted-foreground transition-transform",
                          isOpen && "rotate-90",
                        )}
                      />
                      <span className="truncate">{triggers[event.trigger]}</span>
                    </span>
                    <time
                      className="shrink-0 text-2xs text-muted-foreground/80 tabular-nums"
                      dateTime={event.createdAt}
                    >
                      {event.createdAt.slice(0, 10)}
                    </time>
                  </button>
                  <div className="mt-1 pl-5 text-2xs text-muted-foreground">
                    <GrowthChangeCount event={event} />
                  </div>
                  {isOpen && (
                    <GrowthEventContent event={event} onRead={onRead} onRevert={onRevert} />
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

function GrowthEventContent({
  event,
  onRead,
  onRevert,
}: {
  readonly event: BotEvolutionEventSummary;
  readonly onRead: (id: string) => Promise<BotEvolutionEvent | null>;
  readonly onRevert: ((id: string) => Promise<boolean>) | undefined;
}) {
  const [details, setDetails] = useState<BotEvolutionEvent | null>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const read = useEffectEvent((id: string) => onRead(id));

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- load the selected event from the server when its disclosure opens
  useEffect(() => {
    let active = true;
    void read(event.id).then((result) => {
      if (active) setDetails(result);
    });
    return () => {
      active = false;
    };
  }, [event.id]);
  return (
    <div className="space-y-2 pt-2.5 pl-5">
      {details && <GrowthEventDetails event={details} />}
      {details === undefined && (
        <p role="status" className="text-2xs text-muted-foreground">
          <T>Loading growth record…</T>
        </p>
      )}
      {details === null && (
        <p role="alert" className="text-2xs text-destructive">
          <T>Could not load the growth record.</T>
        </p>
      )}
      <div className="flex justify-end">
        {event.revertedAt ? (
          <span className="text-2xs text-muted-foreground">
            <T>Reverted</T>
          </span>
        ) : (
          onRevert && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setFailed(!(await onRevert(event.id)));
                setBusy(false);
              }}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <RotateCcwIcon aria-hidden className="size-3" />
              <T>Undo growth change</T>
            </button>
          )
        )}
      </div>
      {failed && (
        <p role="alert" className="text-2xs text-destructive">
          <T>Could not undo the change. Check for newer changes to the same item.</T>
        </p>
      )}
    </div>
  );
}
