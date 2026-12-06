import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseLegacy, toSeedSql } from "./seed-boxes.ts";

// One fixture covering the split rules: an apostrophe (SQL escaping), a date +
// season line, a trailing time that leaves an empty note, and a mixed line.
const fixture = JSON.stringify({
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "O'Neil", desc: "10/15/24 first\n Fall 2021 second" },
      geometry: { type: "Point", coordinates: [-116.5, 42.6] },
    },
    {
      type: "Feature",
      properties: { name: "Box 2", desc: "05-OCT-20 14:52:50" },
      geometry: { type: "Point", coordinates: [-116.5, 42.6] },
    },
    {
      type: "Feature",
      properties: { name: "Box 3", desc: "05-OCT-20 14:43:50 Fall 2021 Occupancy: high" },
      geometry: { type: "Point", coordinates: [-116.5, 42.6] },
    },
  ],
});

describe("parseLegacy", () => {
  const seed = parseLegacy(fixture);

  it("keeps all three boxes and skips none", () => {
    assert.equal(seed.skipped, 0);
    assert.equal(seed.boxes.length, 3);
  });

  it("splits a date + season into two notes, both texts kept", () => {
    const notes = seed.boxes[0].observations;
    assert.equal(notes.length, 2);
    assert.equal(notes[0].observed_on, "2024-10-15");
    assert.equal(notes[0].notes, "first");
    assert.equal(notes[1].observed_on, null);
    assert.equal(notes[1].notes, "Fall 2021 second");
  });

  it("strips a trailing time and leaves one empty note", () => {
    const notes = seed.boxes[1].observations;
    assert.equal(notes.length, 1);
    assert.equal(notes[0].observed_on, "2020-10-05");
    assert.equal(notes[0].notes, "");
  });

  it("splits the mixed DD-MMM-YY + season line into two notes", () => {
    const notes = seed.boxes[2].observations;
    assert.equal(notes.length, 2);
    assert.equal(notes[0].observed_on, "2020-10-05");
    assert.equal(notes[1].observed_on, null);
    assert.equal(notes[1].notes, "Fall 2021 Occupancy: high");
  });

  it("throws a readable error on bad JSON", () => {
    assert.throws(() => parseLegacy("not json"), /Invalid JSON/);
  });
});

describe("toSeedSql", () => {
  const sql = toSeedSql(parseLegacy(fixture));

  it("wraps the inserts in a transaction with an already-seeded guard", () => {
    assert.match(sql, /^begin;/);
    assert.match(sql, /already seeded/);
    assert.match(sql, /commit;\n$/);
  });

  it("escapes the apostrophe in a name by doubling it", () => {
    assert.match(sql, /O''Neil/);
  });
});
