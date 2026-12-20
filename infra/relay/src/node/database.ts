// Local Postgres in place of Hyperdrive + PlanetScale: the same drizzle `effect-postgres` database
// the Worker opens, over a long-lived `@effect/sql-pg` pool.
import * as PgClient from "@effect/sql-pg/PgClient";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { migrate } from "drizzle-orm/effect-postgres/migrator";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as Redacted from "effect/Redacted";

import * as RelayDb from "../db.ts";

const MIGRATIONS_TABLE = "relay_migrations";

export interface DatabaseSettings {
  readonly databaseUrl: Redacted.Redacted<string>;
  readonly databasePoolMax: number;
  readonly migrationsDir: string | undefined;
}

/** Migrations ship beside the bundle (`dist-node/migrations/postgres`) unless overridden. */
export const resolveMigrationsDir = Effect.fn("RelayDatabase.resolveMigrationsDir")(function* (
  settings: DatabaseSettings,
) {
  if (settings.migrationsDir !== undefined) return settings.migrationsDir;
  const path = yield* Path.Path;
  return yield* path.fromFileUrl(new URL("./migrations/postgres/", import.meta.url));
});

/** Provides `RelayDb` and `RelayTransactions`. */
export const layer = (settings: DatabaseSettings) => {
  const layerDb = Layer.effect(RelayDb.RelayDb, PgDrizzle.makeWithDefaults()).pipe(
    Layer.provide(
      PgClient.layer({
        url: settings.databaseUrl,
        maxConnections: settings.databasePoolMax,
        applicationName: "microcode-relay",
      }),
    ),
  );
  return Layer.merge(layerDb, RelayDb.RelayTransactions.layer.pipe(Layer.provide(layerDb)));
};

export const runMigrations = Effect.fn("RelayDatabase.runMigrations")(function* (
  settings: DatabaseSettings,
) {
  const db = yield* RelayDb.RelayDb;
  const migrationsFolder = yield* resolveMigrationsDir(settings);
  yield* Effect.logInfo("Applying relay migrations", { migrationsFolder });
  yield* migrate(db, { migrationsFolder, migrationsTable: MIGRATIONS_TABLE });
  yield* Effect.logInfo("Relay migrations are up to date");
});
