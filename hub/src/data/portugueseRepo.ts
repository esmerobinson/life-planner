// The Portuguese reader: reads and writes. The rows are in portuguese/rows.ts; they live in the
// synced `prefs` table. Like dailyRoutineRepo.ts, every edit reads the NEWEST row inside one
// transaction and changes only its own fields, and saves are immediate puts.
//
// The linked habit's tick is the habit's own tick (tickItem / untickItem), so its history,
// Together, the farm and Due see a normal tick. ORDER: tickItem opens its own transaction on
// items + syncMeta, so syncHabitTick never nests it inside a prefs transaction. It reads, then
// ticks, then writes `tickedByReader` afterwards in a small prefs transaction. If the app dies
// between the two, the worst case is a tick the reader doesn't claim, so it is never undone:
// the safe side. The reader only unticks a tick it made (tickedByReader), never one she made.

import { db } from "./db";
import { tickItem, untickItem } from "./repo";
import { todayISO } from "../domain/dates";
import { isLinkableHabit } from "../domain/dailyRoutine";
import { dayDone } from "../portuguese/daily";
import { cardId, type PtCardKind, type PtCardRow, type PtDayRow, type PtFlagRow, type PtLinkRow, type PtProgressRow } from "../portuguese/rows";
import type { ISODate } from "../domain/types";

const PROGRESS_ID = "pt:progress" as const;
const LINK_ID = "pt:link" as const;
const dayId = (d: ISODate): PtDayRow["id"] => `pt:day:${d}`;

/** Everything the reader has stored. */
export async function readPt(): Promise<{ progress?: PtProgressRow; days: PtDayRow[]; cards: PtCardRow[]; link?: PtLinkRow }> {
  const [progress, link, days, cards] = await Promise.all([
    db.prefs.get(PROGRESS_ID) as Promise<PtProgressRow | undefined>,
    db.prefs.get(LINK_ID) as Promise<PtLinkRow | undefined>,
    db.prefs.where("id").startsWith("pt:day:").toArray() as Promise<PtDayRow[]>,
    db.prefs.where("id").startsWith("pt:card:").toArray() as Promise<PtCardRow[]>,
  ]);
  return { progress, days, cards, link };
}

const emptyDay = (date: ISODate): PtDayRow => ({ id: dayId(date), date, finished: [], cardsDone: false, tickedByReader: false });

/** Writes the newest day row with `fn`'s fields over it, in one transaction. */
async function patchDay(date: ISODate, fn: (d: PtDayRow) => Partial<PtDayRow>): Promise<void> {
  await db.transaction("rw", db.prefs, async () => {
    const stored = (await db.prefs.get(dayId(date))) as PtDayRow | undefined;
    const { updatedAt: _s, ...kept } = stored ?? emptyDay(date);
    await db.prefs.put({ ...kept, ...fn(kept as PtDayRow), id: dayId(date) } as PtDayRow);
  });
}

/** Marks chapter `n` finished today; the furthest chapter finished never goes backwards. */
export async function finishChapter(n: number, today: ISODate = todayISO()): Promise<void> {
  await db.transaction("rw", db.prefs, async () => {
    const p = (await db.prefs.get(PROGRESS_ID)) as PtProgressRow | undefined;
    await db.prefs.put({ id: PROGRESS_ID, lastFinished: Math.max(p?.lastFinished ?? 0, n) });
  });
  await patchDay(today, (d) => ({ finished: d.finished.includes(n) ? d.finished : [...d.finished, n] }));
  await syncHabitTick(today);
}

/**
 * Takes chapter `n` off today. If it was the furthest chapter and was finished today, the
 * position steps back to n - 1 (an undo); otherwise the position is left alone.
 */
export async function unfinishChapter(n: number, today: ISODate = todayISO()): Promise<void> {
  const day = (await db.prefs.get(dayId(today))) as PtDayRow | undefined;
  const wasToday = !!day?.finished.includes(n);
  await patchDay(today, (d) => ({ finished: d.finished.filter((c) => c !== n) }));
  if (wasToday) {
    await db.transaction("rw", db.prefs, async () => {
      const p = (await db.prefs.get(PROGRESS_ID)) as PtProgressRow | undefined;
      if (p && p.lastFinished === n) await db.prefs.put({ id: PROGRESS_ID, lastFinished: n - 1 });
    });
  }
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
  const link = (await db.prefs.get(LINK_ID)) as PtLinkRow | undefined;
  if (!link?.habitId) return;
  const habit = await db.items.get(link.habitId);
  if (!habit || !isLinkableHabit(habit)) return; // binned, deleted, archived or gone: change nothing
  const day = (await db.prefs.get(dayId(today))) as PtDayRow | undefined;
  const done = dayDone(day, 0); // phase 1 has no cards due
  const ticked = !!habit.doneDates?.includes(today);
  if (done && !ticked) {
    await tickItem(habit.id, today);
    await patchDay(today, () => ({ tickedByReader: true }));
  } else if (!done && ticked && day?.tickedByReader) {
    await untickItem(habit.id, today);
    await patchDay(today, () => ({ tickedByReader: false }));
  } else if (!done && !ticked && day?.tickedByReader) {
    await patchDay(today, () => ({ tickedByReader: false })); // someone else removed it: stop claiming
  }
}
