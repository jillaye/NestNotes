import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  toLocalRows,
  toServerObservation,
  type ServerAssignment,
  type ServerBox,
  type ServerObservation,
} from "./sync.ts";
import type { Observation } from "@/types";

function obs(over: Partial<ServerObservation> = {}): ServerObservation {
  return {
    id: "o1",
    nest_box_id: "b1",
    kind: "legacy",
    observed_on: null, // undated legacy note
    inspector: "Imported",
    nests: null,
    eggs: null,
    chicks: null,
    cleaned_out: false,
    box_not_found: false,
    box_gone_pole_present: false,
    pole_cut_down: false,
    notes: "",
    created_by: "admin-1",
    updated_at: "2024-01-01T00:00:00.000Z",
    deleted_at: null,
    ...over,
  };
}

function box(over: Partial<ServerBox> = {}): ServerBox {
  return {
    id: "b1",
    name: "Box 1",
    latitude: 42.6,
    longitude: -116.5,
    properties: { foo: "bar" },
    created_by: "admin-1",
    updated_at: "2024-01-01T00:00:00.000Z",
    deleted_at: null,
    observations: [],
    ...over,
  };
}

// One route with a deleted box, a missing box (stale pairing), and a deleted
// note; a second route shares b1. Keeps one box, one history.
const assignments: ServerAssignment[] = [
  {
    id: "route-1",
    name: "Test Route",
    created_by: "admin-1",
    created_at: "2024-01-01T00:00:00.000Z",
    updated_at: "2024-01-02T00:00:00.000Z",
    assignment_boxes: [
      { nest_box_id: "b1" },
      { nest_box_id: "b2" }, // box below is soft-deleted
      { nest_box_id: "b3" }, // box not returned at all
    ],
    nest_boxes: [
      box({
        observations: [
          obs(), // undated legacy note
          obs({
            id: "o2",
            kind: "nest",
            observed_on: "2024-10-15",
            cleaned_out: true,
            nests: 1,
          }),
          obs({ id: "o3", deleted_at: "2024-05-01T00:00:00.000Z" }),
        ],
      }),
      box({ id: "b2", name: "Box 2", deleted_at: "2024-05-01T00:00:00.000Z" }),
    ],
  },
  {
    id: "route-2",
    name: "Second Route",
    created_by: "admin-1",
    created_at: "2024-02-01T00:00:00.000Z",
    updated_at: "2024-02-01T00:00:00.000Z",
    assignment_boxes: [{ nest_box_id: "b1" }],
    nest_boxes: [box({ observations: [obs()] })],
  },
];

describe("toLocalRows", () => {
  const rows = toLocalRows(assignments);

  it("maps each route to a collection, keeping the assignment's created_by", () => {
    assert.equal(rows.collections.length, 2);
    const route1 = rows.collections.find((c) => c.id === "route-1");
    assert.equal(route1?.name, "Test Route");
    assert.equal(route1?.created_by, "admin-1");
    assert.equal(route1?.sync_status, "synced");
  });

  it("emits a box once even when two routes list it, dropping deleted boxes", () => {
    assert.deepEqual(
      rows.boxes.map((b) => b.id),
      ["b1"],
    );
    assert.equal(rows.boxes[0].properties_json, '{"foo":"bar"}');
  });

  it("keeps null observed_on and converts booleans to 0/1", () => {
    const undated = rows.observations.find((o) => o.id === "o1");
    assert.equal(undated?.observed_on, null);
    assert.equal(undated?.cleaned_out, 0);

    const cleaned = rows.observations.find((o) => o.id === "o2");
    assert.equal(cleaned?.observed_on, "2024-10-15");
    assert.equal(cleaned?.cleaned_out, 1);
  });

  it("drops a note the server soft-deleted", () => {
    assert.deepEqual(
      rows.observations.map((o) => o.id),
      ["o1", "o2"],
    );
  });

  it("keeps only pairings whose box survived", () => {
    assert.deepEqual(rows.assignmentBoxes, [
      { collection_id: "route-1", nest_box_id: "b1" },
      { collection_id: "route-2", nest_box_id: "b1" },
    ]);
  });
});

describe("toServerObservation", () => {
  it("drops sync_status and keeps the server columns", () => {
    const row = toServerObservation({
      id: "o1",
      nest_box_id: "b1",
      kind: "nest",
      observed_on: "2024-10-15",
      inspector: "Jane",
      nests: 1,
      eggs: 4,
      chicks: 0,
      cleaned_out: true,
      notes: "ok",
      created_by: "admin-1",
      updated_at: "2024-01-01T00:00:00.000Z",
      deleted_at: null,
      sync_status: "pending",
    } as Observation);

    assert.equal("sync_status" in row, false);
    assert.equal(row.id, "o1");
    assert.equal(row.cleaned_out, true);
  });
});
