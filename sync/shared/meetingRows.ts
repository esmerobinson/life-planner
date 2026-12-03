// Meeting rows both halves must judge the same way: the sync Worker (sync/src/meetings.ts) and
// the app (hub/src/domain/meetings.ts) each test their validator against these. Made-up data only
// (the repo is public).

/** A typed, in-person meeting with every Phase 1 field. */
export const GOOD_MEETING: Record<string, unknown> = {
  id: "m-1",
  title: "Pretend dentist",
  date: "2026-11-26",
  start: "11:00",
  end: "11:45",
  how: "in-person",
  place: "Pretend Clinic, 1 Made-up Street",
  people: ["Ana", "Dr Pretend"],
  notes: "Bring the pretend card",
  travelMin: 25,
  readyMin: 45,
  tz: "America/New_York",
  areaId: "admin",
  status: "on",
  createdAt: "2026-11-25",
  updatedAt: 1_790_000_000_000,
};

const m = (p: Record<string, unknown>, drop: string[] = []) => {
  const row: Record<string, unknown> = { ...GOOD_MEETING, ...p };
  for (const k of drop) delete row[k];
  return row;
};

/** Rows both validators accept. */
export const VALID_MEETINGS: [string, Record<string, unknown>][] = [
  ["the full in-person row", GOOD_MEETING],
  ["a call with a link and no place", m({ how: "call", link: "https://meet.example.com/abc-defg" }, ["place", "travelMin", "readyMin"])],
  ["only what is needed", { id: "m-1", title: "Pretend call", date: "2026-11-26", start: "09:30", how: "call", areaId: "admin", status: "on", createdAt: "2026-11-25" }],
  ["no travel (0) and no get-ready (0)", m({ travelMin: 0, readyMin: 0 })],
  ["the longest travel and get-ready", m({ travelMin: 300, readyMin: 240 })],
  ["in the Bin", m({ status: "deleted", deletedAt: "2026-11-25" })],
  ["cancelled", m({ status: "cancelled" })],
  ["emptied from the Bin (a content-free tombstone)", { id: "m-1", status: "purged", createdAt: "2026-11-25", updatedAt: 5 }],
  ["alerts off", m({ alerts: "off" })],
  ["the later phases' fields (unused in Phase 1)", m({ src: { table: "meetsrc", id: "gcal:abc:def" }, fromSuggestion: "s-1", keepDespiteCancel: true, allDay: false, privateOnDue: true })],
  ["a field a later version adds", m({ laterField: { any: 1 } })],
  ["imported from a calendar, nothing of hers yet (Phase 2)", { id: "m-ek-0123456789abcdef0123456789abcdef", src: { table: "meetsrc", id: "ek-0123456789abcdef0123456789abcdef" }, areaId: "admin", status: "on", createdAt: "2026-12-01", updatedAt: 1 }],
  ["imported, with her own place and travel time", { id: "m-ek-1", src: { table: "meetsrc", id: "ek-0123456789abcdef0123456789abcdef" }, areaId: "admin", status: "on", createdAt: "2026-12-01", place: "Side door", travelMin: 35 }],
  ["imported, kept after a cancel / still on", { id: "m-ek-1", src: { table: "meetsrc", id: "ek-0123456789abcdef0123456789abcdef" }, areaId: "admin", status: "on", createdAt: "2026-12-01", keepDespiteCancel: true, stillOn: true }],
  ["120-character title, 200-character place, 8 people, 2000-character notes", m({ title: "t".repeat(120), place: "p".repeat(200), people: Array(8).fill("n".repeat(60)), notes: "x".repeat(2000) })],
];

/** Rows both validators refuse. */
export const INVALID_MEETINGS: [string, Record<string, unknown>][] = [
  ["no title", m({}, ["title"])],
  ["a blank title", m({ title: "   " })],
  ["a title over 120 characters", m({ title: "t".repeat(121) })],
  ["no date", m({}, ["date"])],
  ["a date that isn't one", m({ date: "2026-02-30" })],
  ["no start", m({}, ["start"])],
  ["a start that isn't HH:MM", m({ start: "9am" })],
  ["an end that isn't HH:MM", m({ end: "25:00" })],
  ["no how", m({}, ["how"])],
  ["an unknown how", m({ how: "carrier pigeon" })],
  ["an unknown status", m({ status: "missed" })],
  ["no status", m({}, ["status"])],
  ["a place over 200 characters", m({ place: "p".repeat(201) })],
  ["a link that isn't https", m({ link: "http://meet.example.com/abc" })],
  ["a link with a space", m({ link: "https://meet.example.com/a b" })],
  ["9 people", m({ people: Array(9).fill("Ana") })],
  ["a person over 60 characters", m({ people: ["n".repeat(61)] })],
  ["a blank person", m({ people: [""] })],
  ["people not a list", m({ people: "Ana" })],
  ["notes over 2000 characters", m({ notes: "x".repeat(2001) })],
  ["travel over 300 minutes", m({ travelMin: 301 })],
  ["travel not whole", m({ travelMin: 2.5 })],
  ["negative get-ready", m({ readyMin: -1 })],
  ["get-ready over 240 minutes", m({ readyMin: 241 })],
  ["alerts neither on nor off", m({ alerts: "loud" })],
  ["no createdAt", m({}, ["createdAt"])],
  ["a source that isn't a calendar row", m({ src: { table: "items", id: "x" } })],
  ["an empty id", m({ id: "" })],
  ["a time zone that isn't one", m({ tz: "not a zone" })],
  ["imported, with a blank title of hers", { id: "m-ek-1", src: { table: "meetsrc", id: "ek-0123456789abcdef0123456789abcdef" }, areaId: "admin", status: "on", createdAt: "2026-12-01", title: " " }],
  ["imported, with a start that isn't HH:MM", { id: "m-ek-1", src: { table: "meetsrc", id: "ek-0123456789abcdef0123456789abcdef" }, areaId: "admin", status: "on", createdAt: "2026-12-01", start: "9am" }],
  ["still on that isn't yes or no", m({ stillOn: "yes" })],
  ["a purged row that still carries its words", { id: "m-1", status: "purged", createdAt: "2026-11-25", title: "Pretend dentist" }],
  ["a purged row that still carries its notes", { id: "m-1", status: "purged", createdAt: "2026-11-25", notes: "x" }],
];
