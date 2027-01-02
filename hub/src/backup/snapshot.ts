// What the exercise backup holds (docs/superpowers/specs/2027-01-01-exercise-backup-design.md):
// her finished workbook exercises and Freeform work, and NOTHING else. Kept apart from
// together/journalNotes.ts on purpose: that "exercise" part also carries triggers, therapy
// homework, reviews, learned notes and highlights. The only journal rows opened here: progress
// marks (and stars, in the same reader), exercise answers, the card file, the private ticks.
// Never import a reader of any other kind into this file (snapshot.test.ts checks).

import { db } from "../data/db";
import { listExerciseEntries, readExerciseCards, readExerciseProgress, readSharePrivate, shareId, unreadableExerciseDates } from "../data/journalRepo";
import { addDays, todayISO } from "../domain/dates";
import type { ISODate } from "../domain/types";
import type { JournalKey } from "../journal/crypto";
import { trackTitle } from "../journal/exercise";
import { isFreeformId } from "../journal/freeform";
import { cardQAs, isNA } from "../together/journalNotes";
import { cardTitle } from "../ui/journal/ResponseView";
import { FREEFORM_NAME, MAX_BACKUP_BYTES, type BackupDay, type BackupExercise, type ExerciseBackup } from "./format";

const MAX_TITLE = 1000;
const UNNAMED_CARD = "An exercise card";
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).byteLength;

/** Exercise days with a row this version can't use yet (held in quarantine): left out, or private. */
async function heldDays(): Promise<{ exercise: Set<string>; share: Set<string> }> {
  const exercise = new Set<string>();
  const share = new Set<string>();
  for (const q of await db.quarantine.where("table").equals("journal").toArray()) {
    const [kind, date] = q.id.split(":");
    if (!date) continue;
    if (kind === "exercise" || kind === "exercise-entry") exercise.add(date);
    else if (q.id === shareId(date, "exercise")) share.add(date);
  }
  return { exercise, share };
}

/**
 * When words written for `date` may go: once that day (3am to 3am) is over in every time zone, so a
 * device left in another country never sends them before HER day has ended (15:00 UTC the next day:
 * 10am in New York, 3pm in London).
 */
export function wordsFrom(date: ISODate): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y!, m! - 1, d! + 1, 15);
}

/** The snapshot as of `now`. */
export async function buildBackup(jk: JournalKey, now: number, maxBytes = MAX_BACKUP_BYTES): Promise<ExerciseBackup> {
  const today = todayISO(new Date(now));
  const cards = await readExerciseCards(jk);
  // A card file that isn't readable here (yet): plainer titles, never an old copy left standing.
  const set = cards.state === "ok" ? cards.set : null;
  const { marks } = await readExerciseProgress(jk);
  const { entries } = await listExerciseEntries(jk, addDays(today, 1));
  const unreadable = await unreadableExerciseDates(jk);
  const held = await heldDays();

  const ids = new Map<ISODate, Set<string>>();
  for (const m of marks) {
    if (!m.done || m.date > today || unreadable.has(m.date) || held.exercise.has(m.date)) continue;
    ids.set(m.date, (ids.get(m.date) ?? new Set()).add(m.id));
  }
  const place = (id: string) => {
    const i = set?.cards.findIndex((c) => c.id === id) ?? -1;
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };

  const ticked = new Map<ISODate, boolean>();
  const isPrivate = async (date: ISODate): Promise<boolean> => {
    const have = ticked.get(date);
    if (have !== undefined) return have;
    const p = held.share.has(date) || (await readSharePrivate(jk, date)).exercise;
    ticked.set(date, p);
    return p;
  };
  /** A tracker card carries the days logged before it: those of a private day must not come out here. */
  const carriesPrivate = async (id: string, date: ISODate): Promise<boolean> => {
    const before = new Set([...unreadable, ...held.exercise].filter((d) => d < date));
    for (const x of [...marks, ...entries]) if (x.id === id && x.date < date) before.add(x.date);
    for (const d of before) if (await isPrivate(d)) return true;
    return false;
  };

  const out: ExerciseBackup = { v: 1, olderLeftOut: false, days: [] };
  let size = bytes(out) + 1;
  for (const date of [...ids.keys()].sort().reverse()) {
    // Work filed or edited later than its day waits from when it was written, so she can still tick it private.
    // (A row's own stamp too: the Claude inbox files an entry later than the time inside it.)
    const stamps = (await db.journal.where("date").equals(date).toArray()).filter((r) => r.kind === "exercise-entry").map((r) => r.updatedAt ?? 0);
    const written = [...stamps, ...entries.filter((e) => e.date === date).map((e) => e.at)].map((t) => wordsFrom(todayISO(new Date(t))));
    const words: BackupDay["words"] = (await isPrivate(date)) ? "private" : now < Math.max(wordsFrom(date), ...written) ? "waiting" : "shared";
    const exercises: BackupExercise[] = [];
    for (const id of [...ids.get(date)!].sort((a, b) => place(a) - place(b) || a.localeCompare(b))) {
        const card = set?.cards.find((c) => c.id === id);
        // Only what she submitted: a draft never goes.
        const entry = entries.find((e) => e.date === date && e.id === id && e.saved && e.submitted);
        const freeform = isFreeformId(id);
        const own = card ? cardTitle(card, (set && trackTitle(set, card)) || undefined, true) : entry ? cardTitle(entry, undefined, false) : "";
        const title = freeform && (words !== "shared" || !own.trim()) ? FREEFORM_NAME : own.replace(/\s*[\r\n]+\s*/g, " ").trim().slice(0, MAX_TITLE) || UNNAMED_CARD;
        const answers =
          words === "shared" && entry && !(entry.parts?.some((p) => p.kind === "tracker") && (await carriesPrivate(id, date)))
            ? cardQAs(entry, card?.parts).filter((x) => x.a.trim() !== "" && !isNA(x.a)).map((x) => ({ question: x.q.trim(), answer: x.a.trim() }))
            : [];
        exercises.push({ kind: freeform ? "freeform" : "workbook", title, answers });
    }
    const day: BackupDay = { date, words, exercises };
    size += bytes(day) + 1;
    if (size > maxBytes) {
      out.olderLeftOut = true;
      break;
    }
    out.days.push(day);
  }
  return out;
}
