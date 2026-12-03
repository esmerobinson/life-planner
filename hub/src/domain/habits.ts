// Habits (round 3, option B): a recurring to-do. Ticking one logs today in `doneDates`;
// it never changes `status` and never goes into the Done fold-out. "Done for today" is
// derived from the date, so tomorrow it is unticked again without a write.

import { addDays, daysBetween, endOfMonth, mondayOf, monthOf, weekdayOf } from "./dates";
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

// ---- N times a week, any day (Esme, 16 and 25 Nov 2026) ------------------------------------
// A habit with `perWeek` (1–7) is done N times in each week, Monday to Sunday (app days, 3am to
// 3am), on any days. Its `recur` keeps days only for older app versions (types.ts). Everything
// here is a count of what was done, never a run: no streaks, nothing missed.

export const MIN_PER_WEEK = 1;
export const MAX_PER_WEEK = 7;

/** A stored perWeek is a whole number from 1 to 7. */
export const validPerWeek = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= MIN_PER_WEEK && v <= MAX_PER_WEEK;

/** N, for a habit done N times a week on any days; undefined for a habit on set days (or not a habit). */
export function perWeek(it: Item): number | undefined {
  return isHabit(it) && validPerWeek(it.perWeek) ? it.perWeek : undefined;
}

/** A habit done N times a week, any day. */
export const isFlexible = (it: Item): boolean => perWeek(it) !== undefined;

/** Distinct done days from `from` to `to` (inclusive). */
const doneBetween = (it: Item, from: ISODate, to: ISODate): number =>
  new Set((it.doneDates ?? []).filter((d) => d >= from && d <= to)).size;

export interface WeekProgress {
  /** Sessions done in the week (extra ones too). */
  done: number;
  /** Sessions the week asks for: N, or a habit on set days' days that week. */
  goal: number;
  /** done >= goal. */
  met: boolean;
  monday: ISODate;
  sunday: ISODate;
}

/**
 * The week of `day` (Monday to Sunday) for a habit: sessions done and wanted. For the habit
 * lists, Today and Home's Habits tab. Undefined for what is not a habit.
 */
export function weekProgress(it: Item, day: ISODate): WeekProgress | undefined {
  if (!isHabit(it)) return undefined;
  const monday = mondayOf(day);
  const sunday = addDays(monday, 6);
  const done = doneBetween(it, monday, sunday);
  const goal = perWeek(it) ?? new Set(it.recur).size;
  return { done, goal, met: done >= goal, monday, sunday };
}

/**
 * The habit is on `day`'s list (Today, the routine's links, Due's count): a habit on set days on
 * those weekdays; N a week on every day of the week until the week's N were done before `day`
 * (so the day it is met it stays, ticked; from the next day it is off until Monday).
 */
export function habitOnDay(it: Item, day: ISODate): boolean {
  if (!isHabit(it)) return false;
  const n = perWeek(it);
  if (n === undefined) return it.recur!.includes(weekdayOf(day));
  return doneBetween(it, mondayOf(day), addDays(day, -1)) < n;
}

/**
 * Planned sessions between two days (inclusive): on set days, those weekdays; N a week, N in
 * every 7 days (rounded), so a 30-day month asks 4 of a once-a-week habit.
 */
export function plannedBetween(it: Item, from: ISODate, to: ISODate): number {
  if (from > to) return 0;
  const n = perWeek(it);
  if (n !== undefined) return Math.round((n * (daysBetween(from, to) + 1)) / 7);
  const days = new Set(it.recur ?? []);
  let planned = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (days.has(weekdayOf(d))) planned++;
  return planned;
}

/**
 * This month's sessions: planned = plannedBetween over the whole month (by weekday, or N in
 * every 7 days); done = days ticked this month (today included when ticked).
 */
export function sessions(it: Item, today: ISODate): { done: number; planned: number } {
  const month = monthOf(today);
  const [y, m] = today.split("-").map(Number);
  const planned = plannedBetween(it, `${month}-01`, endOfMonth(y, m));
  const done = new Set((it.doneDates ?? []).filter((d) => monthOf(d) === month)).size;
  return { done, planned };
}

/** Habit session dates in a given month ("YYYY-MM"). */
export function sessionsIn(it: Item, month: string): number {
  return new Set((it.doneDates ?? []).filter((d) => monthOf(d) === month)).size;
}

/**
 * Home's Habits tab (Esme, 25 Nov 2026: "an easy tab in home"): every active habit (open, sorted
 * out of the Inbox), in the order given. `today`: habits on set days planned for today, and any
 * ticked today on another day (as Today keeps them); `otherDays`: the rest, on their own days this
 * week. `flexible` ("Any day this week"): the "N times a week, any day" habits until the week is
 * met, and one ticked today (so a tick never moves it to another group). A flexible habit met on
 * an earlier day this week is off Today until Monday, so it is with the other days.
 */
export function habitGroups(items: Item[], today: ISODate): { today: Item[]; otherDays: Item[]; flexible: Item[] } {
  const active = items.filter((it) => isHabit(it) && it.status === "open" && it.areaId !== "inbox");
  const anyDay = (it: Item) => isFlexible(it) && (doneToday(it, today) || !weekProgress(it, today)!.met);
  const isToday = (it: Item) => !isFlexible(it) && (it.recur!.includes(weekdayOf(today)) || doneToday(it, today));
  return {
    today: active.filter(isToday),
    otherDays: active.filter((it) => !isToday(it) && !anyDay(it)),
    flexible: active.filter(anyDay),
  };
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
  repeatsLine: (what: Weekday[] | Item | undefined) =>
    `Repeats ${Array.isArray(what) || what === undefined ? HABIT_WORDS.schedule(what) : scheduleOf(what)}`,
  /** N a week: "once a week, any day", "twice a week, any day", "3 times a week, any day". */
  perWeek: (n: number) => `${n === 1 ? "once" : n === 2 ? "twice" : `${n} times`} a week, any day`,
  /** N a week: this week's count, "0 of 1 this week"; past N, just "2 this week". */
  weekCount: (done: number, goal: number) => (done > goal ? `${done} this week` : `${done} of ${goal} this week`),
  /** N a week, met on an earlier day this week (it is off Today until Monday). */
  metThisWeek: "Done this week",
  /** The editor (Add and the side panel). */
  repeatsLegend: "Repeats",
  chooseDays: "On these days",
  chooseWeekly: "Times a week, any day",
  timesLabel: "Times a week",
  changeRepeat: "Change how it repeats",
  saveRepeat: "Save",
  cancelRepeat: "Cancel",
  needDays: "Pick at least one day.",
  /** The schedule line: "every day", "every day but Sunday", "Mondays", "Mondays and Thursdays". */
  schedule(recur: Weekday[] | undefined): string {
    const days = ORDER.filter((d) => recur?.includes(d));
    if (days.length === 7) return "every day";
    if (days.length === 6) return `every day but ${DAY_NAMES[ORDER.find((d) => !days.includes(d))!]}`;
    const names = days.map((d) => `${DAY_NAMES[d]}s`);
    return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  },
};

/** The schedule of a habit: its days, or "once a week, any day". */
export function scheduleOf(it: Item): string {
  const n = validPerWeek(it.perWeek) ? it.perWeek : undefined;
  return n !== undefined ? HABIT_WORDS.perWeek(n) : HABIT_WORDS.schedule(it.recur);
}

/** What a stopped habit used to repeat on: "Used to repeat once a week, any day". */
export function stoppedRepeatLine(it: Item): string {
  return `Used to repeat ${validPerWeek(it.perWeek) ? HABIT_WORDS.perWeek(it.perWeek) : HABIT_WORDS.schedule(stoppedRepeat(it))}`;
}

/**
 * A habit strip's small line under its title. On set days: its schedule, or "Done for today".
 * N a week: this week's count ("0 of 1 this week"), after "Done for today" when ticked today, or
 * "Done this week" when the week was met on an earlier day.
 */
export function habitLine(it: Item, today: ISODate, crossed: boolean): string {
  const w = isFlexible(it) ? weekProgress(it, today) : undefined;
  if (!w) return crossed ? HABIT_WORDS.doneForToday : HABIT_WORDS.schedule(it.recur);
  const count = HABIT_WORDS.weekCount(w.done, w.goal);
  if (crossed) return `${HABIT_WORDS.doneForToday} · ${count}`;
  return w.met ? `${HABIT_WORDS.metThisWeek} · ${count}` : count;
}
