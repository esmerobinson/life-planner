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
//
// Meetings Phase 2 (1 Dec 2026): a meeting imported from a calendar is its calendar copy
// (meetsrc.ts) with her own changes on top (dueMeetingOf, the same rule as the app's meetingView).
// One the calendar cancelled, or she declined there, gets no alerts unless she said "Keep it"; one
// that went from the calendar without a cancellation keeps its alerts ("Still on?" in the app).
// All-day events get no timed alerts. Never two alerts for one meeting: a typed meeting and a
// calendar event at the same moment with the same title count once (distinctMeetings).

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
  /** An all-day calendar event: named in Plan your day, never a timed alert. */
  allDay?: boolean;
  /** Private on Due: Due is told "Meeting", never its title. */
  private?: boolean;
}

/** PROVISIONAL WORDING: what Due is told instead of a private meeting's title. */
export const PRIVATE_NAME = "Meeting";
/** The name Due sees. */
export const nameOf = (m: DueMeeting) => (m.private ? PRIVATE_NAME : m.title);

/** A meetings row's own fields, as the cron reads them (anything may be missing or odd). */
export interface DueMeetingFields {
  id: string;
  title?: unknown;
  date?: unknown;
  start?: unknown;
  how?: unknown;
  status?: unknown;
  travelMin?: unknown;
  readyMin?: unknown;
  alerts?: unknown;
  /** The calendar copy's id it points at (`src.id`), if imported. */
  srcId?: unknown;
  keepDespiteCancel?: unknown;
  /** She said "Still on" (it also keeps one taken for a series split). */
  stillOn?: unknown;
  /** A typed all-day meeting (an all-day edit she made in Calendar). */
  allDay?: unknown;
  /** Hers: true or false; absent: her calendar's choice (the copy's privateOnDue). */
  privateOnDue?: unknown;
}

/** Its calendar copy's fields (meetsrc.ts), as the cron reads them. */
export interface DueSrcFields {
  title?: unknown;
  startsAt?: unknown;
  allDay?: unknown;
  status?: unknown;
  myResponse?: unknown;
  place?: unknown;
  link?: unknown;
  /** The Mac judged its location a real place (an address, a map link, a place she goes to). */
  inPerson?: unknown;
  /** Her calendar is private on Due by default. */
  privateOnDue?: unknown;
}

const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A meeting as Due sees it (hub/src/domain/meetings.ts meetingView holds the same rule): a typed one
 * as it is; an imported one is its calendar copy with her own fields on top (each field she set
 * wins). Its time is the calendar's moment on her wall clock in `tz`. Null when it can't be one
 * (its calendar copy missing or emptied, or something unreadable). Cancelled in the calendar, or
 * declined there: status "cancelled", unless she said "Keep it".
 */
export function dueMeetingOf(row: DueMeetingFields, src: DueSrcFields | null, tz: string): DueMeeting | null {
  const own = {
    ...(typeof row.travelMin === "number" ? { travelMin: row.travelMin } : {}),
    ...(typeof row.readyMin === "number" ? { readyMin: row.readyMin } : {}),
    ...(typeof row.alerts === "string" ? { alerts: row.alerts } : {}),
  };
  const status = typeof row.status === "string" ? row.status : "";
  if (row.srcId === undefined || row.srcId === null) {
    if (!isText(row.title) || typeof row.date !== "string" || typeof row.start !== "string" || typeof row.how !== "string") return null;
    return {
      id: row.id, title: row.title, date: row.date, start: row.start, how: row.how, status, ...own,
      ...(row.privateOnDue === true ? { private: true } : {}), ...(row.allDay === true ? { allDay: true } : {}),
    };
  }
  if (!src || src.status === "purged" || !isText(src.title) || typeof src.startsAt !== "string") return null;
  const allDay = src.allDay === true;
  let date: string;
  let start: string;
  if (allDay) {
    if (!DAY_RE.test(src.startsAt)) return null;
    date = src.startsAt;
    start = "00:00";
  } else {
    const ms = Date.parse(src.startsAt);
    if (!Number.isFinite(ms)) return null;
    ({ date, time: start } = wallClock(ms, tz));
  }
  // Her day and time win together (the panel saves both when either changed).
  if (typeof row.date === "string" && typeof row.start === "string") {
    date = row.date;
    start = row.start;
  }
  // In person only when the Mac judged the location a real place (review C2): a room name, a video
  // link or nothing is a call (one alert). Her own choice ("how") always wins.
  const how = typeof row.how === "string" ? row.how : src.inPerson === true ? "in-person" : "call";
  // Replaced by a "this and future" split (review I3, confirmed over two reads): no alerts, unless
  // she said Keep it or Still on (re-review R-I1: a split taken wrongly never hides her meeting).
  const kept = row.keepDespiteCancel === true || row.stillOn === true;
  const cancelled = (src.status === "replaced" && !kept) || ((src.status === "cancelled" || src.myResponse === "declined") && row.keepDespiteCancel !== true);
  const priv = typeof row.privateOnDue === "boolean" ? row.privateOnDue : src.privateOnDue === true;
  return {
    id: row.id,
    title: isText(row.title) ? row.title : src.title,
    date, start, how,
    status: status === "on" && cancelled ? "cancelled" : status,
    ...own,
    ...(allDay && !(typeof row.date === "string" && typeof row.start === "string") ? { allDay: true } : {}),
    ...(priv ? { private: true } : {}),
  };
}

/**
 * Her meetings that are on, each once: meetings at the same moment with the same title (ignoring
 * case and spaces) count once, never two alerts for one meeting (a typed meeting she also has in
 * her calendar is the usual case). The one kept has alerts on if either has, then the first by id.
 */
export function distinctMeetings(meetings: readonly DueMeeting[]): DueMeeting[] {
  const seen = new Set<string>();
  const out: DueMeeting[] = [];
  const order = [...meetings].filter(isLiveMeeting).sort(
    (a, b) => Number(a.alerts === "off") - Number(b.alerts === "off") || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const kept = new Map<string, DueMeeting>();
  for (const m of order) {
    const key = `${m.date} ${m.allDay ? "all-day" : m.start} ${m.title.trim().replace(/\s+/g, " ").toLowerCase()}`;
    const have = kept.get(key);
    if (have) {
      // Private if either is (re-review R-M3): a typed copy never shows a private calendar's title.
      if (m.private && !have.private) {
        const priv = { ...have, private: true };
        kept.set(key, priv);
        out[out.indexOf(have)] = priv;
      }
      continue;
    }
    seen.add(key);
    kept.set(key, m);
    out.push(m);
  }
  return out;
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

/** An all-day event in Plan your day: "All day Festival" (PROVISIONAL WORDING). */
export const ALL_DAY = "All day";

/** "11:00am", "3:30pm" (hub/src/domain/display.ts timeLabel). */
export function timeLabel(time: string): string {
  const h = Number(time.slice(0, 2));
  return `${h % 12 === 0 ? 12 : h % 12}:${time.slice(3, 5)}${h < 12 ? "am" : "pm"}`;
}

const MINUTE = 60_000;
/** Merging prefers alerts of the same kind: a different kind counts as this much further apart. */
const DAY_PENALTY = 86_400_000;
const whole = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;

/** A meeting that is on, with a title, a real day and time (all-day ones too). */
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
  /** The meeting's name as Due may see it. */
  name?: string;
}

const LEAD: Record<Part, string> = { ready: "Get ready", leave: "Leave now", call: "Coming up" };

function alertsOf(m: DueMeeting, safe: string, leadMinutes: number, tz: string): Alert[] {
  const moment = instantOf(m.date, m.start, tz);
  const prefix = `esmeworld-${m.date.replaceAll("-", "")}-m-${safe}`;
  const start = timeLabel(m.start);
  const name = nameOf(m);
  const short = `${name} ${start}`;
  const leave = leaveBy(m, tz);
  if (leave === null) {
    return [{ meeting: m.id, part: "call", key: `${prefix}-a`, at: moment - leadMinutes * MINUTE, title: `${name} at ${start}`, short, name }];
  }
  const out: Alert[] = [];
  const ready = whole(m.readyMin, 240) ? m.readyMin : DEFAULT_READY_MIN;
  if (ready > 0) {
    out.push({ meeting: m.id, part: "ready", key: `${prefix}-a`, at: leave - ready * MINUTE, title: `Get ready: ${name}, leave at ${timeLabel(wallTime(leave, tz))}`, short, name });
  }
  out.push({ meeting: m.id, part: "leave", key: `${prefix}-b`, at: leave, title: `Leave now for ${name} (${start})`, short, name });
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
 * Alerts merged so none is dropped (only above MAX_MEETING_ALERTS a day): each keeps its own lead
 * and time. It goes off at the first (the earliest real alert it holds). PROVISIONAL WORDING.
 */
function crowdTitle(group: Alert[], tz: string): string {
  // Each meeting keeps its own words (re-review R-M1): "Get ready: Dentist 4:20pm · Leave now: Visit 9 4:35pm".
  const parts = group.map((a) => `${LEAD[a.part]}: ${a.name ?? a.short} ${timeLabel(wallTime(a.at, tz))}`);
  return [...new Set(parts)].join(" · ");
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
  for (const m of distinctMeetings(meetings)) {
    if (!isLiveMeeting(m) || m.alerts === "off" || m.allDay) continue;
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

  // At most MAX_MEETING_ALERTS a day, and never one dropped (review C2): while there are too many,
  // the two neighbouring alerts closest in time become one ("2 meetings at 3:00pm: …"). Made from
  // the day's set times alone, so the same day always gives the same alerts. A group still to come
  // is wanted while any of its meetings hasn't started; one that has gone off stays wanted (same
  // title and time, so Due is not sent it again) while it holds a meeting's latest passed alert,
  // and goes off a minute from now only if it was never sent (a meeting added late).
  const merged = new Set<Alert[]>();
  while (groups.length > MAX_MEETING_ALERTS) {
    let best = 0;
    // Same kinds first (two "Leave now"s before a "Get ready" and a "Leave now"), then the closest.
    const sameKind = (j: number) => groups[j]!.every((a) => a.part === groups[j + 1]![0]!.part) && groups[j + 1]!.every((a) => a.part === groups[j]![0]!.part);
    const gap = (j: number) => groups[j + 1]![0]!.at - groups[j]!.at(-1)!.at + (sameKind(j) ? 0 : DAY_PENALTY);
    for (let i = 1; i < groups.length - 1; i++) if (gap(i) < gap(best)) best = i;
    const joined = [...groups[best]!, ...groups[best + 1]!];
    groups.splice(best, 2, joined);
    merged.add(joined);
  }
  const out: Wanted[] = [];
  for (const group of groups) {
    const first = group[0]!;
    const due = first.at > now;
    if (due ? group.every((a) => started.has(a.meeting)) : !group.some((a) => latestPassed.has(a))) continue;
    const title = group.length === 1 ? first.title : merged.has(group) ? crowdTitle(group, tz) : joinedTitle(group);
    const w: Wanted = {
      key: first.key, kind: "meeting", title: short(title), at: first.at, maxCancels: MEETING_MAX_CANCELS,
      ...(group.length > 1 ? { covers: group.slice(1).map((a) => a.key) } : {}),
    };
    if (!due) w.sendAt = now + MINUTE;
    out.push(w);
  }
  return out;
}

/** Her day's meetings that are on, in time order (for the Plan title). */
export function meetingsOn(meetings: readonly DueMeeting[], day: string, tz: string): { m: DueMeeting; at: number }[] {
  return distinctMeetings(meetings)
    .filter(isLiveMeeting)
    .map((m) => ({ m, at: instantOf(m.date, m.start, tz) }))
    // An all-day event is on its own day (its 00:00 would be the day before, by the 3am rule).
    .filter((x) => (x.m.allDay ? x.m.date === day : appDay(x.at, tz) === day))
    .sort((a, b) => a.at - b.at || (a.m.id < b.m.id ? -1 : 1));
}

/** "Plan your day · 2 meetings: 11:00am Dentist, 3:30pm Ana", or the count and the first when too long. */
export function planTitle(base: string, meetings: readonly DueMeeting[], day: string, tz: string, max: number, short: (t: string) => string): string {
  const today = meetingsOn(meetings, day, tz);
  if (today.length === 0) return base;
  const n = today.length;
  const what = n === 1 ? "1 meeting" : `${n} meetings`;
  const named = today.map(({ m }) => `${m.allDay ? ALL_DAY : timeLabel(m.start)} ${nameOf(m)}`);
  const full = `${base} · ${what}: ${named.join(", ")}`;
  if (full.length <= max) return full;
  return short(`${base} · ${what}, first ${named[0]}`);
}

/** "Review your day · tomorrow 8:30am Dentist (leave 8:05am)" (the first timed one). */
export function reviewTitle(base: string, meetings: readonly DueMeeting[], day: string, tz: string, short: (t: string) => string): string {
  const first = meetingsOn(meetings, addDays(day, 1), tz).find(({ m }) => !m.allDay);
  if (!first) return base;
  const leave = leaveBy(first.m, tz);
  const then = leave === null ? "" : ` (leave ${timeLabel(wallTime(leave, tz))})`;
  return short(`${base} · tomorrow ${timeLabel(first.m.start)} ${nameOf(first.m)}${then}`);
}
