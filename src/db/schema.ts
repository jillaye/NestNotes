import type { SQLiteDatabase } from "expo-sqlite";

/**
 * Current schema version (the target `PRAGMA user_version`).
 *
 * ponytail: CREATE_SCHEMA_SQL is frozen as the shipped schema (v6 — dev DBs
 * already sit at 6 and hold exactly this schema). Do not edit it. To change the
 * schema, append a step to MIGRATIONS and bump SCHEMA_VERSION. On init, every
 * step above the DB's stored `user_version` runs in order and the loop falls
 * through, so an install several versions behind still catches up.
 */
const SCHEMA_VERSION = 6;

/** Version 6: the schema shipped in the first Play release. Frozen. */
const CREATE_SCHEMA_SQL = `
  CREATE TABLE collections (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    sync_status TEXT NOT NULL DEFAULT 'pending'
  );

  CREATE TABLE nest_boxes (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    properties_json TEXT,
    created_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    sync_status TEXT NOT NULL DEFAULT 'pending'
  );

  -- One box can be on any number of routes; the join carries the pairings.
  CREATE TABLE assignment_boxes (
    collection_id TEXT NOT NULL REFERENCES collections(id),
    nest_box_id   TEXT NOT NULL REFERENCES nest_boxes(id),
    PRIMARY KEY (collection_id, nest_box_id)
  );

  CREATE TABLE observations (
    id TEXT PRIMARY KEY NOT NULL,
    nest_box_id TEXT NOT NULL REFERENCES nest_boxes(id),
    kind TEXT NOT NULL CHECK(kind IN ('nest', 'box', 'legacy')),
    observed_on TEXT,
    inspector TEXT NOT NULL,
    nests INTEGER,
    eggs INTEGER,
    chicks INTEGER,
    cleaned_out INTEGER NOT NULL DEFAULT 0,
    box_not_found INTEGER NOT NULL DEFAULT 0,
    box_gone_pole_present INTEGER NOT NULL DEFAULT 0,
    pole_cut_down INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    sync_status TEXT NOT NULL DEFAULT 'pending'
  );

  CREATE TABLE app_state (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );

  CREATE INDEX idx_assignment_boxes_nest_box_id ON assignment_boxes(nest_box_id);
  CREATE INDEX idx_observations_nest_box_id ON observations(nest_box_id);
`;

/** Drop children before parents so foreign keys never block the reset. */
const DROP_SCHEMA_SQL = `
  DROP TABLE IF EXISTS assignment_boxes;
  DROP TABLE IF EXISTS observations;
  DROP TABLE IF EXISTS nest_boxes;
  DROP TABLE IF EXISTS collections;
  DROP TABLE IF EXISTS app_state;
`;

/**
 * Append-only migration steps; each moves the DB to its `version`. A fresh
 * install (user_version 0) runs step 6, an install at 6 runs nothing, and a
 * later step 7 runs alone on a v6 install but after step 6 on a fresh one.
 */
const MIGRATIONS: { version: number; sql: string }[] = [
  { version: 6, sql: CREATE_SCHEMA_SQL },
];

/** Versions written by dev rebuilds before the schema was frozen. */
const PRE_RELEASE_VERSION = 6;

export async function migrateDbIfNeeded(db: SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>(
    "PRAGMA user_version",
  );
  let version = row?.user_version ?? 0;

  // PRAGMAs must run on every connection (not persisted in the DB file)
  await db.execAsync("PRAGMA journal_mode = WAL");
  await db.execAsync("PRAGMA foreign_keys = ON");

  // ponytail: dev-only bridge. DBs from before the freeze sit at user_version
  // 1..5 with an unshipped schema (deleted tables still exist), so a CREATE
  // step would collide. Wipe them once and start from 0; no released install
  // can be in this range, so this stays a no-op after v6.
  if (version > 0 && version < PRE_RELEASE_VERSION) {
    await db.execAsync(DROP_SCHEMA_SQL);
    version = 0;
  }

  if (version < SCHEMA_VERSION) {
    for (const step of MIGRATIONS) {
      if (version < step.version) {
        await db.execAsync(step.sql);
        version = step.version;
      }
    }
    await db.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }
}