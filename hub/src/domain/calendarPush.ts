// Apple Calendar out (Meetings Phase 2; Esme, 1 Dec 2026: "meetings she adds IN Esmeworld are
// pushed to a new 'Esmeworld' calendar in Apple Calendar", which iCloud takes to her iPhone; edits
// and deletes follow). Pure: which events that calendar should hold. The Mac app makes the calendar
// match (mac/Esmeworld/main.swift CalendarBridge "push"): each event carries its meeting's id, so a
// meeting moved or renamed here moves or renames its event, and an event she put in that calendar
// herself is never touched.
// Fix round 1 (review I6): an event is removed ONLY for a meeting she deleted here (its row is in
// the Bin or emptied from it), never because a meeting is missing from this device (a fresh Mac, a
// sync not done yet): `remove` lists those meetings, and data/calendarSync.ts sends it only after a
// whole sync pull. A change she makes to one of these events in Calendar (on her iPhone too) comes
// back as her change to the meeting; it is never silently put back.
// Only meetings made in Esmeworld: one imported from a calendar (`src`) is already in that calendar.
// No alarms on these events: Due does the reminding, so she is never told twice.

import { addDays } from "./dates";
import type { ISODate, Meeting } from "./types";

/** Pushed: from yesterday to this many days ahead (the Mac reads that calendar over the same days). */
export const PUSH_DAYS = 730;

export interface PushEvent {
  /** The meeting's id: how the Mac finds its event again. */
  key: string;
  title: string;
  date: ISODate;
  start: string;
  end?: string;
  /** The zone its times are in (her device's when it was made); the Mac's own when absent. */
  tz?: string;
  place?: string;
  link?: string;
  /** An all-day meeting (from an all-day edit she made in Calendar). */
  allDay?: true;
}

/** The events the Esmeworld calendar should hold for the days from yesterday to PUSH_DAYS ahead, and the meetings she deleted. */
export function pushPlan(meetings: Meeting[], today: ISODate): { from: ISODate; to: ISODate; events: PushEvent[]; remove: string[] } {
  const from = addDays(today, -1);
  const to = addDays(today, PUSH_DAYS);
  const events = meetings
    .filter((m) => !m.src && m.status === "on" && typeof m.title === "string" && m.date >= from && m.date <= to)
    .map((m): PushEvent => ({
      key: m.id, title: m.title, date: m.date, start: m.allDay ? "00:00" : m.start,
      ...(m.allDay ? { allDay: true as const } : m.end && m.end > m.start ? { end: m.end } : {}),
      ...(m.tz ? { tz: m.tz } : {}),
      ...(m.how === "in-person" && m.place ? { place: m.place } : {}),
      ...(m.how === "call" && m.link ? { link: m.link } : {}),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.key.localeCompare(b.key));
  // Deleted here (in the Bin, emptied, or cancelled): its event goes. Imported ones never had one.
  const remove = meetings
    .filter((m) => !m.src && (m.status === "deleted" || m.status === "purged" || m.status === "cancelled"))
    .map((m) => m.id)
    .sort();
  return { from, to, events, remove };
}
