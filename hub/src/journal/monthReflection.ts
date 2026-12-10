// Monthly review (Esme, 3 Nov 2026: "2B month letter, PLUS a reflections box that saves into the
// journal (encrypted)"): what is inside a month's sealed reflection rows ("month-reflection") once
// opened (only ever in memory). Pure: the reads and writes are data/routineRepo.ts.
//
// Its own kind, so an app version from before it never sees these rows (sync holds them in
// quarantine) and nothing that reads the journal for Together ever meets them: Together reads only
// the kinds it names (together/journalNotes.ts), and this is not one of them.
//
// Versions work exactly like the weekly review's (journal/routine.ts): one row per version,
// `month-reflection:<YYYY-MM-01>:<deviceId>_<vid>`, filed under the FIRST day of the month it is
// about (the month is chosen, so the day it is written on can't say which month it is).

import { isObj, isStr } from "../data/validate";
import { isValidISODate } from "../domain/dates";
import type { ISODate } from "../domain/types";
import type { FormRules, VersionStamp } from "./routine";

/** The most the reflections box holds (characters), as the weekly review's "More reflections". */
export const MAX_MONTH_REFLECTION = 20000;

export interface MonthReflectionFields {
  text: string;
}

export type MonthReflectionEntry = VersionStamp & MonthReflectionFields;

export const EMPTY_MONTH_REFLECTION: MonthReflectionFields = { text: "" };

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const tokens = (v: unknown) =>
  v === undefined || (Array.isArray(v) && v.length <= 64 && v.every((x) => isStr(x) && x.length <= 256));

/** A sealed version: the version stamp and the words. Nothing else. */
export function isMonthReflectionEntry(v: unknown): v is MonthReflectionEntry {
  return (
    isObj(v) && v.v === 1 && (v.submittedAt === null || num(v.submittedAt)) && num(v.at) && tokens(v.seen) && tokens(v.settled) &&
    (v.doneOn === undefined || (isStr(v.doneOn) && isValidISODate(v.doneOn))) &&
    isStr(v.text) && v.text.length <= MAX_MONTH_REFLECTION
  );
}

/** Only the reflection's own words (nothing else a version holds). */
export const monthReflectionFields = (e: MonthReflectionFields): MonthReflectionFields => ({ text: e.text });

export const MONTH_REFLECTION_RULES: FormRules<MonthReflectionFields> = {
  key: (f) => JSON.stringify([f.text.trim()]),
  filled: (f) => f.text.trim() !== "",
  empty: EMPTY_MONTH_REFLECTION,
};

/** "YYYY-MM" as a month. */
export const isMonth = (m: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

/** The day a month's reflections are filed under: its first. */
export const reflectionDate = (month: string): ISODate => `${month}-01`;
