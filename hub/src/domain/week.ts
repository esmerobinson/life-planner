// "This week" (Esme, 17 Nov 2026: "i also need a way to see what is this week"; built 25 Nov as a
// Home tab). Monday to Sunday, each day's rows: to-dos due or planned that day, project sessions
// planned that day, repeating to-dos on their days, and anything timed first, by time. What is
// still open from an earlier day sits calmly in "From before" on today; days past show what was
// done. Every row has the same generic shape, so another source (calendar meetings) can add its
// own rows without touching how a day is put together.

import { addDays, mondayOf, weekdayOf } from "./dates";
import { habitOnDay, isHabit } from "./habits";
import { doneTodayIndex, isProject, nextSessionIndex } from "./projects";
import { datedInbox } from "./triage";
import type { AreaId, ISODate, Item, Weekday } from "./types";

/** What a row is. "meeting": one of her meetings (domain/meetings.ts meetingRows; no item behind it). */
export type WeekRowKind = "todo" | "session" | "habit" | "meeting";

/** One thing on one day of the week. */
export interface WeekRow {
  /** Unique across the week ("item:<id>", "session:<id>:<session id>", "habit:<id>", or a source's own). */
  key: string;
  kind: WeekRowKind;
  /** The day it sits on (for From before: today). */
  date: ISODate;
  title: string;
  /** A small line under the title ("Session 2 of 4 · Edit"). */
  detail?: string;
  /** "HH:MM" (24-hour): timed rows come first in their day, by time. */
  time?: string;
  /** For the area tile. */
  areaId?: AreaId;
  /** The item it opens and ticks; none for a row from another source. */
  itemId?: string;
  /** A row from another source: what tapping it opens in the side panel (a meeting's id). */
  openId?: string;
  /** Done on that day (shown crossed out). */
  done: boolean;
  /** A meeting its calendar cancelled (Meetings Phase 2): struck through, never "done". */
  cancelled?: boolean;
  /** Its box can be ticked here (or unticked, when done today). */
  tickable: boolean;
  /** From before only: the earlier day it was planned or due. */
  fromDay?: ISODate;
  /** For the order of untimed rows (to-dos by priority, then deadline). */
  priority?: number;
  due?: ISODate;
}

export interface WeekDay {
  date: ISODate;
  weekday: Weekday;
  isToday: boolean;
  /** Before today. */
  past: boolean;
  /** In their order: timed by time, then to-dos and sessions, then habits. */
  rows: WeekRow[];
  /** Today only: what is still open from an earlier day, oldest first. */
  fromBefore: WeekRow[];
}

/** The Monday of the week `date` is in (weeks run Monday to Sunday). */
export function weekOf(date: ISODate): ISODate {
  return mondayOf(date);
}

/** The day a to-do belongs to: the day it is planned for ("Do it on"), else its deadline. */
function dayOf(it: Item): ISODate | undefined {
  return it.pinnedDate ?? it.due;
}

/** A to-do the week can show: open or done, sorted out of the Inbox (or given a day there). */
function listed(it: Item): boolean {
  return it.kind === "task" && (it.status === "open" || it.status === "done") && (it.areaId !== "inbox" || datedInbox(it));
}

/**
 * The rows the items give for the week starting `monday` (today's From before only when that
 * week holds today). Each row's `date` is its day; `weekDays` puts them in order.
 */
export function itemRows(
  items: Item[],
  monday: ISODate,
  today: ISODate,
  /** A habit shown in Today's routine instead on that day (dailyRoutine.ts shownInRoutine): no row then. */
  inRoutine?: (habit: Item, date: ISODate) => boolean,
): WeekRow[] {
  const sunday = addDays(monday, 6);
  const inWeek = (d: ISODate | undefined): d is ISODate => d !== undefined && d >= monday && d <= sunday;
  const holdsToday = inWeek(today);
  const rows: WeekRow[] = [];
  const hiddenToday = (it: Item) => it.hiddenOn === today;

  for (const it of items) {
    if (!listed(it)) continue;

    if (isHabit(it)) {
      if (it.status !== "open" || it.areaId === "inbox") continue;
      for (let i = 0; i < 7; i++) {
        const date = addDays(monday, i);
        const done = it.doneDates?.includes(date) ?? false;
        // On its days; N a week, every day until the week's N are done (as Today shows it).
        const planned = habitOnDay(it, date);
        // Days past show only what was done; a day it isn't planned for shows only when done.
        if (!(done || (planned && date >= today))) continue;
        if (inRoutine?.(it, date)) continue;
        rows.push({
          key: `habit:${it.id}`, kind: "habit", date, title: it.title, areaId: it.areaId, itemId: it.id,
          done, tickable: date === today,
        });
      }
      continue;
    }

    const base = { title: it.title, areaId: it.areaId, itemId: it.id, priority: it.priority, due: it.due };
    const project = isProject(it);
    const sessionDays = new Set<ISODate>();
    let sessionBefore = false;
    // A project's tick logs one session (repo tickItem: today's planned one, else the first not
    // done), so only that session's row has a tick box, and none once a session is logged today
    // (as on Today, where the project is then crossed off; its own row unticks it).
    const loggedToday = project && doneTodayIndex(it, today) >= 0;
    const tickId = project && !loggedToday ? it.sessions![nextSessionIndex(it, today)]?.id : undefined;

    if (project) {
      const all = it.sessions!;
      all.forEach((s, i) => {
        const detail = `Session ${i + 1} of ${all.length}${s.title ? ` · ${s.title}` : ""}`;
        const key = `session:${it.id}:${s.id}`;
        if (s.doneOn !== undefined) {
          if (inWeek(s.doneOn)) rows.push({ ...base, key, kind: "session", date: s.doneOn, detail, done: true, tickable: false });
          return;
        }
        if (it.status !== "open" || s.plannedFor === undefined) return;
        if (s.plannedFor < today) {
          if (holdsToday && !hiddenToday(it)) {
            sessionBefore = true;
            rows.push({ ...base, key, kind: "session", date: today, detail, done: false, tickable: s.id === tickId, fromDay: s.plannedFor });
          }
        } else if (inWeek(s.plannedFor) && !(s.plannedFor === today && hiddenToday(it))) {
          sessionDays.add(s.plannedFor);
          rows.push({ ...base, key, kind: "session", date: s.plannedFor, detail, done: false, tickable: s.plannedFor === today && s.id === tickId });
        }
      });
      if (it.status !== "open") continue; // a finished project's last session says it
    }

    const key = `item:${it.id}`;
    if (it.status === "done") {
      if (inWeek(it.completedAt)) {
        rows.push({ ...base, key, kind: "todo", date: it.completedAt, done: true, tickable: it.completedAt === today });
      }
      continue;
    }
    const day = dayOf(it);
    if (day === undefined) continue;
    const time = it.time;
    if (day < today) {
      // A project still open past its deadline: From before too (as on Today), unless one of its
      // sessions is already there or planned today.
      if (holdsToday && !hiddenToday(it) && !sessionBefore && !sessionDays.has(today)) {
        rows.push({ ...base, key, kind: "todo", date: today, done: loggedToday, tickable: true, fromDay: day });
      }
    } else if (inWeek(day) && !sessionDays.has(day) && !(day === today && hiddenToday(it))) {
      // A project's tick logs today's session, so on a later day only a plain to-do ticks.
      rows.push({ ...base, key, kind: "todo", date: day, time, done: day === today && loggedToday, tickable: day === today || !project });
    }
  }
  return rows;
}

/** Timed first (by time); then to-dos, sessions and others by priority, then deadline; then habits. */
function rank(r: WeekRow): number {
  return r.time !== undefined ? 0 : r.kind === "habit" ? 2 : 1;
}

function byDayOrder(a: WeekRow, b: WeekRow): number {
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return a.time! < b.time! ? -1 : a.time! > b.time! ? 1 : 0;
  if (ra === 1) {
    const pa = a.priority ?? 2;
    const pb = b.priority ?? 2;
    if (pa !== pb) return pa - pb;
    const da = a.due ?? "￿";
    const db = b.due ?? "￿";
    return da < db ? -1 : da > db ? 1 : 0;
  }
  return 0;
}

/**
 * The seven days of the week starting `monday`, each with its rows in order. Rows with a
 * `fromDay` go to today's From before, oldest first. `rows` may come from any source.
 */
export function weekDays(rows: WeekRow[], monday: ISODate, today: ISODate): WeekDay[] {
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    const mine = rows.filter((r) => r.date === date);
    return {
      date,
      weekday: weekdayOf(date),
      isToday: date === today,
      past: date < today,
      rows: mine.filter((r) => r.fromDay === undefined).sort(byDayOrder),
      fromBefore: mine
        .filter((r) => r.fromDay !== undefined)
        .sort((a, b) => (a.fromDay! < b.fromDay! ? -1 : a.fromDay! > b.fromDay! ? 1 : byDayOrder(a, b))),
    };
  });
}
