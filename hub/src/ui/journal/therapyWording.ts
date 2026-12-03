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
  /** The control that opens the quick entry for another session. */
  addSession: "+ Session",
  /** The quick entry (Esme, 1 Dec 2026): opens by itself when there's no session this week. */
  quickHeading: "Add this week's homework",
  /** Its day (today and the 7 days before; today first). */
  sessionDay: "Day of the session",
  quickLines: "Homework, one per line (you can paste a list)",
  quickSave: "Save",
  /** Lines past the 30-item limit (or one too long): kept in the box, never dropped. */
  restKept: "Up to 30 items at a time; the rest are still here.",
  restTooLong: "A line is too long to keep as one item; it's still here. Split it into shorter lines.",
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
    "In Together, each session's homework goes on the session's day, and each item you tick also goes on the day you tick it. If either of those days is ticked private, that item's words go on neither: only how many.",
  /** A session deleted here while another device still had a version of it. */
  deletedWithOther: "This session was deleted. Another device still had a version of it, below: use it to bring the session back, or remove it.",
  /** Home's row: its small line. */
  homeMeta: (by: string) => `Therapy homework · by ${by}`,
  /** Home's row for an item with no title. */
  homeUntitled: "Therapy homework",
  /** Home's row on Mondays and Tuesdays until this week's session is added (Esme's words). */
  homePrompt: "Add this week's therapy homework",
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
  /** In a shared day's block: items whose words are kept off because one of their days is ticked private. */
  keptPrivate: (n: number, done: number) => `${n === 1 ? "1 item" : `${n} items`} kept private, ${done} done`,
  moreDoneKeptPrivate: (n: number) => `${n === 1 ? "1 more item" : `${n} more items`} done, kept private`,
} as const;
