// The exercise backup (docs/superpowers/specs/2027-01-01-exercise-backup-design.md): the last copy of
// her finished Mental health exercises. Her devices (sync token) save, switch and check it; her
// partner's reader key opens readExercises and nothing else. Never logs any of it.

import { MAX_BACKUP_BYTES, readBackup, type ExerciseBackup } from "../shared/exerciseBackup";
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

/** POST /v1/exercise-backup: replaces the whole copy, unless it is switched off. */
export async function saveBackup(db: D1Database, request: Request, now: number): Promise<Response> {
  const backup = readBackup(await readJsonBody(request, MAX_BACKUP_BYTES));
  if (!backup) throw new HttpError(400, "bad_backup");
  const body = JSON.stringify(backup);
  if (utf8Length(body) > MAX_BACKUP_BYTES) throw new HttpError(413, "payload_too_large");
  const hash = await sha256Hex(body);
  // One statement, so a save already on its way can never bring a switched-off copy back.
  const saved = await db
    .prepare("UPDATE exercise_backup SET body = ?1, hash = ?2, days = ?3, saved_at = ?4 WHERE id = 1 AND is_on = 1 RETURNING id")
    .bind(body, hash, backup.days.length, now)
    .all();
  if (saved.results.length === 0) throw new HttpError(409, "backup_off");
  return json(200, { hash, savedAt: now });
}

/** GET /v1/exercise-backup/state: for her devices, never any words. */
export async function backupState(db: D1Database): Promise<Response> {
  const row = await db.prepare("SELECT is_on, hash, days, saved_at FROM exercise_backup WHERE id = 1").first<Omit<Row, "body">>();
  if (!row) throw new HttpError(500, "internal");
  return json(200, { on: row.is_on === 1, hash: row.hash, savedAt: row.saved_at, days: row.days });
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
  waiting: " (answers follow once the day is over)",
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

/** GET /v1/exercises (reader key): the last copy, as JSON or `?format=text`. */
export async function readExercises(db: D1Database, url: URL): Promise<Response> {
  const row = await db.prepare("SELECT is_on, body, saved_at FROM exercise_backup WHERE id = 1").first<Pick<Row, "is_on" | "body" | "saved_at">>();
  if (!row || row.is_on !== 1) throw new HttpError(404, "backup_off");
  if (row.body === null || row.saved_at === null) throw new HttpError(404, "no_backup_yet");
  // Checked once more on the way out: only this format ever leaves.
  const backup = readBackup(JSON.parse(row.body));
  if (!backup) throw new HttpError(500, "internal");
  if (url.searchParams.get("format") === "text") {
    return new Response(asText(backup, row.saved_at), { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  return json(200, { savedAt: new Date(row.saved_at).toISOString(), olderLeftOut: backup.olderLeftOut, days: backup.days });
}
