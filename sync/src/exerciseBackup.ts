// The exercise backup (docs/superpowers/specs/2027-01-01-exercise-backup-design.md): the last copy of
// her finished Mental health exercises. Her devices (sync token) save, switch and check it; her
// partner's reader key opens readExercises and nothing else. Never logs any of it.

import { FREEFORM_NAME, MAX_BACKUP_BYTES, readBackup, type ExerciseBackup } from "../shared/exerciseBackup";
import { sha256Hex } from "./auth";
import { HttpError, json, readJsonBody, utf8Length } from "./http";

interface Row {
  is_on: number;
  body: string | null;
  hash: string | null;
  days: number;
  saved_at: number | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A private tick or exercise change here that came after `seq`. (A journal row's kind is in clear in its id.) */
const changedSince = (seq: string) => `EXISTS (
    SELECT 1 FROM rows
    WHERE seq > ${seq} AND tbl = 'journal' AND (id LIKE 'share:%' OR id LIKE 'exercise:%' OR id LIKE 'exercise-entry:%')
  )`;

// Off, or the device that built it hasn't pulled every private tick and exercise change the server
// has: nothing is written. Decided in the same statement as the write, so neither an out-of-date
// device nor a save that was slow to arrive can ever bring back words since made private, edited
// or deleted, or a copy since switched off.
const SAVE_SQL = `
UPDATE exercise_backup SET body = ?1, hash = ?2, days = ?3, saved_at = ?4, built_at = ?5
WHERE id = 1 AND is_on = 1
  AND ?5 <= (SELECT value FROM meta WHERE key = 'seq')
  AND NOT ${changedSince("?5")}
RETURNING id`;

/** POST /v1/exercise-backup?cursor=N: replaces the whole copy. N: the sync cursor it was built at. */
export async function saveBackup(db: D1Database, request: Request, url: URL, now: number): Promise<Response> {
  const given = url.searchParams.get("cursor") ?? "";
  if (!/^\d{1,15}$/.test(given)) throw new HttpError(400, "bad_cursor");
  const backup = readBackup(await readJsonBody(request, MAX_BACKUP_BYTES));
  if (!backup) throw new HttpError(400, "bad_backup");
  const body = JSON.stringify(backup);
  if (utf8Length(body) > MAX_BACKUP_BYTES) throw new HttpError(413, "payload_too_large");
  const hash = await sha256Hex(body);
  const saved = await db.prepare(SAVE_SQL).bind(body, hash, backup.days.length, now, Number(given)).all();
  if (saved.results.length === 0) {
    const row = await db.prepare("SELECT is_on FROM exercise_backup WHERE id = 1").first<Pick<Row, "is_on">>();
    throw new HttpError(409, row?.is_on === 1 ? "backup_behind" : "backup_off");
  }
  return json(200, { hash, savedAt: now });
}

/** GET /v1/exercise-backup/state: for her devices, never any words. `stale`: answers are hidden until a new save. */
export async function backupState(db: D1Database): Promise<Response> {
  const row = await db
    .prepare(`SELECT is_on, hash, days, saved_at, ${changedSince("built_at")} AS stale FROM exercise_backup WHERE id = 1`)
    .first<Omit<Row, "body"> & { stale: number }>();
  if (!row) throw new HttpError(500, "internal");
  return json(200, { on: row.is_on === 1, hash: row.hash, savedAt: row.saved_at, days: row.days, stale: row.stale === 1 });
}

/** POST /v1/exercise-backup/switch {on}: off deletes the copy in the same statement. */
export async function switchBackup(db: D1Database, request: Request): Promise<Response> {
  const body = await readJsonBody(request, 1024);
  if (!isObj(body) || Object.keys(body).length !== 1 || typeof body.on !== "boolean") throw new HttpError(400, "bad_request");
  await db
    .prepare(
      body.on
        ? "UPDATE exercise_backup SET is_on = 1 WHERE id = 1"
        : "UPDATE exercise_backup SET is_on = 0, body = NULL, hash = NULL, days = 0, saved_at = NULL WHERE id = 1",
    )
    .run();
  return backupState(db);
}

const WORDS_NOTE = {
  shared: "",
  private: " (answers kept private)",
  waiting: " (answers not shown yet)",
} as const;

function asText(backup: ExerciseBackup, savedAt: number): string {
  const out = [`Mental health exercises, last saved ${new Date(savedAt).toISOString()}`];
  if (backup.days.length === 0) out.push("No exercises yet.");
  for (const d of backup.days) {
    out.push(`== ${d.date}${WORDS_NOTE[d.words]} ==`);
    for (const e of d.exercises) out.push([e.title, ...e.answers.map((a) => (a.question ? `${a.question}\n${a.answer}` : a.answer))].join("\n\n"));
  }
  if (backup.olderLeftOut) out.push("(Older days are left out.)");
  return `${out.join("\n\n")}\n`;
}

/**
 * The copy with no answers and no Freeform titles on any day: what shows from the moment a private
 * tick, or an exercise added, edited or deleted, reaches the server until a device saves a copy made
 * with it (she may close the app between the two). Every day, since a tracker card can carry an earlier day's words.
 */
const withoutWords = (b: ExerciseBackup): ExerciseBackup => ({
  ...b,
  days: b.days.map((d) => ({
    ...d,
    words: d.words === "shared" ? "waiting" : d.words,
    exercises: d.exercises.map((e) => ({ kind: e.kind, title: e.kind === "freeform" ? FREEFORM_NAME : e.title, answers: [] })),
  })),
});

/** GET /v1/exercises (reader key): the last copy, as JSON or `?format=text`. */
export async function readExercises(db: D1Database, url: URL): Promise<Response> {
  const row = await db
    .prepare(
      `SELECT is_on, body, saved_at, ${changedSince("built_at")} AS stale FROM exercise_backup WHERE id = 1`,
    )
    .first<Pick<Row, "is_on" | "body" | "saved_at"> & { stale: number }>();
  if (!row || row.is_on !== 1) throw new HttpError(404, "backup_off");
  if (row.body === null || row.saved_at === null) throw new HttpError(404, "no_backup_yet");
  // Checked once more on the way out: only this format ever leaves.
  const stored = readBackup(JSON.parse(row.body));
  if (!stored) throw new HttpError(500, "internal");
  const backup = row.stale ? withoutWords(stored) : stored;
  if (url.searchParams.get("format") === "text") {
    return new Response(asText(backup, row.saved_at), { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  return json(200, { savedAt: new Date(row.saved_at).toISOString(), olderLeftOut: backup.olderLeftOut, days: backup.days });
}
