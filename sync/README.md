# Esmeworld sync server

A small Cloudflare Worker + D1 database that lets every Esmeworld device (Mac app,
iPhone, browsers) keep a full local copy of `items` and `goals` and meet in one place.
One shared passphrase, per-row last-write-wins, nothing ever hard-deleted, free tier only.

The binding contract (v1.1) is [`docs/superpowers/specs/2026-10-28-sync-api.md`](../docs/superpowers/specs/2026-10-28-sync-api.md),
including the **client obligations** the app must follow. `BUILD-REPORT.md` explains the design
decisions, the security-review fixes and what has not been verified.

## Endpoints

- `GET /v1/health` (no auth): `200 {"ok":true,"version":1}`.
  Use it to check the Worker is up.
- `POST /v1/sync` (Bearer token, JSON): uploads changed rows (last write wins per row) and returns rows changed
  elsewhere since `cursor` (500 rows / 1 MiB of data per page, `hasMore`), plus the stored winner for any of
  the caller's changes that lost. `409 cursor_ahead` means the client must reset its cursor to 0.
- `GET /v1/export` (Bearer token): `{"exportedAt":…,"items":[…],"goals":[…]}` with every current row's data.
  Used for the nightly backup on the Mac.
- `GET /v1/pinterest-board?board=<user>/<board>` (Bearer token): the pins of a public Pinterest board, for the
  app's Vision board page, as `{"board":…,"fetchedAt":<ms>,"pins":[{"img":"https://i.pinimg.com/736x/…","link":"https://www.pinterest.com/pin/…"}]}`.
  The Worker reads `https://www.pinterest.com/<user>/<board>.rss` (no login; Pinterest's feed holds roughly the
  25 most recent pins) because browsers cannot (no CORS). It needs the sync token, so it is not an open proxy,
  and wrong tokens count toward the same rate limit as sync. `board` must match
  `^[A-Za-z0-9_-]{1,64}/[A-Za-z0-9_-]{1,100}$` (`400 bad_board`). Upstream: 5 s timeout, at most 256 KB (the real feed is ~18 KB), redirects
  not followed; any failure is `502 pinterest_unavailable`. Only `https://i.pinimg.com/` images and
  `https://www.pinterest.com/` / `https://pinterest.com/` links are returned; anything else in the feed is dropped.
  Parsing is linear in the body size whatever the feed holds (`shared/pinterestFeed.ts`). Parsed boards are kept in
  the edge cache (Cache API) for 15 minutes, and cached pins are filtered again when read. Caveat: the Cache API is
  likely a no-op for Workers served on `*.workers.dev`, so every call there probably reaches Pinterest; the app itself
  only asks when its own copy is older than 15 minutes or on "Refresh". After deploy, two authenticated calls a minute
  apart with different `fetchedAt` confirm the cache is inert (acceptable for one user).

- **Exercise backup** (`src/exerciseBackup.ts`, spec `docs/superpowers/specs/2027-01-01-exercise-backup-design.md`):
  the last copy of her finished Mental health exercises, and nothing else. `POST /v1/exercise-backup`,
  `GET /v1/exercise-backup/state` and `POST /v1/exercise-backup/switch` take the Bearer sync token;
  `GET /v1/exercises` (`?format=text`) takes the separate reader key (`EXERCISE_READER_HASH`), which opens nothing else.

Errors are always `{"error":"<code>"}`. Every response carries `Cache-Control: no-store`.

Client limits:
- At most 500 changes and about 1 MB per request. The hard server caps are 2000 changes and 5 MiB,
  but small requests stay well inside the free plan's CPU budget.
- Every row's `data` must itself carry `id` and `updatedAt`. The export contains only `data`, so a
  restore needs them.

### Export caveats

- **A cut-off export still has status 200.** The status line is sent before streaming starts. The backup
  writer must parse the WHOLE body as JSON before replacing the previous backup file, and keep the old file
  if parsing fails.
- **About 49,000 rows at most.** The export reads 1000 rows per D1 query, and the free plan allows about
  50 D1 queries per request (one is used by the auth check). Beyond that the stream fails part-way, and the
  backup writer detects it as above. Paginating the export would be the fix if the data ever grows that large.

### Observability

`wrangler.jsonc` sets observability explicitly:
- Workers Logs are on, but only for our own log line (a fixed failure code).
- Invocation logs and traces are off: they record per-request metadata, and there is no switch to exclude
  request headers such as `Authorization` from them.
- Query strings are redacted.

`wrangler tail` still works for live debugging. Treat its output as sensitive.

## Due reminders (cron)

Esmeworld puts Esme's reminders into **Due** (her partner's reminders app) from this Worker. One cron
trigger (`*/15 * * * *` in `wrangler.jsonc`; the free plan allows 5 per account and the legacy worker
uses 4) runs `src/due/cron.ts`:

1. Nothing happens unless the **`DUE_TOKEN`** and **`DUE_BASE_URL`** (https) secrets are both set.
2. Reads her settings: the synced `prefs` table, row `due` (plain JSON, not encrypted; the app writes it
   from its Reminders page). Off unless `on` is `true`. Fields: `on`, `timeZone`, `plan`, `review`,
   `countNudge`, `nudge` ("HH:MM"), `leadMinutes` (0-240, default 30), `alarms` (default `true`) and
   `alarmMinutes` (0-60, default 5; no page writes these two yet), `lines` (up to 50, 1-120 chars), and where she
   is for sunset: `lat`, `lon` (both or neither; else her time zone's city: New York, Rio, London) and
   `place` (the page's choice). The old `dueFirst`/`dueSecond` are still accepted, no longer read.
   `POST /v1/sync` refuses a malformed `due` row (`400 bad_change`); unknown fields are allowed.
3. Reads her open items (only the fields the rules need, via `json_extract`) and the day's kept picks on
   Today (`prefs` row `today-fill:<day>`), and works out today's reminders (`src/due/rules.ts`; her day
   runs 3am to 3am in her zone): "Plan your day", "Review your day", timed to-dos (`time` minus her
   lead, at most 10) and, for each, an **alarm** `alarmMinutes` before (sent with `alarm: true` so the
   Due iPhone app can ring it like a Clock alarm via AlarmKit, asked of Oliver's agent 25 Nov 2026;
   until then Due shows it as an ordinary reminder; never sent once its time has passed; at most 10),
   **Remind me** (an item's `remindAt`: "HH:MM", or "sunset-N" minutes before sunset,
   NOAA formula in `src/due/sun.ts`; on a day it is on Today and not done; at most 10), **one count** at
   `countNudge` (default 14:00) of what is left on Today without a reminder of its own ("N to-dos left
   today, pick one"; nothing when 0; replaced as she ticks things off until it goes off, then left for
   her snooze), and the motivation nudge (only if nothing was ticked off today; one of her lines a day,
   in turn). Untimed to-dos and habits get no reminder each (20 Nov 2026). Titles only: never notes,
   pages or the journal.
4. Diffs against Due (`GET /due/api/state`, ours = `type:"esmeworld"`) and makes the fewest calls
   (`src/due/reconcile.ts`). Ids are never reused: `esmeworld-<yyyymmdd>-<what>-v<hash of title and
   time>` (`g2`, `g3` when made again). A change is a new version, created before the old one is
   cancelled. Every id the Worker cancels is logged in `meta` (`due_x:<id>`, 3 days) before the DELETE,
   so only a reminder SHE completed or deleted in Due counts as dismissed for the day. At most 3 of
   our own cancellations per reminder per day (12 for the count; no flapping). A reminder whose time has passed is never
   sent (Due drops them). "Already exists" means that version is there. Compared by id, never by
   Due's echo, so a different format there causes no churn. dueAt is plain local time in Due's own
   zone (US Eastern), with the offset elsewhere.

Safety: a run has a 20 s deadline and 5 s per call (a call starts only if it can end in time), well
inside the 60 s lease (`due_lease`), so runs never overlap; at most 40 calls; Due unreachable, 5xx,
401/403 or 429 stops the run (a fixed code is logged) and the next run retries; 3 refusals stop the run
and Due is left alone for an hour (`due_backoff`); Off with nothing left in Due skips Due entirely
(`due_off_clean`). Due's state is read up to 8 MB; above 256 KB only our ids of yesterday, today and
tomorrow are found by text search (inside the `reminders` array, one pass) and only their objects
parsed; a full parse is only a logged fallback (`due_reminders_state_fallback`). The zones the app
offers are worked out by arithmetic (no Intl in a run). `test/cpu` (Node, M-series Mac; a year of Due,
10k reminders): warm under 2 ms, a cold fresh process about 3 ms (5 ms with nested objects). The items
query hands the rules at most 300 real candidates, in their own order. A sync that
ticks something off, bins it, or carries a time, day or deadline (or the `due` row) starts a run
**after** its answer is sent (`ctx.waitUntil`), at most one a minute (`meta.due_sync_run`, taken
only once the lease is). The token is only ever in the Authorization header to Due.

## Layout

```
src/index.ts      router, auth pipeline, response headers
src/auth.ts       SHA-256 hex, constant-time compare, Bearer parsing
src/ratelimit.ts  failed-auth limits (per IPv4 / IPv6 /64 bucket, global cap) in D1 table auth_failures
src/cors.ts       exact-origin allow list
src/http.ts       limits, JSON/error helpers, capped body reading
src/sync.ts       validation, last-write-wins upserts, the paginated pull, returned winners
src/export.ts     streamed export
src/pinterest.ts  public Pinterest board feed -> pins (fetch, edge cache)
src/due/          Due reminders: cron.ts (the run), rules.ts (what she wants), reconcile.ts (the diff),
                  client.ts (Due's API), prefs.ts (her settings row), time.ts (her zone, the 3am day)
shared/token.ts   passphrase -> token -> hash (NFC, WebCrypto only; reusable by the client)
shared/pinterestFeed.ts  RSS -> pins parser and URL filter, linear time on any input (indexOf, bounded slices)
tools/set-passphrase.mjs   sets the SYNC_TOKEN_HASH secret (hidden input)
migrations/0001_init.sql   D1 schema
```

## Tests

```sh
cd sync
npm ci
npm test            # vitest: Worker tests run in workerd/Miniflare with a real local D1
npm run typecheck   # tsc for the Worker code and for the Node-side code
```

Everything runs locally; no Cloudflare account is needed and nothing is contacted.

## Deploy steps (for later, with Esme present; the build agent never deploys)

Hard-won rules:

- **Never use the repo-root `wrangler.jsonc`.** It belongs to the legacy WhatsApp worker.
- Wrangler walks UP the directory tree to find a config when none is given, so a command run in
  the wrong place can silently target the legacy worker. **Always pass `--config` with the absolute
  path to `sync/wrangler.jsonc`**, and run wrangler from an empty directory.
- Use the wrangler installed in `sync/node_modules` (pinned version), not a bare `npx wrangler`
  from another directory (that would download an unpinned copy).

```sh
SYNC=/absolute/path/to/life-planner/sync      # adjust
WRANGLER="$SYNC/node_modules/.bin/wrangler"
CONFIG="$SYNC/wrangler.jsonc"
cd "$SYNC" && npm ci
cd "$(mktemp -d)"                              # an empty directory: nothing to pick up

"$WRANGLER" login                               # once, if not logged in

# 1. Create the database. If wrangler offers to add the binding to a config file for you,
#    answer NO, then paste the printed database_id into sync/wrangler.jsonc BY HAND, replacing the
#    00000000-… placeholder, and commit it (the id is not a secret).
"$WRANGLER" d1 create esmeworld-sync --config "$CONFIG"

# 2. Apply the schema to the real (remote) database.
"$WRANGLER" d1 migrations apply esmeworld-sync --remote --config "$CONFIG"

# 3. Deploy the Worker (it fails closed with 500 until the secret exists).
"$WRANGLER" deploy --config "$CONFIG"

# 4. Set a THROWAWAY smoke-test passphrase first (see the smoke test below). Hidden input, typed twice.
node "$SYNC/tools/set-passphrase.mjs"
```

### Post-deploy smoke test (with the throwaway passphrase), then reset

The helper never prints the token. For the smoke test only, derive the throwaway token yourself.
Never do this with the real passphrase.

```sh
URL=https://esmeworld-sync.<your-subdomain>.workers.dev
TOKEN=$(node -e "import('$SYNC/shared/token.ts').then(async m => console.log(await m.deriveToken('<throwaway passphrase>')))")
```

1. **Health:** `curl -sS $URL/v1/health` returns `{"ok":true,"version":1}` with `Cache-Control: no-store`.
2. **401:** `curl -sS -i $URL/v1/export` (no token) returns `401 {"error":"unauthorized"}`.
3. **Lockout:** step 2's tokenless request already counts as one failure, so from the same network
   four more requests with a wrong token return 401, and the next one (even with `$TOKEN`) returns
   `429` with `Retry-After`. Your own IP is then locked for 15 minutes; the reset in step 9 clears it.
4. **Bulk write:** POST 2000 small rows in one request (`deviceId` like `smoke-test-1`, `cursor` 0).
   Expect `applied: 2000`.
5. **Large body:** POST a body of about 4 MB (a few rows with big `data`). Expect 200, not a CPU-limit
   error (Cloudflare error 1102).
6. **Pull:** POST `{"deviceId":"smoke-test-2","cursor":0,"changes":[]}` and follow `cursor` while
   `hasMore`. Every row must arrive exactly once.
7. **Export:** `curl -sS -H "Authorization: Bearer $TOKEN" $URL/v1/export | node -e "JSON.parse(require('fs').readFileSync(0,'utf8'))"`
   must parse.
8. **CPU:** while doing steps 4 to 7, watch `"$WRANGLER" tail esmeworld-sync --config "$CONFIG"` for CPU
   time and exceeded-limit outcomes.
9. **Reset** all smoke-test data and the counter, so real devices start clean:
   ```sh
   "$WRANGLER" d1 execute esmeworld-sync --remote --config "$CONFIG" \
     --command "DELETE FROM rows; DELETE FROM auth_failures; UPDATE meta SET value = 0 WHERE key = 'seq';"
   ```
10. **Real passphrase:** Esme runs `node "$SYNC/tools/set-passphrase.mjs"` again with the real
    passphrase. Nothing is printed but "Secret set.".
    - Optional rehearsal that touches nothing: add `--dry-run`; it prints only the hash length, 64.
    - Then `unset TOKEN`.

### Changing the passphrase later

**Changing the passphrase is for convenience. If someone may know your passphrase, ask for a
full re-key first; changing it alone does not lock them out of the journal.** (The journal's key
is not re-encrypted when the passphrase changes, so every passphrase it ever had still opens it.)

Your journal keeps working through a passphrase change, as long as you do it in this order:

1. Run the helper again (`node "$SYNC/tools/set-passphrase.mjs"`) and type the new passphrase.
   From now on, sync on every device stops until it gets the new passphrase.
2. **First**, on a device where the journal is already open (the Mac), type the new passphrase on
   the Sync page and press Save (since simple sign-in, 1 Dec 2026, the app calls the passphrase
   "password": this is Sync → Change password). Once it has synced, the journal can be opened with the new
   passphrase too. If that device asks "Type your old passphrase once", type the old passphrase
   there (this only happens once, on devices set up before this was possible).
3. **Then** type the new passphrase on the Sync page of each other device (Sync → Sign in again).
   Their journals open with it.

The old passphrase still opens the journal, on any device. Changing the passphrase stops it
working for sync, not for the journal. (The journal's own key never changes; each new passphrase
gets a locked copy of it, stored with your other synced data, that only that passphrase opens.)

If you type the new passphrase on another device first, that's fine: its journal opens by itself
once step 2 has been done somewhere.
