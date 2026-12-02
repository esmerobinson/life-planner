// Monthly review (Esme, 3 Nov 2026: "2B month letter"; mockup reviews-search.html part 2, 2B): what
// the month letter says, worked out from her data on this device. Pure: review/readMonth.ts reads
// the database (and, while the journal opens here, the journal facts, in memory only).
//
// The letter only ever counts what she DID. Nothing here looks at what wasn't done, compares the
// month with another month, or counts a run of days ("no streaks"). Habits are "most days": a
// habit counts when she did at least 80% of its planned sessions that month (the farm's and goals'
// "most", farm/earning.ts HABIT_MONTH_SHARE), in any order.

import { endOfMonth, monthOf } from "../domain/dates";
import { monthHit, monthSummary, isActive, type GoalSources } from "../domain/goalCounts";
import { isHabit, plannedBetween } from "../domain/habits";
import { isSortedTask } from "../domain/progress";
import { routineDay, type RoutineStep, type RoutineTickRow } from "../domain/dailyRoutine";
import { AREA_IDS, type AreaId, type Goal, type ISODate, type Item } from "../domain/types";
import type { JournalFacts } from "../farm/earning";

/** A habit month counts at 80% of its planned sessions (as the farm and goals count "most"). */
export const MOST_DAYS_SHARE = 0.8;

export interface MonthLetterInput {
  /** "YYYY-MM". */
  month: string;
  /** Every item not in the Bin (archived ones too: archiving never takes anything away). */
  items: readonly Item[];
  /** Goals not in the Bin. */
  goals: readonly Goal[];
  /** The day each Rio sticker went into her Collection (farm state `seenOn`); null: Rio never opened. */
  stickersSeenOn: ReadonlyMap<string, ISODate> | null;
  /** Book order of a sticker (farm/world.ts bookIndex). */
  bookIndex?: (key: string) => number;
  /** Today's routine steps and the month's own ticks; null: no routine read. */
  routine: { steps: readonly RoutineStep[]; ticks: readonly RoutineTickRow[] } | null;
  /** What the journal says (only while it opens here); null: locked, so the journal part waits. */
  journal: JournalFacts | null;
}

export interface HabitMonth {
  id: string;
  title: string;
  did: number;
  of: number;
}

export interface MonthLetterFacts {
  month: string;
  first: ISODate;
  last: ISODate;
  days: number;
  /** To-dos ticked done that month (not habits), by area, most first. */
  todos: { done: number; byArea: { area: AreaId; n: number }[] };
  /** "What I did" notes written for days in the month, and the to-dos they are on. */
  did: { notes: number; todos: number };
  /** Habits done most days (80% of planned or more), and the others she came back to (any session). */
  habits: { mostDays: HabitMonth[]; someDays: HabitMonth[] };
  /** Days she did some of Today's routine, and days she did all of it. */
  routine: { someDays: number; allDays: number } | null;
  /** Monthly goals reached, and progress on the others (as numbers, never "missed"). */
  goals: { reached: { id: string; title: string }[]; going: { id: string; title: string; n: number; of: number }[] };
  /** Null while the journal is locked here. */
  journal: {
    /** Days with Mental health work: a card done (or tracker day), a weekly review or a month's reflections done. */
    mentalHealthDays: ISODate[];
    /** Workbook cards done (one per card per day). */
    cards: number;
    weeklyReviews: number;
    chapters: number;
    checkins: number;
    morning: number;
  } | null;
  /** Stickers that went into her Rio Collection that month, in book order. */
  stickers: string[];
}

const inMonth = (month: string) => (d: ISODate | undefined): d is ISODate => d !== undefined && monthOf(d) === month;

/** Not in the Bin. */
const kept = (it: Item) => it.status !== "deleted" && it.status !== "purged";

/** When an archived habit was archived (no field for it: its touchedAt, never before its last tick). */
function archivedOn(h: Item): ISODate | null {
  if (h.status !== "archived") return null;
  const last = [...(h.doneDates ?? [])].sort().pop();
  return last !== undefined && last > h.touchedAt ? last : h.touchedAt;
}

export function monthLetterFacts(input: MonthLetterInput): MonthLetterFacts {
  const { month, journal } = input;
  const [y, m] = month.split("-").map(Number) as [number, number];
  const first: ISODate = `${month}-01`;
  const last = endOfMonth(y, m);
  const days = Number(last.slice(8, 10));
  const within = inMonth(month);
  const items = input.items.filter(kept);

  // To-dos done that month (a plain to-do, not a habit), by area.
  const done = items.filter(
    (it) => isSortedTask(it) && !isHabit(it) && (it.status === "done" || it.status === "archived") && within(it.completedAt),
  );
  const byAreaMap = new Map<AreaId, number>();
  for (const it of done) byAreaMap.set(it.areaId, (byAreaMap.get(it.areaId) ?? 0) + 1);
  const byArea = AREA_IDS.filter((a) => byAreaMap.has(a))
    .map((area) => ({ area, n: byAreaMap.get(area)! }))
    .sort((a, b) => b.n - a.n);

  // "What I did" notes on days in the month (a note with words, files or photos counts once).
  let notes = 0;
  let noted = 0;
  for (const it of items) {
    const mine = (it.did ?? []).filter((e) => within(e.on));
    notes += mine.length;
    if (mine.length) noted++;
  }

  // Habits: done of planned, from the later of the month's start and the day it was made, to the
  // month's end or the day it was archived.
  const mostDays: HabitMonth[] = [];
  const someDays: HabitMonth[] = [];
  for (const h of items.filter((it) => isSortedTask(it) && isHabit(it))) {
    const from = [first, h.createdAt].sort().pop()!;
    const archived = archivedOn(h);
    const to = archived !== null && archived < last ? archived : last;
    const of = from > to ? 0 : plannedBetween(h, from, to);
    const did = new Set((h.doneDates ?? []).filter(within)).size;
    if (did === 0) continue;
    const row = { id: h.id, title: h.title, did, of };
    if (of > 0 && did >= of * MOST_DAYS_SHARE) mostDays.push(row);
    else someDays.push(row);
  }
  mostDays.sort((a, b) => b.did - a.did || a.title.localeCompare(b.title));
  someDays.sort((a, b) => b.did - a.did || a.title.localeCompare(b.title));

  // Today's routine, day by day (with today's steps: earlier step lists aren't kept).
  let routine: MonthLetterFacts["routine"] = null;
  if (input.routine && input.routine.steps.length > 0) {
    let some = 0;
    let all = 0;
    for (let d = 1; d <= days; d++) {
      const day = `${month}-${String(d).padStart(2, "0")}`;
      const r = routineDay(input.routine.steps, input.items as Item[], input.routine.ticks, day);
      if (r.total > 0 && r.done > 0) some++;
      if (r.total > 0 && r.done === r.total) all++;
    }
    routine = { someDays: some, allDays: all };
  }

  // Goals: the month's goals reached, and how far the others got (only goals with something set).
  const src: GoalSources = {
    journalDays: journal ? new Set([...journal.morning, ...journal.checkins]) : new Set(),
    exercise: journal ? journal.exercise : null,
    items,
  };
  const reached: MonthLetterFacts["goals"]["reached"] = [];
  const going: MonthLetterFacts["goals"]["going"] = [];
  for (const g of input.goals.filter((x) => !x.status && isActive(x))) {
    const sum = monthSummary(g, month, src);
    if (!sum) continue;
    if (monthHit(g, month, src) === true) reached.push({ id: g.id, title: g.title });
    else if (!sum.unknown && sum.of > 0 && sum.n > 0) going.push({ id: g.id, title: g.title, n: sum.n, of: sum.of });
  }

  // The journal, only while it opens here.
  let j: MonthLetterFacts["journal"] = null;
  if (journal) {
    const cards = journal.exercise.filter((e) => within(e.date));
    // Weekly reviews only (a month's reflections are Mental health work, never a "weekly review").
    const reviews = [...(journal.reviews ?? [])].filter(within);
    const reflected = (journal.monthReviews ?? []).map((m) => m.day).filter(within);
    j = {
      mentalHealthDays: [...new Set([...cards.map((e) => e.date), ...reviews, ...reflected])].sort(),
      cards: cards.length,
      weeklyReviews: reviews.length,
      chapters: journal.chapters.filter((c) => within(c.doneOn)).length,
      checkins: [...journal.checkins].filter(within).length,
      morning: [...journal.morning].filter(within).length,
    };
  }

  // Rio stickers that went into her Collection that month, in book order.
  const order = input.bookIndex ?? (() => 0);
  const stickers = input.stickersSeenOn
    ? [...input.stickersSeenOn].filter(([, d]) => within(d)).map(([k]) => k).sort((a, b) => order(a) - order(b) || a.localeCompare(b))
    : [];

  return {
    month, first, last, days,
    todos: { done: done.length, byArea },
    did: { notes, todos: noted },
    habits: { mostDays, someDays },
    routine,
    goals: { reached, going },
    journal: j,
    stickers,
  };
}

/** The month before `today`'s ("YYYY-MM"): the one the letter is about. */
export function lastMonthOf(today: ISODate): string {
  const [y, m] = today.slice(0, 7).split("-").map(Number) as [number, number];
  return m === 1 ? `${String(y - 1).padStart(4, "0")}-12` : `${String(y).padStart(4, "0")}-${String(m - 1).padStart(2, "0")}`;
}

/** The month after "YYYY-MM". */
export function nextMonthOf(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 12 ? `${String(y + 1).padStart(4, "0")}-01` : `${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}`;
}

/** The month before "YYYY-MM". */
export const prevMonthOf = (month: string): string => lastMonthOf(`${month}-01`);
