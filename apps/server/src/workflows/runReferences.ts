// What a run touched, for a person reading the run. Anything that touches something calls
// `noteReference`; a new kind of thing is a new caller, and nothing else changes.
import { WorkflowReferenceKind } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import type { ReferenceInput, WorkflowStore } from "./WorkflowStore.ts";

/** Keeps what the step whose code is running touches, against that step. */
export class StepReferences extends Context.Service<
  StepReferences,
  { readonly note: (reference: ReferenceInput) => Effect.Effect<void> }
>()("t3/workflows/runReferences/StepReferences") {}

/** Keep that `runId` touched `reference`, from `step` or, with none, from what started it. */
export const noteFor = (
  store: WorkflowStore["Service"],
  runId: string,
  step: string | null,
  reference: ReferenceInput,
): Effect.Effect<void> =>
  store.referenceNoted(runId, step, reference).pipe(
    // Only for a person to read: a step must never fail or wait over it.
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not keep what a workflow run touched", {
        runId,
        step,
        kind: reference.kind,
        cause: Cause.pretty(cause),
      }),
    ),
  );

/** Keep that the running step touched `reference`. Outside a step it does nothing. */
export const noteReference = (reference: ReferenceInput): Effect.Effect<void> =>
  Effect.flatMap(Effect.serviceOption(StepReferences), (current) =>
    current._tag === "None" ? Effect.void : current.value.note(reference),
  );

/** Keep what `runId` is about, among what it touched too, so it opens as they do. */
export const subjectSet = (
  store: WorkflowStore["Service"],
  runId: string,
  subject: ReferenceInput,
): Effect.Effect<void> =>
  Effect.andThen(store.runSubject(runId, subject), noteFor(store, runId, null, subject));

export const stepReferences = (
  store: WorkflowStore["Service"],
  runId: string,
  step: string,
): Context.Context<StepReferences> =>
  Context.make(StepReferences, { note: (reference) => noteFor(store, runId, step, reference) });

/** What `subject` and `runs({ subject })` take: `{ threadId }` or a web address. */
export type SubjectInput = string | { readonly threadId: string };

const badSubject = (caller: string, message: string): never => {
  throw new Error(`${caller}: ${message}`);
};

const webAddress = (caller: string, text: string): string => {
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return badSubject(caller, `${JSON.stringify(text)} is not a web address.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return badSubject(caller, `${JSON.stringify(text)} is not a web address.`);
  }
  return parsed.toString();
};

export const subjectReference = (caller: string, value: SubjectInput): ReferenceInput => {
  if (typeof value === "string") {
    const url = webAddress(caller, value);
    return {
      kind: WorkflowReferenceKind.url,
      key: url,
      address: { url },
      title: "",
      url,
    };
  }
  if (
    typeof value === "object" &&
    value !== null &&
    "threadId" in value &&
    typeof value.threadId === "string" &&
    value.threadId.trim() !== ""
  ) {
    return {
      kind: WorkflowReferenceKind.thread,
      key: value.threadId,
      address: { threadId: value.threadId },
      title: "",
    };
  }
  return badSubject(caller, "subject takes `{ threadId }` or a web address.");
};
