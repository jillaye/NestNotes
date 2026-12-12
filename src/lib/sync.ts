import type { Observation, ObservationKind } from "@/types";

// ── Server payload (what the pull query returns) ────────────────────────────

/** An observation row from `observations(*)` — no local `sync_status`. */
export interface ServerObservation {
  id: string;
  nest_box_id: string;
  kind: ObservationKind;
  observed_on: string | null;
  inspector: string;
  nests: number | null;
  eggs: number | null;
  chicks: number | null;
  cleaned_out: boolean;
  box_not_found: boolean;
  box_gone_pole_present: boolean;
  pole_cut_down: boolean;
  notes: string;
  created_by: string;
  updated_at: string;
  deleted_at: string | null;
}

/** A nest box row from `nest_boxes(*)`, with its observations nested in. */
export interface ServerBox {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  /** jsonb column: comes back parsed, not as a string. */
  properties: Record<string, unknown> | null;
  created_by: string;
  updated_at: string;
  deleted_at: string | null;
  observations: ServerObservation[] | null;
}

/** One route as the pull query returns it: the route, its box pairings, boxes. */
export interface ServerAssignment {
  id: string;
  name: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  assignment_boxes: { nest_box_id: string }[] | null;
  nest_boxes: ServerBox[] | null;
}

// ── Local rows (shaped like the SQLite columns; booleans stored 0/1) ─────────

export interface LocalCollectionRow {
  id: string;
  name: string;
  created_at: string;
  created_by: string;
  updated_at: string;
  sync_status: "synced";
}

export interface LocalBoxRow {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  properties_json: string | null;
  created_by: string;
  updated_at: string;
  sync_status: "synced";
}

export interface LocalAssignmentBoxRow {
  collection_id: string;
  nest_box_id: string;
}

export interface LocalObservationRow {
  id: string;
  nest_box_id: string;
  kind: ObservationKind;
  observed_on: string | null;
  inspector: string;
  nests: number | null;
  eggs: number | null;
  chicks: number | null;
  cleaned_out: number;
  box_not_found: number;
  box_gone_pole_present: number;
  pole_cut_down: number;
  notes: string;
  created_by: string;
  updated_at: string;
  sync_status: "synced";
}

const bool = (value: boolean): number => (value ? 1 : 0);

/**
 * Flatten the pull payload into rows for the four local tables.
 *
 * Rows the server soft-deleted are dropped, and each box is emitted once even
 * when it is nested under several routes — `assignment_boxes` carries the
 * pairings. Pure: no DB or native imports, so `node --test` can run it.
 */
export function toLocalRows(assignments: ServerAssignment[]): {
  collections: LocalCollectionRow[];
  boxes: LocalBoxRow[];
  assignmentBoxes: LocalAssignmentBoxRow[];
  observations: LocalObservationRow[];
} {
  const collections: LocalCollectionRow[] = [];
  const boxes = new Map<string, LocalBoxRow>();
  const pairings = new Map<string, LocalAssignmentBoxRow>();
  const observations = new Map<string, LocalObservationRow>();

  for (const a of assignments) {
    // collections.created_by is NOT NULL, so it comes from the assignment.
    collections.push({
      id: a.id,
      name: a.name,
      created_at: a.created_at,
      created_by: a.created_by,
      updated_at: a.updated_at,
      sync_status: "synced",
    });

    for (const pair of a.assignment_boxes ?? []) {
      pairings.set(`${a.id}\u0000${pair.nest_box_id}`, {
        collection_id: a.id,
        nest_box_id: pair.nest_box_id,
      });
    }

    for (const box of a.nest_boxes ?? []) {
      if (box.deleted_at) continue;
      boxes.set(box.id, {
        id: box.id,
        name: box.name,
        latitude: box.latitude,
        longitude: box.longitude,
        properties_json: box.properties ? JSON.stringify(box.properties) : null,
        created_by: box.created_by,
        updated_at: box.updated_at,
        sync_status: "synced",
      });

      for (const o of box.observations ?? []) {
        // A null observed_on is a real value (undated legacy note), not a gap.
        if (o.deleted_at) continue;
        observations.set(o.id, {
          id: o.id,
          nest_box_id: o.nest_box_id,
          kind: o.kind,
          observed_on: o.observed_on,
          inspector: o.inspector,
          nests: o.nests,
          eggs: o.eggs,
          chicks: o.chicks,
          cleaned_out: bool(o.cleaned_out),
          box_not_found: bool(o.box_not_found),
          box_gone_pole_present: bool(o.box_gone_pole_present),
          pole_cut_down: bool(o.pole_cut_down),
          notes: o.notes,
          created_by: o.created_by,
          updated_at: o.updated_at,
          sync_status: "synced",
        });
      }
    }
  }

  // Drop pairings whose box was dropped (soft-deleted): the local
  // assignment_boxes.nest_box_id foreign key would otherwise reject the insert.
  const boxIds = new Set(boxes.keys());
  const assignmentBoxes = [...pairings.values()].filter((p) =>
    boxIds.has(p.nest_box_id),
  );

  return {
    collections,
    boxes: [...boxes.values()],
    assignmentBoxes,
    observations: [...observations.values()],
  };
}

/**
 * The reverse of the observation half of `toLocalRows`, for the push: the local
 * row minus `sync_status` (a server row is synced by definition).
 */
export function toServerObservation(o: Observation): ServerObservation {
  const { sync_status: _local, ...row } = o;
  return row as ServerObservation;
}
