// Goals v2's synced settings rows in the `prefs` table (no Worker reads them; it checks them,
// sync/src/goalPrefs.ts, and both are tested against sync/shared/goalPrefsRows.ts):
// - "goals-v2:start"   { month }  the first month counted the new way (the earliest wins);
// - "goals-v2:setup"   { doneOn } the setup sheet was finished (it shows once, on every device);
// - "goals-v2:presets" { bin?, fold?, foldInto? } the setup sheet's suggestions for older goals, by
//   title, from the private seed file (Backup → Merge). Never typed in the app.
// An older app version refuses these ids (its prefs validator knows only its own rows), so it
// keeps them in quarantine until it updates.

import { isValidISODate } from "./dates";
import type { ISODate } from "./types";

export const GOALS_START_ID = "goals-v2:start";
export const GOALS_SETUP_ID = "goals-v2:setup";
export const GOALS_PRESETS_ID = "goals-v2:presets";
export const GOALS_EARNED_ID = "goals-v2:earned";
const IDS = [GOALS_START_ID, GOALS_SETUP_ID, GOALS_PRESETS_ID, GOALS_EARNED_ID];
/** The most month hits and whole goals the earned record keeps (it stays well under the 1 MB row cap). */
export const MAX_EARNED_HITS = 12_000;
export const MAX_EARNED_WHOLE = 2_000;
const HIT = /^[^|]{1,128}\|\d{4}-(0[1-9]|1[0-2])$/;
/** The most titles in a preset list, and the longest. */
export const MAX_PRESETS = 50;
export const MAX_PRESET_TITLE = 200;

export interface GoalsStartRow { id: typeof GOALS_START_ID; month: string; updatedAt?: number }
/** Setup: offered by itself once (synced, so it never nags on another launch), and finished. */
export interface GoalsSetupRow { id: typeof GOALS_SETUP_ID; doneOn?: ISODate; offeredOn?: ISODate; updatedAt?: number }
/**
 * What the farm and Rio have counted for goals (review I1): every "goalId|YYYY-MM" month hit and
 * every whole goal ever counted. Counts are this record joined with what is worked out now, so
 * emptying the Bin, relinking or a later start month never takes a count away.
 */
export interface GoalsEarnedRow { id: typeof GOALS_EARNED_ID; hits: string[]; whole: string[]; updatedAt?: number }
export interface GoalsPresetsRow {
  id: typeof GOALS_PRESETS_ID;
  /** Older goals the setup sheet suggests putting in the Bin. */
  bin?: string[];
  /** Older goals folded into another (made inactive; its Journal links now count there). */
  fold?: string[];
  /** The goal they fold into (its id). */
  foldInto?: string;
  updatedAt?: number;
}
export type GoalsPrefsRow = GoalsStartRow | GoalsSetupRow | GoalsPresetsRow | GoalsEarnedRow;

/** The earned row's JSON stays under this many characters (well under the 1 MB sync row cap; review N4). */
export const MAX_EARNED_CHARS = 800_000;

/**
 * Two earned records joined (review N1): every entry of either, never fewer. Keys a validator would
 * refuse are left out (review N5), so one odd id can never stop the record from saving. Over the caps,
 * the oldest months go first.
 */
export function unionEarned(
  a: { hits?: Iterable<string>; whole?: Iterable<string> } | undefined,
  b: { hits?: Iterable<string>; whole?: Iterable<string> } | undefined,
): { hits: string[]; whole: string[] } {
  const okWhole = (w: string) => w !== "" && w.length <= 128;
  const hits = new Set([...(a?.hits ?? []), ...(b?.hits ?? [])].filter((h) => HIT.test(h)));
  const whole = [...new Set([...(a?.whole ?? []), ...(b?.whole ?? [])].filter(okWhole))].sort().slice(-MAX_EARNED_WHOLE);
  let list = [...hits].sort((x, y) => x.slice(-7).localeCompare(y.slice(-7)) || x.localeCompare(y)).slice(-MAX_EARNED_HITS);
  while (list.length && JSON.stringify({ hits: list, whole }).length > MAX_EARNED_CHARS) list = list.slice(Math.ceil(list.length / 100));
  return { hits: list, whole };
}

/** Whether `a` already holds every entry of `b`. */
export function earnedCovers(a: { hits: readonly string[]; whole: readonly string[] }, b: { hits: readonly string[]; whole: readonly string[] }): boolean {
  const h = new Set(a.hits);
  const w = new Set(a.whole);
  return b.hits.every((x) => h.has(x)) && b.whole.every((x) => w.has(x));
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const optStamp = (v: unknown) => v === undefined || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0);
const titles = (v: unknown) =>
  v === undefined ||
  (Array.isArray(v) && v.length <= MAX_PRESETS && v.every((t) => typeof t === "string" && t.trim() !== "" && t.length <= MAX_PRESET_TITLE));

/** Any `goals-v2:` id (a later version's own row too: refused here, so it waits in quarantine). */
export const isGoalsPrefsId = (id: unknown): boolean => typeof id === "string" && id.startsWith("goals-v2:");

/** One goals v2 settings row is valid. */
export function validGoalsPrefsRow(r: unknown): r is GoalsPrefsRow {
  if (!isObj(r) || !IDS.includes(r.id as string) || !optStamp(r.updatedAt)) return false;
  if (r.id === GOALS_START_ID) return typeof r.month === "string" && MONTH.test(r.month);
  const date = (v: unknown) => v === undefined || (typeof v === "string" && isValidISODate(v));
  if (r.id === GOALS_SETUP_ID) return (r.doneOn !== undefined || r.offeredOn !== undefined) && date(r.doneOn) && date(r.offeredOn);
  if (r.id === GOALS_EARNED_ID) {
    return (
      Array.isArray(r.hits) && r.hits.length <= MAX_EARNED_HITS && r.hits.every((h) => typeof h === "string" && HIT.test(h)) &&
      Array.isArray(r.whole) && r.whole.length <= MAX_EARNED_WHOLE && r.whole.every((w) => typeof w === "string" && w !== "" && w.length <= 128)
    );
  }
  return titles(r.bin) && titles(r.fold) && (r.foldInto === undefined || (typeof r.foldInto === "string" && r.foldInto !== "" && r.foldInto.length <= 128));
}
