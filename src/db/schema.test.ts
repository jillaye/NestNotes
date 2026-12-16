import { describe, it } from "node:test";
import assert from "node:assert";
import { DatabaseSync } from "node:sqlite";
import type { SQLiteDatabase } from "expo-sqlite";
import { migrateDbIfNeeded } from "./schema.ts";

/** Minimal async shim over node:sqlite so the migration runs without Expo. */
function fakeDb(sqlite: DatabaseSync): SQLiteDatabase {
  return {
    getFirstAsync: async (sql: string) =>
      sqlite.prepare(sql).get() as Record<string, unknown> | null,
    execAsync: async (sql: string) => {
      sqlite.exec(sql);
    },
  } as unknown as SQLiteDatabase;
}

function userVersion(sqlite: DatabaseSync): number {
  return (
    sqlite.prepare("PRAGMA user_version").get() as { user_version: number }
  ).user_version;
}

function tableNames(sqlite: DatabaseSync): string[] {
  const rows = sqlite
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    )
    .all() as { name: string }[];
  return rows.map((r) => r.name);
}

describe("migrateDbIfNeeded", () => {
  const shippedTables = [
    "app_state",
    "assignment_boxes",
    "collections",
    "nest_boxes",
    "observations",
  ];

  it("creates the shipped schema on a fresh install", async () => {
    const sqlite = new DatabaseSync(":memory:");
    await migrateDbIfNeeded(fakeDb(sqlite));
    assert.strictEqual(userVersion(sqlite), 6);
    assert.deepStrictEqual(tableNames(sqlite), shippedTables);
  });

  it("is a no-op once at the shipped version, keeping existing rows", async () => {
    const sqlite = new DatabaseSync(":memory:");
    await migrateDbIfNeeded(fakeDb(sqlite));
    sqlite
      .prepare(
        "INSERT INTO collections (id, name, created_at, created_by, updated_at) VALUES ('c1', 'Route', 't', 'u', 't')",
      )
      .run();
    await migrateDbIfNeeded(fakeDb(sqlite));
    assert.strictEqual(userVersion(sqlite), 6);
    const row = sqlite
      .prepare("SELECT name FROM collections WHERE id = 'c1'")
      .get() as { name: string };
    assert.strictEqual(row.name, "Route");
  });

  it("wipes a pre-release dev DB (user_version 1..5) and rebuilds the shipped schema", async () => {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(
      "CREATE TABLE collections (id TEXT); CREATE TABLE nest_boxes (id TEXT); PRAGMA user_version = 3;",
    );
    await migrateDbIfNeeded(fakeDb(sqlite));
    assert.strictEqual(userVersion(sqlite), 6);
    assert.deepStrictEqual(tableNames(sqlite), shippedTables);
  });
});
