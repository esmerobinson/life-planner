// The Stickers page (2026-12-03, replacing Esme's Rio: "simple awards and achievements in the
// form of stickers just scrollable on a page … vaguely like fruit stickers and be labelled, but
// obvious what they are for"). Pure: which group a sticker sits in, its shape, what its label
// says, and its colour. The stickers and how they are earned are unchanged (catalogue.ts,
// earning.ts).
//
// Look (Esme, 2026-12-03, after the first preview: "this design style better", her reference a
// sheet of die-cut backstage-pass stickers): bold die-cut badges in mixed shapes with a thick
// white edge, packed on a black sheet. The colours below are EXTRACTED from that reference, not
// yet confirmed by her; which shape and colour each group gets is the builder's call.

import type { Source, Sticker } from "./catalogue";

/** Sampled from Esme's reference sheet (2026-12-03). */
export const INK = {
  sheet: "#141414", white: "#ffffff", orange: "#f26a21", yellow: "#f7b928", red: "#d7322c", pink: "#ef8fb1", sky: "#8ec9ec",
  blue: "#2f55a4", purple: "#7e4ea3", green: "#3fae49", silver: "#c8c8c8", cream: "#f3e9d2",
} as const;

const AREA_LABEL: Record<string, string> = {
  mind: "Mind", writing: "Writing", art: "Art", content: "Content", body: "Body", tech: "Tech", production: "Production", admin: "Admin",
};
/** Each area's colour, in the family of its sidebar tile (Mind mint → green, Writing pink → pink, …). */
const AREA_INK: Record<string, string> = {
  mind: INK.green, writing: INK.pink, art: INK.sky, content: INK.purple, body: INK.orange, tech: INK.yellow, production: INK.red, admin: INK.silver,
};
const CYCLE = [INK.pink, INK.orange, INK.sky, INK.yellow, INK.purple, INK.green, INK.red, INK.blue, INK.cream];

export type Shape = "circle" | "ticket" | "star" | "shield" | "tag" | "octagon" | "book" | "triangle" | "burst" | "double";

export interface StickerGroup {
  key: string;
  title: string;
  /** One line under the heading saying what these stickers are for. */
  blurb: string;
  /** Every sticker in the group has this shape, so the shape says what kind of reward it is. */
  shape: Shape;
}

/** The page's groups, top to bottom. */
export const STICKER_GROUPS: readonly StickerGroup[] = [
  { key: "todos", title: "To-dos", blurb: "Ticking things off, area by area.", shape: "circle" },
  { key: "today", title: "Today's list", blurb: "Days the whole of Today's list got done.", shape: "ticket" },
  { key: "habits", title: "Habits", blurb: "Keeping your repeating things going.", shape: "star" },
  { key: "goals", title: "Goals and projects", blurb: "Monthly goals reached, whole goals and projects finished.", shape: "shield" },
  { key: "journal", title: "Journal", blurb: "Morning pages, check-ins and mental health exercises.", shape: "tag" },
  { key: "workbooks", title: "Workbooks", blurb: "Chapters and whole workbooks finished.", shape: "octagon" },
  { key: "reading", title: "Reading", blurb: "Books from the reading list finished.", shape: "book" },
  { key: "reviews", title: "Reviews", blurb: "Weekly and monthly reviews.", shape: "triangle" },
  { key: "showing-up", title: "Showing up", blurb: "Coming back, being kind to yourself, and every month you did anything at all.", shape: "burst" },
  { key: "cleared", title: "Areas cleared", blurb: "Every to-do due in an area in a month, done by the month's end. Earned again each time.", shape: "double" },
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

export const shapeOf = (s: Sticker): Shape => STICKER_GROUPS.find((g) => g.key === groupOf(s))!.shape;

/** What a sticker says: a small word across its top, the big middle, and a line under it. */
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
    return { top: AREA_LABEL[area] ?? area, big: num, unit: n(at, "to-do"), colour: AREA_INK[area] ?? INK.silver };
  }
  if (source.startsWith("cleared:")) {
    const area = source.slice(8);
    return { top: AREA_LABEL[area] ?? area, big: "Clear", unit: "month all done", colour: AREA_INK[area] ?? INK.silver };
  }
  // Showing up: every sticker a different colour, like a mixed sheet.
  const mixed = CYCLE[s.index % CYCLE.length]!;
  if (source.startsWith("month:")) return { top: "Showed up", big: source.slice(6), unit: "did something", colour: mixed };
  switch (source) {
    case "today-finished": return { top: "Today", big: num, unit: n(at, "list done", "lists done"), colour: INK.yellow };
    case "habit-weeks": return { top: "Habits", big: num, unit: n(at, "week"), colour: INK.orange };
    case "habit-sessions": return { top: "Habits", big: num, unit: n(at, "session"), colour: INK.orange };
    case "habit-months": return { top: "Habits", big: num, unit: n(at, "good month"), colour: INK.orange };
    case "habit-full-month": return { top: "Habits", big: "100%", unit: "full month", colour: INK.orange };
    case "habit-run": return { top: "Habits", big: num, unit: "months running", colour: INK.orange };
    case "habit-after-week-off": return { top: "Habits", big: "Again", unit: "after a break", colour: INK.orange };
    case "monthly-goals": return { top: "Goals", big: num, unit: n(at, "monthly goal"), colour: INK.red };
    case "whole-goals": return { top: "Goals", big: num, unit: n(at, "goal done", "goals done"), colour: INK.red };
    case "projects": return { top: "Projects", big: num, unit: n(at, "project done", "projects done"), colour: INK.blue };
    case "morning-pages": return { top: "Journal", big: num, unit: n(at, "morning page"), colour: INK.purple };
    case "short-pages": return { top: "Journal", big: "Short", unit: "page counts", colour: INK.purple };
    case "checkins": return { top: "Journal", big: num, unit: n(at, "check-in"), colour: INK.purple };
    case "checkin-after-gap": return { top: "Journal", big: "Back", unit: "check-in", colour: INK.purple };
    case "exercise-days": return { top: "Journal", big: num, unit: n(at, "exercise day"), colour: INK.purple };
    case "chapters": return { top: "Workbook", big: num, unit: n(at, "chapter"), colour: INK.green };
    case "workbook:dbt": return { top: "Workbook", big: "DBT", unit: "all done", colour: INK.green };
    case "workbook:bpd": return { top: "Workbook", big: "BPD", unit: "all done", colour: INK.green };
    case "reading-books": return { top: "Reading", big: num, unit: n(at, "book"), colour: INK.blue };
    case "weekly-reviews": return { top: "Reviews", big: num, unit: "weekly", colour: INK.sky };
    case "monthly-reviews": return { top: "Reviews", big: num, unit: "monthly", colour: INK.sky };
    case "started": return { top: "Hello", big: "Day 1", unit: "first open", colour: mixed };
    case "returns": return { top: "Welcome back", big: ORDINAL[at] ?? num, unit: "time back", colour: mixed };
    case "late-ticks": return { top: "Late is fine", big: "Done", unit: "after due date", colour: mixed };
    default: return { top: "Sticker", big: num, unit: s.name, colour: mixed };
  }
}

/** A small steady tilt for an earned sticker (stuck on by hand), the same every visit: -6..6 degrees. */
export function tiltOf(key: string): number {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return (Math.abs(h) % 13) - 6;
}

/** The small code in each sticker's fine print (its place in the collection). */
export const codeOf = (s: Sticker): string => `#${String(s.index + 1).padStart(3, "0")}`;
