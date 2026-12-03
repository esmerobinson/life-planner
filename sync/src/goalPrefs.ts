// Goals v2's synced settings rows in the `prefs` table: "goals-v2:start", "goals-v2:setup" and
// "goals-v2:presets" (hub/src/domain/goalPrefs.ts says what each is). The Worker never reads them;
// it refuses a malformed one so no device can store a row another device would refuse. Both
// validators are tested against sync/shared/goalPrefsRows.ts.

const IDS = new Set(["goals-v2:start", "goals-v2:setup", "goals-v2:presets", "goals-v2:earned"]);
const MAX_EARNED_HITS = 12_000;
const MAX_EARNED_WHOLE = 2_000;
const HIT = /^[^|]{1,128}\|\d{4}-(0[1-9]|1[0-2])$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_PRESETS = 50;
const MAX_PRESET_TITLE = 200;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const optStamp = (v: unknown) => v === undefined || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0);
const titles = (v: unknown) =>
  v === undefined ||
  (Array.isArray(v) && v.length <= MAX_PRESETS && v.every((t) => typeof t === "string" && t.trim() !== "" && t.length <= MAX_PRESET_TITLE));

/** A real "YYYY-MM-DD" date (no time zone involved). */
function isDate(s: unknown): boolean {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** A prefs row id the goals v2 rule covers (any "goals-v2:" id: one this Worker doesn't know is refused). */
export const isGoalsPrefsId = (id: string): boolean => id.startsWith("goals-v2:");

/** One goals v2 settings row is well formed. */
export function validGoalsPrefsRow(r: unknown, id: string): boolean {
  if (!isObj(r) || r.id !== id || !IDS.has(id) || !optStamp(r.updatedAt)) return false;
  if (id === "goals-v2:start") return typeof r.month === "string" && MONTH.test(r.month);
  const optDate = (v: unknown) => v === undefined || isDate(v);
  if (id === "goals-v2:setup") return (r.doneOn !== undefined || r.offeredOn !== undefined) && optDate(r.doneOn) && optDate(r.offeredOn);
  if (id === "goals-v2:earned") {
    return (
      Array.isArray(r.hits) && r.hits.length <= MAX_EARNED_HITS && r.hits.every((h) => typeof h === "string" && HIT.test(h)) &&
      Array.isArray(r.whole) && r.whole.length <= MAX_EARNED_WHOLE && r.whole.every((w) => typeof w === "string" && w !== "" && w.length <= 128)
    );
  }
  return titles(r.bin) && titles(r.fold) && (r.foldInto === undefined || (typeof r.foldInto === "string" && r.foldInto !== "" && r.foldInto.length <= 128));
}
