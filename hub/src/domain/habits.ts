// Habits (round 3, option B): a recurring to-do. Ticking one logs today in `doneDates`;
// it never changes `status` and never goes into the Done fold-out. "Done for today" is
// derived from the date, so tomorrow it is unticked again without a write.

import { addDays, endOfMonth, monthOf, weekdayOf } from "./dates";
import type { ISODate, Item, Weekday } from "./types";

/** How many done days a habit keeps (the most recent). */
export const MAX_DONE_DATES = 400;

/** A recurring to-do (sorted out of the Inbox). */
export function isHabit(it: Item): boolean {
  return it.kind === "task" && (it.recur?.length ?? 0) > 0;
}

/**
 * Listed on the Repeating page: a recurring to-do that is open or done (so also one still
 * waiting in the Inbox from an older import). Archived and Bin items are not listed anywhere.
 */
export function isRepeating(it: Item): boolean {
  return isHabit(it) && (it.status === "open" || it.status === "done");
}

/** The days a to-do used to repeat on (put away by Stop repeating), when it no longer repeats. */
export function stoppedRepeat(it: Item): Weekday[] | undefined {
  const days = it.stash?.task?.recur;
  return !isHabit(it) && days && days.length > 0 ? days : undefined;
}

/** Ticked for today: today is in its done log. */
export function doneToday(it: Item, today: ISODate): boolean {
  return it.doneDates?.includes(today) ?? false;
}

/** The done log with `day` added (sorted, no repeats, the most recent MAX_DONE_DATES kept). */
export function withDoneDate(dates: ISODate[] | undefined, day: ISODate): ISODate[] {
  const all = [...new Set([...(dates ?? []), day])].sort();
  return all.slice(-MAX_DONE_DATES);
}

/** The done log without `day`; undefined when nothing is left. */
export function withoutDoneDate(dates: ISODate[] | undefined, day: ISODate): ISODate[] | undefined {
  const rest = (dates ?? []).filter((d) => d !== day);
  return rest.length ? rest : undefined;
}

/**
 * This month's sessions: planned = days in this month whose weekday is in `recur`;
 * done = days ticked this month (today included when ticked).
 */
export function sessions(it: Item, today: ISODate): { done: number; planned: number } {
  const month = monthOf(today);
  const days = new Set(it.recur ?? []);
  const [y, m] = today.split("-").map(Number);
  const last = endOfMonth(y, m);
  let planned = 0;
  for (let d = `${month}-01`; d <= last; d = addDays(d, 1)) if (days.has(weekdayOf(d))) planned++;
  const done = new Set((it.doneDates ?? []).filter((d) => monthOf(d) === month)).size;
  return { done, planned };
}

/** Habit session dates in a given month ("YYYY-MM"). */
export function sessionsIn(it: Item, month: string): number {
  return new Set((it.doneDates ?? []).filter((d) => monthOf(d) === month)).size;
}

/**
 * Home's Habits tab (Esme, 25 Nov 2026: "an easy tab in home"): every active habit (open, sorted
 * out of the Inbox), in the order given. `today`: the ones planned for today, and any ticked today
 * on another day (as Today keeps them); `otherDays`: the rest, on their own days this week.
 * `flexible`: the slot for "N times a week, any day" habits (branch flex-habits), which have no
 * fixed days; empty until that kind exists, and its own test belongs with it.
 */
export function habitGroups(items: Item[], today: ISODate): { today: Item[]; otherDays: Item[]; flexible: Item[] } {
  const active = items.filter((it) => isHabit(it) && it.status === "open" && it.areaId !== "inbox");
  const isToday = (it: Item) => it.recur!.includes(weekdayOf(today)) || doneToday(it, today);
  return { today: active.filter(isToday), otherDays: active.filter((it) => !isToday(it)), flexible: [] };
}

const ORDER: Weekday[] =["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const DAY_NAMES: Record<Weekday, string> = {
  mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday",
};

/**
 * PROVISIONAL WORDING (Esme: "there's probably something better"). Every habit line is here,
 * in one place, so it can be reworded at once.
 */
export const HABIT_WORDS = {
  heading: "Habits",
  /** The small line once it is ticked today. */
  doneForToday: "Done for today",
  /** The right-hand count: "20 of 28 this month" (VISUAL-LANGUAGE.md, quick wins option A, 2026-11-05). */
  session: (_today: ISODate, done: number, planned: number) => `${done} of ${planned} this month`,
  /** The panel's line: "Repeats Mondays, Wednesdays and Fridays" (the area follows it). */
  repeatsLine: (recur: Weekday[] | undefined) => `Repeats ${HABIT_WORDS.schedule(recur)}`,
  /** The schedule line: "every day", "every day but Sunday", "Mondays", "Mondays and Thursdays". */
  schedule(recur: Weekday[] | undefined): string {
    const days = ORDER.filter((d) => recur?.includes(d));
    if (days.length === 7) return "every day";
    if (days.length === 6) return `every day but ${DAY_NAMES[ORDER.find((d) => !days.includes(d))!]}`;
    const names = days.map((d) => `${DAY_NAMES[d]}s`);
    return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  },
};
