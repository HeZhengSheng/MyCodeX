import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const T3_AGENTS_FILE_NAME = "AGENTS.md";
export const T3_SOUL_FILE_NAME = "SOUL.md";
export const T3_PROJECT_AGENTS_RELATIVE_PATH = `.t3/${T3_AGENTS_FILE_NAME}`;
export const T3_PROJECT_SOUL_RELATIVE_PATH = `.t3/${T3_SOUL_FILE_NAME}`;

export const ServerGetAgentInstructionsInput = Schema.Struct({
  workspaceRoot: Schema.optionalKey(TrimmedNonEmptyString),
});
export type ServerGetAgentInstructionsInput = typeof ServerGetAgentInstructionsInput.Type;

export const ServerSaveAgentInstructionsInput = Schema.Struct({
  workspaceRoot: Schema.optionalKey(TrimmedNonEmptyString),
  agents: Schema.optionalKey(Schema.String),
  soul: Schema.optionalKey(Schema.String),
});
export type ServerSaveAgentInstructionsInput = typeof ServerSaveAgentInstructionsInput.Type;

export const ServerAgentInstructions = Schema.Struct({
  agentsPath: TrimmedNonEmptyString,
  soulPath: TrimmedNonEmptyString,
  agents: Schema.String,
  soul: Schema.String,
  agentsExists: Schema.Boolean,
  soulExists: Schema.Boolean,
});
export type ServerAgentInstructions = typeof ServerAgentInstructions.Type;

export class AgentInstructionsError extends Schema.TaggedError<AgentInstructionsError>()(
  "AgentInstructionsError",
  {
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}
