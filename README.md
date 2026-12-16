# NestNotes

Offline-first mobile app for bluebird nest-box trail volunteers. An admin assigns
you a **route** (a group of GPS-tagged nest boxes); you drive it and record what
you find at each box — nests, eggs, chicks, cleaned-out, or "box missing"
conditions.

Everything is written to the phone's `expo-sqlite` database first, so it works
with or without cell service. Tapping **Sync** uploads the notes you took and
downloads the routes assigned to you — the phone never assumes a connection.

## Requirements

- A phone with [Expo Go](https://expo.dev/go) (Android or iOS)
- Node.js 26+ on the development machine
- An account (email + password) created by an admin
- A `.env` file in the repo root with `EXPO_PUBLIC_SUPABASE_URL` and
  `EXPO_PUBLIC_SUPABASE_KEY` (see [supabase/README.md](supabase/README.md))

## Get started

```bash
npm install
npm start
```

`npm start` is just `npx expo start`. Scan the QR code with Expo Go (Android) or
the Camera app (iOS). The first launch needs a connection so you can sign in once;
after that the app opens offline from the cached user.

If the phone isn't on the same Wi-Fi as this machine, start through a tunnel
instead — slower, but it reaches a device on any network:

```bash
npx expo start --tunnel
```

## Using the app

### 1. Sign in

Enter the email and password an admin gave you and tap **Sign in**. There is no
self sign-up and no in-app password reset — ask an admin to create your account or
reset the password from the Supabase dashboard. The signed-in user is cached on
the phone, so a relaunch in airplane mode skips sign-in.

### 2. Sync your routes

Tap **Sync** in the header. Sync uploads your pending notes, then downloads the
routes assigned to your account. Do this **while on Wi-Fi** before heading out:
the routes, their boxes and their imported history land on the phone and are then
available offline. The alert reports what moved, e.g. "Uploaded 2 notes · 1
route, 5 boxes." The footer shows "N notes waiting to sync" whenever you have
notes the server hasn't seen yet.

There is no delete button for a route on the phone: when an admin removes a route
or drops a box from one, the next Sync cleans it up — unless a box still holds a
note waiting to upload, which is kept until it syncs.

### 3. Open a trail on the map

Tap a route to see its boxes as pins. Tapping a pin opens the box sheet: name,
coordinates, the routes the box is on, and the note history (newest first, undated
imported notes last). Allow location access to see your live position and use the
**Navigate to box** button (Google Maps on Android, Apple Maps on iOS, driving
directions).

### 4. Take a note

**New Observation** → choose **Box present** (nest note: nests / eggs / chicks /
cleaned out) or **Box missing** (box note: tick one or more conditions). The date
defaults to today (`MM/DD/YYYY`) and the inspector name is remembered from last
time. Saving with an invalid date, no inspector name, or no box condition is
blocked. Notes are saved locally first and upload on the next Sync.

### 5. Delete a note

Long-press a note line to delete it. You can delete a note you took; an admin can
delete any note. The note is removed from the phone and marked for deletion on the
next Sync, so a route that still holds your unsynced notes is kept until nothing is
lost.

## Admin page

The admin map is one static file, [`admin/index.html`](admin/index.html) — open it
in a browser (double-click it, or host it anywhere static). It signs in with the
same accounts; non-admins see "Admins only".

- **Assign a route:** click boxes to select them (they turn orange), or zoom to an
  area and use **Select visible**. Give the route a name, pick a birder, then press
  **Assign N boxes**. Assigning a box that is already on another route links it to
  both.
- **Manage routes:** the **Routes** list shows each route's name, birder and box
  count. **Delete** soft-deletes it; its boxes stay on the master map and on their
  other routes.
- Pin colors: gray = on no route, blue = on at least one route, orange = selected.

## Offline map tip

Pins, notes and GPS work with no signal — that data lives on the phone. The
**base map tiles are the only thing that needs the network.** After syncing a
route, open it once on Wi-Fi and pan/zoom over the area so the tiles get cached.
In airplane mode you'll still see the pins and your blue dot, but map areas you
never viewed render blank.

## Field checklist

- **Airplane mode:** sync on Wi-Fi first, then map → note → sync-later all work
  with the radio off.
- **Large fonts:** raise the OS text size; controls grow instead of clipping.
- **Dark mode:** the app is intentionally light-only (high contrast for
  sunlight), so it looks the same in the system's dark mode.

## Data & sync

- One SQLite database (`nestnotes.db`) holds routes (`collections`), boxes,
  observations and a small key/value store for the last inspector name.
- Every row uses a string UUID and carries `created_by`, `updated_at`,
  `deleted_at` and `sync_status`; active queries filter `deleted_at IS NULL`.
- Deletes are soft (`deleted_at`) on the phone and on the server.
- Boxes and routes are owned by the server (edited on the admin page); the phone
  only pushes **observations** and pulls routes.
- Row-Level Security on Supabase is the security boundary: any signed-in user can
  read boxes and notes, a birder sees only their own routes and can only delete
  their own notes, and admins can manage everything. See
  [supabase/README.md](supabase/README.md).

## Development

```bash
npm start          # Expo dev server (same as npx expo start)
npm test           # node --test over src/lib, src/db and scripts (no test framework)
npx expo lint      # ESLint
npx tsc --noEmit   # typecheck (there is no tsc script — Expo strips types)
node --env-file=.env scripts/rls-check.ts   # live RLS / RBAC smoke test
```

`npx expo start --tunnel --clear` is the physical-device command: `--tunnel` for a
phone that isn't on the same Wi-Fi, `--clear` to drop Metro's cache when a change
doesn't seem to take.

Layout: routes live in `src/app/` (Expo Router, file-based). Reusable code lives
in `src/components/`, `src/db/` (all SQLite reads/writes plus the Supabase client
and sync), `src/lib/` (dependency-free pure logic with a `*.test.ts` each) and
`src/types/`. The `@/` alias maps to `src/`. Server work is in `supabase/`, the
one-off scripts in `scripts/`, and the admin page in `admin/`.

See [SRS.md](SRS.md) for requirements, [PLAN_2.md](PLAN_2.md) for the v2 milestone
history and [PLAN.md](PLAN.md) for v1.

## Not in v2

Editing or renaming notes, boxes and routes from the phone, adding boxes on the
map, an in-app password reset, and realtime or incremental sync. See the "Still
deferred" section of [PLAN_2.md](PLAN_2.md).
