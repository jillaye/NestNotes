# NestNotes v2: Accounts, Supabase, Admin Map & Assignments

Source: [SRS.md](SRS.md) · v1 history: [PLAN.md](PLAN.md) · Rules: [.clinerules/nestnotes.md](.clinerules/nestnotes.md), [.clinerules/ponytail.md](.clinerules/ponytail.md), [AGENTS.md](AGENTS.md) · Expo SDK **58** (read https://docs.expo.dev/versions/v58.0.0/ before touching Expo APIs).

Every milestone ends with **Done when** checks plus `npm test`, `npx expo lint` and `npx tsc --noEmit` passing.

## Goal

An admin picks boxes on a web map and assigns them to a birder as a named route. The birder taps **Sync** on the phone: the route downloads as a collection and the notes they took offline upload. Everything still reads and writes local SQLite first.

## Decisions (ponytail)

| Decision                                                                                                                          | Why                                                                     | Ceiling / upgrade path                                                       |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Admin web = one static `admin/index.html` (Leaflet + supabase-js from a CDN)                                                      | No build step, no npm dependencies                                      | Plain JS, so no shared TS types. Upgrade: Expo Router web routes.            |
| `assignment_boxes` join table: a box can be on any number of routes                                                                            | Removing a box from a route leaves it on the master map and its other routes | —                                                                            |
| Local `assignment_boxes` table mirrors the server                                                                                    | One box on the phone keeps **one** note history                                    | —                                                                            |
| Email + password. Sign-ups disabled. Admin creates users in the dashboard.                                                        | No deep links, works in Expo Go. "Signed in" means "trusted volunteer". | No in-app password reset (admin resets it in the dashboard).                 |
| Every signed-in user can read every box and note                                                                                  | One-line policies                                                       | Restrict reads to assigned boxes with a policy change only.                  |
| Only **observations** sync phone → server. Boxes and routes are edited only on the web.                                           | No two-way conflicts                                                    | Box edits sync when "rename box" lands.                                      |
| Full pull per route on each Sync (no incremental)                                                                                 | Routes are tens of boxes                                                | Pull by `updated_at > last_sync` if routes get big.                          |
| `sync_status` exists only in local SQLite                                                                                         | Server rows are synced by definition                                    | —                                                                            |
| SQL migrations are numbered files pasted into the SQL Editor (no Supabase CLI)                                                    | No new tooling                                                          | `npx supabase db push` later (ask first).                                    |
| Box upload = a generated SQL file pasted once                                                                                     | Atomic, reviewable, no secret key needed                                | —                                                                            |
| First launch needs a connection to sign in once. Offline after that (cached user + saved session).                                | Standard sign-in                                                        | —                                                                            |
| Supabase is the single source of boxes and routes; the phone syncs instead of importing/exporting files                 | No file parsing on the phone; 3 npm dependencies dropped                | —                                                                            |
| Imported notes with no calendar date are undated (`observed_on` NULL, `legacy` kind only)                                         | 45 of the 140 notes are seasons like `Fall 2021`, which have no calendar day | —                                                                            |
| A collection on the phone is a copy of a route. Sync removes anything no longer assigned unless it holds notes waiting to upload. | No delete button on the phone, no notes lost                            | —                                                                            |

## Ground rules

- Server work (SQL, dashboard) is in `supabase/`. Node-only helpers are in `scripts/` (run with `node --env-file=.env scripts/<file>.ts`). The admin page is in `admin/`.
- The Supabase client lives in `src/db/supabase.ts`. Pure mapping logic lives in `src/lib/sync.ts` with a test.
- The secret key goes in no `EXPO_PUBLIC_` variable, the app or the admin page.
- Windows: Windows PowerShell 5.1's `>` writes UTF-16, so scripts write their output files with `fs.writeFileSync` instead of redirection.

---

## M11: Supabase project configuration (dashboard only, no code)

- [ ] Authentication → Sign In / Providers: Email **on**, **Allow new users to sign up: off**.
- [ ] Project Settings → Data API: `public` schema is exposed.
- [ ] `.env`: keep `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_KEY` (the `sb_publishable_…` key). **Delete `SUPABASE_SERVICE_ROLE_KEY`**: nothing in this plan needs it, and it bypasses RLS. (Expo only bundles `EXPO_PUBLIC_*`, but the less secret material in the repo folder, the better.)
- [ ] `.gitignore`: add `supabase/seed_boxes.sql` (a generated file that contains field notes).

**Done when:**

```powershell
node --env-file=.env -e "fetch(process.env.EXPO_PUBLIC_SUPABASE_URL + '/auth/v1/health', { headers: { apikey: process.env.EXPO_PUBLIC_SUPABASE_KEY } }).then(r => console.log(r.status))"
```

prints `200`.

---

## M12: Server schema, RBAC & RLS

`supabase/migrations/0001_init.sql`: paste it into the SQL Editor once. From now on migrations are append-only (`0002_…`) because seeded data exists.

```sql
-- Profiles: one per auth user. Role is changed only by SQL (no update policy).
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null default 'birder' check (role in ('admin', 'birder'))
);

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill users created before this migration.
insert into public.profiles (id, email)
  select id, email from auth.users on conflict (id) do nothing;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  assigned_to uuid not null references public.profiles(id),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.nest_boxes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  properties jsonb,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- id has no default: phones generate it with randomUUID(), so upserts are idempotent.
create table public.observations (
  id uuid primary key,
  nest_box_id uuid not null references public.nest_boxes(id),
  kind text not null check (kind in ('nest', 'box', 'legacy')),
  -- NULL only for imported notes whose source has no calendar date (kind = 'legacy').
  observed_on date,
  inspector text not null,
  nests integer,
  eggs integer,
  chicks integer,
  cleaned_out boolean not null default false,
  box_not_found boolean not null default false,
  box_gone_pole_present boolean not null default false,
  pole_cut_down boolean not null default false,
  notes text not null default '',
  created_by uuid not null default auth.uid() references public.profiles(id),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint observed_on_required check (observed_on is not null or kind = 'legacy')
);

-- A box can sit on any number of routes. Removing a box from a route deletes only
-- this row: the box stays on the master map and on its other routes.
create table public.assignment_boxes (
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  nest_box_id uuid not null references public.nest_boxes(id) on delete cascade,
  primary key (assignment_id, nest_box_id)
);

create index on public.assignments (assigned_to);
create index on public.assignment_boxes (nest_box_id);
create index on public.observations (nest_box_id);

-- RLS. Deletes are soft (updates of deleted_at), so update policies carry the RBAC delete rule.
alter table public.profiles enable row level security;
alter table public.assignments enable row level security;
alter table public.nest_boxes enable row level security;
alter table public.assignment_boxes enable row level security;
alter table public.observations enable row level security;

create policy "profiles: self or admin" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

create policy "assignments: own or admin" on public.assignments for select to authenticated
  using (assigned_to = (select auth.uid()) or (select public.is_admin()));
create policy "assignments: admin writes" on public.assignments for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "boxes: signed-in read" on public.nest_boxes for select to authenticated using (true);
create policy "boxes: admin writes" on public.nest_boxes for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "assignment_boxes: own or admin" on public.assignment_boxes for select to authenticated
  using (exists (
    select 1 from public.assignments a
    where a.id = assignment_id
      and (a.assigned_to = (select auth.uid()) or (select public.is_admin()))
  ));
create policy "assignment_boxes: admin writes" on public.assignment_boxes for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "obs: signed-in read" on public.observations for select to authenticated using (true);
create policy "obs: insert own" on public.observations for insert to authenticated
  with check (created_by = (select auth.uid()));
create policy "obs: update own or admin" on public.observations for update to authenticated
  using (created_by = (select auth.uid()) or (select public.is_admin()))
  with check (created_by = (select auth.uid()) or (select public.is_admin()));

-- Policies alone aren't enough: grants are required too. Nothing for anon.
revoke all on public.profiles, public.assignments, public.nest_boxes, public.assignment_boxes, public.observations from anon;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.assignments, public.nest_boxes, public.assignment_boxes to authenticated;
grant select, insert, update on public.observations to authenticated;

-- Atomic "create route + attach boxes". Security invoker, so RLS still applies.
create function public.assign_boxes(p_name text, p_assigned_to uuid, p_box_ids uuid[])
returns uuid language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  insert into public.assignments (name, assigned_to) values (p_name, p_assigned_to)
    returning id into v_id;
  -- Link, do not move: a box already on another route keeps that route too.
  insert into public.assignment_boxes (assignment_id, nest_box_id)
    select v_id, b.id from public.nest_boxes b
    where b.id = any(p_box_ids) and b.deleted_at is null
  on conflict (assignment_id, nest_box_id) do nothing;
  return v_id;
end $$;

revoke execute on function public.assign_boxes(text, uuid, uuid[]) from public, anon;
grant execute on function public.assign_boxes(text, uuid, uuid[]) to authenticated;
```

Then:

- [ ] Authentication → Users → **Add user → Create new user** (Auto Confirm): your admin account and one test birder account.
- [ ] Promote the admin in the SQL Editor:
      `update public.profiles set role = 'admin' where email = '<you>';`
- [ ] Add `BIRDER_EMAIL` and `BIRDER_PASSWORD` to `.env` (no `EXPO_PUBLIC_` prefix, so never bundled).
- [ ] `scripts/rls-check.ts`: the one runnable security check. It uses supabase-js with the publishable key and `auth: { persistSession: false }`, and asserts with `node:assert`:
  - anon `select` on `nest_boxes` fails with code `42501`
  - the birder signs in, and `select` on `assignments` returns only their own rows
  - the birder's `insert` into `assignments` fails
  - the birder's `rpc('assign_boxes', …)` fails with "Admins only"
  - the birder's `update profiles set role = 'admin'` leaves the role as `birder`
  - the birder's `insert` of an observation with someone else's `created_by` fails with code `42501`
  - the birder's `insert` into `assignment_boxes` fails with code `42501`, and their `select` on it returns only rows for their own routes

### Accounts

Every volunteer — birder and admin alike — needs their own email + password account. Sign-in is what gives the phone an identity to pull routes for (`assigned_to`) and to stamp `created_by` on notes, so an account is required to use the app at all. The role is what differs:

- New accounts are created in **Authentication → Users → Add user → Create new user** with **Auto Confirm** on. Auto Confirm matters: Supabase's built-in email sender is rate-limited to a couple of messages per hour, so relying on confirmation emails to a volunteer list would break. With it on, no email is sent.
- New profiles default to `'birder'`. Promote each admin with one line in the SQL Editor:
  `update public.profiles set role = 'admin' where email = 'someone@example.com';`
- **Any number of admins is fine** — every policy calls `is_admin()`, which is true for any profile with `role = 'admin'`. Make at least two, so a lost password doesn't leave nobody able to assign routes. Demote with `set role = 'birder'`.
- There is no in-app password change or reset (deferred). An admin resets a password from the dashboard.
- **An admin's phone is not a master view.** The pull filters by `assigned_to`, so routes assigned to other birders never appear there. The master map is the web admin page; to walk a route yourself, assign it to your own account too.
- Hand out passwords however suits the group. Nothing in the plan emails them.

**Done when:** `node --env-file=.env scripts/rls-check.ts` prints all checks OK; Table Editor shows two profiles, one of them `admin`; the admin and the test birder can each sign in on a phone; and a second admin promoted with that SQL line can reach the admin page.

---

## M13: One-time upload of `boxes.geojson`

`scripts/seed-boxes.ts` parses the source GeoJSON file and exports `parseLegacy(text)` and `toSeedSql(parsed)`. It runs only when called directly (`if (import.meta.main)`).

Parsing rules (~40 lines):

- **Trust boundary:** the file must be a `FeatureCollection` of `Point` features with latitude −90..90 and longitude −180..180. Anything else is skipped and counted. Bad JSON throws a readable error.
- **Name:** `properties.name`, falling back to `Box <n>`.
- **Notes — one per date.** Split `desc` with a look-ahead that starts a new chunk at each date token, then trim each chunk into one `legacy` observation (inspector `'Imported'`):
  - `TOKEN = /(?=\b(?:\d{1,2}\/\d{1,2}\/\d{2,4}\b|\d{1,2}-[A-Za-z]{3}-\d{2}\b|\d{1,2}\s+\d{4}\b|(?:[Ff]all|[Ss]pring|[Ss]ummer|[Ww]inter)\s+\d{4}))/`
  - **Keep the parts non-capturing and keep `\b`.** `String.split` returns a captured group instead of the split position, and without a leading `\b` the look-ahead also matches mid-token (it split `10/21/26` into `1` + `0/21/26`). Avoid the `i` flag too, which case-folds `\d`; spell out the season words as above. Worst case with no token, the whole `desc` stays one note rather than corrupting it.
  - Collapse runs of whitespace (so anything left of a `\n` joins cleanly and stray spaces are tidied), drop empty chunks, and strip a leading `14:52:50` style time from the text.
  - Split the token off the front and strip one leading `:` or space from the text. The note keeps the rest word for word.
  - Every one of the 140 lines starts with a date, so nothing is dropped: 124 boxes yield one note, the 8 with a `\n` yield two. Box BS1 is the only line carrying two dates (`05-OCT-20 14:43:50 Fall 2021 …`) and becomes two notes.
- **Date token → `observed_on`** (three formats appear; store `YYYY-MM-DD`):
  - `M/D/YY` → `10/15/24` = `2024-10-15`. Years are always 2-digit in this file, so always prefix `20`; there is no 4-digit form.
  - `DD-MMM-YY` → `05-OCT-20 14:52:50` = `2020-10-05`, case-insensitive month, time ignored.
  - `Fall|Spring|Summer|Winter <YYYY>` → **no date.** A season has no calendar day, so it is stored undated rather than invented. The season text stays as the start of the note, reading `Fall 2021: Occupancy: high, cleaned out`; it shows under "Undated" and sorts last. 45 of the 140 notes are seasons.
  - `properties.time` is **not** used for note dates: it only records when the file was last written, so it disagrees with the per-note text in places.
- **Leftovers:** every other property goes into `properties`, including the raw `time` and the untouched `desc`, so nothing from the file is lost.

The generated SQL:

- ids come from Node `crypto.randomUUID()` (the server `observations.id` has no default), so each observation can reference its box.
- `begin;` → a guard `do $$ begin if exists (select 1 from public.nest_boxes) then raise exception 'nest_boxes already seeded'; end if; end $$` → one multi-row `insert into public.nest_boxes` → one multi-row `insert into public.observations` → `commit;`.
- `created_by` = `(select id from public.profiles where role = 'admin' order by email limit 1)` on every row. With no admin, the `NOT NULL` check aborts the whole transaction.
- Strings are escaped by doubling `'`; descriptions keep their newlines.
- The runner writes `supabase/seed_boxes.sql` with `fs.writeFileSync` and prints `132 boxes, 140 notes (45 undated), 0 skipped`.
- `scripts/seed-boxes.test.ts` is the runnable check for the split. One inline fixture, asserting the exact numbers so a regression fails loudly: an `O'Neil` name (quote escaped); `desc: "10/15/24 first\n Fall 2021 second"` → **2 notes** (`2024-10-15` + undated, both texts kept); `desc: "05-OCT-20 14:52:50"` → **1 note**, `2020-10-05`, empty text; and the mixed `05-OCT-20 14:43:50 Fall 2021 Occupancy: high` → **2 notes**. Plus the guard text is present.
- `package.json`: `"test": "node --test src/lib scripts"`.

Run it: `node scripts/seed-boxes.ts boxes.geojson`, then paste `supabase/seed_boxes.sql` into the SQL Editor.

**Done when:** `npm test` passes, `nest_boxes` holds 132 rows and `observations` 140, `select count(*) from observations where observed_on is null` returns 45, Box 71's note reads `10/21/26 cleaned out, put box back on pole. Needs paint.` with `observed_on = 2026-10-21`, and pasting the file again fails with "already seeded" and changes nothing.

---

## M14: Admin web, sign-in and master map (read-only)

`admin/index.html`, a single file:

- `<link>`/`<script>` for `leaflet@1.9.4` (pinned, with SRI hashes). `import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm'`.
- The URL and publishable key are inlined as constants. They are public by design, and RLS is the protection.
- Sign-in form (email/password) → read your own `profiles` row → if `role !== 'admin'`, show "Admins only" and sign out.
- Map: Esri World Imagery (satellite, matching the app) and OSM, switched with `L.control.layers`. `fitBounds` to all boxes.
- One `L.circleMarker` per active box: gray = on no route, blue = on at least one. Tooltip = name. Popup = name plus every route/user it is on.
- Render all file-derived text with `textContent`, never `innerHTML` (box names come from files: XSS).
- Run it by opening the file in the browser. If the `file://` origin causes trouble, use any static host (GitHub Pages, Netlify drop).

`ponytail:` one `select` per table, no pagination. Ceiling: PostgREST's default max of 1000 rows. Add `.range()` paging past 1000 boxes.

**Done when:** the birder sees "Admins only", and the admin sees 132 pins over the right area of Idaho on satellite.

---

## M15: Admin web, select boxes and assign

- Click a marker to toggle selection (orange). Buttons: **Select visible** (`map.getBounds().contains(...)`) and **Clear**.
  `ponytail:` no lasso or draw plugin. Zoom to an area, then Select visible.
- Side panel: selected count, **Route name** input, **Birder** `<select>` (all profiles, by email), and **Assign N boxes** → `rpc('assign_boxes', …)` → reload the map.
  If some selected boxes are already on a route, nothing moves — `confirm("2 boxes are already on another route. They'll be added to this one as well. Continue?")`.
- **Routes** list: name · email · box count · **Delete**, which soft-deletes the assignment (`update assignments set deleted_at = now()`, after `confirm()`).
  `ponytail:` deleting a route keeps its `assignment_boxes` rows. They are invisible to the app (the pull filters on `assignments.deleted_at is null`), so there is nothing to clean up.
- Removing a single box from a route: deleting one `assignment_boxes` row. The box keeps its other routes and stays on the master map.
  `ponytail:` no UI for it yet — deleting and re-creating the route is the workaround. Add a per-box "remove from this route" action when routes get edited by hand.

**Done when:** you assign 5 boxes to the birder as "Test Route", the pins turn blue, and Table Editor shows the assignment, 5 `assignment_boxes` rows, and `nest_boxes` still has zero `assignment_id` column. Assign 2 of those same boxes to a second route: the first route keeps all 5 and the pins stay blue with both routes named in the popup. Deleting a route turns a box gray only when it was on no other route. `scripts/rls-check.ts` still passes.

---

## M16: Mobile, Supabase client and sign-in gate

- `src/db/supabase.ts`: `import "expo-sqlite/localStorage/install"`, then `createClient(process.env.EXPO_PUBLIC_SUPABASE_URL, process.env.EXPO_PUBLIC_SUPABASE_KEY, { auth: { storage: localStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false } })`.
  - Use dot access so Expo inlines the variables, and throw a readable error if either is missing.
  - Use `AppState` to start auto-refresh when the app is active and stop it in the background.
  - Try without `react-native-url-polyfill`. If supabase-js throws URL errors, **ask before adding it**.
- `src/components/UserProvider.tsx`: a context `{ user, signIn, signOut }`.
  - `signIn` = `signInWithPassword`, then read your own `profiles` row, then cache `{ id, email, role }` in `expo-sqlite/kv-store`.
  - `user` starts from that cache synchronously, which is why the app opens offline.
  - `signOut` clears the cache even if the network call fails.
- `src/types/index.ts`: add `email: string` to `User`.
- `src/app/sign-in.tsx`: email and password fields (`autoCapitalize="none"`, `textContentType`), a 48dp button, `KeyboardAvoidingView`. A network failure shows "You need a connection to sign in the first time."
- `src/app/_layout.tsx`: wrap in `<UserProvider>`. `<Stack.Protected guard={!user}>` for `sign-in`, `<Stack.Protected guard={!!user}>` for all existing screens.
- `src/app/index.tsx` footer: "Signed in as … · **Sign out**".

**Done when:** in Expo Go on both phones, signing in reaches the collection list, and a relaunch in **airplane mode** skips sign-in and map → sheet → note still works. A bad password shows an error, and Sign out returns to sign-in.

---

## M17: Mobile, accounts in the data layer and RBAC

- **`src/lib/permissions.ts`:** exports only `canDelete`. Remove `LOCAL_USER`, `LOCAL_USER_ID` and the "v1 local admin" test case in `permissions.test.ts`.
- **Insert functions** in `src/db/collections.ts`, `boxes.ts`, `observations.ts` take a `userId` argument; screens pass `user.id` from `useUser()`.
- **Remove the phone's file I/O:**
  - the Import button and the delete/Export-first logic in `src/app/index.tsx`;
  - the Export button in `src/app/collection/[id].tsx`;
  - `src/lib/geojson.ts` and `src/lib/geojson.test.ts`;
  - `importCollection`, `exportCollection`, `addCollection`, `updateCollection` and `deleteCollection` in `src/db/collections.ts` (Sync's cleanup deletes stale collections directly in SQL).
  - Then `npm uninstall expo-document-picker expo-sharing expo-file-system` and drop `"expo-sharing"` from the `app.json` plugins.
- **`src/db/schema.ts` — local schema:**
  ```sql
  CREATE TABLE nest_boxes (              -- one row per box
    id TEXT PRIMARY KEY NOT NULL,        -- the server box uuid
    name TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    properties_json TEXT,
    created_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    sync_status TEXT NOT NULL DEFAULT 'pending'
  );

  CREATE TABLE assignment_boxes (
    collection_id TEXT NOT NULL REFERENCES collections(id),
    nest_box_id   TEXT NOT NULL REFERENCES nest_boxes(id),
    PRIMARY KEY (collection_id, nest_box_id)
  );

  CREATE INDEX idx_assignment_boxes_nest_box_id ON assignment_boxes(nest_box_id);
  ```
  A box on several routes keeps one box row, one note history.
  `SCHEMA_VERSION` → 6 (pre-release in-place edit per the rules — the local DB rebuilds, dev data is disposable).
- **`src/types/index.ts`:** `NestBox` has no `collection_id`; `LegacyObservation.observed_on: string | null`. Nest and box notes stay `string`.
- **Queries** (join through `assignment_boxes` instead of a `nest_boxes.collection_id`):
  - `getBoxesByCollection` → `SELECT b.* FROM nest_boxes b JOIN assignment_boxes ab ON ab.nest_box_id = b.id WHERE ab.collection_id = ? AND b.deleted_at IS NULL ORDER BY b.name`;
  - `getAllCollections` → both count subqueries group by `ab.collection_id` over `assignment_boxes`;
  - `deleteCollection`'s "soft-delete its boxes" step → soft-delete the boxes the route pointed at, via `assignment_boxes`, then the local join rows;
  - `getObservationsByCollection` → same join for its `WHERE`.
- **Box sheet (`src/app/box/[id].tsx`):** show the route names the box is on (a `SELECT c.name … GROUP_CONCAT`) so a shared box is not a surprise in the field.
- **Sort order:** note queries become `ORDER BY observed_on IS NULL, observed_on DESC, updated_at DESC` so undated notes sort last.
- **`src/lib/format.ts`:** `toMDY(null)` returns `"Undated"`; `format.test.ts` covers it.
- **RBAC on the phone:** in `src/app/box/[id].tsx`, long-pressing a note line runs `canDelete(user, note)`. Allowed → confirm `Alert` → `deleteObservation(db, user, id)` (soft-delete, marks it to upload). Not allowed → no action, and the row gets `accessibilityHint="Long-press to delete"` only when deleting is allowed.

**Done when:** a new note's `created_by` is your Supabase user id; a birder can long-press-delete only their own notes; an admin can delete any note; undated notes show "Undated" at the bottom of the list; **a box on two routes appears on both maps and shows one shared history under both**; `npm test`, lint and tsc pass; and nothing imports the removed modules.

---

## M18: Mobile, download assignments (pull)

- `src/lib/sync.ts` (pure):
  - `toLocalRows(assignments)`: maps the nested server JSON to local `collections`, `nest_boxes`, `assignment_boxes` and `observations` rows. Booleans become 0/1, `properties` (jsonb) becomes `properties_json`, `observed_on` stays `YYYY-MM-DD` or null (undated legacy notes), and rows with `deleted_at` set are dropped. Each box is emitted **once** even when it is nested under two routes; `assignment_boxes` carries the pairings separately.
  - `toServerObservation(o)`: the reverse, for the push (drops `sync_status`).
  - `src/lib/sync.test.ts`: covers the null cases (`observed_on` kept as null, booleans → 0/1, dropped `deleted_at` rows) and asserts a mapped collection row's `created_by` equals the assignment's `created_by`.
- `src/db/sync.ts`, `pullAssignments(db, user)`:
  - One request: `supabase.from('assignments').select('id, name, created_by, assignment_boxes(nest_box_id), nest_boxes(*, observations(*))').eq('assigned_to', user.id).is('deleted_at', null)`.
    `created_by` is required here: the local `collections.created_by` is `NOT NULL`. `nest_boxes(*)` and `observations(*)` return their own `created_by`.
    `assignment_boxes(nest_box_id)` comes back nested on each assignment. `toLocalRows` flattens it into local `assignment_boxes` rows; each box appears **once** however many routes list it.
  - One `withTransactionAsync`:
    - collections: `INSERT … ON CONFLICT(id) DO UPDATE SET name = excluded.name, created_by = excluded.created_by, deleted_at = NULL`, with the assignment's `created_by` and `sync_status = 'synced'`.
    - boxes: unconditional upsert, once per box (boxes are server-owned).
    - `assignment_boxes`: upsert every pair the server returned. This is what puts a shared box on both routes.
    - observations: upsert `… WHERE observations.sync_status = 'synced'` so local notes waiting to upload always win.
    - **Cleanup, same transaction:** delete local `assignment_boxes` rows that did not come back, then soft-delete any local collection or box that no longer appears on any route, unless it holds notes waiting to upload. This is why the phone has no delete button: when the admin removes a route (or drops a box from one), the next Sync updates the phone.
- `src/app/index.tsx` header: a **Sync** button (pull only for now). Offline shows "No connection. Your notes are safe on this phone."

**Done when:** after M15 assigns "Test Route", Sync shows it in the list with 5 pins and their imported history, and a second Sync creates no duplicates. Give 2 of those boxes a second route as well (M15), Sync again: both routes appear, each listing the shared boxes, and a note taken on a shared box shows up in **both** maps' history — one box, one history. Now delete a route in M15 and Sync: the phone drops that route, and the shared boxes stay put with their notes intact.

---

## M19: Mobile, upload notes (push) and data-loss guards

- `src/db/sync.ts`, `pushObservations(db, user)`:
  - **New/changed notes:** select your own pending rows with `deleted_at IS NULL`, then `supabase.from('observations').upsert(rows)`.
  - **Deleted notes:** send them as `supabase.from('observations').update({ deleted_at, updated_at }).in('id', ids)`, **not** an upsert. Postgres evaluates the insert policy's `WITH CHECK` even for a row that already exists, so an admin deleting a birder's note would be rejected as a new row.
  - On success `UPDATE … SET sync_status = 'synced' WHERE id IN (…)`.
  - `ponytail:` no edit UI exists, so there is no "edited during upload" race.
- **Sync** = push, then pull. Also re-read your own profile and refresh the cached role.
  The alert shows "Uploaded 3 notes · 1 route, 5 boxes."
- Footer: "N notes waiting to sync" (one `COUNT`), so field users know they still need to sync.
- Sign out guard: signing out with pending notes warns that they stay on this phone and upload next time that user signs in.

**Done when:** a note taken in airplane mode on a Test Route box shows up in Table Editor `observations` after Sync with Wi-Fi back on, a note deleted on the phone has `deleted_at` set there too, the pending count drops to 0, and a second Sync uploads nothing.

---

## M20: End-to-end field test and docs

- [ ] Admin assigns a real route → birder Syncs on Wi-Fi → opens the map (to cache tiles) → airplane mode → takes nest and box notes → Sync back on Wi-Fi → the notes are in Supabase. Run this on Android and iPhone.
- [ ] Re-run `scripts/rls-check.ts`.
- [ ] README: replace the Import / Export / Delete sections with sign-in and Sync, then cover admin page usage and "open routes on Wi-Fi first".
- [ ] SRS.md: the first screen now lists your assigned routes with a **Sync** button (no file import). Replace "RBAC deferred to v2" with the delivered behavior. Add `supabase/README` steps (migration order, seed, promoting an admin).

---

## M21: Build and distribute

- [ ] `ios.bundleIdentifier` and `android.package` in `app.json`. Google Maps API key for Android release builds.
- [ ] `.env` is gitignored, so EAS builds won't see it. Set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_KEY` with `npx eas-cli@latest env:create` for the preview and production environments.
- [ ] `npx eas-cli@latest build --profile preview` → testers → `eas submit`.
- [ ] **At first release:** freeze `CREATE_SCHEMA_SQL` and switch to `PRAGMA user_version` steps (see `.clinerules/nestnotes.md`).

---

## Files touched (whole plan)

New: `supabase/migrations/0001_init.sql`, `scripts/seed-boxes.ts` (+ `.test.ts`), `scripts/rls-check.ts`, `admin/index.html`, `src/db/supabase.ts`, `src/db/sync.ts`, `src/lib/sync.ts` (+ `.test.ts`), `src/components/UserProvider.tsx`, `src/app/sign-in.tsx`.
Edited: `src/app/_layout.tsx`, `src/app/index.tsx`, `src/app/collection/[id].tsx`, `src/app/box/[id].tsx`, `src/app/box/[id]/observe.tsx`, `src/db/{schema,collections,boxes,observations}.ts`, `src/lib/{permissions,format}.ts`, `src/lib/{permissions,format}.test.ts`, `src/types/index.ts`, `package.json` (test script + removed deps), `app.json`, `.gitignore`, `README.md`, `SRS.md`.
Removed npm dependencies: `expo-document-picker`, `expo-sharing`, `expo-file-system`.
New npm dependencies: **none** (`react-native-url-polyfill` only if M16 proves it necessary, and only after asking).

## Still deferred

Add a box on the map (the `addBox` function exists, unwired), edit observations, rename boxes, split legacy notes, an admin "set date on note" tool for the undated imported notes, hard purge of soft-deleted rows, a role-management UI (use SQL for now), in-app password reset, and incremental and realtime sync.
