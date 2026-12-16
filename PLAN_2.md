# NestNotes v2: Accounts, Supabase, Admin Map & Assignments

Source: [SRS.md](SRS.md) · v1 history: [PLAN.md](PLAN.md) · Rules: [.clinerules/nestnotes.md](.clinerules/nestnotes.md), [.clinerules/ponytail.md](.clinerules/ponytail.md), [AGENTS.md](AGENTS.md) · Expo SDK **58** (read https://docs.expo.dev/versions/v58.0.0/ before touching Expo APIs).

Every milestone ends with **Done when** checks plus `npm test`, `npx expo lint` and `npx tsc --noEmit` passing.

## Goal

An admin picks boxes on a web map and assigns them to a birder as a named route. The birder taps **Sync** on the phone: the route downloads as a collection and the notes they took offline upload. Everything still reads and writes local SQLite first.

## Decisions (ponytail)

| Decision                                                                                                                          | Why                                                                                       | Ceiling / upgrade path                                                              |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Admin web = one static `admin/index.html` (Leaflet + supabase-js from a CDN)                                                      | No build step, no npm dependencies                                                        | Plain JS, so no shared TS types. Upgrade: Expo Router web routes.                   |
| `assignment_boxes` join table: a box can be on any number of routes                                                               | Removing a box from a route leaves it on the master map and its other routes              | —                                                                                   |
| Local `assignment_boxes` table mirrors the server                                                                                 | One box on the phone keeps **one** note history                                           | —                                                                                   |
| Email + password. Sign-ups disabled. Admin creates users in the dashboard.                                                        | No deep links, works in Expo Go. "Signed in" means "trusted volunteer".                   | No in-app password reset (admin resets it in the dashboard).                        |
| Every signed-in user can read every box and note                                                                                  | One-line policies                                                                         | Restrict reads to assigned boxes with a policy change only.                         |
| Only **observations** sync phone → server. Boxes and routes are edited only on the web.                                           | No two-way conflicts                                                                      | Box edits sync when "rename box" lands.                                             |
| Full pull per route on each Sync (no incremental)                                                                                 | Routes are tens of boxes                                                                  | Pull by `updated_at > last_sync` if routes get big.                                 |
| `sync_status` exists only in local SQLite                                                                                         | Server rows are synced by definition                                                      | —                                                                                   |
| SQL migrations are numbered files pasted into the SQL Editor (no Supabase CLI)                                                    | No new tooling                                                                            | `npx supabase db push` later (ask first).                                           |
| Box upload = a generated SQL file pasted once                                                                                     | Atomic, reviewable, no secret key needed                                                  | —                                                                                   |
| First launch needs a connection to sign in once. Offline after that (cached user + saved session).                                | Standard sign-in                                                                          | —                                                                                   |
| Supabase is the single source of boxes and routes; the phone syncs instead of importing/exporting files                           | No file parsing on the phone; 3 npm dependencies dropped                                  | —                                                                                   |
| Imported notes with no calendar date are undated (`observed_on` NULL, `legacy` kind only)                                         | 45 of the 140 notes are seasons like `Fall 2021`, which have no calendar day              | —                                                                                   |
| A collection on the phone is a copy of a route. Sync removes anything no longer assigned unless it holds notes waiting to upload. | No delete button on the phone, no notes lost                                              | —                                                                                   |
| Android ships via the Play Store **internal testing** track (≤100 testers, no production gate); iPhone uses the web app (M22)     | One codebase, two outputs, one Supabase; avoids Google's 12-tester/14-day production rule | Group capped at 100 testers; iOS web app is more fragile (Safari can evict storage) |

## Ground rules

- Server work (SQL, dashboard) is in `supabase/`. Node-only helpers are in `scripts/` (run with `node --env-file=.env scripts/<file>.ts`). The admin page is in `admin/`.
- The Supabase client lives in `src/db/supabase.ts`. Pure mapping logic lives in `src/lib/sync.ts` with a test.
- The secret key goes in no `EXPO_PUBLIC_` variable, the app or the admin page.
- Windows: Windows PowerShell 5.1's `>` writes UTF-16, so scripts write their output files with `fs.writeFileSync` instead of redirection.

---

## M11: Supabase project configuration (dashboard only, no code)

- [x] Authentication → Sign In / Providers: Email **on**, **Allow new users to sign up: off**.
- [x] Project Settings → Data API: `public` schema is exposed.
- [x] `.env`: keep `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_KEY` (the `sb_publishable_…` key). **Delete `SUPABASE_SERVICE_ROLE_KEY`**: nothing in this plan needs it, and it bypasses RLS. (Expo only bundles `EXPO_PUBLIC_*`, but the less secret material in the repo folder, the better.)
- [x] `.gitignore`: add `supabase/seed_boxes.sql` (a generated file that contains field notes).

**Done when:**

```powershell
node --env-file=.env -e "fetch(process.env.EXPO_PUBLIC_SUPABASE_URL + '/auth/v1/health', { headers: { apikey: process.env.EXPO_PUBLIC_SUPABASE_KEY } }).then(r => console.log(r.status))"
```

prints `200`.

---

## M12: Server schema, RBAC & RLS

`supabase/migrations/0001_init.sql`: paste it into the SQL Editor once. From now on migrations are append-only (`0002_…`) because seeded data exists.

Then:

- [x] Authentication → Users → **Add user → Create new user** (Auto Confirm): your admin account and one test birder account.
- [x] Promote the admin in the SQL Editor:
      `update public.profiles set role = 'admin' where email = '<you>';`
- [x] Add `BIRDER_EMAIL` and `BIRDER_PASSWORD` to `.env` (no `EXPO_PUBLIC_` prefix, so never bundled).
- [x] `scripts/rls-check.ts`: the one runnable security check. It uses supabase-js with the publishable key and `auth: { persistSession: false }`, and asserts with `node:assert`:
  - anon `select` on `nest_boxes` fails with code `42501` (PostgreSQL insufficient_privilege error)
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

**Done when:** `node --env-file=.env scripts/rls-check.ts` prints all checks OK; Table Editor shows two profiles, one of them `admin`;
Come back to after step M14 and M16 are done: the admin and the test birder can each sign in on a phone; and a second admin promoted with that SQL line can reach the admin page.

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

**Done when:** `npm test` passes, `nest_boxes` holds 132 rows and `observations` 140, `select count(*) from observations where observed_on is null` returns 45, Box 71's note reads `10/21/26 cleaned out, put box back on pole. Needs paint.` with `observed_on = 2026-10-21`, and pasting the file again fails with "already seeded" and changes nothing.\
NOTE: to read Box 71's note, run query:

`select o.id, o.kind, o.observed_on, o.inspector, o.notes
from public.observations o
join public.nest_boxes b on b.id = o.nest_box_id
where b.name = 'Box 71';`

---

## M14: Admin web, sign-in and master map (read-only)

The whole page is a single file, `admin/index.html`.

- Load `leaflet@1.9.4` (pinned, with SRI hashes) via `<link>`/`<script>`, and pull in supabase-js with `import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm'`. No build step.
- Inline the Supabase URL and publishable key as constants. Both are public by design — RLS is what protects the data.
- Sign-in is a plain email/password form. Read your own `profiles` row, and if `role` isn't `admin`, show "Admins only" and sign back out.
- The map shows Esri World Imagery (the same satellite view as the app), with OSM as a switchable alternative from `L.control.layers`, and opens fitted to all boxes.
- One `L.circleMarker` per active box: gray when it's on no route, blue when it's on at least one. Hovering shows the name; clicking shows the name plus every route and user it's on.
- Box names come from the source file, so write every file-derived string with `textContent`, never `innerHTML`.
- Open the file in a browser to run it. If the `file://` origin causes trouble, host it anywhere static (GitHub Pages, Netlify drop).

`ponytail:` one `select` per table, no pagination. Ceiling: PostgREST's default max of 1000 rows. Add `.range()` paging past 1000 boxes.

**Done when:** the birder sees "Admins only", and the admin sees 132 pins over the right area of Idaho on satellite.

---

## M15: Admin web, select boxes and assign routes

**Selecting boxes**

- Click a marker to toggle it (selected boxes turn orange).
- **Select visible** picks every box in the current view (`map.getBounds().contains(...)`); **Clear** deselects all.
  `ponytail:` no lasso or draw plugin — zoom to the area you want, then Select visible.

**Assigning a route**

- The side panel shows the selected count, a **Route name** input, a **Birder** dropdown (all profiles, by email), and an **Assign N boxes** button.
- Assign calls `rpc('assign_boxes', …)`, then reloads the map.
- If any selected box is already on a route, nothing moves until you confirm: `"2 boxes are already on another route. They'll be added to this one as well. Continue?"`.

**Managing routes**

- The **Routes** list shows name · email · box count · **Delete**.
- Delete soft-deletes the assignment (`update assignments set deleted_at = now()`, after a `confirm()`).
  `ponytail:` the `assignment_boxes` rows stay behind, but the app's pull filters on `assignments.deleted_at is null`, so they're invisible and there's nothing to clean up.
- Removing a single box from a route just deletes its `assignment_boxes` row — the box keeps its other routes and stays on the master map.
  `ponytail:` no UI for that yet; delete and recreate the route as a workaround. Add a per-box "remove from this route" action when routes get edited by hand.

**Done when:** you assign 5 boxes to the birder as "Test Route", the pins turn blue, and Table Editor shows the assignment, 5 `assignment_boxes` rows, and no `assignment_id` column on `nest_boxes`. Assign 2 of those same boxes to a second route: the first route keeps all 5, and the pins stay blue with both routes named in the popup. Deleting a route turns a box gray only when it was on no other route. `scripts/rls-check.ts` still passes.

---

## M16: Mobile, Supabase client and sign-in gate

**Supabase client (`src/db/supabase.ts`)**

- Install the SQLite-backed storage, then build the client:
  `import "expo-sqlite/localStorage/install"`, then `createClient(process.env.EXPO_PUBLIC_SUPABASE_URL, process.env.EXPO_PUBLIC_SUPABASE_KEY, { auth: { storage: localStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false } })`.
- Use dot access so Expo inlines the variables, and throw a readable error if either one is missing.
- Use `AppState` to start auto-refresh when the app is active and stop it in the background.
- Try without `react-native-url-polyfill`. If supabase-js throws URL errors, **ask before adding it**.

**Session context (`src/components/UserProvider.tsx`)**

- Expose a context `{ user, signIn, signOut }`.
- `signIn` = `signInWithPassword`, then read your own `profiles` row, then cache `{ id, email, role }` in `expo-sqlite/kv-store`.
- `user` starts from that cache synchronously, which is why the app opens offline.
- `signOut` clears the cache even if the network call fails.

**Sign-in screen (`src/app/sign-in.tsx`)**

- Email and password fields (`autoCapitalize="none"`, `textContentType`), a 48dp button, and `KeyboardAvoidingView`.
- A network failure shows "You need a connection to sign in the first time."

**Wiring it up**

- `src/types/index.ts`: add `email: string` to `User`.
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
  - `importCollection`, `exportCollection`, `addCollection`, `updateCollection` and `deleteCollection` in `src/db/collections.ts`. There is no phone-side delete button: when the admin removes a route, the next Sync's cleanup soft-deletes the stale rows directly in SQL (M18).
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

---

A box on several routes keeps one box row, one note history.
`SCHEMA_VERSION` → 6 (pre-release in-place edit per the rules — the local DB rebuilds, dev data is disposable).

- **`src/types/index.ts`:** `NestBox` has no `collection_id`; `LegacyObservation.observed_on: string | null`. Nest and box notes stay `string`.
- **Queries** (join through `assignment_boxes` instead of a `nest_boxes.collection_id`):
  - `getBoxesByCollection` → `SELECT b.* FROM nest_boxes b JOIN assignment_boxes ab ON ab.nest_box_id = b.id WHERE ab.collection_id = ? AND b.deleted_at IS NULL ORDER BY b.name`;
  - `getAllCollections` → both count subqueries group by `ab.collection_id` over `assignment_boxes`;
  - `getObservationsByCollection` → same join for its `WHERE`.
- **Box sheet (`src/app/box/[id].tsx`):** show the route names the box is on (`getCollectionNamesByBox` runs a `SELECT c.name … ORDER BY c.name` returning rows joined in JS, so a route name containing a comma stays intact) so a shared box is not a surprise in the field.
- **Sort order:** note queries become `ORDER BY observed_on IS NULL, observed_on DESC, updated_at DESC` so undated notes sort last.
- **`src/lib/format.ts`:** `toMDY(null)` returns `"Undated"`; `format.test.ts` covers it.
- **RBAC on the phone:** in `src/app/box/[id].tsx`, long-pressing a note line runs `canDelete(user, note)`. Allowed → confirm `Alert` → `deleteObservation(db, user, id)` (soft-delete, marks it to upload). Not allowed → no action, and the row gets `accessibilityHint="Long-press to delete"` only when deleting is allowed.

**Done when:** a new note's `created_by` is your Supabase user id; a birder can long-press-delete only their own notes; an admin can delete any note; undated notes show "Undated" at the bottom of the list; **a box on two routes appears on both maps and shows one shared history under both**; `npm test`, lint and tsc pass; and nothing imports the removed modules.

---

## M18: Mobile, download assignments (pull)

**`src/lib/sync.ts` — pure mapping (no native imports)**

- `toLocalRows(assignments)` maps the nested server JSON to local `collections`, `nest_boxes`, `assignment_boxes` and `observations` rows. Each box is emitted **once** even when nested under two routes; `assignment_boxes` carries the pairings separately:
  - booleans become 0/1;
  - `properties` (jsonb) becomes `properties_json`;
  - `observed_on` stays `YYYY-MM-DD` or null (undated legacy notes);
  - rows with `deleted_at` set are dropped.
- `toServerObservation(o)`: the reverse, for the push (drops `sync_status`).
- `src/lib/sync.test.ts` covers the null cases (`observed_on` kept as null, booleans → 0/1, dropped `deleted_at` rows) and asserts a mapped collection row's `created_by` equals the assignment's `created_by`.

**`src/db/sync.ts` — `pullAssignments(db, user)`**

One request fetches the user's routes and everything under them:

```js
supabase
  .from("assignments")
  .select(
    "id, name, created_by, assignment_boxes(nest_box_id), nest_boxes(*, observations(*))",
  )
  .eq("assigned_to", user.id)
  .is("deleted_at", null);
```

`created_by` is required here: the local `collections.created_by` is `NOT NULL`, and `nest_boxes(*)` / `observations(*)` return their own. The nested `assignment_boxes(nest_box_id)` is flattened by `toLocalRows` into local rows, so each box appears **once** however many routes list it.

Then one `withTransactionAsync` writes it all:

- **collections:** `INSERT … ON CONFLICT(id) DO UPDATE SET name = excluded.name, created_by = excluded.created_by, deleted_at = NULL`, with the assignment's `created_by` and `sync_status = 'synced'`.
- **boxes:** unconditional upsert, once per box (boxes are server-owned).
- **assignment_boxes:** upsert every pair the server returned — this is what puts a shared box on both routes.
- **observations:** upsert `… WHERE observations.sync_status = 'synced'`, so local notes waiting to upload always win.
- **cleanup (same transaction):** delete local `assignment_boxes` rows that did not come back — but keep a box that still holds a note waiting to upload, so the route the guard below keeps alive renders with that box rather than empty — then soft-delete any local collection or box that no longer appears on any route unless it holds notes waiting to upload.

Cleanup is why the phone has no delete button: when the admin removes a route (or drops a box from one), the next Sync updates the phone.

**`src/app/index.tsx`** header: a **Sync** button (pull only for now). Offline shows "No connection. Your notes are safe on this phone."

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

**Done when:** a note taken in airplane mode on a Test Route box shows up in Table Editor `observations` after Sync with Wi-Fi back on, a note deleted on the phone has `deleted_at` set there too, the pending count drops to 0, and a second Sync uploads nothing. Start from a clean slate and walk it by hand.

**Setup.**

- **Supabase — clean slate:** Table Editor → `assignments` and `assignment_boxes` must be empty; if not, `delete from public.assignments;` (the join rows cascade). `profiles` shows the admin as `admin` and the birder as `birder`.
- **Birder account:** `birder-test@example.com` is the birder's login, used **on the phone in the Expo Go app** (runbook step 2) — the admin page is browser-only and admins-only. A made-up address signs in fine: Auto Confirm means Supabase sends no email, and the plan never emails a password. Confirm it is **Confirmed** and set a known password:
  `select email, email_confirmed_at from auth.users where email = 'birder-test@example.com';`
  If `email_confirmed_at` is null, delete the user and re-create it with **Auto Confirm User** on; then Authentication → Users → ⋯ → **Reset password**. (Swap in `you+birder@example.com` only if you want the address to be real.)
- **Birder phone:** reinstall the app in Expo Go (or clear its data) so no stale route lingers.

1. **Admin webpage:** sign in as the admin → 132 gray boxes, no routes. Select 5 boxes (or **Select visible**), name it **Test Route**, pick the birder's email, **Assign 5 boxes** → the pins turn blue and the Routes list shows _Test Route · <birder email> · 5 boxes_. Supabase: `assignments` has 1 row, `assignment_boxes` 5.
2. **Mobile (birder):** sign in on Wi-Fi, tap **Sync** → the Test Route row shows "5 boxes" and the footer has no pending line.
3. **Mobile (birder):** airplane mode **on**; open a Test Route box and save two notes via **New Observation**. The footer reads **"2 notes waiting to sync"**.
4. **Mobile (birder):** tap **Sign out** → the guard warns the notes stay on this phone and upload next time this user signs in; tap **Cancel**.
5. **Mobile (birder):** airplane mode **off**, tap **Sync** → the alert reads **"Uploaded 2 notes · 1 route, 5 boxes."** and the pending line disappears.
6. **Supabase → Table Editor → `observations`:** the two new rows have `created_by` = the birder's user id and `deleted_at` empty.
7. **Mobile (birder):** long-press one note → **Delete note → Delete** → the footer reads **"1 note waiting to sync"**; tap **Sync**.
8. **Supabase:** that _same_ row now has `deleted_at` set — no new row — and the footer pending line is gone.
9. **Mobile (birder):** tap **Sync** again → the alert reads **"Uploaded 0 notes · 1 route, 5 boxes."**; the Table Editor row count is unchanged.
10. **Admin webpage:** select the same box from step 3 and assign a new **Admin Route** to the **admin's own** email → the pin stays blue (`assignment_boxes` now has 6 rows).
11. **Mobile (admin):** sign the birder out first (its pending count is 0, so it is safe), sign in as the admin, tap **Sync** to pull Admin Route with the shared box and the birder's remaining note; long-press the **birder's** note → **Delete** → **Sync**.
12. **Supabase → Table Editor → `observations`:** that note's `deleted_at` is now set even though `created_by` is still the birder's id — the delete was delivered as an **UPDATE**, not as an insert the RLS insert policy would have rejected (step 11 works).

`npm test`, `npx expo lint` and `npx tsc --noEmit` pass.

---

## M20: End-to-end field test and docs

- [ ] Admin assigns a real route → birder Syncs on Wi-Fi → opens the map (to cache tiles) → airplane mode → takes nest and box notes → Sync back on Wi-Fi → the notes are in Supabase. Run this on Android and iPhone. **Manual, on hardware.**
- [x] Re-run `scripts/rls-check.ts`.
- [x] README: replace the Import / Export / Delete sections with sign-in and Sync, then cover admin page usage and "open routes on Wi-Fi first".
- [x] SRS.md: the first screen now lists your assigned routes with a **Sync** button (no file import). Replace "RBAC deferred to v2" with the delivered behavior. Add `supabase/README` steps (migration order, seed, promoting an admin).

---

## M21: Android build & Google Play (internal testing)

Goal: a signed Android app delivered to the group through the Play Store **internal testing** track — up to **100 testers**, no production access, and therefore **no 12-tester / 14-day closed-test gate** (that rule only guards _production_ for new personal accounts). iPhone gets the **web app** in M22.

- [x] `app.json`: set `android.package` (`com.jillaye.nestnotes`). iPhone uses the web app (M22), so `app.json` needs no iOS settings.
- [ ] **Branded launch screen** (`app.json` → `expo-splash-screen` plugin): replace the Expo defaults (`backgroundColor: "#208AEF"`, `image: "./assets/images/splash-icon.png"`, `imageWidth: 76`) with `backgroundColor: "#4B8DD7"` (the blue of the logo's circle), `image: "./assets/images/big icon box blue white black.png"`, `imageWidth: 200` (**done** — config applied and `assets/images/splash-icon.png` deleted). The plugin takes **one image only**, so the native stage shows the icon alone on blue; `src/components/SplashOverlay.tsx` (already in the repo, mounted by `src/app/_layout.tsx`) then paints the icon + `assets/images/nestnotes text white.png` on the same `#4B8DD7` and fades out once the DB is migrated — the background matches, so the only visible change is the white wordmark appearing. **White** wordmark, not `black`/`blackwhite`: the circle blends into the blue background and white is the only variant that reads on `#4B8DD7`. Expo Go ignores all of this; **remaining:** verify the two-stage launch on the `preview` APK.
- [x] **Google Maps API key** (`react-native-maps` uses Google Maps on Android): enable **Maps SDK for Android** in Google Cloud, create a key restricted to `com.jillaye.nestnotes` + the release SHA-1 (from `eas credentials`, generated on the first EAS Android build), and add the `react-native-maps` config plugin to `app.json`: `["react-native-maps", { "androidGoogleMapsApiKey": "<key>" }]` (SDK 58 uses the plugin; `android.config.googleMaps.apiKey` is the legacy field).
      `ponytail:` the key ships inside the APK, so it is not a secret — the package + SHA-1 restriction is the protection, not hiding the key.
- [x] `.env` is gitignored, so EAS builds won't see it. Set the two public vars for the build environment (they are the publishable values, so this is safe):
      `npx eas-cli@latest env:set --environment preview --environment production --name EXPO_PUBLIC_SUPABASE_URL --value <url> --visibility plaintext`
      `npx eas-cli@latest env:set --environment preview --environment production --name EXPO_PUBLIC_SUPABASE_KEY --value <key> --visibility plaintext`
- [x] `eas.json`: a `preview` profile (`distribution: "internal"`, `buildType: "apk"`) for hands-on testing, and a `production` profile (`buildType: "app-bundle"`, remote `versionCode` auto-increment) for the Play internal-testing track. `submit.production.android.track` is `"internal"`.
- [ ] Google Play Console ($25 one-time): create the app, then complete **Data safety** (location + account data), **Content rating**, and add a **privacy policy URL** — required because the app collects location and has accounts.
- [ ] Upload the `.aab` to the **internal testing** track (first upload is manual; `npx eas-cli@latest submit --platform android` handles later ones), then add up to 100 testers by email and share the **opt-in link**. The app is not publicly listed, so the group installs from that link and gets updates automatically.
      `ponytail:` internal testing is Google's QA track; using it as the group's delivery channel caps the group at 100 and keeps the app unlisted. Upgrade path: run the 12-tester / 14-day closed test to unlock production if the group ever grows past 100.
- [x] **At first release:** `CREATE_SCHEMA_SQL` is frozen as shipped v6 and migrations are append-only `PRAGMA user_version` steps in `MIGRATIONS` (`src/db/schema.ts`), covered by `src/db/schema.test.ts`.

**Done when:** a tester installs the app from the Play internal-testing opt-in link and sign-in → Sync → map → note → Sync works; a later `eas submit` updates the same testers with no reinstall; and the whole group is ≤100 testers.

---

## M22: iPhone web app (static export + PWA)

Goal: the whole app runs in Safari on an iPhone **for free**. Android keeps the native app (M21); both talk to the **same Supabase**, so routes and notes are shared.

- [x] `app.json`: change `web.output` from `"server"` to `"static"`, so `npx expo export --platform web` writes a static site to `dist/` with no Node server.
- [ ] **Web map.** `react-native-maps` is iOS/Android only, so the collection map is blank on web. Add `src/app/collection/[id].web.tsx` that draws the boxes with **Leaflet** (the same library `admin/index.html` uses); the native `[id].tsx` stays for Android.
      `ponytail:` reuse the Leaflet CDN/SRI block from `admin/index.html` and keep the two maps as separate files rather than one abstraction. If the CDN-global approach fights React's lifecycle, `npm install leaflet` — **ask first** (new dependency).
- [ ] **expo-sqlite on web.** Add `metro.config.js` (none exists yet) that (a) pushes `"wasm"` onto `config.resolver.assetExts` and (b) sets `Cross-Origin-Embedder-Policy: require-corp` and `Cross-Origin-Opener-Policy: same-origin` (SharedArrayBuffer). See the expo-sqlite "Web setup" docs.
- [ ] **Supabase auth storage.** `src/db/supabase.ts` reads `localStorage` (installed by `expo-sqlite/localStorage/install`). On web the browser already has `localStorage`; confirm the session survives a reload and add a `.web.ts` variant only if the polyfill misbehaves.
- [ ] **Host with custom headers.** Deploy `dist/` to Netlify / Cloudflare Pages / Vercel (free tiers) with a `_headers` (or `vercel.json`) file sending the two COOP/COEP headers. GitHub Pages cannot set response headers, so it is out.
- [ ] **PWA polish.** Add `public/manifest.json` (name, icons, `display: "standalone"`, `start_url`, and `background_color` / `theme_color` `#4B8DD7`) so **Add to Home Screen** gives a full-screen app icon. The icons come from `assets/images/big icon box blue white black.png` (same logo as the Android launch screen).
- [ ] **Branded launch screen (web).** The `app.json` `expo-splash-screen` config from M21 never applies here, so iOS's launch look comes from the page itself: add `src/app/+html.tsx` whose `<body>` is `background: #4B8DD7` with `<meta name="theme-color" content="#4B8DD7">`, so the page is blue from first paint instead of white. `src/components/SplashOverlay.tsx` (icon + `assets/images/nestnotes text white.png`) then covers the DB-init wait as on Android; `expo-splash-screen` is a no-op on web, so nothing native is involved.
      `ponytail:` iOS standalone shows a plain `#4B8DD7` page until JS paints — no icon or wordmark pre-JS. Upgrade path: `apple-touch-startup-image` link tags in `+html.tsx` if the bare blue stage matters.
- [ ] **Test on a real iPhone** over HTTPS: sign in, Sync a route, take a note in airplane mode, Sync back on Wi-Fi, and see it in Supabase.
      `ponytail:` iOS can evict a web app's storage, so keep Sync frequent — Supabase is the durable copy. Upgrade path: call `navigator.storage.persist()` at first launch.

**Done when:** an iPhone user opens the hosted URL in Safari, taps Add to Home Screen, signs in, Syncs a route, takes a note in airplane mode, and finds it in Supabase after syncing on Wi-Fi — all for free; the M21 Android app shows the same routes and note history.

---

## Files touched (whole plan)

New: `supabase/migrations/0001_init.sql`, `scripts/seed-boxes.ts` (+ `.test.ts`), `scripts/rls-check.ts`, `admin/index.html`, `src/db/supabase.ts`, `src/db/sync.ts`, `src/lib/sync.ts` (+ `.test.ts`), `src/components/UserProvider.tsx`, `src/components/SplashOverlay.tsx`, `src/app/sign-in.tsx`.
New (M21–M22 distribution): `eas.json`, `metro.config.js`, `src/app/collection/[id].web.tsx`, `src/app/+html.tsx`, `public/manifest.json`, and the host header file (`_headers` or `vercel.json`).
Edited: `src/app/_layout.tsx`, `src/app/index.tsx`, `src/app/collection/[id].tsx`, `src/app/box/[id].tsx`, `src/app/box/[id]/observe.tsx`, `src/db/{schema,collections,boxes,observations}.ts`, `src/lib/{permissions,format}.ts`, `src/lib/{permissions,format}.test.ts`, `src/types/index.ts`, `package.json` (test script + removed deps), `app.json`, `.gitignore`, `README.md`, `SRS.md`.
Removed npm dependencies: `expo-document-picker`, `expo-sharing`, `expo-file-system`.
New npm dependencies: **none** (`react-native-url-polyfill` only if M16 proves it necessary, and only after asking; `leaflet` only if the M22 CDN approach fails, and only after asking).

## Still deferred

Add a box on the map (the `addBox` function exists, unwired), edit observations, rename boxes, split legacy notes, an admin "set date on note" tool for the undated imported notes, hard purge of soft-deleted rows, a role-management UI (use SQL for now), in-app password reset, and incremental and realtime sync.

```

```
