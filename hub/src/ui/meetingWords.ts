import { dayLabel } from "../domain/display";
import { addDays } from "../domain/dates";
import type { ISODate } from "../domain/types";

/**
 * PROVISIONAL WORDING (Meetings Phase 1, for Esme and Design): every line the meetings parts of
 * the app say, in one place so they can be reworded at once. The Due reminders' words are in the
 * sync Worker (sync/src/due/meetings.ts) and listed in the build report.
 */
export const MEETING_WORDS = {
  /** Home's section (her own words, 25 Nov 2026). */
  section: "Appointments/meetings",
  add: "+ Meeting",
  empty: "Nothing in the next 3 days",
  today: "Today",
  tomorrow: "Tomorrow",
  join: "Join",
  /** Before the leave-by time on a meeting in person today: "Leave by 10:35am". */
  leaveBy: (time: string) => `Leave by ${time}`,
  /** A meeting that has ended, for screen readers (it also fades). */
  pastLead: "Earlier: ",
  // The form (+ Meeting, and the meeting's panel)
  kicker: "Meeting",
  newTitle: "New meeting",
  title: "Title",
  day: "Day",
  start: "Starts",
  end: "Ends (optional)",
  how: "How",
  inPerson: "In person",
  call: "Call or video",
  place: "Where",
  link: "Link",
  travel: "Minutes to get there",
  ready: "Get ready this many minutes before leaving",
  people: "Who (optional, commas between names)",
  notes: "Notes",
  save: "Add meeting",
  saveEdit: "Save",
  delete: "Delete",
  needsTitle: "A title is needed.",
  needsDay: "A meeting needs a day.",
  needsTime: "A meeting needs a time.",
  badLink: "A link starts with https:// (or just paste the address).",
  badMinutes: (max: number) => `Minutes are a whole number from 0 to ${max}.`,
  /** The quick add's chip, and its Add button's name for screen readers when on. */
  chip: "Meeting",
  quickAdd: "Add meeting",
  quickDay: "Day",
  quickTime: "Time",
  /** In This week and search: a meeting's kind. */
  noun: "Meeting",
  binChip: "Meeting",
  searchGroup: "Meetings",
};

/** "Today", "Tomorrow", or "Fri 28 Nov" style (the app's day label). */
export function meetingDayLabel(date: ISODate, today: ISODate): string {
  if (date === today) return MEETING_WORDS.today;
  if (date === addDays(today, 1)) return MEETING_WORDS.tomorrow;
  return dayLabel(date, today);
}
