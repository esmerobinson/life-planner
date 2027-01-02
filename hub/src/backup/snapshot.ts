// What the exercise backup holds (docs/superpowers/specs/2027-01-01-exercise-backup-design.md):
// her finished workbook exercises and Freeform work, and NOTHING else. Kept apart from
// together/journalNotes.ts on purpose: that "exercise" part also carries triggers, therapy
// homework, reviews, learned notes and highlights. The only journal rows opened here: progress
// marks (and stars, in the same reader), exercise answers, the card file, the private ticks.
// Never import a reader of any other kind into this file (snapshot.test.ts checks).

import { db } from "../data/db";
import { listExerciseEntries, readExerciseCards, readExerciseProgress, readSharePrivate, shareId, unreadableExerciseDates } from "../data/journalRepo";
import { addDays } from "../domain/dates";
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

/** The snapshot as of `today` (her day, 3am to 3am), or null when the card file can't be read here yet. */
export async function buildBackup(jk: JournalKey, today: ISODate, maxBytes = MAX_BACKUP_BYTES): Promise<ExerciseBackup | null> {
  const cards = await readExerciseCards(jk);
  if (cards.state !== "ok" && cards.state !== "none") return null;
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

  const out: ExerciseBackup = { v: 1, olderLeftOut: false, days: [] };
  let size = bytes(out) + 1;
  for (const date of [...ids.keys()].sort().reverse()) {
    const isPrivate = held.share.has(date) || (await readSharePrivate(jk, date)).exercise;
    const words: BackupDay["words"] = isPrivate ? "private" : date === today ? "waiting" : "shared";
    const exercises: BackupExercise[] = [...ids.get(date)!]
      .sort((a, b) => place(a) - place(b) || a.localeCompare(b))
      .map((id) => {
        const card = set?.cards.find((c) => c.id === id);
        // Only what she submitted: a draft never goes.
        const entry = entries.find((e) => e.date === date && e.id === id && e.saved && e.submitted);
        const freeform = isFreeformId(id);
        const own = card ? cardTitle(card, (set && trackTitle(set, card)) || undefined, true) : entry ? cardTitle(entry, undefined, false) : "";
        const title = freeform && (words !== "shared" || !own.trim()) ? FREEFORM_NAME : own.replace(/\s*[\r\n]+\s*/g, " ").trim().slice(0, MAX_TITLE) || UNNAMED_CARD;
        const answers =
          words === "shared" && entry
            ? cardQAs(entry, card?.parts).filter((x) => x.a.trim() !== "" && !isNA(x.a)).map((x) => ({ question: x.q.trim(), answer: x.a.trim() }))
            : [];
        return { kind: freeform ? "freeform" : "workbook", title, answers };
      });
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
