# Exercise backup: design (approved 2027-01-01)

**Why.** The link to Together only copies on "Send now", from one signed-in device. When it breaks, her
partner sees nothing. This keeps the last saved Mental health exercises on the always-on sync Worker, where
he can look by hand, even with every device of hers closed.

**The hard rule.** Finished workbook exercises and Freeform work ONLY. Never: check-ins, triggers, therapy
homework, reviews, learned notes, highlights, morning pages, notes, goals, to-dos.

## Approaches
- **Sync Worker holds a snapshot a device writes (picked).** Always on; independent of Together.
- Serve from the Mac: fails when it is closed. A copy inside Together: fails when Together does.
- The Worker can't build it itself: the journal is end-to-end encrypted and it has no key.

## How it works
- After each sync that finishes in this session, a device with the journal open builds the snapshot
  (`hub/src/backup/snapshot.ts`) and saves it if the server's hash differs, or it is an hour old.
- Its own reader: it opens only progress marks, exercise answers, the card file and the private ticks. It does
  not reuse `together/journalNotes.ts`, whose "exercise" part also carries triggers, therapy and more.
- One strict format (`sync/shared/exerciseBackup.ts`), checked on the device and again on the server. An
  unknown field or kind refuses the WHOLE save. This stops another record type being added by mistake; it
  cannot judge words (a Freeform entry is whatever she wrote in it).
- **Private tick:** that day shows names only, no questions or answers; a Freeform title (her own words)
  shows as "Freeform work". An unreadable tick, or one held in quarantine, counts as private.
- **Answers wait** (`waiting`, names only by the same rule) until the day is over at 3am in every time zone
  (15:00 UTC next day); work filed or edited later waits the same from when it was written. So she can always
  tick it private first. A tracker card keeps its answers out if a day it was logged on is private. A day with an
  unreadable exercise row is left out.
- **Never from a device that is behind.** A save carries the sync cursor it was built at. In the same statement as the
  write, the server refuses it (`409 backup_behind`) if a private tick or exercise row newer than that exists, so a stale
  device or a save that arrives late can't bring private words back. Unsent ticks or exercises here also wait.
- **From the moment a private tick, or an exercise added, edited or deleted, reaches the server**, reading shows no answers or Freeform titles on any day, until a
  copy made with it is saved (she may close the app in between).
- **Starts off.** Turning it on shares past days too, so the box has a private tick for any day first.
- **Off** (Sync page): deletes the copy and stops every device saving, until On.
- The save replaces everything, so an edit, deletion or private tick leaves nothing old behind. (Cloudflare's own
  short-term database recovery history still exists.) At most 1 MB: the oldest days are left out first.

## API
| Path | Key | |
|---|---|---|
| `GET /v1/exercises` (`?format=text`) | reader | the last copy, with `savedAt` |
| `POST /v1/exercise-backup` | sync | save a snapshot (`?cursor=N`); `409 backup_off` or `backup_behind` |
| `GET /v1/exercise-backup/state` | sync | `{on, hash, savedAt, days}` |
| `POST /v1/exercise-backup/switch` | sync | `{on}`; off deletes the copy |

The reader key opens only `GET /v1/exercises`; its wrong tries count in their own bucket. Unset
(`EXERCISE_READER_HASH`): 503. It is stored on the server readable, not sealed like the journal (her choice).

## Deploy (Core), in this order
1. `d1 migrations apply esmeworld-sync --remote` (0003).
2. Make a random key; put its SHA-256 in with `wrangler secret put EXERCISE_READER_HASH`. Give her partner the key
   privately, never in the group chat or the repo.
3. Deploy the Worker, then the app. An app in front of an older Worker just waits (404).
4. She ticks any older day private, then turns it on: Sync page, "Exercise backup for Oliver".

## Plan
1. Server: format, storage, routes, tests. 2. App: snapshot reader and privacy tests. 3. App: saver and runner.
4. Sync page box with the switch (placeholder look). 5. Full tests, browser test, independent privacy review.
