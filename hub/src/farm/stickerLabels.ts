// The Stickers page (2026-12-03, replacing Esme's Rio: "simple awards and achievements in the
// form of stickers just scrollable on a page … vaguely like fruit stickers and be labelled, but
// obvious what they are for"). Pure: which group a sticker sits in, what its label says, and its
// colour. The stickers and how they are earned are unchanged (catalogue.ts, earning.ts).
//
// Colours are not new: each group takes the sidebar / phone-grid tile colour of the part of the
// app its stickers come from (VISUAL-LANGUAGE.md). Which tile each group borrows is the builder's
// call, not yet seen by Esme.

import { NAV } from "../ui/areas";
import type { Source, Sticker } from "./catalogue";

const tileOf = (id: string): string => NAV.find((n) => n.id === id)?.tile ?? "#ff00ff";
const AREA_LABEL: Record<string, string> = {
  mind: "Mind", writing: "Writing", art: "Art", content: "Content", body: "Body", tech: "Tech", production: "Production", admin: "Admin",
};

export interface StickerGroup {
  key: string;
  title: string;
  /** One line under the heading saying what these stickers are for. */
  blurb: string;
}

/** The page's groups, top to bottom. */
export const STICKER_GROUPS: readonly StickerGroup[] = [
  { key: "todos", title: "To-dos", blurb: "Ticking things off, area by area." },
  { key: "today", title: "Today's list", blurb: "Days the whole of Today's list got done." },
  { key: "habits", title: "Habits", blurb: "Keeping your repeating things going." },
  { key: "goals", title: "Goals and projects", blurb: "Monthly goals reached, whole goals and projects finished." },
  { key: "journal", title: "Journal", blurb: "Morning pages, check-ins and mental health exercises." },
  { key: "workbooks", title: "Workbooks", blurb: "Chapters and whole workbooks finished." },
  { key: "reading", title: "Reading", blurb: "Books from the reading list finished." },
  { key: "reviews", title: "Reviews", blurb: "Weekly and monthly reviews." },
  { key: "showing-up", title: "Showing up", blurb: "Coming back, being kind to yourself, and every month you did anything at all." },
  { key: "cleared", title: "Areas cleared", blurb: "Every to-do due in an area in a month, done by the month's end. Earned again each time." },
];

const HABIT: ReadonlySet<Source> = new Set<Source>(["habit-weeks", "habit-sessions", "habit-months", "habit-full-month", "habit-run", "habit-after-week-off"]);
const JOURNAL: ReadonlySet<Source> = new Set<Source>(["morning-pages", "short-pages", "checkins", "checkin-after-gap", "exercise-days"]);

export function groupOf(s: Sticker): string {
  const src = s.rule.source;
  if (src.startsWith("todos:")) return "todos";
  if (src.startsWith("cleared:")) return "cleared";
  if (src.startsWith("month:")) return "showing-up";
  if (src === "today-finished") return "today";
  if (HABIT.has(src)) return "habits";
  if (src === "monthly-goals" || src === "whole-goals" || src === "projects") return "goals";
  if (JOURNAL.has(src)) return "journal";
  if (src === "chapters" || src === "workbook:dbt" || src === "workbook:bpd") return "workbooks";
  if (src === "reading-books") return "reading";
  if (src === "weekly-reviews" || src === "monthly-reviews") return "reviews";
  return "showing-up";
}

/** What a sticker says: a small word round its top, the big middle, and a line under it. */
export interface StickerLabel {
  top: string;
  big: string;
  unit: string;
  colour: string;
}

const n = (at: number, one: string, many = `${one}s`) => (at === 1 ? one : many);
const ORDINAL: Record<number, string> = { 1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th" };

export function labelOf(s: Sticker): StickerLabel {
  const { source, at } = s.rule;
  const num = String(at);
  if (source.startsWith("todos:")) {
    const area = source.slice(6);
    return { top: AREA_LABEL[area] ?? area, big: num, unit: n(at, "to-do"), colour: tileOf(area) };
  }
  if (source.startsWith("cleared:")) {
    const area = source.slice(8);
    return { top: AREA_LABEL[area] ?? area, big: "Clear", unit: "month all done", colour: tileOf(area) };
  }
  if (source.startsWith("month:")) return { top: "Showed up", big: source.slice(6), unit: "did something", colour: tileOf("stickers") };
  const habits = tileOf("repeating");
  const goals = tileOf("goals");
  const journal = tileOf("journal");
  const mind = tileOf("mind");
  switch (source) {
    case "today-finished": return { top: "Today", big: num, unit: n(at, "list done", "lists done"), colour: tileOf("home") };
    case "habit-weeks": return { top: "Habits", big: num, unit: n(at, "week"), colour: habits };
    case "habit-sessions": return { top: "Habits", big: num, unit: n(at, "session"), colour: habits };
    case "habit-months": return { top: "Habits", big: num, unit: n(at, "good month"), colour: habits };
    case "habit-full-month": return { top: "Habits", big: "100%", unit: "full month", colour: habits };
    case "habit-run": return { top: "Habits", big: num, unit: "months running", colour: habits };
    case "habit-after-week-off": return { top: "Habits", big: "Again", unit: "back after a break", colour: habits };
    case "monthly-goals": return { top: "Goals", big: num, unit: n(at, "monthly goal"), colour: goals };
    case "whole-goals": return { top: "Goals", big: num, unit: n(at, "goal done", "goals done"), colour: goals };
    case "projects": return { top: "Projects", big: num, unit: n(at, "project done", "projects done"), colour: goals };
    case "morning-pages": return { top: "Journal", big: num, unit: n(at, "morning page"), colour: journal };
    case "short-pages": return { top: "Journal", big: "Short", unit: "page still counts", colour: journal };
    case "checkins": return { top: "Journal", big: num, unit: n(at, "check-in"), colour: journal };
    case "checkin-after-gap": return { top: "Journal", big: "Back", unit: "check-in after a gap", colour: journal };
    case "exercise-days": return { top: "Journal", big: num, unit: n(at, "exercise day"), colour: journal };
    case "chapters": return { top: "Workbook", big: num, unit: n(at, "chapter"), colour: mind };
    case "workbook:dbt": return { top: "Workbook", big: "DBT", unit: "all done", colour: mind };
    case "workbook:bpd": return { top: "Workbook", big: "BPD", unit: "all done", colour: mind };
    case "reading-books": return { top: "Reading", big: num, unit: n(at, "book"), colour: tileOf("vision") };
    case "weekly-reviews": return { top: "Reviews", big: num, unit: n(at, "weekly review"), colour: tileOf("home") };
    case "monthly-reviews": return { top: "Reviews", big: num, unit: n(at, "monthly review"), colour: tileOf("home") };
    case "started": return { top: "Hello", big: "Day 1", unit: "first open", colour: tileOf("stickers") };
    case "returns": return { top: "Welcome back", big: ORDINAL[at] ?? num, unit: "time back", colour: tileOf("stickers") };
    case "late-ticks": return { top: "Late is fine", big: "Done", unit: "after its due date", colour: tileOf("stickers") };
    default: return { top: "Sticker", big: num, unit: s.name, colour: tileOf("stickers") };
  }
}

/** A small steady tilt for an earned sticker (stuck on by hand), the same every visit: -6..6 degrees. */
export function tiltOf(key: string): number {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return (Math.abs(h) % 13) - 6;
}

/** The little produce-sticker code at the bottom (its place in the collection). */
export const codeOf = (s: Sticker): string => `#${String(s.index + 1).padStart(3, "0")}`;
