// Esme's Due reminder settings, as the Worker reads them.
//
// They live in the synced `prefs` table, row id "due", stored as plain JSON (NOT encrypted:
// the Worker has to read them, and the motivation lines are sent to Due's server anyway). The
// app writes the row from its Reminders page (hub/src/reminders/duePrefs.ts holds the same
// rules). Only the "due" row is checked here; other ids in `prefs` are for later versions.
//
//   { id: "due", updatedAt, on, timeZone, plan, review, countNudge, nudge, leadMinutes, lines,
//     place?, lat?, lon?, alarms?, alarmMinutes? }
//
// `countNudge` (20 Nov 2026): the one daily "N to-dos left today" reminder. `lat`/`lon`: where
// she is, for "Before sunset" reminders (sun.ts); `place` is which choice she made on the
// Reminders page ("nyc", "rio", "london", "here"), kept for the page only. Without lat/lon the
// city of her time zone is used (sun.ts placeFor).
// `dueFirst` and `dueSecond` (the 11:00 and 17:00 per-item passes, removed 20 Nov 2026) are
// still accepted when well formed, since an older app version still writes them; they are
// no longer read.
//
// `alarms` / `alarmMinutes` (25 Nov 2026): appointments and meetings (timed to-dos) also get an
// ALARM this many minutes before (default 5), sent to Due with `alarm: true` so the Due
// iPhone app can ring it like a Clock alarm (AlarmKit). OFF by default until Due honours the
// flag (Oliver's agent, 25 Nov: the server drops it today); then flip DEFAULT_DUE_PREFS.alarms
// (Core, 1 Dec: "ship it switched off"). The ordinary Due reminder still comes
// `leadMinutes` before (default 30, Esme 25 Nov 2026: "half hour before ... then an alarm 5 mins
// before"). No page writes these two yet: the defaults apply.
// Writing (POST /v1/sync): a "due" row whose known fields are malformed is refused (400
// bad_change). Unknown fields are allowed, so a later app version can add some.
// Reading (the cron): anything missing or broken falls back to its default, except `on`,
// which must be exactly true for any reminder to be made.

import { isLat, isLon } from "./sun";
import { DEFAULT_TIME_ZONE, HHMM, isTimeZone } from "./time";

export const PREFS_TABLE = "prefs";
export const DUE_PREFS_ID = "due";
export const MAX_LINES = 50;
export const MAX_LINE_LENGTH = 120;
export const MAX_LEAD_MINUTES = 240;
export const MAX_PLACE_LENGTH = 32;
/** The longest an alarm may come before its meeting (minutes). */
export const MAX_ALARM_MINUTES = 60;

export interface DuePrefs {
  on: boolean;
  timeZone: string;
  /** "Plan your day". */
  plan: string;
  /** "Review your day". */
  review: string;
  /** The one daily count of what is left on Today ("N to-dos left today"). */
  countNudge: string;
  /** The motivation nudge, if nothing has been ticked off by then. */
  nudge: string;
  /** Timed to-dos: how many minutes before. */
  leadMinutes: number;
  /** Timed to-dos also ring an alarm (Due `alarm: true`). */
  alarms: boolean;
  /** How many minutes before the meeting the alarm rings. */
  alarmMinutes: number;
  /** Her own motivation lines (one a day, in turn). */
  lines: string[];
  /** Where she is, for sunset (both or neither). */
  lat?: number;
  lon?: number;
}

export const DEFAULT_DUE_PREFS: DuePrefs = {
  on: false,
  timeZone: DEFAULT_TIME_ZONE,
  plan: "09:00",
  review: "21:00",
  countNudge: "14:00",
  nudge: "13:00",
  leadMinutes: 30,
  alarms: false,
  alarmMinutes: 5,
  lines: [],
};

const TIME_KEYS = ["plan", "review", "countNudge", "nudge"] as const;
/** No longer read, still checked (an older app version writes them). */
const LEGACY_TIME_KEYS = ["dueFirst", "dueSecond"] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isLead = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_LEAD_MINUTES;
const isAlarmMinutes = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_ALARM_MINUTES;
const isLine = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.length <= MAX_LINE_LENGTH;

/** A "due" prefs row is well formed (every known field, when present, is valid). */
export function validDuePrefsRow(r: unknown): boolean {
  if (!isObj(r) || r.id !== DUE_PREFS_ID) return false;
  if (r.on !== undefined && typeof r.on !== "boolean") return false;
  if (r.timeZone !== undefined && !isTimeZone(r.timeZone)) return false;
  for (const k of [...TIME_KEYS, ...LEGACY_TIME_KEYS]) if (r[k] !== undefined && !(typeof r[k] === "string" && HHMM.test(r[k]))) return false;
  if (r.lat !== undefined && !isLat(r.lat)) return false;
  if (r.lon !== undefined && !isLon(r.lon)) return false;
  if (r.place !== undefined && !(typeof r.place === "string" && r.place.length <= MAX_PLACE_LENGTH)) return false;
  if (r.leadMinutes !== undefined && !isLead(r.leadMinutes)) return false;
  if (r.alarms !== undefined && typeof r.alarms !== "boolean") return false;
  if (r.alarmMinutes !== undefined && !isAlarmMinutes(r.alarmMinutes)) return false;
  if (r.lines !== undefined && !(Array.isArray(r.lines) && r.lines.length <= MAX_LINES && r.lines.every(isLine))) return false;
  return true;
}

/** The settings from a stored row (anything): whatever is missing or broken is the default; off unless `on` is true. */
export function readDuePrefs(raw: unknown): DuePrefs {
  const d = DEFAULT_DUE_PREFS;
  if (!isObj(raw)) return { ...d, lines: [] };
  const time = (k: (typeof TIME_KEYS)[number]) => (typeof raw[k] === "string" && HHMM.test(raw[k]) ? raw[k] : d[k]);
  return {
    on: raw.on === true,
    timeZone: isTimeZone(raw.timeZone) ? raw.timeZone : d.timeZone,
    plan: time("plan"),
    review: time("review"),
    countNudge: time("countNudge"),
    nudge: time("nudge"),
    leadMinutes: isLead(raw.leadMinutes) ? raw.leadMinutes : d.leadMinutes,
    alarms: typeof raw.alarms === "boolean" ? raw.alarms : d.alarms,
    alarmMinutes: isAlarmMinutes(raw.alarmMinutes) ? raw.alarmMinutes : d.alarmMinutes,
    lines: Array.isArray(raw.lines) ? raw.lines.filter(isLine).slice(0, MAX_LINES).map((l) => l.trim()) : [],
    // Both or neither: half a place is no place.
    ...(isLat(raw.lat) && isLon(raw.lon) ? { lat: raw.lat, lon: raw.lon } : {}),
  };
}
