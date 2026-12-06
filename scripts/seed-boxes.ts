/**
 * One-time seed generator for the legacy boxes.geojson (PLAN_2.md M13).
 *
 * Run: node scripts/seed-boxes.ts boxes.geojson
 *
 * parseLegacy and toSeedSql are exported so seed-boxes.test.ts can import them;
 * the runner below fires only when this file is run directly.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** One note recovered from a legacy `desc`. */
export interface ParsedObservation {
  observed_on: string | null; // YYYY-MM-DD, or null for a season (undated)
  notes: string;
}

/** One nest box recovered from a legacy feature. */
export interface ParsedBox {
  name: string;
  latitude: number;
  longitude: number;
  properties: Record<string, unknown>;
  observations: ParsedObservation[];
}

/** The parsed file: the boxes to insert plus how many features were skipped. */
export interface ParsedSeed {
  boxes: ParsedBox[];
  skipped: number;
}

/**
 * Split point: a look-ahead that starts a new chunk at each date/season token.
 * Non-capturing groups and the leading `\b` are required — otherwise
 * String.split returns the captured group, and the look-ahead also matches
 * mid-token (`10/21/26` split into `1` + `0/21/26`). No `i` flag: it
 * case-folds `\d`, so the season words are spelled out instead.
 */
const TOKEN =
  /(?=\b(?:\d{1,2}\/\d{1,2}\/\d{2,4}\b|\d{1,2}-[A-Za-z]{3}-\d{2}\b|\d{1,2}\s+\d{4}\b|(?:[Ff]all|[Ss]pring|[Ss]ummer|[Ww]inter)\s+\d{4}))/;

const MDY = /^(\d{1,2})\/(\d{1,2})\/(\d{2})/;
const DMMY = /^(\d{1,2})-([A-Za-z]{3})-(\d{2})/;
const SEASON = /^(?:[Ff]all|[Ss]pring|[Ss]ummer|[Ww]inter)\s+\d{4}/;
const TIME = /^\d{1,2}:\d{2}:\d{2}\s*/;

const MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

const pad = (n: string): string => n.padStart(2, "0");

/** Strip the separator and a leading `14:52:50` time left after a date token. */
function strip(text: string): string {
  return text
    .replace(/^\s*:?\s*/, "")
    .replace(TIME, "")
    .trim();
}

/** Turn one chunk into a note. Seasons stay verbatim; date tokens are stripped. */
function parseChunk(chunk: string): ParsedObservation {
  if (SEASON.test(chunk)) {
    return { observed_on: null, notes: chunk };
  }

  const mdy = chunk.match(MDY);
  if (mdy) {
    const [, m, d, y] = mdy;
    return { observed_on: `20${y}-${pad(m)}-${pad(d)}`, notes: strip(chunk.slice(mdy[0].length)) };
  }

  const dmmy = chunk.match(DMMY);
  if (dmmy) {
    const [, d, mon, y] = dmmy;
    const month = MONTHS[mon.toLowerCase()];
    if (month) {
      return {
        observed_on: `20${y}-${month}-${pad(d)}`,
        notes: strip(chunk.slice(dmmy[0].length)),
      };
    }
  }

  // No recognizable token: keep the whole chunk rather than corrupt it.
  return { observed_on: null, notes: chunk };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

/**
 * Parse a legacy GeoJSON text into boxes and notes.
 *
 * @throws if the text is not valid JSON or not a FeatureCollection at the trust
 *         boundary; invalid individual features are skipped and counted.
 */
export function parseLegacy(text: string): ParsedSeed {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    throw new Error("Invalid JSON: could not parse the file.");
  }

  if (!isRecord(root) || root.type !== "FeatureCollection" || !Array.isArray(root.features)) {
    throw new Error('Invalid GeoJSON: expected a FeatureCollection with a "features" array.');
  }

  const boxes: ParsedBox[] = [];
  let skipped = 0;

  for (const feature of root.features) {
    if (!isRecord(feature) || feature.type !== "Feature") {
      skipped++;
      continue;
    }
    const geometry = feature.geometry;
    if (!isRecord(geometry) || geometry.type !== "Point") {
      skipped++;
      continue;
    }
    // GeoJSON coordinates are [longitude, latitude].
    const coords = geometry.coordinates;
    if (
      !Array.isArray(coords) ||
      typeof coords[0] !== "number" ||
      typeof coords[1] !== "number" ||
      coords[0] < -180 ||
      coords[0] > 180 ||
      coords[1] < -90 ||
      coords[1] > 90
    ) {
      skipped++;
      continue;
    }

    const props = isRecord(feature.properties) ? feature.properties : {};
    const name =
      typeof props.name === "string" && props.name.trim()
        ? props.name.trim()
        : `Box ${boxes.length + 1}`;

    // Every property except `name` is kept, so the raw time and desc survive.
    const properties: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(props)) {
      if (key !== "name") properties[key] = value;
    }

    // Collapse whitespace up front so a `\n` joins cleanly, then split off one
    // note per date/season token. A desc with no token stays a single note.
    const observations =
      typeof props.desc === "string"
        ? props.desc
            .replace(/\s+/g, " ")
            .split(TOKEN)
            .map((chunk) => chunk.trim())
            .filter(Boolean)
            .map(parseChunk)
        : [];

    boxes.push({
      name,
      latitude: coords[1],
      longitude: coords[0],
      properties,
      observations,
    });
  }

  return { boxes, skipped };
}

const sqlString = (value: string): string => `'${value.replace(/'/g, "''")}'`;

const jsonLiteral = (value: Record<string, unknown>): string =>
  Object.keys(value).length === 0 ? "null" : `${sqlString(JSON.stringify(value))}::jsonb`;

/** Render the parsed file as a single pastable transaction. */
export function toSeedSql(seed: ParsedSeed): string {
  const admin = "(select id from public.profiles where role = 'admin' order by email limit 1)";

  const boxRows: string[] = [];
  const noteRows: string[] = [];
  for (const box of seed.boxes) {
    const boxId = randomUUID(); // observations.id has no default, so link by this box's id.
    boxRows.push(
      `  (${sqlString(boxId)}, ${sqlString(box.name)}, ${box.latitude}, ${box.longitude}, ${jsonLiteral(box.properties)}, ${admin})`,
    );
    for (const note of box.observations) {
      noteRows.push(
        `  (${sqlString(randomUUID())}, ${sqlString(boxId)}, 'legacy', ${note.observed_on ? sqlString(note.observed_on) : "null"}, 'Imported', ${sqlString(note.notes)}, ${admin})`,
      );
    }
  }

  const parts = [
    "begin;",
    "do $$ begin",
    "  if exists (select 1 from public.nest_boxes) then",
    "    raise exception 'nest_boxes already seeded';",
    "  end if;",
    "end $$;",
  ];
  if (boxRows.length > 0) {
    parts.push(
      "",
      "insert into public.nest_boxes (id, name, latitude, longitude, properties, created_by) values",
      boxRows.join(",\n") + ";",
    );
  }
  if (noteRows.length > 0) {
    parts.push(
      "",
      "insert into public.observations (id, nest_box_id, kind, observed_on, inspector, notes, created_by) values",
      noteRows.join(",\n") + ";",
    );
  }
  parts.push("commit;");

  return parts.join("\n") + "\n";
}

if (import.meta.main) {
  const input = process.argv[2] ?? "boxes.geojson";
  const out = join(import.meta.dirname, "..", "supabase", "seed_boxes.sql");

  const seed = parseLegacy(readFileSync(input, "utf8"));
  writeFileSync(out, toSeedSql(seed));

  const notes = seed.boxes.reduce((n, box) => n + box.observations.length, 0);
  const undated = seed.boxes.reduce(
    (n, box) => n + box.observations.filter((o) => o.observed_on === null).length,
    0,
  );
  console.log(
    `${seed.boxes.length} boxes, ${notes} notes (${undated} undated), ${seed.skipped} skipped`,
  );
}
