// ALL wording for freeform work (Mental health exercise tab) is PROVISIONAL (Esme rewords; the
// Design session places and styles it). Kept in one place so it is easy to list and change.

import { MAX_FREEFORM_TEXT, MAX_FREEFORM_TITLE } from "../../journal/freeform";
import { INBOX_DAYS_BACK } from "../../inbox/drop";

export const FREEFORM_WORDS = {
  /** The control on the tab that opens the form. */
  add: "+ Freeform work",
  /** The form's name (for a screen reader). */
  form: "Freeform work",
  day: "Day",
  title: "Title",
  text: "What you did",
  save: "Save",
  cancel: "Cancel",
  /** After a save, above the control. */
  saved: (day: string) => `Freeform work saved for ${day === "Today" || day === "Yesterday" ? day.toLowerCase() : day}.`,
  /** A save that failed: what she typed stays in the form. */
  saveProblem: "That didn't save. What you wrote is still here. Try again.",
  titleTooLong: `The title can be up to ${MAX_FREEFORM_TITLE} characters.`,
  textTooLong: `This can be up to ${MAX_FREEFORM_TEXT.toLocaleString("en-GB")} characters.`,
  /** Cancel with words in the form: asked first (nothing she wrote goes without her saying so). */
  discardQuestion: "Throw away what you wrote?",
  discard: "Throw it away",
  keepWriting: "Keep writing",
  edit: "Edit",
  delete: "Delete",
  /**
   * Under the form for an earlier day (the tab's own tick is today's): that day's private tick
   * (Together), the same tick as the Together box's for that day.
   */
  privateTick: (day: string) => (day === "Yesterday" ? "Keep yesterday's answers private" : `Keep the answers for ${day} private`),
  deleteQuestion: "Delete this freeform work?",
  deleteYes: "Delete it",
  deleteNo: "Keep it",
  deleteProblem: "That didn't delete. Try again.",
  /** On an entry Claude added through the inbox (inbox/): stays after she edits it. */
  addedByClaude: "Added by Claude",
  /** Entries Claude sent that couldn't be added (kept, never lost): one line, then one per entry. */
  inboxProblems: (n: number) => `Claude sent ${n === 1 ? "an entry" : `${n} entries`} that couldn't be added.`,
  /** Why, per entry (inbox/drop.ts DropProblem), with the day it was sent. */
  inboxProblem: (reason: string, sent: string) => `Sent ${sent}: ${INBOX_REASONS[reason] ?? "something in it isn't right"}.`,
} as const;

const INBOX_REASONS: Record<string, string> = {
  cannot_open: "it couldn't be opened",
  bad_shape: "it isn't in the right form",
  bad_date: "its day isn't a real day",
  future_date: "its day hasn't happened yet",
  too_old: `its day is more than ${INBOX_DAYS_BACK} days ago`,
  no_title: "it has no title",
  title_too_long: `its title is longer than ${MAX_FREEFORM_TITLE} characters`,
  no_text: "it has no words",
  text_too_long: `it is longer than ${MAX_FREEFORM_TEXT.toLocaleString("en-GB")} characters`,
  bad_answers: "its answers don't fit the workbook card",
  bad_highlight: "its highlight isn't in the right form",
};
