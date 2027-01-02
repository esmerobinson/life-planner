// Copied from the sync server's sync/shared/exerciseBackup.ts (snapshot.test.ts checks they are the same).
// The exercise backup's one format (docs/superpowers/specs/2027-01-01-exercise-backup-design.md),
// checked by the app before it saves and again by the Worker. Finished Mental health exercises
// only: anything this file doesn't name (a field, a kind) refuses the WHOLE snapshot, so no other
// part of Esmeworld can be added by mistake. Pure; no imports (used by the app and the Worker).

export const BACKUP_KINDS = ["workbook", "freeform"] as const;
export type BackupKind = (typeof BACKUP_KINDS)[number];

/** What stands in for a Freeform title (her own words) on a day without words. */
export const FREEFORM_NAME = "Freeform work";

export interface BackupAnswer {
  /** The card's question; "" when the answer has none (Freeform work, a single-box card). */
  question: string;
  answer: string;
}

export interface BackupExercise {
  kind: BackupKind;
  title: string;
  answers: BackupAnswer[];
}

export interface BackupDay {
  date: string;
  /** "shared": with her answers. "private": she ticked it private. "waiting": too soon after she wrote it. */
  words: "shared" | "private" | "waiting";
  exercises: BackupExercise[];
}

/** Newest day first. */
export interface ExerciseBackup {
  v: 1;
  /** True when older days were left out to fit. */
  olderLeftOut: boolean;
  days: BackupDay[];
}

/** Largest snapshot, in UTF-8 bytes of its JSON (one database row). */
export const MAX_BACKUP_BYTES = 1_000_000;
const MAX_DAYS = 5000;
const MAX_TITLE = 1000;
const MAX_EXERCISES = 200;
const MAX_ANSWERS = 200;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Exactly these fields: none missing, none extra. */
const only = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));

function realDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
}

function readAnswer(v: unknown): BackupAnswer | null {
  if (!isObj(v) || !only(v, ["question", "answer"]) || typeof v.question !== "string" || typeof v.answer !== "string" || v.answer === "") return null;
  return { question: v.question, answer: v.answer };
}

function readExercise(v: unknown, words: BackupDay["words"]): BackupExercise | null {
  if (!isObj(v) || !only(v, ["kind", "title", "answers"])) return null;
  const kind = BACKUP_KINDS.find((k) => k === v.kind);
  if (!kind || typeof v.title !== "string" || v.title === "" || v.title.length > MAX_TITLE) return null;
  if (!Array.isArray(v.answers) || v.answers.length > MAX_ANSWERS) return null;
  const answers = v.answers.map(readAnswer);
  if (answers.some((a) => a === null)) return null;
  // A day without words carries none of hers: no answers, and no Freeform title.
  if (words !== "shared" && (answers.length > 0 || (kind === "freeform" && v.title !== FREEFORM_NAME))) return null;
  return { kind, title: v.title, answers: answers as BackupAnswer[] };
}

/** The snapshot rebuilt from the fields named here, or null when it is anything else. */
export function readBackup(v: unknown): ExerciseBackup | null {
  if (!isObj(v) || !only(v, ["v", "olderLeftOut", "days"]) || v.v !== 1 || typeof v.olderLeftOut !== "boolean") return null;
  if (!Array.isArray(v.days) || v.days.length > MAX_DAYS) return null;
  const days: BackupDay[] = [];
  for (const d of v.days as unknown[]) {
    if (!isObj(d) || !only(d, ["date", "words", "exercises"]) || !realDate(d.date)) return null;
    const words = d.words;
    if (words !== "shared" && words !== "private" && words !== "waiting") return null;
    const last = days[days.length - 1];
    if (last && !(d.date < last.date)) return null; // newest first, each day once
    if (!Array.isArray(d.exercises) || d.exercises.length === 0 || d.exercises.length > MAX_EXERCISES) return null;
    const exercises = d.exercises.map((e) => readExercise(e, words));
    if (exercises.some((e) => e === null)) return null;
    days.push({ date: d.date, words, exercises: exercises as BackupExercise[] });
  }
  return { v: 1, olderLeftOut: v.olderLeftOut, days };
}
