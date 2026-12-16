import type { DesktopAgentAppNotesMap } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";

const MAX_APP_NOTES_APPS = 10;
const MAX_APP_NOTES_PER_APP = 5;
const MAX_APP_NOTE_LENGTH = 240;

const NotesFileSchema = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Array(Schema.String)),
);
const decodeNotesFile = Schema.decodeUnknownEffect(NotesFileSchema);
const encodeNotesFile = Schema.encodeEffect(NotesFileSchema);

export class AppNotesError extends Schema.TaggedError<AppNotesError>()("AppNotesError", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

export class AppNotesStore extends Context.Service<
  AppNotesStore,
  {
    readonly list: Effect.Effect<DesktopAgentAppNotesMap>;
    readonly forApp: (appName: string | null | undefined) => Effect.Effect<ReadonlyArray<string>>;
    readonly add: (
      appName: string,
      note: string,
    ) => Effect.Effect<DesktopAgentAppNotesMap, AppNotesError>;
    readonly remove: (appName: string) => Effect.Effect<DesktopAgentAppNotesMap>;
    readonly clear: Effect.Effect<DesktopAgentAppNotesMap>;
  }
>()("t3/desktopAgent/appNotes/AppNotesStore") {}

function normalizeAppKey(name: string): string {
  return name
    .trim()
    .replace(/\.exe$/i, "")
    .toLowerCase();
}

const make = Effect.fn("desktopAgent.appNotes.make")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filePath = path.join(config.stateDir, "desktop-agent-app-notes.json");

  const readMap = Effect.gen(function* () {
    const exists = yield* fs.exists(filePath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return {} as Record<string, ReadonlyArray<string>>;
    const raw = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => "{}"));
    return yield* decodeNotesFile(raw).pipe(
      Effect.orElseSucceed(() => ({}) as Record<string, ReadonlyArray<string>>),
    );
  });

  const writeMap = Effect.fn("desktopAgent.appNotes.writeMap")(function* (
    data: Record<string, ReadonlyArray<string>>,
  ) {
    const json = yield* encodeNotesFile(data);
    yield* fs.makeDirectory(path.dirname(filePath), { recursive: true });
    yield* fs.writeFileString(filePath, json);
  }, Effect.orDie);

  return AppNotesStore.of({
    list: readMap,
    forApp: Effect.fn("desktopAgent.appNotes.forApp")(function* (appName) {
      if (!appName) return [];
      const key = normalizeAppKey(appName);
      if (!key) return [];
      const map = yield* readMap;
      const found = Object.entries(map).find(([k]) => normalizeAppKey(k) === key);
      return found ? found[1] : [];
    }),
    add: Effect.fn("desktopAgent.appNotes.add")(function* (appName, note) {
      const trimmedApp = appName.trim();
      const trimmedNote = note.trim();
      if (!trimmedApp) return yield* new AppNotesError({ reason: "App name cannot be empty." });
      if (!trimmedNote) return yield* new AppNotesError({ reason: "Note cannot be empty." });
      if (trimmedNote.length > MAX_APP_NOTE_LENGTH) {
        return yield* new AppNotesError({
          reason: `Note cannot exceed ${MAX_APP_NOTE_LENGTH} characters.`,
        });
      }
      const map = yield* readMap;
      const key = normalizeAppKey(trimmedApp);
      const existingEntry = Object.entries(map).find(([k]) => normalizeAppKey(k) === key);
      const storedKey = existingEntry ? existingEntry[0] : trimmedApp;
      if (!existingEntry && Object.keys(map).length >= MAX_APP_NOTES_APPS) {
        return yield* new AppNotesError({
          reason: `App notes are limited to ${MAX_APP_NOTES_APPS} apps; remove one first.`,
        });
      }
      const current = map[storedKey] ?? [];
      if (current.includes(trimmedNote)) {
        return yield* new AppNotesError({ reason: `${storedKey} already has that note.` });
      }
      if (current.length >= MAX_APP_NOTES_PER_APP) {
        return yield* new AppNotesError({
          reason: `${storedKey} already has ${MAX_APP_NOTES_PER_APP} notes.`,
        });
      }
      const next = { ...map, [storedKey]: [...current, trimmedNote] };
      yield* writeMap(next);
      return next;
    }),
    remove: Effect.fn("desktopAgent.appNotes.remove")(function* (appName) {
      const key = normalizeAppKey(appName);
      const map = yield* readMap;
      const next: Record<string, ReadonlyArray<string>> = {};
      for (const [k, v] of Object.entries(map)) {
        if (normalizeAppKey(k) !== key) next[k] = v;
      }
      yield* writeMap(next);
      return next;
    }),
    clear: Effect.gen(function* () {
      yield* fs.remove(filePath).pipe(Effect.ignore);
      return {};
    }),
  });
});

export const layer = Layer.effect(AppNotesStore, make());
