// How a meeting imported from a calendar is seen (Meetings Phase 2): its calendar copy, with her
// own fields on top. The Worker's Due cron (sync/src/due/meetings.ts dueMeetingOf) and the app
// (hub/src/domain/meetings.ts meetingView) are both tested against these, so Home and Due never
// disagree. Made-up data only.

import { GOOD_MEETSRC, SRC_ID } from "./meetsrcRows.js";

const STUB = { id: "m-ek-0123456789abcdef0123456789abcdef", src: { table: "meetsrc", id: SRC_ID }, areaId: "admin", status: "on", createdAt: "2026-12-01", updatedAt: 1 };

export interface ViewCase {
  name: string;
  row: Record<string, unknown>;
  src: Record<string, unknown> | null;
  tz: string;
  /** null: not shown, no alerts. */
  want: { title: string; date: string; start: string; how: string; status: string; allDay?: true } | null;
}

export const VIEW_CASES: ViewCase[] = [
  {
    name: "a typed meeting is itself",
    row: { id: "m-1", title: "Pretend dentist", date: "2026-12-03", start: "11:00", how: "in-person", areaId: "admin", status: "on", createdAt: "2026-12-01" },
    src: null, tz: "America/New_York",
    want: { title: "Pretend dentist", date: "2026-12-03", start: "11:00", how: "in-person", status: "on" },
  },
  {
    name: "an imported one is its calendar copy, on her clock (a place: in person)",
    row: STUB, src: GOOD_MEETSRC, tz: "America/New_York",
    want: { title: "Pretend check-up", date: "2026-12-03", start: "10:00", how: "in-person", status: "on" },
  },
  {
    name: "in another zone, the same moment on that clock",
    row: STUB, src: GOOD_MEETSRC, tz: "Europe/London",
    want: { title: "Pretend check-up", date: "2026-12-03", start: "15:00", how: "in-person", status: "on" },
  },
  {
    name: "a room name the Mac didn't judge a real place: a call (one alert, review C2)",
    row: STUB, src: { ...GOOD_MEETSRC, place: "Room 4.02", inPerson: undefined }, tz: "America/New_York",
    want: { title: "Pretend check-up", date: "2026-12-03", start: "10:00", how: "call", status: "on" },
  },
  {
    name: "she switched it to in person herself",
    row: { ...STUB, how: "in-person" }, src: { ...GOOD_MEETSRC, place: "Room 4.02", inPerson: undefined }, tz: "America/New_York",
    want: { title: "Pretend check-up", date: "2026-12-03", start: "10:00", how: "in-person", status: "on" },
  },
  {
    name: "cancelled, then deleted in Calendar (still cancelled, missed): cancelled (review C1)",
    row: STUB, src: { ...GOOD_MEETSRC, status: "cancelled", missed: 2 }, tz: "America/New_York",
    want: { title: "Pretend check-up", date: "2026-12-03", start: "10:00", how: "in-person", status: "cancelled" },
  },
  {
    name: "replaced by a 'this and future' split: cancelled (review I3)",
    row: STUB, src: { ...GOOD_MEETSRC, status: "replaced", recurring: true }, tz: "America/New_York",
    want: { title: "Pretend check-up", date: "2026-12-03", start: "10:00", how: "in-person", status: "cancelled" },
  },
  {
    name: "replaced, but she said Keep it: on (re-review R-I1)",
    row: { ...STUB, keepDespiteCancel: true }, src: { ...GOOD_MEETSRC, status: "replaced", recurring: true }, tz: "America/New_York",
    want: { title: "Pretend check-up", date: "2026-12-03", start: "10:00", how: "in-person", status: "on" },
  },
  {
    name: "no place: a call",
    row: STUB, src: { ...GOOD_MEETSRC, place: undefined, inPerson: undefined, link: "https://meet.example.com/x" }, tz: "America/New_York",
    want: { title: "Pretend check-up", date: "2026-12-03", start: "10:00", how: "call", status: "on" },
  },
  {
    name: "her title and her day and time win",
    row: { ...STUB, title: "My check-up", date: "2026-12-04", start: "09:15", how: "call" }, src: GOOD_MEETSRC, tz: "America/New_York",
    want: { title: "My check-up", date: "2026-12-04", start: "09:15", how: "call", status: "on" },
  },
  {
    name: "cancelled in the calendar: cancelled",
    row: STUB, src: { ...GOOD_MEETSRC, status: "cancelled" }, tz: "America/New_York",
    want: { title: "Pretend check-up", date: "2026-12-03", start: "10:00", how: "in-person", status: "cancelled" },
  },
  {
    name: "declined in the calendar: cancelled",
    row: STUB, src: { ...GOOD_MEETSRC, myResponse: "declined" }, tz: "America/New_York",
    want: { title: "Pretend check-up", date: "2026-12-03", start: "10:00", how: "in-person", status: "cancelled" },
  },
  {
    name: "cancelled, but she said Keep it: on",
    row: { ...STUB, keepDespiteCancel: true }, src: { ...GOOD_MEETSRC, status: "cancelled" }, tz: "America/New_York",
    want: { title: "Pretend check-up", date: "2026-12-03", start: "10:00", how: "in-person", status: "on" },
  },
  {
    name: "gone from the calendar without a cancellation: still on",
    row: STUB, src: { ...GOOD_MEETSRC, status: "gone", missed: 2 }, tz: "America/New_York",
    want: { title: "Pretend check-up", date: "2026-12-03", start: "10:00", how: "in-person", status: "on" },
  },
  {
    name: "all day",
    row: STUB, src: { ...GOOD_MEETSRC, allDay: true, startsAt: "2026-12-05", endsAt: "2026-12-06" }, tz: "America/New_York",
    want: { title: "Pretend check-up", date: "2026-12-05", start: "00:00", how: "in-person", status: "on", allDay: true },
  },
  { name: "its calendar copy isn't here: nothing", row: STUB, src: null, tz: "America/New_York", want: null },
  { name: "its calendar copy was emptied: nothing", row: STUB, src: { id: SRC_ID, kind: "ek", status: "purged" }, tz: "America/New_York", want: null },
  {
    name: "in the Bin stays in the Bin",
    row: { ...STUB, status: "deleted", deletedAt: "2026-12-01" }, src: GOOD_MEETSRC, tz: "America/New_York",
    want: { title: "Pretend check-up", date: "2026-12-03", start: "10:00", how: "in-person", status: "deleted" },
  },
];
