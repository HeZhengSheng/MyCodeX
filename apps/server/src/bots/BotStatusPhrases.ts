import { BOT_WORK_PHASES, type BotRecord, type BotStatusPhrases } from "@t3tools/contracts";
import { normalizeBotStatusPhrases } from "@t3tools/shared/botWorkStatus";
import { extractJsonObject } from "@t3tools/shared/schemaJson";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const decodeRawPhrases = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      starting: Schema.optional(Schema.Array(Schema.String)),
      reading: Schema.optional(Schema.Array(Schema.String)),
      editing: Schema.optional(Schema.Array(Schema.String)),
      running_command: Schema.optional(Schema.Array(Schema.String)),
      thinking: Schema.optional(Schema.Array(Schema.String)),
      writing: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
);

export function botPersonaStamp(
  bot: Pick<BotRecord, "name" | "roleTitle" | "soul" | "evolvedSoul">,
): string {
  return JSON.stringify([bot.name, bot.roleTitle ?? "", bot.soul, bot.evolvedSoul ?? ""]);
}

export function buildStatusPhrasesPrompt(
  bot: Pick<BotRecord, "name" | "roleTitle" | "soul" | "evolvedSoul">,
): string {
  return [
    "请为以下数字员工生成一套侧边栏工作状态短句词库，贴合其岗位职责与说话性格。",
    "严格要求：",
    "1. 只返回一个 JSON 对象，不要 markdown 代码块或额外解释。",
    `2. 必须包含全部 6 个键：${BOT_WORK_PHASES.join(", ")}。`,
    "3. 每个键对应一个包含 2~3 条中文短句的数组。",
    "4. 每条短句不超过 12 个字，口吻自然克制、有角色辨识度，不带 emoji，不带具体文件名或参数。",
    "5. reading/editing/running_command 三个阶段末尾不要加省略号（界面会在后面拼 · 对象名）。",
    "6. 不要编写关于错误、暂停、排队、等待确认的俏皮话。",
    JSON.stringify({
      name: bot.name,
      roleTitle: bot.roleTitle ?? "",
      soul: bot.soul.slice(0, 1200),
      evolvedSoul: bot.evolvedSoul?.slice(0, 400) ?? "",
    }),
  ].join("\n");
}

export const parseGeneratedStatusPhrases = (
  rawText: string,
): Effect.Effect<BotStatusPhrases, string> =>
  decodeRawPhrases(extractJsonObject(rawText)).pipe(
    Effect.mapError(() => "Status phrases model returned invalid JSON output."),
    Effect.flatMap((parsed) => {
      const normalized = normalizeBotStatusPhrases(parsed, {
        maxLength: 14,
        maxPerPhase: 3,
      });
      if (!normalized) {
        return Effect.fail("Status phrases output was empty after normalization.");
      }
      return Effect.succeed(normalized);
    }),
  );
