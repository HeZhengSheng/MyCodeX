import * as NodeURL from "node:url";
import * as PgClient from "@effect/sql-pg/PgClient";
import { makeWithDefaults } from "drizzle-orm/effect-postgres";
import { migrate } from "drizzle-orm/effect-postgres/migrator";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

await Effect.runPromise(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("DATABASE_URL");
    const migrationsFolder = NodeURL.fileURLToPath(
      new URL("../migrations/postgres", import.meta.url),
    );

    yield* Effect.gen(function* () {
      const db = yield* makeWithDefaults();
      yield* migrate(db, { migrationsFolder, migrationsTable: "relay_migrations" });
    }).pipe(Effect.provide(PgClient.layer({ url })));
  }),
);
