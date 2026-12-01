// Freeform work (Mental health exercise tab): her own mental-health work written outside the
// card file (handwritten therapy / DBT skills notes, free-flow writing), added for today or one
// of the 7 days before it. Pure: ids, limits, the days offered and how its text is read back.
//
// Stored as an ordinary exercise response (journalRepo.ts) to a card that is not in any card
// file: its id is `freeform:<time><random>`, its title is the response's `theme`, its words the
// response's `text`. The day's done mark is the same mark a card gets (on this device's progress
// row, as a further card done that day), so it counts as an exercise done that day everywhere
// the app counts one, and an earlier build reads it as a card it no longer has. The workbook
// maths (planExercise, workbooks, the farm's chapters) only ever count cards in the card file;
// they leave these ids out by name too (`isFreeformId`).

import { addDays } from "../domain/dates";
import type { ISODate } from "../domain/types";

/** Every freeform entry's id starts with this (never a card file's id). */
export const FREEFORM_PREFIX = "freeform:";

/** A title is one line, at most this long. */
export const MAX_FREEFORM_TITLE = 120;
/** Her words: room for several full handwritten pages. */
export const MAX_FREEFORM_TEXT = 20_000;
/** How far back a day can be chosen: today and the 7 days before it. */
export const FREEFORM_DAYS_BACK = 7;

export const isFreeformId = (id: string): boolean => id.startsWith(FREEFORM_PREFIX);

/**
 * A new entry's id: the time it was made (base 36, so ids sort in the order they were made,
 * which is the order Together lists them in) and a random part.
 */
export function newFreeformId(now = Date.now()): string {
  const rand = [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${FREEFORM_PREFIX}${now.toString(36)}${rand}`; // about 25 characters (a card id may have 100)
}

/** The title as stored: one line, trimmed (never cut: a title over the limit isn't saved at all). */
export const cleanTitle = (title: string): string => title.replace(/\s*[\r\n]+\s*/g, " ").trim();

/** Ready to save: a title and some words, each within its limit (nothing she typed is ever cut off). */
export function freeformReady(title: string, text: string): boolean {
  const t = cleanTitle(title);
  return t !== "" && t.length <= MAX_FREEFORM_TITLE && text.trim() !== "" && text.length <= MAX_FREEFORM_TEXT;
}

/** The days she can choose: today first, then each day before it, back FREEFORM_DAYS_BACK days. */
export const freeformDays = (today: ISODate): ISODate[] => Array.from({ length: FREEFORM_DAYS_BACK + 1 }, (_, i) => addDays(today, -i));

/** A day as the picker names it: "Today", "Yesterday", else "Fri 28 Nov". */
export function dayLabel(date: ISODate, today: ISODate): string {
  if (date === today) return "Today";
  if (date === addDays(today, -1)) return "Yesterday";
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

/** One run of a line: plain, or bold (`**…**`). */
export interface Run {
  text: string;
  bold: boolean;
}

/** A line of her text read back: a bullet ("• " at its start) or a plain line, in runs. */
export interface Line {
  bullet: boolean;
  runs: Run[];
}

/** `**bold**` spans as runs (an unclosed `**` stays as typed). */
export function boldRuns(line: string): Run[] {
  const out: Run[] = [];
  const re = /\*\*(.+?)\*\*/g;
  let at = 0;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (m.index > at) out.push({ text: line.slice(at, m.index), bold: false });
    out.push({ text: m[1]!, bold: true });
    at = m.index + m[0].length;
  }
  if (at < line.length || out.length === 0) out.push({ text: line.slice(at), bold: false });
  return out;
}

/** Her text as lines (every line break kept; an empty line stays an empty line). */
export function freeformLines(text: string): Line[] {
  return text.split(/\r\n|\r|\n/).map((l) => {
    const bullet = l.startsWith("• ");
    return { bullet, runs: boldRuns(bullet ? l.slice(2) : l) };
  });
}
