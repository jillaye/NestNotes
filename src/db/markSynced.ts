import type { SQLiteDatabase } from "expo-sqlite";

/**
 * Flip pending observations to synced in one statement (ids are local uuids).
 *
 * The `deleted_at` guard only matches rows still in the state that was uploaded.
 * A note deleted while its upload was in flight stays 'pending', so its delete
 * goes out on the next Sync instead of being marked synced and never sent.
 *
 * Lives in its own module (no Supabase or native imports) so `node --test` can
 * run it against an in-memory SQLite DB.
 */
export async function markSynced(
  db: SQLiteDatabase,
  ids: string[],
  deleted: boolean,
): Promise<void> {
  if (ids.length === 0) return; // `IN ()` is invalid SQL
  await db.runAsync(
    `UPDATE observations SET sync_status = 'synced'
     WHERE id IN (${ids.map(() => "?").join(", ")})
       AND deleted_at IS ${deleted ? "NOT NULL" : "NULL"}`,
    ...ids,
  );
}
