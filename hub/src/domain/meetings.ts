// Meetings (Meetings Phase 1, 25 Nov 2026; design: esmeworld-notes meetings-design.md). Her
// appointments, calls and plans, typed by her, in their own synced table (types.ts Meeting).
// Shown on Home's Today tab ("Appointments/meetings": today and the next 3 days), as timed rows in
// This week, in search and the Bin; the sync Worker's Due cron sends "Get ready" and "Leave now"
// for one in person and one alert for a call (sync/src/due/meetings.ts holds the same numbers).
// Calendars and suggestions from chats are later phases: their fields are checked here, never set.

import { addDays, isValidISODate } from "./dates";
import { AREA_IDS, type ISODate, type Meeting } from "./types";
import type { WeekRow } from "./week";

/** Limits (the sync Worker's MEETING_LIMITS). */
export const MEETING_LIMITS = {
  title: 120,
  place: 200,
  link: 2000,
  people: 8,
  person: 60,
  notes: 2000,
  travelMin: 300,
  readyMin: 240,
  id: 128,
} as const;

/** In person, minutes to get there when she hasn't said (her answer, 25 Nov 2026). */
export const DEFAULT_TRAVEL_MIN = 20;
/** In person, "Get ready" this many minutes before leaving when she hasn't said. */
export const DEFAULT_READY_MIN = 45;
/** Leave-by is this much before start − travel (the design's buffer). */
export const LEAVE_BUFFER_MIN = 5;
/** Home shows today's meetings and the next this-many days'. */
export const UPCOMING_DAYS = 3;

/** What a purged row never holds (the Worker's TOMBSTONE_EMPTY). */
const TOMBSTONE_EMPTY = ["title", "date", "start", "end", "place", "link", "people", "notes"] as const;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ZONE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/;
const STATUSES = ["on", "cancelled", "deleted", "purged"];
const HOWS = ["in-person", "call"];
const AREAS: readonly string[] = AREA_IDS;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const opt = (v: unknown, ok: (v: unknown) => boolean) => v === undefined || ok(v);
const text = (max: number) => (v: unknown) => isStr(v) && v.trim() !== "" && v.length <= max;
const whole = (max: number) => (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
const isDate = (v: unknown): v is string => isStr(v) && isValidISODate(v);
export const isMeetingTime = (v: unknown): v is string => isStr(v) && HHMM.test(v);

/** One https address, no spaces. */
export const isMeetingLink = (v: unknown): v is string =>
  isStr(v) && v.length <= MEETING_LIMITS.link && /^https:\/\/[^\s/?#]+[^\s]*$/.test(v);

/**
 * A meetings row is valid (sync, backup, every local write): the sync Worker's rules
 * (sync/src/meetings.ts validMeetingRow; both are tested against sync/shared/meetingRows.ts), and
 * an area this version has. Unknown fields are allowed (a later version may add some).
 */
export function validMeeting(r: unknown): r is Meeting {
  if (!isObj(r) || !isStr(r.id) || r.id === "" || r.id.length > MEETING_LIMITS.id) return false;
  if (!STATUSES.includes(r.status as string) || !isDate(r.createdAt) || !opt(r.deletedAt, isDate)) return false;
  if (!opt(r.updatedAt, (v) => typeof v === "number" && Number.isSafeInteger(v) && v > 0)) return false;
  // A tombstone (emptied from the Bin): none of her words or times are kept.
  if (r.status === "purged") return TOMBSTONE_EMPTY.every((k) => r[k] === undefined);
  return (
    text(MEETING_LIMITS.title)(r.title) &&
    isDate(r.date) &&
    isMeetingTime(r.start) &&
    opt(r.end, isMeetingTime) &&
    HOWS.includes(r.how as string) &&
    AREAS.includes(r.areaId as string) &&
    opt(r.place, (v) => isStr(v) && v.length <= MEETING_LIMITS.place) &&
    opt(r.link, isMeetingLink) &&
    opt(r.people, (v) => Array.isArray(v) && v.length <= MEETING_LIMITS.people && v.every(text(MEETING_LIMITS.person))) &&
    opt(r.notes, (v) => isStr(v) && v.length <= MEETING_LIMITS.notes) &&
    opt(r.travelMin, whole(MEETING_LIMITS.travelMin)) &&
    opt(r.readyMin, whole(MEETING_LIMITS.readyMin)) &&
    opt(r.tz, (v) => isStr(v) && v.length <= 64 && ZONE.test(v)) &&
    opt(r.alerts, (v) => v === "on" || v === "off") &&
    opt(r.allDay, (v) => typeof v === "boolean") &&
    opt(r.privateOnDue, (v) => typeof v === "boolean") &&
    opt(r.keepDespiteCancel, (v) => typeof v === "boolean") &&
    opt(r.fromSuggestion, (v) => isStr(v) && v !== "" && v.length <= MEETING_LIMITS.id) &&
    opt(r.src, (v) => isObj(v) && v.table === "meetsrc" && isStr(v.id) && v.id !== "" && v.id.length <= MEETING_LIMITS.id)
  );
}

const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMinutes = (n: number) => {
  const m = ((n % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/** In person, minutes to get there (0: nowhere to go). A call: 0. */
export function travelOf(m: Meeting): number {
  if (m.how !== "in-person") return 0;
  return m.travelMin ?? DEFAULT_TRAVEL_MIN;
}

export const readyOf = (m: Meeting): number => m.readyMin ?? DEFAULT_READY_MIN;

/** "HH:MM" to walk out of the door: start − travel − 5 minutes. None for a call or no travel. */
export function leaveByTime(m: Meeting): string | undefined {
  const travel = travelOf(m);
  if (travel === 0) return undefined;
  return fromMinutes(toMinutes(m.start) - travel - LEAVE_BUFFER_MIN);
}

/** "HH:MM" of "Get ready": its lead before leaving. None without a leave-by, or at 0. */
export function getReadyTime(m: Meeting): string | undefined {
  const leave = leaveByTime(m);
  const ready = readyOf(m);
  if (leave === undefined || ready === 0) return undefined;
  return fromMinutes(toMinutes(leave) - ready);
}

/** Shown and reminded: not binned, purged or cancelled. */
export const isOn = (m: Meeting): boolean => m.status === "on";

const byWhen = (a: Meeting, b: Meeting) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.title.localeCompare(b.title);

/** Home: today's meetings and the next UPCOMING_DAYS days', by day, each in time order (days with none left out). */
export function upcomingMeetings(meetings: Meeting[], today: ISODate, days = UPCOMING_DAYS): { date: ISODate; meetings: Meeting[] }[] {
  const last = addDays(today, days);
  const out: { date: ISODate; meetings: Meeting[] }[] = [];
  for (const m of meetings.filter((x) => isOn(x) && x.date >= today && x.date <= last).sort(byWhen)) {
    const day = out.at(-1);
    if (day?.date === m.date) day.meetings.push(m);
    else out.push({ date: m.date, meetings: [m] });
  }
  return out;
}

/**
 * Over: its end has come (its start, without an end), or its day has gone. `now` is her wall-clock
 * "HH:MM" on `date` (the calendar day, not the 3am day). Past ones fade; never "missed".
 */
export function isPast(m: Meeting, date: ISODate, now: string): boolean {
  if (m.date !== date) return m.date < date;
  const end = m.end && toMinutes(m.end) > toMinutes(m.start) ? m.end : m.start;
  return now >= end && (m.end !== undefined || now > m.start);
}

/** Where: the place, or the link for a call. */
export function meetingWhere(m: Meeting): { place?: string; link?: string } {
  if (m.how === "call") return m.link ? { link: m.link } : {};
  return m.place ? { place: m.place } : {};
}

/** PROVISIONAL WORDING (for Esme and Design): a call's small line in This week. */
export const CALL_LINE = "Call or video";

/** This week's rows for her meetings in the week starting `monday` (domain/week.ts): timed, never ticked. */
export function meetingRows(meetings: Meeting[], monday: ISODate, _today: ISODate): WeekRow[] {
  const sunday = addDays(monday, 6);
  return meetings
    .filter((m) => isOn(m) && m.date >= monday && m.date <= sunday)
    .sort(byWhen)
    .map((m) => {
      const detail = m.how === "call" ? CALL_LINE : m.place;
      return {
        key: `meeting:${m.id}`, kind: "meeting" as const, date: m.date, title: m.title, time: m.start, areaId: m.areaId, openId: m.id,
        done: false, tickable: false, ...(detail ? { detail } : {}),
      };
    });
}
