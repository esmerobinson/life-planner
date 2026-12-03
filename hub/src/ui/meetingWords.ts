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

  // ---- Meetings Phase 2 (1 Dec 2026): calendars, invites, the calendar link and the easy add ----
  /** Home: opens Calendar on that day (the Mac app; the iPhone's Calendar app on the phone). */
  openCalendar: "Open Calendar",
  /** Home's easy add: one line, like "Dentist Thu 3pm". */
  easyLabel: "Add a meeting in one line",
  easyPlaceholder: "Dentist Thu 3pm",
  easyAdd: "Add to meetings",
  /** What the easy add understood, before Add. */
  easyNeeds: "Add a day and a time, like Thu 3pm",
  /** The easy add, after adding. */
  easyAdded: (what: string) => `Added: ${what}`,
  /** Where an imported meeting came from ("Apple Calendar"). */
  source: { ek: "Apple Calendar", gcal: "Google Calendar" } as Record<string, string>,
  from: (source: string, calendar: string) => `From ${source} · ${calendar}`,
  cancelledIn: (source: string) => `Cancelled in ${source}`,
  keepIt: "Keep it",
  goneFrom: (source: string) => `Not in ${source} any more. Still on?`,
  /** A series split "this and future" (seen over two reads): struck through, with Keep it. */
  movedIn: (source: string) => `Moved to a new series in ${source}`,
  stillOn: "Still on",
  remove: "Remove",
  allDay: "All day",
  /** The panel, for a field she changed that the calendar has since changed too. */
  calendarSays: (source: string, what: string) => `${source} says ${what}`,
  useThat: "Use that",
  // Invites she hasn't answered (suggestions)
  suggestions: (n: number) => `Invites waiting (${n})`,
  accept: "Accept",
  edit: "Edit",
  dismiss: "Dismiss",
  dismissed: (title: string) => `Dismissed: ${title}`,
  undo: "Undo",
  noReply: "Accepting here doesn't reply to the sender.",
  more: (n: number) => `${n} more`,
  fewer: "Show fewer",
  inviteKicker: "Invite",
  acceptSave: "Accept",
  video: "Video",
  /** Home, on the Mac, before she has said whether Esmeworld may see her calendars. */
  askCalendars: "See your Mac's calendars here too?",
  askCalendarsYes: "Yes, show them",
  // The Calendars card (Reminders page, Mac only)
  cardTitle: "Calendars",
  cardIntro:
    "Esmeworld can show the meetings in your Mac's calendars, and put the meetings you add here into an \"Esmeworld\" calendar, so your iPhone has them too.",
  cardAsk: "Use my calendars",
  cardDenied:
    "Esmeworld can't see your calendars. To allow it, open System Settings, then Privacy & Security, then Calendars, and turn on Esmeworld.",
  cardPick: "Show meetings from:",
  cardOut: "Meetings you add in Esmeworld go into the \"Esmeworld\" calendar.",
  cardLast: (time: string) => `Last checked ${time}`,
  cardCheckNow: "Check now",
  cardProblem: "Couldn't check your calendars this time. It will try again by itself.",
  cardEsmeworld: "(Esmeworld's own: never read)",
  // Fix round 1: privacy
  /** The panel's tick: Due is told "Meeting" instead of the title. */
  privateOnDue: "Private on Due (Due only says \"Meeting\")",
  /** The Calendars card: a calendar's meetings private on Due by default. */
  cardPrivate: (title: string) => `Private on Due: ${title}`,
  cardPrivateHint: "Private: Due only says \"Meeting\" for that calendar's meetings (each meeting can change it).",
};

/** "Apple Calendar" for a calendar copy's kind. */
export const sourceName = (kind: string | undefined): string => MEETING_WORDS.source[kind ?? "ek"] ?? "the calendar";

/** "Today", "Tomorrow", or "Fri 28 Nov" style (the app's day label). */
export function meetingDayLabel(date: ISODate, today: ISODate): string {
  if (date === today) return MEETING_WORDS.today;
  if (date === addDays(today, 1)) return MEETING_WORDS.tomorrow;
  return dayLabel(date, today);
}
