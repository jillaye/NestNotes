import type { SQLiteDatabase } from "expo-sqlite";
import { supabase } from "@/db/supabase";
import { toLocalRows, type ServerAssignment } from "@/lib/sync";
import type { User } from "@/types";

export interface PullResult {
  collections: number;
  boxes: number;
}

/**
 * Download the routes assigned to `user` into local SQLite.
 *
 * One request, then one transaction that upserts everything and removes what
 * the server no longer lists. Boxes and routes are server-owned, so their local
 * rows are overwritten; notes still waiting to upload are never touched. This
 * is why the phone has no delete button — deleting a route in the admin page
 * reaches the phone on the next Sync.
 */
export async function pullAssignments(
  db: SQLiteDatabase,
  user: User,
): Promise<PullResult> {
  const { data, error } = await supabase
    .from("assignments")
    .select(
      "id, name, created_by, created_at, updated_at, " +
        "assignment_boxes(nest_box_id), nest_boxes(*, observations(*))",
    )
    .eq("assigned_to", user.id)
    .is("deleted_at", null);
  if (error) throw error;

  const rows = toLocalRows((data ?? []) as unknown as ServerAssignment[]);
  const ts = new Date().toISOString();

  await db.withTransactionAsync(async () => {
    for (const c of rows.collections) {
      await db.runAsync(
        `INSERT INTO collections (id, name, created_at, created_by, updated_at, deleted_at, sync_status)
         VALUES (?, ?, ?, ?, ?, NULL, 'synced')
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, created_by = excluded.created_by, deleted_at = NULL`,
        c.id,
        c.name,
        c.created_at,
        c.created_by,
        c.updated_at,
      );
    }

    for (const b of rows.boxes) {
      await db.runAsync(
        `INSERT INTO nest_boxes (id, name, latitude, longitude, properties_json, created_by, updated_at, deleted_at, sync_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'synced')
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, latitude = excluded.latitude,
           longitude = excluded.longitude, properties_json = excluded.properties_json,
           created_by = excluded.created_by, updated_at = excluded.updated_at, deleted_at = NULL`,
        b.id,
        b.name,
        b.latitude,
        b.longitude,
        b.properties_json,
        b.created_by,
        b.updated_at,
      );
    }

    for (const p of rows.assignmentBoxes) {
      await db.runAsync(
        `INSERT INTO assignment_boxes (collection_id, nest_box_id) VALUES (?, ?)
         ON CONFLICT(collection_id, nest_box_id) DO NOTHING`,
        p.collection_id,
        p.nest_box_id,
      );
    }

    for (const o of rows.observations) {
      // The upsert's WHERE keeps a local note that is still waiting to upload:
      // it only overwrites a row the phone has already synced.
      await db.runAsync(
        `INSERT INTO observations (id, nest_box_id, kind, observed_on, inspector, nests, eggs, chicks,
           cleaned_out, box_not_found, box_gone_pole_present, pole_cut_down, notes, created_by, updated_at, deleted_at, sync_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'synced')
         ON CONFLICT(id) DO UPDATE SET nest_box_id = excluded.nest_box_id, kind = excluded.kind,
           observed_on = excluded.observed_on, inspector = excluded.inspector, nests = excluded.nests,
           eggs = excluded.eggs, chicks = excluded.chicks, cleaned_out = excluded.cleaned_out,
           box_not_found = excluded.box_not_found, box_gone_pole_present = excluded.box_gone_pole_present,
           pole_cut_down = excluded.pole_cut_down, notes = excluded.notes, created_by = excluded.created_by,
           updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
         WHERE observations.sync_status = 'synced'`,
        o.id,
        o.nest_box_id,
        o.kind,
        o.observed_on,
        o.inspector,
        o.nests,
        o.eggs,
        o.chicks,
        o.cleaned_out,
        o.box_not_found,
        o.box_gone_pole_present,
        o.pole_cut_down,
        o.notes,
        o.created_by,
        o.updated_at,
      );
    }

    // Soft-delete routes the server no longer lists, unless a route still holds
    // a note waiting to upload (that keeps the note reachable until it pushes).
    // Runs before the pairing cleanup so the guard can still see the boxes.
    const ids = rows.collections.map((c) => c.id);
    const notReturned =
      ids.length > 0 ? `AND id NOT IN (${ids.map(() => "?").join(", ")})` : "";
    await db.runAsync(
      `UPDATE collections SET deleted_at = ?, updated_at = ?
       WHERE deleted_at IS NULL ${notReturned}
         AND NOT EXISTS (
           SELECT 1 FROM observations o
           JOIN assignment_boxes ab ON ab.nest_box_id = o.nest_box_id
           WHERE ab.collection_id = collections.id AND o.sync_status = 'pending'
         )`,
      ts,
      ts,
      ...ids,
    );

    // Drop local pairings the server no longer lists: a box removed from a
    // route, or a whole route. ponytail: one DELETE keyed on the uuid pair; a
    // temp table is only worth it past a few thousand boxes.
    const pairs = rows.assignmentBoxes;
    if (pairs.length === 0) {
      await db.runAsync("DELETE FROM assignment_boxes");
    } else {
      await db.runAsync(
        `DELETE FROM assignment_boxes
         WHERE (collection_id || ':' || nest_box_id) NOT IN (${pairs
           .map(() => "?")
           .join(", ")})`,
        ...pairs.map((p) => `${p.collection_id}:${p.nest_box_id}`),
      );
    }

    // Now that the pairings are accurate: soft-delete boxes no longer on any
    // live route, with the same note guard.
    await db.runAsync(
      `UPDATE nest_boxes SET deleted_at = ?, updated_at = ?
       WHERE deleted_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM assignment_boxes ab
           JOIN collections c ON c.id = ab.collection_id
           WHERE ab.nest_box_id = nest_boxes.id AND c.deleted_at IS NULL
         )
         AND NOT EXISTS (
           SELECT 1 FROM observations o
           WHERE o.nest_box_id = nest_boxes.id AND o.sync_status = 'pending'
         )`,
      ts,
      ts,
    );
  });

  return { collections: rows.collections.length, boxes: rows.boxes.length };
}
