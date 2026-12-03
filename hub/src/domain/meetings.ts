// Meetings (Meetings Phase 1, 25 Nov 2026; design: esmeworld-notes meetings-design.md). Her
// appointments, calls and plans, typed by her, in their own synced table (types.ts Meeting).
// Shown on Home's Today tab ("Appointments/meetings": today and the next 3 days), as timed rows in
// This week, in search and the Bin; the sync Worker's Due cron sends "Get ready" and "Leave now"
// for one in person and one alert for a call (sync/src/due/meetings.ts holds the same numbers).
// Meetings Phase 2 (1 Dec 2026): a meeting imported from a calendar is its calendar copy (MeetSrc)
// with her own changes on top: meetingView. Every screen reads views, never the stored row.

import { addDays, isValidISODate } from "./dates";
import { AREA_IDS, type ISODate, type Meeting, type MeetSrc } from "./types";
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
  // From a calendar (Phase 2): what she hasn't changed comes from there, so these may be missing.
  const imported = r.src !== undefined;
  const need = (v: unknown, ok: (v: unknown) => boolean) => (imported ? opt(v, ok) : ok(v));
  return (
    need(r.title, text(MEETING_LIMITS.title)) &&
    need(r.date, isDate) &&
    need(r.start, isMeetingTime) &&
    opt(r.end, isMeetingTime) &&
    need(r.how, (v) => HOWS.includes(v as string)) &&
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
    opt(r.stillOn, (v) => typeof v === "boolean") &&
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

/**
 * Shown on Home and in This week: on, or cancelled by its calendar (struck through, with Keep it,
 * until its day is over: her decision, 25 Nov 2026). One she cancelled herself isn't shown.
 */
export const isShown = (m: MeetingView): boolean =>
  m.status === "on" || (m.status === "cancelled" && (m.upstream === "cancelled" || m.upstream === "replaced"));
// A "replaced" one (a series split "this and future", seen over two reads) shows struck through,
// "Moved to a new series", with Keep it (re-review R-I1), until its day is over.

const byWhen = (a: Meeting, b: Meeting) =>
  a.date.localeCompare(b.date) || Number(!a.allDay) - Number(!b.allDay) || a.start.localeCompare(b.start) || a.title.localeCompare(b.title);

/** Home: today's meetings and the next UPCOMING_DAYS days', by day, each in time order (days with none left out). */
export function upcomingMeetings(meetings: MeetingView[], today: ISODate, days = UPCOMING_DAYS): { date: ISODate; meetings: MeetingView[] }[] {
  const last = addDays(today, days);
  const out: { date: ISODate; meetings: MeetingView[] }[] = [];
  for (const m of meetings.filter((x) => isShown(x) && x.date >= today && x.date <= last).sort(byWhen)) {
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
  if (m.allDay) return false;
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
export function meetingRows(meetings: MeetingView[], monday: ISODate, _today: ISODate): WeekRow[] {
  const sunday = addDays(monday, 6);
  return meetings
    .filter((m) => isShown(m) && m.date >= monday && m.date <= sunday)
    .sort(byWhen)
    .map((m) => {
      const detail = m.status === "cancelled" && m.upstream === "cancelled" ? CANCELLED_LINE
        : m.status === "cancelled" && m.upstream === "replaced" ? MOVED_LINE : m.how === "call" ? CALL_LINE : m.place;
      return {
        key: `meeting:${m.id}`, kind: "meeting" as const, date: m.date, title: m.title, ...(m.allDay ? {} : { time: m.start }), areaId: m.areaId, openId: m.id,
        done: false, tickable: false, ...(detail ? { detail } : {}), ...(m.status === "cancelled" ? { cancelled: true } : {}),
      };
    });
}

/** PROVISIONAL WORDING: a meeting its calendar cancelled, in This week (struck through too). */
export const CANCELLED_LINE = "Cancelled in the calendar";
/** PROVISIONAL WORDING: an occurrence of a series split "this and future", in This week. */
export const MOVED_LINE = "Moved to a new series in the calendar";

// ---- Meetings Phase 2: meetings imported from a calendar ----------------------------------------

/**
 * A meeting as every screen sees it. For an imported one: `from` (its calendar's name), `upstream`
 * when the calendar cancelled it ("cancelled") or it went from the calendar ("gone"), and `cal` (the
 * calendar's own values, for "Calendar says … · Use that" in the panel).
 */
export type MeetingView = Meeting & {
  from?: { kind: MeetSrc["kind"]; calendar: string };
  upstream?: "cancelled" | "gone" | "replaced";
  cal?: Partial<Pick<Meeting, "title" | "date" | "start" | "end" | "how" | "place" | "link" | "people">>;
};

/** Her device's IANA time zone (what an imported meeting's times are shown in). */
export function deviceZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

const zoneFormats = new Map<string, Intl.DateTimeFormat>();

/** The wall-clock day and "HH:MM" of a moment in `zone`. */
export function wallClockIn(ms: number, zone: string): { date: ISODate; time: string } {
  let f = zoneFormats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    zoneFormats.set(zone, f);
  }
  const p: Record<string, string> = {};
  for (const part of f.formatToParts(new Date(ms))) p[part.type] = part.value;
  return { date: `${p.year}-${p.month}-${p.day}` as ISODate, time: `${p.hour}:${p.minute}` };
}

/** The calendar's own values of an imported meeting, on her clock (null when it can't be read). */
export function calendarValues(src: MeetSrc, zone: string): NonNullable<MeetingView["cal"]> & { allDay: boolean } | null {
  if (src.status === "purged" || typeof src.title !== "string" || typeof src.startsAt !== "string") return null;
  const allDay = src.allDay === true;
  let date: ISODate;
  let start: string;
  let end: string | undefined;
  if (allDay) {
    if (!isValidISODate(src.startsAt)) return null;
    date = src.startsAt as ISODate;
    start = "00:00";
  } else {
    const ms = Date.parse(src.startsAt);
    if (!Number.isFinite(ms)) return null;
    ({ date, time: start } = wallClockIn(ms, zone));
    const endMs = src.endsAt ? Date.parse(src.endsAt) : NaN;
    if (Number.isFinite(endMs) && endMs > ms) {
      const e = wallClockIn(endMs, zone);
      if (e.date === date) end = e.time;
    }
  }
  const place = src.place?.trim() ? src.place : undefined;
  return {
    // In person only where the Mac judged the location a real place (review C2); else a call.
    allDay, title: src.title, date, start, ...(end ? { end } : {}), how: src.inPerson === true ? "in-person" : "call",
    ...(place ? { place } : {}), ...(src.link ? { link: src.link } : {}), ...(src.people?.length ? { people: src.people } : {}),
  };
}

/** The fields of an imported meeting she can change (each one she set wins over the calendar's). */
export const OVERRIDABLE = ["title", "date", "start", "end", "how", "place", "link", "people"] as const;

/**
 * A meeting as every screen sees it (sync/src/due/meetings.ts dueMeetingOf holds the same rule;
 * both are tested against sync/shared/meetingViewCases.ts). A typed one is itself. An imported one
 * is its calendar copy on her clock (`zone`) with every field she set on top; her day and time
 * count together. Cancelled in the calendar, or declined there: status "cancelled" (upstream
 * "cancelled"), unless she said Keep it. Gone from the calendar: still on (upstream "gone") until
 * she says Still on or Remove. Null when its calendar copy isn't here or was emptied.
 */
export function meetingView(row: Meeting, src: MeetSrc | undefined, zone: string = deviceZone()): MeetingView | null {
  if (!row.src) return row;
  if (!src) return null;
  const cal = calendarValues(src, zone);
  if (!cal) return null;
  const { allDay, ...calFields } = cal;
  const mine = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as Partial<Meeting>;
  const ownWhen = typeof row.date === "string" && typeof row.start === "string";
  const view: MeetingView = {
    ...(calFields as Meeting),
    ...mine,
    date: ownWhen ? row.date : cal.date,
    start: ownWhen ? row.start : cal.start,
    ...(allDay && !ownWhen ? { allDay: true } : {}),
    from: { kind: src.kind, calendar: src.calendar },
    cal: calFields,
  } as MeetingView;
  if (!ownWhen && row.end === undefined && !cal.end) delete view.end;
  // Private on Due: hers if she chose, else her calendar's default.
  if (row.privateOnDue === undefined && src.privateOnDue === true) view.privateOnDue = true;
  if (src.status === "replaced") {
    // A series split "this and future" (review I3): no alerts, unless she said Keep it or Still on
    // (re-review R-I1: a split taken wrongly never hides her meeting).
    if (row.keepDespiteCancel === true || row.stillOn === true) return view;
    view.upstream = "replaced";
    if (view.status === "on") view.status = "cancelled";
    return view;
  }
  const cancelled = src.status === "cancelled" || src.myResponse === "declined";
  if (cancelled && row.keepDespiteCancel !== true) {
    view.upstream = "cancelled";
    if (view.status === "on") view.status = "cancelled";
  } else if (src.status === "gone" && row.stillOn !== true && row.keepDespiteCancel !== true) {
    view.upstream = "gone";
  }
  return view;
}

/**
 * What an edit of an imported meeting stores: only what differs from the calendar's values (her
 * day and time together). A field set back to the calendar's value is no longer hers, so the
 * calendar's later changes flow in again.
 */
export function overridesOf(edit: Partial<Meeting>, cal: NonNullable<MeetingView["cal"]>): Partial<Meeting> {
  const out: Record<string, unknown> = {};
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  for (const k of OVERRIDABLE) {
    if (k === "date" || k === "start") continue;
    out[k] = same(edit[k], cal[k]) ? undefined : edit[k];
  }
  const whenSame = same(edit.date, cal.date) && same(edit.start, cal.start);
  out.date = whenSame ? undefined : edit.date;
  out.start = whenSame ? undefined : edit.start;
  return out as Partial<Meeting>;
}
