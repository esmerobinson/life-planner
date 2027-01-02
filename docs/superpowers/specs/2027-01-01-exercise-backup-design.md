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
- **Today** shows names only (`waiting`), by the same rule, until her day ends at 3am, so she can still tick it
  private. A day with an unreadable exercise row is left out.
- **Off** (Sync page): deletes the copy and stops every device saving, until On.
- The save replaces everything, so an edit, deletion or private tick leaves nothing old behind. (Cloudflare's own
  short-term database recovery history still exists.) At most 1 MB: the oldest days are left out first.

## API
| Path | Key | |
|---|---|---|
| `GET /v1/exercises` (`?format=text`) | reader | the last copy, with `savedAt` |
| `POST /v1/exercise-backup` | sync | save a snapshot; `409 backup_off` when off |
| `GET /v1/exercise-backup/state` | sync | `{on, hash, savedAt, days}` |
| `POST /v1/exercise-backup/switch` | sync | `{on}`; off deletes the copy |

The reader key opens only `GET /v1/exercises`; its wrong tries count in their own bucket. Unset
(`EXERCISE_READER_HASH`): 503. It is stored on the server readable, not sealed like the journal (her choice).

## Deploy (Core), in this order
1. `d1 migrations apply esmeworld-sync --remote` (0003).
2. Make a random key; put its SHA-256 in with `wrangler secret put EXERCISE_READER_HASH`. Give her partner the key
   privately, never in the group chat or the repo.
3. Deploy the Worker, then the app. An app in front of an older Worker just waits (404).

## Plan
1. Server: format, storage, routes, tests. 2. App: snapshot reader and privacy tests. 3. App: saver and runner.
4. Sync page box with the switch (placeholder look). 5. Full tests, browser test, independent privacy review.
