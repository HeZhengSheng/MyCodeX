import { OrchestrationV2ShellSnapshot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { StoredOrchestrationShellSnapshot } from "../platform/orchestrationCache.ts";

export const decodeShellSnapshot = Schema.decodeUnknownEffect(
  Schema.toCodecJson(OrchestrationV2ShellSnapshot),
);

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const decodeStoredShell = Schema.decodeUnknownEffect(StoredOrchestrationShellSnapshot);

export const decodeStoredShellSnapshot = Effect.fnUntraced(function* (raw: string) {
  const parsed = yield* decodeJson(raw);
  return yield* decodeStoredShell(parsed);
});
