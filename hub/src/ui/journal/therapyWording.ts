// ALL wording for Therapy homework is PROVISIONAL (Esme rewords; the Design session places and
// styles it). Kept in one place so it is easy to list and change. No red, no "overdue", no
// streaks anywhere: an item past its day just says its day.

import { MAX_THERAPY_ITEMS, MAX_THERAPY_TEXT, MAX_THERAPY_TITLE } from "../../journal/therapy";

export const THERAPY_WORDS = {
  /** The Journal tab, and the tab's section (for a screen reader). */
  tab: "Therapy homework",
  /** Under the tab's heading. */
  intro: "After a session, add what you agreed to try this week. Tick things off as you go, and note how they went.",
  /** No session yet. */
  empty: "No homework yet. After your next session, add it here.",
  /** A session's own heading: "Session · Tue 1 Dec". */
  session: (day: string) => `Session · ${day}`,
  /** The control that opens the new session's day picker. */
  addSession: "+ Session",
  /** The day picker for a new session (today and the 7 days before). */
  sessionDay: "Day of the session",
  startSession: "Add",
  cancel: "Cancel",
  /** The control under a session's items. */
  addItem: "+ Homework",
  /** One item's boxes. */
  title: "What to do",
  details: "Details (optional)",
  by: "By",
  /** The "by" choice that follows the next session (or 7 days). */
  byNextSession: (day: string) => `Next session (${day})`,
  /** An item's tick (with its title for a screen reader). */
  doneTick: (title: string) => `Done: ${title || "this item"}`,
  /** Beside a ticked item. */
  doneOn: (day: string) => `Done · ${day}`,
  note: "How did it go? (optional)",
  /** An item's "by" line, read-only: never "late" or "overdue". */
  byLine: (day: string) => `By ${day}`,
  notDoneYet: "Not done yet",
  carriedTo: (day: string) => `Carried over to ${day}`,
  carriedFrom: (day: string) => `Carried over from ${day}`,
  /** One tap: the session before's unfinished items into this one. */
  carryOver: (n: number, day: string) => `Carry over ${n === 1 ? "1 unfinished item" : `${n} unfinished items`} from ${day}`,
  removeItem: "Remove",
  removeItemAsk: "Remove this item?",
  removeItemYes: "Remove it",
  removeItemNo: "Keep it",
  deleteSession: "Delete this session",
  deleteSessionAsk: "Delete this session and all its homework? It's taken out of Together too.",
  deleteSessionYes: "Delete it",
  deleteSessionNo: "Keep it",
  /** Past sessions below this week's. */
  past: "Past weeks",
  pastEmpty: "Earlier sessions will be listed here.",
  edit: "Edit",
  doneEditing: "Close",
  /** Part of a session wouldn't open on this device. */
  unreadable: "Part of this session can't be opened on this device.",
  saveProblem: "That didn't save. What you wrote is still here. Try again.",
  tooMany: `A session can hold up to ${MAX_THERAPY_ITEMS} items.`,
  titleTooLong: `This can be up to ${MAX_THERAPY_TITLE} characters.`,
  textTooLong: `This can be up to ${MAX_THERAPY_TEXT.toLocaleString("en-GB")} characters.`,
  /** The private ticks under a session (Together): its day's, and today's when that's another day. */
  privateDay: (day: string) =>
    day === "Today" ? "Keep today's answers private" : day === "Yesterday" ? "Keep yesterday's answers private" : `Keep the answers for ${day} private`,
  /** How the homework goes to Together, under the ticks (only where Together is in use). */
  togetherLine:
    "In Together, each session's homework goes on the session's day, and each item you tick goes on the day you tick it. Ticking a day private sends only how many.",
  /** Home's row: its small line. */
  homeMeta: (by: string) => `Therapy homework · by ${by}`,
} as const;

/** Together's block for therapy homework (journal notes; the heading is Esme's). */
export const THERAPY_TOGETHER = {
  heading: "### Therapy homework",
  /** An item with details or a note but no title. */
  fallbackTitle: "Homework",
  summary: "Therapy homework",
  session: (day: string) => `Session · ${day}`,
  by: (day: string) => `By ${day}`,
  doneOn: (day: string) => `Done ${day}`,
  notDoneYet: "Not done yet",
  carriedTo: (day: string) => `Carried over to ${day}`,
  done: "Done",
  fromSession: (day: string) => `From the session on ${day}`,
  note: (text: string) => `How it went: ${text}`,
  /** Titles only (private, or partly unreadable): counts, never her words. */
  sessionCount: (day: string, items: number, done: number) =>
    `Session · ${day} · ${items === 1 ? "1 item" : `${items} items`}, ${done} done`,
  doneCount: (n: number) => (n === 1 ? "1 item done" : `${n} items done`),
} as const;
