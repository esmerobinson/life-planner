// Goals v2 (goals-redesign design, sections 6.1–6.6; approved 30 Nov 2026): how a goal's month,
// Overall and checkpoints are worked out from the things that feed it. Pure: the items come from
// listItems, the journal days from the journal (in memory, never copied into a goal row).
//
// Esme's answer (25 Nov 2026): a goal is "On track" when it has done MOST of what was planned so far
// this month (ON_TRACK_SHARE, about 80%), not half. Minimum versions count fully (a tick is a tick).
// There is no worse status than "A bit behind", no streak, and nothing missed.

import { addDays, daysBetween, endOfMonth, mondayOf, monthOf } from "./dates";
import { monthHit, type GoalSources } from "./goalCounts";
import { isHabit, perWeek, plannedBetween, stoppedRepeat, validPerWeek } from "./habits";
import { isProject } from "./projects";
import { WORKBOOK_CARDS } from "./goalsV2Limits";
import type { Checkpoint, Dream, Goal, ISODate, Item, JournalLink, OverallKind } from "./types";
import { shiftMonth } from "../journal/calendar";

/** "On track" from this share of what was planned so far (Esme, 25 Nov 2026: "most", about 80%). */
export const ON_TRACK_SHARE = 0.8;
/** Below this many planned so far, it is too early to judge: "On track". */
export const MIN_TO_JUDGE = 2;

/** What the journal tells the goals (read in memory with this device's key). Null while locked. */
export interface GoalJournal {
  /** Days with a Mental health exercise done or logged (weekly review days count). */
  exercise: ReadonlySet<ISODate>;
  checkin: ReadonlySet<ISODate>;
  morning: ReadonlySet<ISODate>;
  /** Workbook cards done (null: no cards imported). */
  workbooks: { "workbook-bpd": number | null; "workbook-dbt": number | null };
}

export interface GoalContext {
  /** Live items (listItems: open and done, no Bin, no archive). */
  items: readonly Item[];
  /** Null while the journal is locked on this device. */
  journal: GoalJournal | null;
  /** The first month counted the new way ("YYYY-MM"; prefs goals-v2:start). Absent: this month. */
  start?: string;
}

/** One action's month: planned for the whole month (P), planned up to today (p), done (d). */
export interface ActionMonth {
  P: number;
  p: number;
  d: number;
}

const ZERO: ActionMonth = { P: 0, p: 0, d: 0 };
const firstOf = (month: string): ISODate => `${month}-01`;
const lastOf = (month: string): ISODate => endOfMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)));
const maxDate = (a: ISODate, b: ISODate) => (a > b ? a : b);
const minDate = (a: ISODate, b: ISODate) => (a < b ? a : b);
const daysIn = (dates: Iterable<ISODate>, from: ISODate, to: ISODate) => {
  const out = new Set<ISODate>();
  for (const d of dates) if (d >= from && d <= to) out.add(d);
  return out;
};

/**
 * "N a week" planned between two days of one month (planning from `from`), the way Goals counts
 * it so far: whole weeks that are over count their share, and the week still running counts only
 * what was done in it (never behind for a week that isn't over).
 */
function weeklySoFar(n: number, done: ReadonlySet<ISODate>, from: ISODate, to: ISODate, today: ISODate): number {
  if (today > to) return plannedBetween({ kind: "task", recur: ["mon"], perWeek: n } as Item, from, to);
  const weekStart = mondayOf(today);
  const over = minDate(addDays(weekStart, -1), to);
  const before = from <= over ? plannedBetween({ kind: "task", recur: ["mon"], perWeek: n } as Item, from, over) : 0;
  const thisWeek = daysIn(done, maxDate(weekStart, from), minDate(today, to)).size;
  return before + Math.min(n, thisWeek);
}

/**
 * A habit's month (the one adapter Goals reads habits through; the habit strip shows the same
 * numbers): on set days, its weekdays from when it was made; N a week, N in every 7 days, with
 * the running week judged only by what was done. Ticks on unplanned days count (15 of 13 is fine).
 */
export function habitMonth(it: Item, month: string, today: ISODate): ActionMonth {
  const first = maxDate(firstOf(month), it.createdAt);
  const last = lastOf(month);
  const ticks = new Set((it.doneDates ?? []).filter((d) => monthOf(d) === month));
  const d = ticks.size;
  if (first > last) return { P: 0, p: 0, d };
  // A habit that stopped repeating keeps its days for the months it ran (up to its last tick).
  const stopped = !isHabit(it);
  const days = stopped ? stoppedRepeat(it) : it.recur;
  if (!days || days.length === 0) return { P: 0, p: 0, d };
  const shape = { ...it, kind: "task", recur: days } as Item;
  const end = stopped ? [...ticks].sort().pop() ?? "" : last;
  if (end < first) return { P: 0, p: 0, d };
  const n = stopped ? (validPerWeek(it.perWeek) ? it.perWeek : undefined) : perWeek(it);
  const P = plannedBetween(shape, first, end);
  const upTo = minDate(today, end);
  const p = upTo < first ? 0 : n !== undefined ? weeklySoFar(n, ticks, first, end, today) : plannedBetween(shape, first, upTo);
  return { P, p: Math.min(p, P), d };
}

/**
 * A project's month: sessions planned in the month; sessions done in the month without a plan
 * (planned on the day they were done); and, if it is due this month, its unplanned open sessions
 * (planned so far only once the due date has passed).
 */
export function projectMonth(it: Item, month: string, today: ISODate): ActionMonth {
  let P = 0;
  let p = 0;
  let d = 0;
  const dueHere = it.due !== undefined && monthOf(it.due) === month;
  for (const s of it.sessions ?? []) {
    const doneHere = s.doneOn !== undefined && monthOf(s.doneOn) === month;
    if (doneHere) d++;
    const plannedHere = s.plannedFor !== undefined && monthOf(s.plannedFor) === month;
    if (plannedHere) {
      P++;
      if (s.plannedFor! <= today) p++;
    } else if (doneHere) {
      P++;
      if (s.doneOn! <= today) p++;
    } else if (s.plannedFor === undefined && s.doneOn === undefined && dueHere) {
      P++;
      if (it.due! < today) p++;
    }
  }
  return { P, p, d };
}

/**
 * A to-do's month: 1 when its day (pinned, else due) is in the month and it wasn't done before
 * the month; 1 when it was done in the month (on its done day, if its day is elsewhere).
 */
export function todoMonth(it: Item, month: string, today: ISODate): ActionMonth {
  const done = it.status === "done" && it.completedAt !== undefined;
  const doneHere = done && monthOf(it.completedAt!) === month;
  const day = it.pinnedDate ?? it.due;
  if (day !== undefined && monthOf(day) === month && !(done && it.completedAt! < firstOf(month))) {
    return { P: 1, p: day <= today || doneHere ? 1 : 0, d: doneHere ? 1 : 0 };
  }
  if (doneHere) return { P: 1, p: it.completedAt! <= today ? 1 : 0, d: 1 };
  return ZERO;
}

/** The days a Journal link counts (null while the journal is locked). Workbooks have no days. */
export function linkDays(link: JournalLink, journal: GoalJournal | null): ReadonlySet<ISODate> | null {
  if (!journal) return null;
  if (link.source === "exercise") return journal.exercise;
  if (link.source === "checkin") return journal.checkin;
  if (link.source === "morning") return journal.morning;
  if (link.source === "together") return new Set([...journal.exercise, ...journal.checkin]);
  return new Set();
}

export const isWorkbookLink = (l: JournalLink): boolean => l.source === "workbook-bpd" || l.source === "workbook-dbt";

/** A Journal link's month (every day, or N a week), from the day it was added. Null: can't be read here. */
export function linkMonth(goal: Goal, link: JournalLink, month: string, today: ISODate, journal: GoalJournal | null): ActionMonth | null {
  if (isWorkbookLink(link)) return ZERO;
  const days = linkDays(link, journal);
  if (!days) return null;
  const first = maxDate(firstOf(month), link.since ?? goal.createdAt);
  const last = lastOf(month);
  const done = daysIn(days, firstOf(month), last);
  if (first > last) return { P: 0, p: 0, d: done.size };
  const upTo = minDate(today, last);
  if (link.perWeek !== undefined) {
    const P = plannedBetween({ kind: "task", recur: ["mon"], perWeek: link.perWeek } as Item, first, last);
    return { P, p: upTo < first ? 0 : Math.min(P, weeklySoFar(link.perWeek, done, first, last, today)), d: done.size };
  }
  return { P: daysBetween(first, last) + 1, p: upTo < first ? 0 : daysBetween(first, upTo) + 1, d: done.size };
}

export type ActionKind = "habit" | "project" | "todo";

/** What kind of action a linked item is (ideas, books and Inbox items aren't actions). */
export function actionKind(it: Item): ActionKind | null {
  if (it.kind !== "task" || it.areaId === "inbox") return null;
  if (isHabit(it) || stoppedRepeat(it)) return "habit";
  if (isProject(it)) return "project";
  return "todo";
}

/** One item's month, by its kind. */
export function itemMonth(it: Item, month: string, today: ISODate): ActionMonth {
  const k = actionKind(it);
  if (k === "habit") return habitMonth(it, month, today);
  if (k === "project") return projectMonth(it, month, today);
  if (k === "todo") return todoMonth(it, month, today);
  return ZERO;
}

/** Still feeding the goal: a habit that repeats, a project with sessions left, an open to-do. */
export function isLiveAction(it: Item): boolean {
  if (it.status !== "open" || it.kind !== "task" || it.areaId === "inbox") return false;
  if (isHabit(it)) return true;
  if (isProject(it)) return (it.sessions ?? []).some((s) => s.doneOn === undefined);
  // A habit that stopped repeating is history, not a next step.
  return !stoppedRepeat(it);
}

/** Items linked to each goal, in one pass (index by goalId). */
export function byGoal(items: readonly Item[]): Map<string, Item[]> {
  const out = new Map<string, Item[]>();
  for (const it of items) {
    if (!it.goalId || actionKind(it) === null) continue;
    const list = out.get(it.goalId);
    if (list) list.push(it);
    else out.set(it.goalId, [it]);
  }
  return out;
}

/** The goal's linked actions (habits first, then projects, then to-dos; each in listing order). */
export function linkedActions(goal: Goal, items: readonly Item[] | Map<string, Item[]>): Item[] {
  const mine = items instanceof Map ? (items.get(goal.id) ?? []) : items.filter((it) => it.goalId === goal.id && actionKind(it) !== null);
  const rank: Record<ActionKind, number> = { habit: 0, project: 1, todo: 2 };
  return mine.map((it, i) => ({ it, i })).sort((a, b) => rank[actionKind(a.it)!] - rank[actionKind(b.it)!] || a.i - b.i).map((x) => x.it);
}

/** Live actions only, in the same order (what "What feeds it" lists). */
export const liveActions = (goal: Goal, items: readonly Item[] | Map<string, Item[]>): Item[] =>
  linkedActions(goal, items).filter(isLiveAction);

/** It has something feeding it: a live action, or (for a goal with nothing else) a Journal link. */
export function hasNextStep(goal: Goal, items: readonly Item[] | Map<string, Item[]>): boolean {
  return liveActions(goal, items).length > 0 || (goal.journalLinks?.length ?? 0) > 0;
}

export type GoalStatus = "on-track" | "behind" | "needs-step" | "unknown";

export interface GoalMonthView {
  status: GoalStatus;
  /** The bar: everything done (uncapped). */
  done: number;
  /** The bar's whole: everything planned this month. */
  planned: number;
  /** Where you'd be by today if you did everything planned so far (the pace line). */
  plannedSoFar: number;
  /** Done, each action capped at its whole month (what the status counts). */
  counted: number;
  /** Some Journal links couldn't be read here (the journal is locked). */
  partial: boolean;
}

/** The month's sums over every action (linked items and readable Journal links). */
function monthSums(goal: Goal, ctx: GoalContext, month: string, today: ISODate, linked?: Item[]) {
  const list = linked ?? linkedActions(goal, ctx.items);
  let D = 0;
  let done = 0;
  let Pp = 0;
  let PM = 0;
  let readable = 0;
  let unreadable = 0;
  const add = (a: ActionMonth) => {
    D += Math.min(a.d, a.P);
    done += a.d;
    Pp += a.p;
    PM += a.P;
  };
  for (const it of list) {
    add(itemMonth(it, month, today));
    readable++;
  }
  for (const link of goal.journalLinks ?? []) {
    if (isWorkbookLink(link)) continue;
    const a = linkMonth(goal, link, month, today, ctx.journal);
    if (a) {
      add(a);
      readable++;
    } else unreadable++;
  }
  return { D, done, Pp, PM, readable, unreadable };
}

/**
 * This month's status and bar for a goal (section 6.3): no live action → Needs a next step; less
 * than MIN_TO_JUDGE planned so far → On track; done (capped per action) at least ON_TRACK_SHARE of
 * planned so far → On track; otherwise A bit behind. Unreadable Journal links are left out; with
 * nothing else, "unknown" ("—").
 */
export function goalMonth(goal: Goal, ctx: GoalContext, today: ISODate, linked?: Item[]): GoalMonthView {
  const list = linked ?? linkedActions(goal, ctx.items);
  const s = monthSums(goal, ctx, monthOf(today), today, list);
  const base = { done: s.done, planned: s.PM, plannedSoFar: s.Pp, counted: s.D, partial: s.unreadable > 0 };
  if (!(list.some(isLiveAction) || (goal.journalLinks?.length ?? 0) > 0)) return { ...base, status: "needs-step" };
  const workbookOnly = (goal.journalLinks ?? []).every(isWorkbookLink);
  if (s.readable === 0 && s.unreadable > 0) return { ...base, status: "unknown" };
  if (s.readable === 0 && workbookOnly && !ctx.journal) return { ...base, status: "unknown" };
  if (s.Pp < MIN_TO_JUDGE) return { ...base, status: "on-track" };
  return { ...base, status: s.D >= ON_TRACK_SHARE * s.Pp ? "on-track" : "behind" };
}

/**
 * A month hit the new way (from goals-v2:start on): the whole month's plan (p = P), at least one
 * thing planned, and most of it done. Null while some of it can't be read here.
 */
export function newMonthHit(goal: Goal, ctx: GoalContext, month: string): boolean | null {
  const s = monthSums(goal, ctx, month, lastOf(month));
  if (s.unreadable > 0 && s.readable === 0) return null;
  return s.PM >= 1 && s.D >= ON_TRACK_SHARE * s.PM;
}

/**
 * A month hit for the dots, history and the farm: the older rule (month goals, monthly target)
 * always counts, so nothing earned is ever lost; from the start month on, the new rule counts too.
 */
export function monthHitV2(goal: Goal, ctx: GoalContext, month: string, src: GoalSources): boolean | null {
  const old = monthHit(goal, month, src);
  if (old === true) return true;
  const start = ctx.start;
  if (start === undefined || month < start) return old;
  const now = newMonthHit(goal, ctx, month);
  if (now === true) return true;
  return old === false || now === false ? false : null;
}

export interface MonthMark {
  month: string;
  hit: boolean | null;
  now: boolean;
}

/** The last six months (oldest first, this month last) and how many were On track. */
export function monthHistory(goal: Goal, ctx: GoalContext, today: ISODate, src: GoalSources): { dots: MonthMark[]; onTrack: number } {
  const now = monthOf(today);
  const dots = [5, 4, 3, 2, 1, 0].map((back) => {
    const month = shiftMonth(now, -back);
    return { month, hit: monthHitV2(goal, ctx, month, src), now: back === 0 };
  });
  return { dots, onTrack: dots.filter((d) => d.hit === true).length };
}

/**
 * A habit line's "· most days" (design 6.2): at least half of what was planned so far. Esme's 80%
 * answer was about a GOAL being on track, not this habit wording (review M2).
 */
export const MOST_DAYS_SHARE = 0.5;

/** "11 of 21 this month" plus "most days" when done is at least half of what was planned so far. */
export function mostDays(a: ActionMonth): boolean {
  return a.p >= MIN_TO_JUDGE && a.d >= MOST_DAYS_SHARE * a.p;
}

// ---- Overall and checkpoints (sections 6.4, 6.5) ----------------------------------------------

export interface OverallView {
  kind: OverallKind;
  /** Null: not known here (the journal is locked) or no update yet for a measure. */
  value: number | null;
  of: number;
  /** "jars", "steps", "cards". */
  unit: string;
}

/** Steps: project sessions plus milestone-flagged to-dos (or, if none are flagged, every to-do). */
export function stepDates(goal: Goal, items: readonly Item[] | Map<string, Item[]>): { total: number; done: ISODate[] } {
  const linked = linkedActions(goal, items);
  let total = 0;
  const done: ISODate[] = [];
  for (const it of linked) {
    if (actionKind(it) !== "project") continue;
    for (const s of it.sessions ?? []) {
      total++;
      if (s.doneOn) done.push(s.doneOn);
    }
  }
  const todos = linked.filter((it) => actionKind(it) === "todo");
  const flagged = todos.filter((it) => it.milestone);
  for (const it of flagged.length > 0 ? flagged : todos) {
    total++;
    if (it.status === "done") done.push(it.completedAt ?? it.touchedAt);
  }
  return { total, done: done.sort() };
}

/** Which Overall the goal shows: its choice, else a measure, else steps; null when none applies. */
export function overallKind(goal: Goal, items: readonly Item[] | Map<string, Item[]>): OverallKind | null {
  const measure = goal.measure && !goal.measure.hidden ? goal.measure : undefined;
  if (goal.overall === "measure" && measure) return "measure";
  if (goal.overall === "workbook-bpd" || goal.overall === "workbook-dbt") return goal.overall;
  if (goal.overall === "steps") return stepDates(goal, items).total > 0 ? "steps" : null;
  if (measure) return "measure";
  return stepDates(goal, items).total > 0 ? "steps" : null;
}

/** The latest measure value (by date, then order), or null before the first update. */
export function latestMeasure(goal: Goal): { on: ISODate; value: number } | null {
  const log = goal.measure?.log ?? [];
  let best: { on: ISODate; value: number } | null = null;
  for (const e of log) if (!best || e.on >= best.on) best = e;
  return best;
}

/** The Overall bar's numbers (section 6.4), or null for none ("Ongoing"). */
export function overallOf(goal: Goal, ctx: GoalContext): OverallView | null {
  const kind = overallKind(goal, ctx.items);
  if (kind === null) return null;
  if (kind === "measure") return { kind, value: latestMeasure(goal)?.value ?? null, of: goal.measure!.target, unit: goal.measure!.unit };
  if (kind === "steps") {
    const s = stepDates(goal, ctx.items);
    return { kind, value: s.done.length, of: s.total, unit: "steps" };
  }
  return { kind, value: ctx.journal ? ctx.journal.workbooks[kind] : null, of: WORKBOOK_CARDS[kind], unit: "cards" };
}

export type CheckpointView =
  | { cp: Checkpoint; state: "next"; toGo: number }
  | { cp: Checkpoint; state: "reached"; on: ISODate | null }
  | { cp: Checkpoint; state: "passed"; at: number | null };

/** The Overall value on a day (null when it can't be known). */
function valueOn(goal: Goal, ctx: GoalContext, kind: OverallKind, day: ISODate): number | null {
  if (kind === "measure") {
    let best: { on: ISODate; value: number } | null = null;
    for (const e of goal.measure?.log ?? []) if (e.on <= day && (!best || e.on >= best.on)) best = e;
    return best?.value ?? null;
  }
  if (kind === "steps") return stepDates(goal, ctx.items).done.filter((d) => d <= day).length;
  return null;
}

/** When the Overall first reached `target` (null: not yet, or unknown). */
function reachedOn(goal: Goal, ctx: GoalContext, kind: OverallKind, target: number): ISODate | null {
  if (kind === "measure") {
    const log = [...(goal.measure?.log ?? [])].sort((a, b) => a.on.localeCompare(b.on));
    return log.find((e) => e.value >= target)?.on ?? null;
  }
  if (kind === "steps") {
    const done = stepDates(goal, ctx.items).done;
    return target <= 0 ? (done[0] ?? null) : (done[target - 1] ?? null);
  }
  return null;
}

/** Every checkpoint by date, with where it stands (section 6.5). */
export function checkpointViews(goal: Goal, ctx: GoalContext, today: ISODate): CheckpointView[] {
  const kind = overallKind(goal, ctx.items);
  const overall = overallOf(goal, ctx);
  const list = [...(goal.checkpoints ?? [])].sort((a, b) => a.by.localeCompare(b.by) || a.target - b.target);
  return list.map((cp): CheckpointView => {
    if (kind === null || overall === null) return { cp, state: "next", toGo: cp.target };
    const on = reachedOn(goal, ctx, kind, cp.target);
    if (on !== null && on <= cp.by) return { cp, state: "reached", on };
    // A workbook's dates aren't known: reached once it is there.
    if (on === null && overall.value !== null && overall.value >= cp.target && kind !== "measure" && kind !== "steps") {
      return { cp, state: "reached", on: null };
    }
    if (cp.by < today) return { cp, state: "passed", at: valueOn(goal, ctx, kind, cp.by) };
    return { cp, state: "next", toGo: Math.max(0, cp.target - (overall.value ?? 0)) };
  });
}

/** The card's checkpoint: the first one not reached (it may have passed). */
export function nextCheckpoint(goal: Goal, ctx: GoalContext, today: ISODate): CheckpointView | null {
  return checkpointViews(goal, ctx, today).find((v) => v.state !== "reached") ?? null;
}

// ---- focus, shelves, dreams -------------------------------------------------------------------

/** Active (missing `active` means active), not Done. */
export const isActiveGoal = (g: Goal): boolean => g.active !== false && g.doneOn === undefined;

/**
 * The spotlight: active goals with a focus slot, by slot (ties: the newest change first), at most
 * four. A fifth that arrives by sync stays on its shelf until focus is changed.
 */
export function focusGoals(goals: readonly Goal[]): Goal[] {
  return goals
    .filter((g) => isActiveGoal(g) && g.focus !== undefined)
    .sort((a, b) => a.focus! - b.focus! || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, 4);
}

/** The active goals not in the spotlight. */
export function shelfGoals(goals: readonly Goal[]): Goal[] {
  const focus = new Set(focusGoals(goals).map((g) => g.id));
  return goals.filter((g) => isActiveGoal(g) && !focus.has(g.id));
}

/** A dream is being worked on when at least one active goal points at it. */
export function dreamGoals(dream: Dream, goals: readonly Goal[]): Goal[] {
  return goals.filter((g) => g.dreamId === dream.id);
}
export const dreamActive = (dream: Dream, goals: readonly Goal[]): boolean => dreamGoals(dream, goals).some(isActiveGoal);

/**
 * Today's fill tie-break (design 8): the goals that are "A bit behind" this month, from the items
 * alone (Today doesn't wait for the journal; Journal links are left out, as while it is locked).
 */
export function goalsBehind(goals: readonly Goal[], items: readonly Item[], today: ISODate): Set<string> {
  const linked = byGoal(items);
  const ctx: GoalContext = { items, journal: null };
  const out = new Set<string>();
  for (const g of goals) if (isActiveGoal(g) && goalMonth(g, ctx, today, linked.get(g.id) ?? []).status === "behind") out.add(g.id);
  return out;
}
