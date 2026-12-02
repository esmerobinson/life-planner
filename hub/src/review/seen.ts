// Monthly review: which month letters this device has opened, and which Home notices she put away
// ("Not now"). Kept in syncMeta (this device only: never synced, never in a backup), like the
// reminder settings: each device shows its own notice and its own reminders. Months are "YYYY-MM".

import { db } from "../data/db";

export const MONTH_LETTER_KEY = "month-letter";
/** Sent on window when this changed (Home's notice and the reminders listen). */
export const MONTH_LETTER_EVENT = "esmeworld:month-letter";

/** Kept short: a year or two of months is plenty. */
const KEEP = 36;

export interface MonthLetterMarks {
  opened: string[];
  hidden: string[];
}

const months = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((m): m is string => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m)).slice(-KEEP) : [];

export function normalizeMarks(raw: unknown): MonthLetterMarks {
  const r = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return { opened: months(r.opened), hidden: months(r.hidden) };
}

export async function loadMonthLetterMarks(): Promise<MonthLetterMarks> {
  return normalizeMarks((await db.syncMeta.get(MONTH_LETTER_KEY))?.value);
}

async function mark(kind: keyof MonthLetterMarks, month: string): Promise<void> {
  await db.transaction("rw", db.syncMeta, async () => {
    const m = normalizeMarks((await db.syncMeta.get(MONTH_LETTER_KEY))?.value);
    if (m[kind].includes(month)) return;
    m[kind] = [...m[kind], month].sort().slice(-KEEP);
    await db.syncMeta.put({ key: MONTH_LETTER_KEY, value: m });
  });
  if (typeof window !== "undefined") window.dispatchEvent(new Event(MONTH_LETTER_EVENT));
}

/** She opened that month's letter on this device. */
export const markLetterOpened = (month: string) => mark("opened", month);
/** She put Home's notice for that month away ("Not now"). */
export const markNoticeHidden = (month: string) => mark("hidden", month);

/** Home shows the notice on the first NOTICE_DAYS days of a month. */
export const NOTICE_DAYS = 7;
