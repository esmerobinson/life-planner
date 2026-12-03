// Meetings (Meetings Phase 1, 25 Nov 2026): her appointments, calls and plans, in their own synced
// table `meetings` (never to-dos: never done, never overdue, never in the count). Plain JSON, like
// to-dos: the Due cron reads them (due/cron.ts) for "Get ready", "Leave now", a call's alert and
// the Plan / Review titles.
//
//   { id, updatedAt, title, date "YYYY-MM-DD", start "HH:MM", end?, how "in-person" | "call",
//     place?, link? (https), people? (≤ 8 names), notes?, travelMin? (0–300, default 20),
//     readyMin? (0–240, default 45: "Get ready" this long before leaving), tz?, areaId,
//     alerts? "on" | "off", status "on" | "cancelled" | "deleted" | "purged", deletedAt?,
//     createdAt,
//     src?, fromSuggestion?, keepDespiteCancel?, stillOn?, allDay?, privateOnDue? }
//
// Meetings Phase 2 (1 Dec 2026): a meeting imported from a calendar points at its calendar copy
// (`src: { table: "meetsrc", id }`, meetsrc.ts) and holds only HER changes ("overrides"): every
// field she hasn't changed comes from the calendar (due/meetings.ts dueMeetingOf, and the app's
// meetingView). So title, date, start and how may be missing on a row with `src`; when present they
// are checked as usual. `keepDespiteCancel`: she said "Keep it" after the calendar cancelled it.
// `stillOn`: she said "Still on" after it went from the calendar without a cancellation.
//
// Writing (POST /v1/sync): a meeting whose known fields are malformed is refused (400
// bad_change). Unknown fields are allowed, so a later app version can add some. A purged row
// (emptied from the Bin) is a content-free tombstone: only its id, status and dates.
// The app checks the same rules (hub/src/domain/meetings.ts validMeeting, plus its own list of
// areas); both are tested against sync/shared/meetingRows.ts.

export const MEETINGS_TABLE = "meetings";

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

export const MEETING_HOWS = ["in-person", "call"] as const;
export const MEETING_STATUSES = ["on", "cancelled", "deleted", "purged"] as const;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** An IANA zone's shape ("Europe/London"); the zone itself is checked where it is used. */
const ZONE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/;
const AREA = /^[a-z]{1,32}$/;

/** What a purged row (emptied from the Bin) never holds. */
export const TOMBSTONE_EMPTY = ["title", "date", "start", "end", "place", "link", "people", "notes"] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const opt = (v: unknown, ok: (v: unknown) => boolean) => v === undefined || ok(v);
const text = (max: number) => (v: unknown) => isStr(v) && v.trim() !== "" && v.length <= max;
const whole = (max: number) => (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;

export function isMeetingDate(v: unknown): v is string {
  if (!isStr(v)) return false;
  const m = DATE.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

export const isMeetingTime = (v: unknown): v is string => isStr(v) && HHMM.test(v);

/** One https address, no spaces. */
export const isMeetingLink = (v: unknown): v is string =>
  isStr(v) && v.length <= MEETING_LIMITS.link && /^https:\/\/[^\s/?#]+[^\s]*$/.test(v);

const validPeople = (v: unknown) =>
  Array.isArray(v) && v.length <= MEETING_LIMITS.people && v.every(text(MEETING_LIMITS.person));

const validSrc = (v: unknown) =>
  isObj(v) && v.table === "meetsrc" && isStr(v.id) && v.id !== "" && v.id.length <= MEETING_LIMITS.id;

/** A meetings row is well formed (every known field, when present, is valid; the needed ones are there). */
export function validMeetingRow(r: unknown, id: string): boolean {
  if (!isObj(r) || r.id !== id || !isStr(r.id) || r.id === "") return false;
  if (!(MEETING_STATUSES as readonly unknown[]).includes(r.status)) return false;
  if (!isMeetingDate(r.createdAt)) return false;
  if (!opt(r.deletedAt, isMeetingDate)) return false;
  // A tombstone: none of her words or times are kept.
  if (r.status === "purged") return TOMBSTONE_EMPTY.every((k) => r[k] === undefined);
  // From a calendar: what she hasn't changed comes from there, so these may be missing.
  const imported = r.src !== undefined;
  const need = (v: unknown, ok: (v: unknown) => boolean) => (imported ? opt(v, ok) : ok(v));
  return (
    need(r.title, text(MEETING_LIMITS.title)) &&
    need(r.date, isMeetingDate) &&
    need(r.start, isMeetingTime) &&
    opt(r.end, isMeetingTime) &&
    need(r.how, (v) => (MEETING_HOWS as readonly unknown[]).includes(v)) &&
    isStr(r.areaId) && AREA.test(r.areaId) &&
    opt(r.place, (v) => isStr(v) && v.length <= MEETING_LIMITS.place) &&
    opt(r.link, isMeetingLink) &&
    opt(r.people, validPeople) &&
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
    opt(r.src, validSrc) &&
    opt(r.updatedAt, (v) => typeof v === "number" && Number.isSafeInteger(v) && v > 0)
  );
}
