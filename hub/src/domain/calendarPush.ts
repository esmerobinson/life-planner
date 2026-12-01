// Apple Calendar out (Meetings Phase 2; Esme, 1 Dec 2026: "meetings she adds IN Esmeworld are
// pushed to a new 'Esmeworld' calendar in Apple Calendar", which iCloud takes to her iPhone; edits
// and deletes follow). Pure: which events that calendar should hold. The Mac app makes the calendar
// match (mac/Esmeworld/main.swift CalendarBridge "push"): each event carries its meeting's id, so a
// meeting moved, renamed or deleted here moves, renames or removes its event, and an event she put
// in that calendar herself is never touched. Esmeworld is the source of truth: a change made to one
// of these events in Calendar is put back on the next push.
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
}

/** The events the Esmeworld calendar should hold for the days from yesterday to PUSH_DAYS ahead. */
export function pushPlan(meetings: Meeting[], today: ISODate): { from: ISODate; to: ISODate; events: PushEvent[] } {
  const from = addDays(today, -1);
  const to = addDays(today, PUSH_DAYS);
  const events = meetings
    .filter((m) => !m.src && m.status === "on" && typeof m.title === "string" && m.date >= from && m.date <= to)
    .map((m): PushEvent => ({
      key: m.id, title: m.title, date: m.date, start: m.start,
      ...(m.end && m.end > m.start ? { end: m.end } : {}),
      ...(m.tz ? { tz: m.tz } : {}),
      ...(m.how === "in-person" && m.place ? { place: m.place } : {}),
      ...(m.how === "call" && m.link ? { link: m.link } : {}),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.key.localeCompare(b.key));
  return { from, to, events };
}
