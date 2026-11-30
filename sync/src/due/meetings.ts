// Due reminders for meetings (Meetings Phase 1; Esme's answers, 25 Nov 2026):
// - in person: "Get ready" (readyMin before leaving, default 45) and "Leave now" (at leave-by =
//   start − travelMin − 5 minutes; travel default 20);
// - a call or video, or in person with no travel: one alert her lead before (15 minutes);
// - "Plan your day" names the day's meetings and "Review your day" tomorrow's first (rules.ts);
// - calmer rules: alerts of different meetings within 10 minutes become one, at most
//   MAX_MEETING_ALERTS a day (soonest first); one added after its alert time gets one alert a
//   minute later (only the latest that has passed), never once the meeting has started.
// Meetings are never to-dos: never in the 2pm count, never "overdue", never the 1pm nudge.
//
// Keys (rules.ts adds nothing; reconcile.ts adds the version, a hash of the title and time):
//   esmeworld-<date>-m-<meeting>-a   Get ready (in person), or the one alert of a call
//   esmeworld-<date>-m-<meeting>-b   Leave now
// <date> is the meeting's own date, so an alert keeps one key across the 3am change. An edit
// (moved, renamed) makes a new version, which replaces the old; a deleted or cancelled meeting's
// alerts are no longer wanted, so reconcile cancels them.
// Titles: the meeting's title and times only, never its place, link, people or notes.
// WORDING IS PROVISIONAL (hers to change).

import type { Wanted } from "./rules";
import { addDays, appDay, HHMM, instantOf, wallClock } from "./time";

/** One meeting, as the cron reads it from the meetings table (only what the rules need). */
export interface DueMeeting {
  id: string;
  title: string;
  date: string;
  start: string;
  how: string;
  status: string;
  travelMin?: number;
  readyMin?: number;
  alerts?: string;
}

export const DEFAULT_TRAVEL_MIN = 20;
export const DEFAULT_READY_MIN = 45;
/** Leave-by is this much before start − travel (the design's buffer). */
export const LEAVE_BUFFER_MIN = 5;
export const MAX_MEETING_ALERTS = 12;
/** Alerts of different meetings this close together become one. */
export const MERGE_WINDOW_MS = 10 * 60_000;
/** A meeting's alerts may move this many times a day (an edit each time) before they are left as they are. */
export const MEETING_MAX_CANCELS = 12;

/** "11:00am", "3:30pm" (hub/src/domain/display.ts timeLabel). */
export function timeLabel(time: string): string {
  const h = Number(time.slice(0, 2));
  return `${h % 12 === 0 ? 12 : h % 12}:${time.slice(3, 5)}${h < 12 ? "am" : "pm"}`;
}

const MINUTE = 60_000;
const whole = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;

/** A meeting that is on, with a title, a real day and time. */
export function isLiveMeeting(m: DueMeeting): boolean {
  return m.status === "on" && m.title.trim() !== "" && HHMM.test(m.start) && /^\d{4}-\d{2}-\d{2}$/.test(m.date);
}

/** In person with some travel: Get ready and Leave now. Else one alert, like a call. */
export function travelOf(m: DueMeeting): number {
  if (m.how !== "in-person") return 0;
  return whole(m.travelMin, 300) ? m.travelMin : DEFAULT_TRAVEL_MIN;
}

/** When to walk out of the door (epoch ms), or null when there's nowhere to go. */
export function leaveBy(m: DueMeeting, tz: string): number | null {
  const travel = travelOf(m);
  if (travel === 0) return null;
  return instantOf(m.date, m.start, tz) - (travel + LEAVE_BUFFER_MIN) * MINUTE;
}

/** "HH:MM" of an instant on her wall clock. */
const wallTime = (ms: number, tz: string) => wallClock(ms, tz).time;

type Part = "ready" | "leave" | "call";

interface Alert {
  meeting: string;
  part: Part;
  key: string;
  at: number;
  sendAt?: number;
  title: string;
  /** For a joined title: "Pretend dentist 11:00am". */
  short: string;
}

const LEAD: Record<Part, string> = { ready: "Get ready", leave: "Leave now", call: "Coming up" };

function alertsOf(m: DueMeeting, safe: string, leadMinutes: number, tz: string): Alert[] {
  const moment = instantOf(m.date, m.start, tz);
  const prefix = `esmeworld-${m.date.replaceAll("-", "")}-m-${safe}`;
  const start = timeLabel(m.start);
  const short = `${m.title} ${start}`;
  const leave = leaveBy(m, tz);
  if (leave === null) {
    return [{ meeting: m.id, part: "call", key: `${prefix}-a`, at: moment - leadMinutes * MINUTE, title: `${m.title} at ${start}`, short }];
  }
  const out: Alert[] = [];
  const ready = whole(m.readyMin, 240) ? m.readyMin : DEFAULT_READY_MIN;
  if (ready > 0) {
    out.push({ meeting: m.id, part: "ready", key: `${prefix}-a`, at: leave - ready * MINUTE, title: `Get ready: ${m.title}, leave at ${timeLabel(wallTime(leave, tz))}`, short });
  }
  out.push({ meeting: m.id, part: "leave", key: `${prefix}-b`, at: leave, title: `Leave now for ${m.title} (${start})`, short });
  return out;
}

/** Joined words for alerts close together: one lead when they are all the same kind. */
function joinedTitle(group: Alert[]): string {
  const part = group[0]!.part;
  if (group.every((a) => a.part === part)) {
    const names = group.map((a) => a.short);
    return `${LEAD[part]}: ${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  }
  return group.map((a) => a.title).join(" · ");
}

/**
 * The meeting alerts wanted now for her day `day` (rules.ts). `short` shortens a title to Due's
 * limit; `safe` turns an id into one fit for a reminder id.
 */
export function meetingAlerts(
  meetings: readonly DueMeeting[],
  { day, now, tz, leadMinutes, short, safe }: { day: string; now: number; tz: string; leadMinutes: number; short: (t: string) => string; safe: (id: string) => string },
): Wanted[] {
  // Every alert of the day's meetings, passed or not: the groups below are made from their set
  // times alone, so a group never changes as the day goes on (review, 30 Nov 2026: grouping only
  // what was still to come split a joined alert once it had gone off, and Due got the pieces again).
  const all: Alert[] = [];
  /** Per meeting not yet started: its latest alert that has passed (the one a late add sends). */
  const latestPassed = new Set<Alert>();
  for (const m of meetings) {
    if (!isLiveMeeting(m) || m.alerts === "off") continue;
    if (m.date < day || m.date > addDays(day, 1)) continue;
    const moment = instantOf(m.date, m.start, tz);
    const own = alertsOf(m, safe(m.id), leadMinutes, tz).filter((a) => appDay(a.at, tz) === day || appDay(moment, tz) === day);
    all.push(...own);
    if (moment <= now + MINUTE) continue; // started (or about to): nothing more to say for it
    const passed = own.filter((a) => a.at <= now).at(-1);
    if (passed) latestPassed.add(passed);
  }
  all.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
  const started = new Set(
    meetings.filter((m) => instantOf(m.date, m.start, tz) <= now + MINUTE).map((m) => m.id),
  );

  // No floods: alerts of different meetings within 10 minutes of the first become one.
  const groups: Alert[][] = [];
  const used = new Set<Alert>();
  for (const first of all) {
    if (used.has(first)) continue;
    used.add(first);
    const group = [first];
    for (const next of all) {
      if (used.has(next) || next.at - first.at > MERGE_WINDOW_MS || next.at < first.at) continue;
      if (group.some((g) => g.meeting === next.meeting)) continue;
      used.add(next);
      group.push(next);
    }
    groups.push(group);
  }

  // At most MAX_MEETING_ALERTS a day, soonest first (counted over the whole day, so ones gone
  // off never let a later one in). A group still to come is wanted while any of its meetings
  // hasn't started; one that has gone off stays wanted (same title and time, so Due is not sent
  // it again) while it holds a meeting's latest passed alert, and goes off a minute from now
  // only if it was never sent (a meeting added late).
  const out: Wanted[] = [];
  for (const group of groups.slice(0, MAX_MEETING_ALERTS)) {
    const first = group[0]!;
    const due = first.at > now;
    if (due ? group.every((a) => started.has(a.meeting)) : !group.some((a) => latestPassed.has(a))) continue;
    const w: Wanted = {
      key: first.key, kind: "meeting", title: short(group.length === 1 ? first.title : joinedTitle(group)), at: first.at, maxCancels: MEETING_MAX_CANCELS,
    };
    if (!due) w.sendAt = now + MINUTE;
    out.push(w);
  }
  return out;
}

/** Her day's meetings that are on, in time order (for the Plan title). */
export function meetingsOn(meetings: readonly DueMeeting[], day: string, tz: string): { m: DueMeeting; at: number }[] {
  return meetings
    .filter(isLiveMeeting)
    .map((m) => ({ m, at: instantOf(m.date, m.start, tz) }))
    .filter((x) => appDay(x.at, tz) === day)
    .sort((a, b) => a.at - b.at || (a.m.id < b.m.id ? -1 : 1));
}

/** "Plan your day · 2 meetings: 11:00am Dentist, 3:30pm Ana", or the count and the first when too long. */
export function planTitle(base: string, meetings: readonly DueMeeting[], day: string, tz: string, max: number, short: (t: string) => string): string {
  const today = meetingsOn(meetings, day, tz);
  if (today.length === 0) return base;
  const n = today.length;
  const what = n === 1 ? "1 meeting" : `${n} meetings`;
  const named = today.map(({ m }) => `${timeLabel(m.start)} ${m.title}`);
  const full = `${base} · ${what}: ${named.join(", ")}`;
  if (full.length <= max) return full;
  return short(`${base} · ${what}, first ${named[0]}`);
}

/** "Review your day · tomorrow 8:30am Dentist (leave 8:05am)". */
export function reviewTitle(base: string, meetings: readonly DueMeeting[], day: string, tz: string, short: (t: string) => string): string {
  const first = meetingsOn(meetings, addDays(day, 1), tz)[0];
  if (!first) return base;
  const leave = leaveBy(first.m, tz);
  const then = leave === null ? "" : ` (leave ${timeLabel(wallTime(leave, tz))})`;
  return short(`${base} · tomorrow ${timeLabel(first.m.start)} ${first.m.title}${then}`);
}
