# NestNotes Supabase setup

One-time server setup for NestNotes (see [PLAN_2.md](../PLAN_2.md) M11–M13).
Everything runs from the Supabase dashboard — there is no Supabase CLI in this
project.

## 1. Project settings

- **Authentication → Sign In / Providers → Email:** on, and **Allow new users to
  sign up: off**. Accounts are created by an admin, never self-serve.
- **Project Settings → Data API:** the `public` schema is exposed.
- **`.env`** (repo root, gitignored) holds `EXPO_PUBLIC_SUPABASE_URL` and
  `EXPO_PUBLIC_SUPABASE_KEY` (the `sb_publishable_…` key). Never put the
  `service_role` key in the app, the admin page, or any `EXPO_PUBLIC_` variable —
  it bypasses RLS.

## 2. Run the migrations

Migrations are numbered SQL files pasted into the **SQL Editor** in order. They are
append-only once data exists: never edit a file that has already been applied — add
the next number (`0002_….sql`) instead.

1. `migrations/0001_init.sql` — profiles, assignments, nest_boxes, observations and
   assignment_boxes, plus the RLS policies, grants and the `assign_boxes` RPC.
2. `migrations/0002_update_route.sql` — the `update_route` RPC the admin page calls
   to edit an existing route (rename, reassign, add/remove boxes).

## 3. Seed the boxes

`scripts/seed-boxes.ts` parses the source `boxes.geojson` and writes
`supabase/seed_boxes.sql`:

```bash
node scripts/seed-boxes.ts boxes.geojson
```

Paste `supabase/seed_boxes.sql` into the SQL Editor once. It aborts with
"nest_boxes already seeded" if run again, so re-pasting is safe. (The generated
file is gitignored because it contains field notes.)

## 4. Create users and promote an admin

- **Authentication → Users → Add user → Create new user** with **Auto Confirm** on.
  Auto Confirm matters: Supabase's built-in email sender is rate-limited, so
  confirmation emails would break a volunteer list. Every new profile defaults to
  `'birder'`.
- Promote an admin in the SQL Editor:

  ```sql
  update public.profiles set role = 'admin' where email = 'someone@example.com';
  ```

  Make at least two admins so a lost password doesn't leave nobody able to assign
  routes. Demote with `set role = 'birder'`. There is no in-app password change or
  reset — an admin resets a password from the dashboard.
- Add `BIRDER_EMAIL` and `BIRDER_PASSWORD` to `.env` (no `EXPO_PUBLIC_` prefix, so
  they are never bundled) for the RLS check below.

## 5. Verify RLS / RBAC

```bash
node --env-file=.env scripts/rls-check.ts
```

Proves against the live project that anon can't read boxes and a birder can't do
admin things. Nothing it does mutates data — every write it attempts is expected to
be rejected.
