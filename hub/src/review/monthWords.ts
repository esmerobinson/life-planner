// ALL wording for the monthly review is PROVISIONAL (Esme rewords; the Design session places and
// styles it). Kept in one place so it is easy to list and change.
//
// Tone rules (her brief): gentle; only what she did; no red, no "missed", no "only", no comparing
// with another month, no streaks. A part with nothing in it is left out, never written as a lack.
// The sentences are filled in from her numbers, not written by AI (mockup 2B).

import type { AreaId } from "../domain/types";
import { NAV } from "../ui/areas";
import type { MonthLetterFacts } from "./monthLetter";

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

export const monthName = (month: string): string => MONTH_NAMES[Number(month.slice(5, 7)) - 1]!;

/** An area's name, as the sidebar says it. */
export const areaName = (a: AreaId): string => NAV.find((n) => n.id === a)?.label ?? (a === "inbox" ? "Inbox" : a);

export const MONTH_WORDS = {
  tab: "Monthly review",
  /** "November review". */
  title: (month: string) => `${monthName(month)} review`,
  span: (month: string, days: number) => `1 – ${days} ${monthName(month)}`,
  earlier: (month: string) => `← ${monthName(month)}`,
  later: (month: string) => `${monthName(month)} →`,
  opening: (month: string) => `Dear Esme, here's what ${monthName(month)} held.`,
  quiet: (month: string) => `${monthName(month)} was a quiet month in Esmeworld, and that's okay.`,
  closing: "Whatever the month felt like, all of this was you.",
  locked: "Your journal is locked on this device, so the letter leaves out your journal and mental health work for now.",
  loading: "Writing your letter…",
  problem: "Your letter couldn't be put together just now. Try again.",
  tryAgain: "Try again",
  stickersHeading: (month: string) => `Stickers you earned in Rio in ${monthName(month)}`,
  stickersAgain: "Show them again",
  reflectionsHeading: "Your reflections",
  reflectionsLabel: (month: string) => `Anything you want to keep from ${monthName(month)}?`,
  reflectionsHint: "A few words, or a lot. This is just for you.",
  reflectionsPrivate: "Saved in your journal, sealed like the rest of it. It never goes to Together.",
  reflectionsDone: "Saved in your journal",
  pastHeading: "Past reflections",
  pastEmpty: "No past reflections yet.",
  /** Home, at the start of a month (until she opens the letter or puts it away). */
  noticeTitle: (month: string) => `Your ${monthName(month)} letter is here`,
  noticeLine: (month: string) => `A gentle look back at ${monthName(month)}, and your stickers.`,
  noticeOpen: "Read it",
  noticeLater: "Not now",
} as const;

/** A sentence's pieces: plain words, and numbers or names in bold. */
export type Piece = string | { b: string };
export type ParaId = "journal" | "todos" | "did" | "habits" | "routine" | "goals";
export interface Para {
  id: ParaId;
  pieces: Piece[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "A", "A and B", "A, B and C". */
function list(names: string[]): Piece[] {
  const out: Piece[] = [];
  names.forEach((n, i) => {
    if (i > 0) out.push(i === names.length - 1 ? " and " : ", ");
    out.push({ b: n });
  });
  return out;
}

/** The letter's paragraphs, in order. Parts with nothing in them are left out. */
export function letterParagraphs(f: MonthLetterFacts): Para[] {
  const out: Para[] = [];
  const j = f.journal;

  if (j && (j.mentalHealthDays.length > 0 || j.checkins > 0 || j.morning > 0)) {
    const p: Piece[] = [];
    if (j.mentalHealthDays.length > 0) {
      p.push("You did mental health work on ", { b: plural(j.mentalHealthDays.length, "day") });
      const bits: Piece[][] = [];
      if (j.cards > 0) bits.push([{ b: plural(j.cards, "workbook card") }]);
      if (j.weeklyReviews > 0) bits.push([{ b: plural(j.weeklyReviews, "weekly review") }]);
      if (bits.length) {
        p.push(": ");
        bits.forEach((b, i) => p.push(...(i > 0 ? [" and "] : []), ...b));
      }
      p.push(".");
      if (j.chapters > 0) p.push(" You finished ", { b: plural(j.chapters, "workbook chapter") }, ".");
    }
    const other: Piece[][] = [];
    if (j.checkins > 0) other.push(["checked in on ", { b: plural(j.checkins, "day") }]);
    if (j.morning > 0) other.push(["wrote morning pages on ", { b: plural(j.morning, "morning") }]);
    if (other.length) {
      p.push(p.length ? " You " : "You ");
      other.forEach((o, i) => p.push(...(i > 0 ? [" and "] : []), ...o));
      p.push(".");
    }
    out.push({ id: "journal", pieces: p });
  }

  if (f.todos.done > 0) {
    const p: Piece[] = ["You ticked off ", { b: plural(f.todos.done, "to-do") }, "."];
    // Up to three areas: all of them; more: the two with most.
    const few = f.todos.byArea.length <= 3;
    const shown = few ? f.todos.byArea : f.todos.byArea.slice(0, 2);
    if (f.todos.byArea.length > 1) {
      p.push(few ? " They were in " : " Most were in ", ...list(shown.map((t) => `${areaName(t.area)} (${t.n})`)), ".");
    }
    out.push({ id: "todos", pieces: p });
  }

  if (f.did.notes > 0) {
    out.push({
      id: "did",
      pieces: ["You wrote down what you did ", { b: plural(f.did.notes, "time") }, ", across ", { b: plural(f.did.todos, "to-do") }, "."],
    });
  }

  if (f.habits.mostDays.length > 0 || f.habits.someDays.length > 0) {
    const p: Piece[] = [];
    if (f.habits.mostDays.length > 0) p.push("You kept up ", ...list(f.habits.mostDays.map((h) => h.title)), " most days.");
    if (f.habits.someDays.length > 0) {
      p.push(p.length ? " You also came back to " : "You came back to ", ...list(f.habits.someDays.map((h) => h.title)), ".");
    }
    out.push({ id: "habits", pieces: p });
  }

  if (f.routine && f.routine.someDays > 0) {
    const p: Piece[] = ["You did some of your routine on ", { b: plural(f.routine.someDays, "day") }];
    if (f.routine.allDays > 0) p.push(", and all of it on ", { b: plural(f.routine.allDays, "day") });
    p.push(".");
    out.push({ id: "routine", pieces: p });
  }

  if (f.goals.reached.length > 0 || f.goals.going.length > 0) {
    const p: Piece[] = [];
    if (f.goals.reached.length > 0) {
      p.push("You reached ", ...list(f.goals.reached.map((g) => g.title)), ".");
    }
    if (f.goals.going.length > 0) {
      p.push(p.length ? " " : "");
      f.goals.going.forEach((g, i) => {
        p.push(...(i > 0 ? [" "] : []), { b: g.title }, ` got to ${g.n} of ${g.of}.`);
      });
    }
    out.push({ id: "goals", pieces: p.filter((x) => x !== "") });
  }

  return out;
}

/** The letter as plain text (tests, and screen readers get the same words). */
export const plainText = (p: Para): string => p.pieces.map((x) => (typeof x === "string" ? x : x.b)).join("");
