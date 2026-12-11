import type {
  BotEvolutionEvent,
  BotEvolutionEventSummary,
  BotMemoryCategory,
  BotMemoryEntry,
  BotUpsertMemoryInput,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useEffect, useEffectEvent, useId, useState } from "react";

import { Button } from "../ui/button";
import { Label } from "../ui/label";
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
      className="space-y-2 rounded-lg border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim() && !saving) void save();
      }}
    >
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
      <Label htmlFor={id + "-category"}>
        <T>Category</T>
      </Label>
      <select
        id={id + "-category"}
        value={category}
        className="w-full rounded-md border bg-background px-2 py-1"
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
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-2 py-1 text-xs text-muted-foreground">
      <GrowthChangeCount event={event} />
      <Button variant="ghost" size="xs" onClick={onView}>
        <T>View changes</T>
      </Button>
      {event.revertedAt ? (
        <T>Reverted</T>
      ) : (
        onRevert && (
          <Button
            variant="ghost"
            size="xs"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setFailed(false);
              void onRevert()
                .then((ok) => setFailed(!ok))
                .finally(() => setBusy(false));
            }}
          >
            <T>Undo growth change</T>
          </Button>
        )
      )}
      {failed && (
        <p role="alert" className="basis-full text-destructive">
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
        <section key={change.target + change.id} className="space-y-1 rounded-md border p-2">
          <h3 className="font-medium">{change.target === "memory" ? gt("Memory") : change.id}</h3>
          <div className="space-y-1">
            {change.before !== null && (
              <div className="rounded bg-destructive/10 p-1.5">
                <p className="text-muted-foreground">
                  <T>Before</T>
                </p>
                <div className="whitespace-pre-wrap wrap-break-word">
                  {typeof change.before === "string" ? change.before : change.before.text}
                </div>
              </div>
            )}
            {change.after !== null && (
              <div className="rounded bg-primary/10 p-1.5">
                <p className="text-muted-foreground">
                  <T>After</T>
                </p>
                <div className="whitespace-pre-wrap wrap-break-word">
                  {typeof change.after === "string" ? change.after : change.after.text}
                </div>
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
  onReflect,
  onRead,
  onRevert,
}: {
  readonly events: ReadonlyArray<BotEvolutionEventSummary>;
  readonly requestedEventId?: string;
  readonly autoEnabled: boolean;
  readonly onReflect?: () => Promise<boolean | null>;
  readonly onRead: (id: string) => Promise<BotEvolutionEvent | null>;
  readonly onRevert?: (id: string) => Promise<boolean>;
}) {
  const { triggers } = useBotGrowthLabels();
  const gt = useGT();
  const [working, setWorking] = useState(false);
  const [report, setReport] = useState<string>();
  const [opened, setOpened] = useState<string | undefined>(requestedEventId);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground">
          {autoEnabled ? <T>Automatic growth on</T> : <T>Automatic growth off</T>}
        </span>
        {onReflect && (
          <Button
            size="xs"
            variant="outline"
            disabled={working}
            onClick={async () => {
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
            }}
          >
            {working ? <T>Reflecting…</T> : <T>Reflect now</T>}
          </Button>
        )}
      </div>
      {report && (
        <p role="status" className="text-muted-foreground">
          {report}
        </p>
      )}
      {events.length === 0 && (
        <p className="py-3 text-muted-foreground">
          <T>No growth history yet.</T>
        </p>
      )}
      {events.map((event) => (
        <div className="rounded-lg border p-2" key={event.id}>
          <div className="flex items-center justify-between gap-2">
            <Button
              variant="ghost"
              size="xs"
              aria-expanded={opened === event.id}
              onClick={() => setOpened(opened === event.id ? undefined : event.id)}
            >
              <span>
                {triggers[event.trigger]} · <GrowthChangeCount event={event} />
              </span>
            </Button>
            <time className="shrink-0 text-muted-foreground" dateTime={event.createdAt}>
              {event.createdAt.slice(0, 10)}
            </time>
          </div>
          {opened === event.id && (
            <GrowthEventContent event={event} onRead={onRead} onRevert={onRevert} />
          )}
        </div>
      ))}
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
    <div className="space-y-2 pt-2">
      {details && <GrowthEventDetails event={details} />}
      {details === undefined && (
        <p role="status">
          <T>Loading growth record…</T>
        </p>
      )}
      {details === null && (
        <p role="alert">
          <T>Could not load the growth record.</T>
        </p>
      )}
      {event.revertedAt ? (
        <T>Reverted</T>
      ) : (
        onRevert && (
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setFailed(!(await onRevert(event.id)));
              setBusy(false);
            }}
          >
            <T>Undo growth change</T>
          </Button>
        )
      )}
      {failed && (
        <p role="alert" className="text-destructive">
          <T>Could not undo the change. Check for newer changes to the same item.</T>
        </p>
      )}
    </div>
  );
}
