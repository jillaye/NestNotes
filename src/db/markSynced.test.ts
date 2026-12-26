import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import type { SQLiteDatabase } from "expo-sqlite";
import { markSynced } from "./markSynced.ts";

/** Minimal async shim over node:sqlite so the UPDATE runs without Expo. */
function fakeDb(sqlite: DatabaseSync): SQLiteDatabase {
  return {
    runAsync: async (sql: string, ...params: (string | number | null)[]) => {
      sqlite.prepare(sql).run(...params);
    },
  } as unknown as SQLiteDatabase;
}

/**
 * One pending row in each of the four (deleted_at, sync_status) states:
 *  - activePending:   deleted_at NULL,     pending
 *  - deletedPending:  deleted_at NOT NULL, pending
 *  - activeSynced:    deleted_at NULL,     synced (control)
 *  - deletedSynced:   deleted_at NOT NULL, synced (control)
 */
function seed(): DatabaseSync {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE observations (
      id TEXT PRIMARY KEY NOT NULL,
      deleted_at TEXT,
      sync_status TEXT NOT NULL DEFAULT 'pending'
    );
    INSERT INTO observations (id, deleted_at, sync_status) VALUES
      ('activePending',  NULL,                 'pending'),
      ('deletedPending', '2024-05-01T00:00:00.000Z', 'pending'),
      ('activeSynced',   NULL,                 'synced'),
      ('deletedSynced',  '2024-05-01T00:00:00.000Z', 'synced');
  `);
  return sqlite;
}

function status(sqlite: DatabaseSync, id: string): string {
  const row = sqlite
    .prepare("SELECT sync_status FROM observations WHERE id = ?")
    .get(id) as { sync_status: string };
  return row.sync_status;
}

describe("markSynced", () => {
  it("deleted: false marks only active rows as synced", async () => {
    const sqlite = seed();
    await markSynced(
      fakeDb(sqlite),
      ["activePending", "deletedPending"],
      false,
    );

    assert.equal(status(sqlite, "activePending"), "synced");
    // Deleted mid-upload: stays pending so the next Sync sends the delete.
    assert.equal(status(sqlite, "deletedPending"), "pending");
  });

  it("deleted: true marks only soft-deleted rows as synced", async () => {
    const sqlite = seed();
    await markSynced(
      fakeDb(sqlite),
      ["activePending", "deletedPending"],
      true,
    );

    assert.equal(status(sqlite, "deletedPending"), "synced");
    // Not deleted locally: the active upload batch owns this row.
    assert.equal(status(sqlite, "activePending"), "pending");
  });

  it("leaves rows not in the id list untouched", async () => {
    const sqlite = seed();
    await markSynced(fakeDb(sqlite), ["activePending"], false);
    await markSynced(fakeDb(sqlite), ["deletedPending"], true);

    assert.equal(status(sqlite, "activeSynced"), "synced");
    assert.equal(status(sqlite, "deletedSynced"), "synced");
  });

  it("is a no-op for an empty id list", async () => {
    const sqlite = seed();
    // Must not build `IN ()` (invalid SQL) or touch any row.
    await markSynced(fakeDb(sqlite), [], false);
    await markSynced(fakeDb(sqlite), [], true);
    assert.equal(status(sqlite, "activePending"), "pending");
  });
});
