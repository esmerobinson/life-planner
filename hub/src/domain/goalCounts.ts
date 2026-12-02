// Goals redesign (goals-redesign-brief.md; VISUAL-LANGUAGE.md "Goals redesign", "Goals can
// count themselves"): the maths for monthly goals, automatic counts, month dots, months in a
// row and daily streaks. Pure: the journal days and exercise marks come from the journal
// repo's reads, the to-dos from listItems.

import { endOfMonth, monthOf } from "./dates";
import { isSortedTask, tickOffDates } from "./progress";
import type { CountSource, Goal, ISODate, Item, MonthGoal } from "./types";
import { shiftMonth } from "../journal/calendar";
import { rowStatus, type RowStatus } from "../journal/rows";

/** Everything a goal can count from. */
export interface GoalSources {
  /**
   * The days the Journal rows ticked (a morning page or photo, a finished check-in, an exercise
   * card done) when the journal opens here; while it is locked, the days with a page, photo or
   * check-in answer row (by the rows' clear dates).
   */
  journalDays: ReadonlySet<ISODate>;
  /**
   * Exercise cards marked done (or tracker days logged), one per card per day; null while the
   * journal is locked on this device (they can't be read here), so they count as none.
   */
  exercise: readonly { date: ISODate; card: string }[] | null;
  /** Live to-dos and habits (listItems). */
  items: readonly Item[];
}

export const NO_SOURCES: GoalSources = { journalDays: new Set(), exercise: [], items: [] };

/** One counted thing: a key (so the same thing never counts twice) and its day. */
export interface GoalEvent {
  key: string;
  date: ISODate;
}

/** Missing `active` means active. */
export const isActive = (g: Goal): boolean => g.active !== false;
export const isDaily = (g: Goal): boolean => g.rhythm === "daily";
export const countsItself = (g: Goal): boolean => (g.countsFrom?.length ?? 0) > 0;

/** A count is automatic when its goal counts itself (unless it was set to stay manual). */
export const isAutoCount = (g: Goal, m: MonthGoal): boolean => m.kind === "count" && m.auto !== false && countsItself(g);

/** The same source, compared by value. */
export const sourceKey = (s: CountSource): string => (typeof s === "string" ? s : `area:${s.area}`);

/** Days in "YYYY-MM". */
export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return Number(endOfMonth(y!, m!).slice(8));
}

/**
 * The days an item counts for a goal by link: all its tick-offs while it is linked now; up to the
 * day it moved for a goal it fed before (goals v2, review C1: moving a habit never takes an older
 * goal's history away). Empty when it never fed the goal.
 */
export function linkedTickOffs(goal: Goal, it: Item): ISODate[] {
  if (it.goalId === goal.id) return tickOffDates(it);
  const until = (it.formerGoals ?? []).filter((f) => f.goalId === goal.id).map((f) => f.until).sort().pop();
  return until === undefined ? [] : tickOffDates(it).filter((d) => d <= until);
}

/** Every event the goal's sources hold, each once (a linked to-do in the counted area too). */
export function goalEvents(goal: Goal, src: GoalSources): GoalEvent[] {
  const out = new Map<string, ISODate>();
  const addItem = (it: Item) => {
    for (const d of tickOffDates(it)) out.set(`item:${it.id}:${d}`, d);
  };
  for (const s of goal.countsFrom ?? []) {
    if (s === "journal") for (const d of src.journalDays) out.set(`journal:${d}`, d);
    else if (s === "exercise") for (const e of src.exercise ?? []) out.set(`exercise:${e.date}:${e.card}`, e.date);
    else if (s === "linked") {
      for (const it of src.items) if (isSortedTask(it)) for (const d of linkedTickOffs(goal, it)) out.set(`item:${it.id}:${d}`, d);
    } else {
      for (const it of src.items) if (it.areaId === s.area && isSortedTask(it)) addItem(it);
    }
  }
  return [...out].map(([key, date]) => ({ key, date }));
}

/**
 * The days that count for a goal: with sources, the days with at least one event; without,
 * the days logged on its counts (+1 or the Home row's tick).
 */
export function countedDays(goal: Goal, src: GoalSources): Set<ISODate> {
  if (countsItself(goal)) return new Set(goalEvents(goal, src).map((e) => e.date));
  const days = new Set<ISODate>();
  for (const m of goal.monthGoals ?? []) if (m.kind === "count") for (const d of m.log ?? []) days.add(d);
  return days;
}

/**
 * A count's number. Automatic: the month's events (a daily goal: days with at least one).
 * Manual: its +1s (a daily goal: distinct days). Steps have none (0).
 */
export function monthCount(goal: Goal, m: MonthGoal, src: GoalSources): number {
  if (m.kind !== "count") return 0;
  if (isAutoCount(goal, m)) {
    const evs = goalEvents(goal, src).filter((e) => monthOf(e.date) === m.month);
    return isDaily(goal) ? new Set(evs.map((e) => e.date)).size : evs.length;
  }
  const log = m.log ?? [];
  return isDaily(goal) ? new Set(log).size : log.length;
}

/** A monthly goal reached: a count at its target, a step ticked. */
export function monthGoalDone(goal: Goal, m: MonthGoal, src: GoalSources): boolean {
  if (m.kind === "step") return m.done === true;
  return m.target !== undefined && monthCount(goal, m, src) >= m.target;
}

/** An older goal's monthly target (before monthly goals): what a month without monthly goals is measured by. */
const hasLegacyTarget = (goal: Goal): boolean => (goal.monthlyTarget ?? 0) > 0;

/** The tick-offs the older monthly target counted: linked to-dos ticked done and linked habit sessions. */
function legacyTickOffs(goal: Goal, src: GoalSources): ISODate[] {
  return src.items.filter(isSortedTask).flatMap((it) => linkedTickOffs(goal, it));
}

/** The older monthly target's count for "YYYY-MM" (the number the goal cards' month bar showed). */
export function legacyMonthCount(goal: Goal, month: string, src: GoalSources): number {
  return legacyTickOffs(goal, src).filter((d) => monthOf(d) === month).length;
}

/**
 * An automatic count that includes exercise cards can't be known while the journal is locked
 * on this device (review M1): it is shown as unknown, never as a low number or a miss.
 */
export const countUnknown = (goal: Goal, m: MonthGoal, src: GoalSources): boolean =>
  src.exercise === null && isAutoCount(goal, m) && (goal.countsFrom ?? []).includes("exercise");

/** The goal's monthly goals for "YYYY-MM", in the order they were added. */
export const goalsIn = (goal: Goal, month: string): MonthGoal[] => (goal.monthGoals ?? []).filter((m) => m.month === month);

/**
 * Whether the month was hit: its first count reached its target; with only steps, every step
 * ticked. null when the goal had no monthly goals that month (an empty dot).
 */
export function monthHit(goal: Goal, month: string, src: GoalSources): boolean | null {
  const mine = goalsIn(goal, month);
  if (mine.length === 0) return hasLegacyTarget(goal) ? legacyMonthCount(goal, month, src) >= goal.monthlyTarget! : null;
  const count = mine.find((m) => m.kind === "count");
  if (count) return countUnknown(goal, count, src) ? null : monthGoalDone(goal, count, src);
  return mine.every((m) => m.done === true);
}

/** The month's headline number: its first count (n of target), else its steps (done of all). */
export function monthSummary(
  goal: Goal,
  month: string,
  src: GoalSources,
): { n: number; of: number; unknown?: true } | null {
  const mine = goalsIn(goal, month);
  if (mine.length === 0) return hasLegacyTarget(goal) ? { n: legacyMonthCount(goal, month, src), of: goal.monthlyTarget! } : null;
  const count = mine.find((m) => m.kind === "count");
  if (count) {
    const sum = { n: monthCount(goal, count, src), of: count.target ?? 0 };
    return countUnknown(goal, count, src) ? { ...sum, unknown: true } : sum;
  }
  return { n: mine.filter((m) => m.done === true).length, of: mine.length };
}

export interface MonthDot {
  month: string;
  /** true hit, false missed, null no monthly goals that month. */
  hit: boolean | null;
  /** This month (outlined). */
  now: boolean;
}

/** The last six months' dots, oldest first, this month last. */
export function monthDots(goal: Goal, today: ISODate, src: GoalSources): MonthDot[] {
  const now = monthOf(today);
  return [5, 4, 3, 2, 1, 0].map((back) => {
    const month = shiftMonth(now, -back);
    return { month, hit: monthHit(goal, month, src), now: back === 0 };
  });
}

/** Hit months in a row, ending last month (plus this month once it is already hit). */
export function monthsInARowHit(goal: Goal, today: ISODate, src: GoalSources): number {
  const now = monthOf(today);
  let n = monthHit(goal, now, src) === true ? 1 : 0;
  for (let m = shiftMonth(now, -1); monthHit(goal, m, src) === true; m = shiftMonth(m, -1)) n++;
  return n;
}

/** A daily goal's tick (counted today), streak, last seven days and days this month. */
export function dailyStatus(goal: Goal, today: ISODate, src: GoalSources): RowStatus {
  return rowStatus(countedDays(goal, src), today);
}

/** Months before this one that had monthly goals, newest first, with how each went. */
export function pastMonths(
  goal: Goal,
  today: ISODate,
  src: GoalSources,
): { month: string; hit: boolean | null; summary: { n: number; of: number; unknown?: true } }[] {
  const now = monthOf(today);
  const legacy = hasLegacyTarget(goal) ? legacyTickOffs(goal, src).map(monthOf) : [];
  const months = [...new Set([...(goal.monthGoals ?? []).map((m) => m.month), ...legacy])].filter((m) => m < now).sort().reverse();
  return months.map((month) => ({
    month,
    hit: monthHit(goal, month, src), // null: not known on this device (the journal is locked)
    summary: monthSummary(goal, month, src)!,
  }));
}

/** The latest month before this one that had counts (what "Plan <month>" copies; review M6). */
function planSource(goal: Goal, today: ISODate): string | null {
  const now = monthOf(today);
  const months = (goal.monthGoals ?? []).filter((m) => m.kind === "count" && m.month < now).map((m) => m.month);
  return months.length ? months.sort()[months.length - 1]! : null;
}

/** "Plan <month>" is offered: an earlier month had counts, this month has no monthly goals yet. */
export function canPlanMonth(goal: Goal, today: ISODate): boolean {
  return goalsIn(goal, monthOf(today)).length === 0 && planSource(goal, today) !== null;
}

/**
 * This month's counts copied from the latest earlier month that had any (usually last month;
 * a skipped month is passed over): same titles and targets; steps aren't copied. A daily goal
 * whose target was every day of that month gets every day of this one, and its target is
 * never more than this month's days.
 */
export function plannedFromLastMonth(goal: Goal, today: ISODate, newId: () => string): MonthGoal[] {
  if (!canPlanMonth(goal, today)) return [];
  const now = monthOf(today);
  const last = planSource(goal, today)!;
  return goalsIn(goal, last)
    .filter((m) => m.kind === "count")
    .map((m) => {
      const everyDay = isDaily(goal) && m.target === daysInMonth(last);
      const next: MonthGoal = { id: newId(), month: now, kind: "count", title: m.title };
      // A daily count never asks for more days than this month has (30 in January, 28 in February).
      const target = everyDay ? daysInMonth(now) : isDaily(goal) && m.target !== undefined ? Math.min(m.target, daysInMonth(now)) : m.target;
      if (target !== undefined) next.target = target;
      if (m.auto === false) next.auto = false;
      return next;
    });
}
