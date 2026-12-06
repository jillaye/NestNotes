/**
 * RLS / RBAC smoke test for the live Supabase project (PLAN_2.md M12).
 *
 * Run: node --env-file=.env scripts/rls-check.ts
 *
 * Uses the publishable key with auth persistence off. Signs in as the test
 * birder (BIRDER_EMAIL / BIRDER_PASSWORD) and proves, against the real
 * project, that anon can't read boxes and a birder can't do admin things.
 *
 * Nothing here mutates data: every write below is expected to be rejected.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_KEY;
const email = process.env.BIRDER_EMAIL;
const password = process.env.BIRDER_PASSWORD;

if (!url || !key || !email || !password) {
  throw new Error(
    "Missing EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_KEY, BIRDER_EMAIL or BIRDER_PASSWORD.\n" +
      "Run with: node --env-file=.env scripts/rls-check.ts",
  );
}

const anon = createClient(url, key, { auth: { persistSession: false } });
const birder = createClient(url, key, { auth: { persistSession: false } });

let passed = 0;
const ok = (name: string): void => {
  passed += 1;
  console.log(`  ok - ${name}`);
};

// 1. anon cannot read boxes.
{
  const { error } = await anon.from("nest_boxes").select("id").limit(1);
  assert.strictEqual(
    error?.code,
    "42501",
    `anon read of nest_boxes should be denied, got ${error?.code ?? "no error"}`,
  );
  ok("anon select on nest_boxes -> 42501");
}

// Sign in as the test birder.
const signIn = await birder.auth.signInWithPassword({ email, password });
assert.strictEqual(signIn.error, null, `birder sign-in failed: ${signIn.error?.message}`);
const birderId = signIn.data.user.id;

// 2. A birder sees only their own assignments.
const ownAssignments = await birder.from("assignments").select("id, assigned_to");
assert.strictEqual(
  ownAssignments.error,
  null,
  `birder select on assignments failed: ${ownAssignments.error?.message}`,
);
const assignments = (ownAssignments.data ?? []) as { id: string; assigned_to: string }[];
assert.ok(
  assignments.every((row) => row.assigned_to === birderId),
  "birder select on assignments returned a row assigned to someone else",
);
ok(`birder select on assignments -> only own rows (${assignments.length})`);

// 3. A birder cannot create an assignment.
{
  const { error } = await birder
    .from("assignments")
    .insert({ name: "rls-check (should fail)", assigned_to: birderId })
    .select();
  assert.strictEqual(
    error?.code,
    "42501",
    `birder insert into assignments should be denied, got ${error?.code ?? "no error"}`,
  );
  ok("birder insert into assignments -> 42501");
}

// 4. A birder cannot call the admin-only assign_boxes function.
{
  const { error } = await birder.rpc("assign_boxes", {
    p_name: "rls-check (should fail)",
    p_assigned_to: birderId,
    p_box_ids: [],
  });
  assert.ok(error, "birder rpc assign_boxes should have failed");
  assert.match(error.message, /Admins only/, `unexpected assign_boxes error: ${error.message}`);
  ok("birder rpc assign_boxes -> Admins only");
}

// 5. A birder cannot promote themselves to admin.
{
  await birder.from("profiles").update({ role: "admin" }).eq("id", birderId);
  const { data, error } = await birder.from("profiles").select("role").eq("id", birderId).single();
  assert.strictEqual(error, null, `birder select on own profile failed: ${error?.message}`);
  assert.strictEqual((data as { role: string }).role, "birder", "birder was able to promote themselves");
  ok("birder update profiles role -> still birder");
}

// 6. A birder cannot stamp someone else's created_by on a note.
{
  const { error } = await birder
    .from("observations")
    .insert({
      id: randomUUID(),
      nest_box_id: randomUUID(),
      kind: "nest",
      observed_on: "2026-01-01",
      inspector: "rls-check",
      created_by: "00000000-0000-0000-0000-000000000000",
    })
    .select();
  assert.strictEqual(
    error?.code,
    "42501",
    `birder insert of a foreign-created_by observation should be denied, got ${error?.code ?? "no error"}`,
  );
  ok("birder insert observation with foreign created_by -> 42501");
}

// 7. A birder cannot add boxes to a route, and sees only their own routes' boxes.
{
  const { error } = await birder
    .from("assignment_boxes")
    .insert({ assignment_id: randomUUID(), nest_box_id: randomUUID() })
    .select();
  assert.strictEqual(
    error?.code,
    "42501",
    `birder insert into assignment_boxes should be denied, got ${error?.code ?? "no error"}`,
  );
  ok("birder insert into assignment_boxes -> 42501");

  const { data, error: selectError } = await birder.from("assignment_boxes").select("assignment_id");
  assert.strictEqual(selectError, null, `birder select on assignment_boxes failed: ${selectError?.message}`);
  const rows = (data ?? []) as { assignment_id: string }[];
  const ownIds = new Set(assignments.map((row) => row.id));
  assert.ok(
    rows.every((row) => ownIds.has(row.assignment_id)),
    "birder select on assignment_boxes returned a box on someone else's route",
  );
  ok(`birder select on assignment_boxes -> only own routes (${rows.length})`);
}

console.log(`\nAll ${passed} checks OK`);
