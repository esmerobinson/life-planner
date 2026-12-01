// Calendar-copy rows (Meetings Phase 2) both halves must judge the same way: the sync Worker
// (sync/src/meetsrc.ts) and the app (hub/src/domain/meetsrc.ts) each test their validators against
// these (suggestions: suggestionRows.ts). Made-up data only (the repo is public).

export const SRC_ID = "ek-0123456789abcdef0123456789abcdef";
export const SRC_ID_2 = "ek-fedcba9876543210fedcba9876543210";

/** A calendar event she accepted, in person, with every field. */
export const GOOD_MEETSRC: Record<string, unknown> = {
  id: SRC_ID,
  kind: "ek",
  status: "confirmed",
  title: "Pretend check-up",
  startsAt: "2026-12-03T10:00:00-05:00",
  endsAt: "2026-12-03T10:30:00-05:00",
  calendar: "Pretend Home",
  cal: "00112233aabbccdd",
  uidHash: "aabbccddeeff00112233445566778899",
  place: "Pretend Clinic, 2 Made-up Road",
  inPerson: true,
  people: ["Bea", "Dr Example"],
  myResponse: "accepted",
  createdAt: "2026-12-01",
  updatedAt: 1_790_000_000_000,
};

const s = (p: Record<string, unknown>, drop: string[] = []) => {
  const row: Record<string, unknown> = { ...GOOD_MEETSRC, ...p };
  for (const k of drop) delete row[k];
  return row;
};

export const VALID_MEETSRC: [string, Record<string, unknown>][] = [
  ["the full row", GOOD_MEETSRC],
  ["only what is needed", { id: SRC_ID, kind: "ek", status: "confirmed", title: "Pretend call", startsAt: "2026-12-03T15:00Z", calendar: "Work", myResponse: "organizer" }],
  ["a video call with a link", s({ link: "https://meet.example.com/abc-defg" }, ["place"])],
  ["all day (days, not moments)", s({ allDay: true, startsAt: "2026-12-05", endsAt: "2026-12-06" })],
  ["an invite she hasn't answered", s({ myResponse: "needsAction" })],
  ["tentative", s({ myResponse: "tentative" })],
  ["declined", s({ myResponse: "declined" })],
  ["cancelled in the calendar", s({ status: "cancelled" })],
  ["gone from the calendar", s({ status: "gone", missed: 2 })],
  ["replaced by a 'this and future' split", s({ status: "replaced", recurring: true })],
  ["cancelled, then missing (stays cancelled)", s({ status: "cancelled", missed: 2 })],
  ["private on Due by its calendar", s({ privateOnDue: true })],
  ["a room name: not in person", s({ place: "Room 4.02", inPerson: false })],
  ["missed once", s({ missed: 1 })],
  ["emptied (a content-free tombstone)", { id: SRC_ID, kind: "ek", status: "purged", updatedAt: 5 }],
  ["a later version's field", s({ laterField: [1] })],
  ["a Google copy (later)", { ...GOOD_MEETSRC, id: "gcal-0123456789abcdef0123456789abcdef", kind: "gcal" }],
  ["seconds and a +14:00 offset", s({ startsAt: "2026-12-03T10:00:59+14:00" }, ["endsAt"])],
  ["120-character title, 60-character calendar, 8 people", s({ title: "t".repeat(120), calendar: "c".repeat(60), people: Array(8).fill("n".repeat(60)) })],
];

export const INVALID_MEETSRC: [string, Record<string, unknown>][] = [
  ["an id that isn't a calendar copy's", s({ id: "m-1" })],
  ["an id whose kind doesn't match", s({ kind: "gcal" })],
  ["an unknown kind", { ...GOOD_MEETSRC, id: "xx-0123456789abcdef0123456789abcdef", kind: "xx" }],
  ["no title", s({}, ["title"])],
  ["a blank title", s({ title: " " })],
  ["a title over 120", s({ title: "t".repeat(121) })],
  ["no start", s({}, ["startsAt"])],
  ["a start without its offset", s({ startsAt: "2026-12-03T10:00" })],
  ["a start on a day that isn't one", s({ startsAt: "2026-02-30T10:00:00Z" })],
  ["a day for a timed event", s({ startsAt: "2026-12-03" })],
  ["a moment for an all-day event", s({ allDay: true })],
  ["no calendar name", s({}, ["calendar"])],
  ["a calendar name over 60", s({ calendar: "c".repeat(61) })],
  ["a calendar key that isn't 16 hex", s({ cal: "Pretend" })],
  ["a UID that isn't hashed", s({ uidHash: "abc@example.com" })],
  ["a link that isn't https", s({ link: "http://meet.example.com/x" })],
  ["9 people", s({ people: Array(9).fill("Bea") })],
  ["no response", s({}, ["myResponse"])],
  ["an unknown response", s({ myResponse: "maybe" })],
  ["an unknown status", s({ status: "missed" })],
  ["missed 10 times", s({ missed: 10 })],
  ["in person that isn't yes or no", s({ inPerson: "yes" })],
  ["private that isn't yes or no", s({ privateOnDue: 1 })],
  ["repeating that isn't yes or no", s({ recurring: "weekly" })],
  ["a tombstone that keeps its title", { id: SRC_ID, kind: "ek", status: "purged", title: "Pretend check-up" }],
];

