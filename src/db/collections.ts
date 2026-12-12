import type { SQLiteDatabase } from "expo-sqlite";
import type { Collection } from "@/types";

export interface CollectionWithCounts extends Collection {
  box_count: number;
  observation_count: number;
}

/**
 * Get all active collections with their box and observation counts.
 *
 * Boxes link to collections through `assignment_boxes`, so a box on two
 * routes is counted under both.
 */
export async function getAllCollections(
  db: SQLiteDatabase,
): Promise<CollectionWithCounts[]> {
  return db.getAllAsync<CollectionWithCounts>(
    `SELECT
       c.*,
       CAST(COALESCE(box_counts.cnt, 0) AS INTEGER) AS box_count,
       CAST(COALESCE(obs_counts.cnt, 0) AS INTEGER) AS observation_count
     FROM collections c
     LEFT JOIN (
       SELECT ab.collection_id, COUNT(*) AS cnt
       FROM assignment_boxes ab
       JOIN nest_boxes b ON b.id = ab.nest_box_id
       WHERE b.deleted_at IS NULL
       GROUP BY ab.collection_id
     ) box_counts ON box_counts.collection_id = c.id
     LEFT JOIN (
       SELECT ab.collection_id, COUNT(*) AS cnt
       FROM observations o
       JOIN nest_boxes nb ON nb.id = o.nest_box_id
       JOIN assignment_boxes ab ON ab.nest_box_id = nb.id
       WHERE o.deleted_at IS NULL AND nb.deleted_at IS NULL
       GROUP BY ab.collection_id
     ) obs_counts ON obs_counts.collection_id = c.id
     WHERE c.deleted_at IS NULL
     ORDER BY c.created_at DESC`,
  );
}

export async function getCollectionById(
  db: SQLiteDatabase,
  id: string,
): Promise<Collection | null> {
  return db.getFirstAsync<Collection>(
    "SELECT * FROM collections WHERE id = ? AND deleted_at IS NULL",
    id,
  );
}

/**
 * Names of the routes a box is on, so a shared box is not a surprise in the
 * field. Returns one name per route (a name containing a comma stays intact).
 */
export async function getCollectionNamesByBox(
  db: SQLiteDatabase,
  boxId: string,
): Promise<string[]> {
  const rows = await db.getAllAsync<{ name: string }>(
    `SELECT c.name FROM collections c
     JOIN assignment_boxes ab ON ab.collection_id = c.id
     WHERE ab.nest_box_id = ? AND c.deleted_at IS NULL
     ORDER BY c.name`,
    boxId,
  );
  return rows.map((row) => row.name);
}
