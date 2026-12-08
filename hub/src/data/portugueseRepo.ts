// The Portuguese reader: reads and writes. The rows are in portuguese/rows.ts; they live in the
// synced `prefs` table. Like dailyRoutineRepo.ts, every edit reads the NEWEST row inside one
// transaction and changes only its own fields, and saves are immediate puts.
//
// PROGRESS is append-only: one `pt:done:<n>` row per chapter. Prefs merge whole-row
// last-writer-wins, so a single "lastFinished" counter could be lowered by a stale device;
// with one row per chapter the worst a stale write does is touch that chapter's own row.
// lastFinished is derived: the highest chapter whose row isn't removed.
//
// The linked habit's tick is the habit's own tick (tickItem / untickItem), so its history,
// Together, the farm and Due see a normal tick. syncHabitTick decides and ticks in ONE
// transaction over items + prefs + syncMeta (tickItem / untickItem open items + syncMeta, and
// Dexie lets them nest inside an outer scope that covers those tables). The habit's doneDates
// are re-read inside it, so a hand tick landing a moment earlier is never claimed as the
// reader's, and the reader only unticks a tick it made (tickedByReader).

import { db } from "./db";
import { tickItem, untickItem } from "./repo";
import { todayISO } from "../domain/dates";
import { isLinkableHabit } from "../domain/dailyRoutine";
import { dayDone } from "../portuguese/daily";
import {
  cardId, doneId, type PtCardKind, type PtCardRow, type PtDayRow, type PtDoneRow, type PtFlagRow, type PtLinkRow, type PtProgressRow,
} from "../portuguese/rows";
import type { ISODate } from "../domain/types";

const LINK_ID = "pt:link" as const;
const dayId = (d: ISODate): PtDayRow["id"] => `pt:day:${d}`;

/** Everything the reader has stored. `progress` is derived from the done rows. */
export async function readPt(): Promise<{ progress?: PtProgressRow; days: PtDayRow[]; cards: PtCardRow[]; link?: PtLinkRow; done: PtDoneRow[] }> {
  const [link, days, cards, done] = await Promise.all([
    db.prefs.get(LINK_ID) as Promise<PtLinkRow | undefined>,
    db.prefs.where("id").startsWith("pt:day:").toArray() as Promise<PtDayRow[]>,
    db.prefs.where("id").startsWith("pt:card:").toArray() as Promise<PtCardRow[]>,
    db.prefs.where("id").startsWith("pt:done:").toArray() as Promise<PtDoneRow[]>,
  ]);
  const lastFinished = done.reduce((m, r) => (r.removed ? m : Math.max(m, r.n)), 0);
  return { progress: { id: "pt:progress", lastFinished }, days, cards, link, done };
}

const emptyDay = (date: ISODate): PtDayRow => ({ id: dayId(date), date, cardsDone: false, tickedByReader: false });

/** Writes the newest day row with `patch` over it (call inside a prefs transaction). */
async function patchDay(date: ISODate, patch: Partial<PtDayRow>): Promise<void> {
  const stored = (await db.prefs.get(dayId(date))) as PtDayRow | undefined;
  const { updatedAt: _s, ...kept } = stored ?? emptyDay(date);
  await db.prefs.put({ ...kept, ...patch, id: dayId(date) } as PtDayRow);
}

/** Marks chapter `n` finished on `today`. One already finished keeps its row and its date. */
export async function finishChapter(n: number, today: ISODate = todayISO()): Promise<void> {
  await db.transaction("rw", db.prefs, async () => {
    const old = (await db.prefs.get(doneId(n))) as PtDoneRow | undefined;
    if (old && !old.removed) return;
    await db.prefs.put({ id: doneId(n), n, date: today });
  });
  await syncHabitTick(today);
}

/** Takes chapter `n` off, only if it was finished today (a removed flag; the row stays). */
export async function unfinishChapter(n: number, today: ISODate = todayISO()): Promise<void> {
  await db.transaction("rw", db.prefs, async () => {
    const old = (await db.prefs.get(doneId(n))) as PtDoneRow | undefined;
    if (!old || old.removed || old.date !== today) return;
    const { updatedAt: _s, ...kept } = old;
    await db.prefs.put({ ...kept, removed: true });
  });
  await syncHabitTick(today);
}

/** Saves a card (the same card twice is one row; saving again brings back a removed one). */
export async function saveCard(kind: PtCardKind, ref: string, chapter: number, para: number, quote?: string): Promise<void> {
  const id = cardId(kind, ref);
  await db.transaction("rw", db.prefs, async () => {
    const old = (await db.prefs.get(id)) as PtCardRow | undefined;
    const { updatedAt: _s, removed: _r, ...kept } = old ?? ({} as PtCardRow);
    await db.prefs.put({
      ...kept, id, kind, ref, chapter, para, savedAt: old?.savedAt ?? Date.now(),
      ...(quote !== undefined ? { quote } : {}),
    } as PtCardRow);
  });
}

/** Removes a card from her list without deleting the row. */
export async function unsaveCard(kind: PtCardKind, ref: string): Promise<void> {
  const id = cardId(kind, ref);
  await db.transaction("rw", db.prefs, async () => {
    const old = (await db.prefs.get(id)) as PtCardRow | undefined;
    if (!old) return;
    const { updatedAt: _s, ...kept } = old;
    await db.prefs.put({ ...kept, removed: true });
  });
}

/** Flags an entry as wrong, with her note. Each flag is its own row. */
export async function flagEntry(ref: string, chapter: number, para: number, note: string): Promise<void> {
  const at = Date.now();
  const row: PtFlagRow = { id: `pt:flag:${at}:${Math.random().toString(36).slice(2, 8)}`, ref, chapter, para, note, at };
  await db.prefs.put(row);
}

/** Links the one live habit called "Portuguese", if there is exactly one and no link row yet. */
export async function suggestHabitLink(): Promise<void> {
  await db.transaction("rw", db.prefs, db.items, async () => {
    if (await db.prefs.get(LINK_ID)) return;
    const matches = (await db.items.toArray()).filter((it) => isLinkableHabit(it) && /portugu[eê]s/i.test(it.title));
    if (matches.length !== 1) return;
    await db.prefs.put({ id: LINK_ID, habitId: matches[0].id, suggested: true });
  });
}

/** Links a habit, or unlinks with null. Her choice replaces a suggestion. */
export async function setHabitLink(habitId: string | null): Promise<void> {
  await db.prefs.put({ id: LINK_ID, habitId });
}

/** Ticks the linked habit when the day is done; unticks it when not, but only a tick the reader made. */
export async function syncHabitTick(today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, db.prefs, db.syncMeta, async () => {
    const link = (await db.prefs.get(LINK_ID)) as PtLinkRow | undefined;
    if (!link?.habitId) return;
    const habit = await db.items.get(link.habitId);
    if (!habit || !isLinkableHabit(habit)) return; // binned, deleted, archived or gone: change nothing
    const finishedToday = (await db.prefs.where("id").startsWith("pt:done:").toArray() as PtDoneRow[])
      .filter((r) => !r.removed && r.date === today).length;
    const day = (await db.prefs.get(dayId(today))) as PtDayRow | undefined;
    // PHASE 2: pass the real cardsDone and dueCount
    const done = dayDone(finishedToday, true, 0); // phase 1 has no cards due
    const ticked = !!habit.doneDates?.includes(today);
    if (done && !ticked) {
      await tickItem(habit.id, today);
      await patchDay(today, { tickedByReader: true });
    } else if (!done && ticked && day?.tickedByReader) {
      await untickItem(habit.id, today);
      await patchDay(today, { tickedByReader: false });
    } else if (!done && !ticked && day?.tickedByReader) {
      await patchDay(today, { tickedByReader: false }); // someone else removed it: stop claiming
    }
  });
}
