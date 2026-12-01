// Calendar copies (Meetings Phase 2, 1 Dec 2026; design: meetings-design.md 4.3). One row per
// calendar event (one per occurrence of a repeating one), exactly as the calendar says it, in the
// synced table `meetsrc`. ONE writer per row: Apple Calendar's rows ("ek-…") are written only by
// her Mac (the Mac app reads EventKit; its web app writes the rows); Google's ("gcal-…", later)
// only by this Worker. Her own changes never go here: they go on the `meetings` row that points at
// it (`src`), so a calendar update can never overwrite them.
//
//   { id "ek-<32 hex>" | "gcal-<32 hex>", kind "ek" | "gcal", updatedAt, createdAt,
//     status "confirmed" | "cancelled" | "gone" | "purged",
//     title, startsAt, endsAt?   ISO with its offset ("2026-12-03T10:00:00-05:00"), or a day
//                                "YYYY-MM-DD" when allDay,
//     allDay?, calendar (her calendar's name), cal? (16 hex: which calendar, hashed on the Mac),
//     uidHash? (32 hex: the event's iCalendar UID, hashed: one UID = one meeting),
//     place?, link? (https), people? (≤ 8 first names),
//     myResponse "accepted" | "tentative" | "needsAction" | "declined" | "organizer",
//     missed? (0–9: successful reads in a row it wasn't in; at 2 it is "gone"),
//     inPerson? (fix round 1: the Mac judged its location a real place: an address, a map link, a
//       place she has marked in person; else it is a call), privateOnDue? (her calendar's default:
//       Due sees "Meeting"), recurring? (an occurrence of a repeating event) }
//
// "gone" = no longer in the calendar, without a cancellation: the meeting stays and asks "Still
// on?". A cancelled copy that then goes missing stays "cancelled" (review C1). "replaced" = an
// occurrence of a repeating event whose series was split "this and future" (review I3): never
// shown or alerted. "purged" = a content-free tombstone (an old event, or a calendar she stopped using).
// Never the event's notes. Unknown fields are allowed (a later version may add some).
// The app checks the same rules (hub/src/domain/meetsrc.ts); both are tested against
// sync/shared/meetsrcRows.ts.

import { isMeetingDate, isMeetingLink } from "./meetings";

export const MEETSRC_TABLE = "meetsrc";

export const MEETSRC_LIMITS = { title: 120, calendar: 60, place: 200, people: 8, person: 60, missed: 9 } as const;
export const MEETSRC_STATUSES = ["confirmed", "cancelled", "gone", "replaced", "purged"] as const;
export const MEETSRC_RESPONSES = ["accepted", "tentative", "needsAction", "declined", "organizer"] as const;

export const MEETSRC_ID = /^(ek|gcal)-[0-9a-f]{32}$/;
/** A moment with its offset: "2026-12-03T10:00:00-05:00", "…T15:00Z". */
const INSTANT = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?(Z|[+-](0\d|1[0-4]):[0-5]\d)$/;

/** What a purged row never holds. */
export const MEETSRC_TOMBSTONE_EMPTY = ["title", "startsAt", "endsAt", "calendar", "place", "link", "people", "uidHash"] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const opt = (v: unknown, ok: (v: unknown) => boolean) => v === undefined || ok(v);
const text = (max: number) => (v: unknown) => isStr(v) && v.trim() !== "" && v.length <= max;
const HEX16 = /^[0-9a-f]{16}$/;
const HEX32 = /^[0-9a-f]{32}$/;
const hex = (n: 16 | 32) => (v: unknown) => isStr(v) && (n === 16 ? HEX16 : HEX32).test(v);

/** A moment with its offset, on a real day. */
export function isInstant(v: unknown): v is string {
  if (!isStr(v)) return false;
  const m = INSTANT.exec(v);
  return m !== null && isMeetingDate(m[1]) && Number.isFinite(Date.parse(v));
}

/** A calendar copy is well formed (every known field, when present, is valid; the needed ones are there). */
export function validMeetsrcRow(r: unknown, id: string): boolean {
  if (!isObj(r) || r.id !== id || !isStr(r.id) || !MEETSRC_ID.test(r.id)) return false;
  if (r.kind !== "ek" && r.kind !== "gcal") return false;
  if (!r.id.startsWith(`${r.kind}-`)) return false;
  if (!(MEETSRC_STATUSES as readonly unknown[]).includes(r.status)) return false;
  if (!opt(r.createdAt, isMeetingDate)) return false;
  if (!opt(r.updatedAt, (v) => typeof v === "number" && Number.isSafeInteger(v) && v > 0)) return false;
  if (r.status === "purged") return MEETSRC_TOMBSTONE_EMPTY.every((k) => r[k] === undefined);
  const allDay = r.allDay === true;
  const when = allDay ? isMeetingDate : isInstant;
  return (
    opt(r.allDay, (v) => typeof v === "boolean") &&
    text(MEETSRC_LIMITS.title)(r.title) &&
    when(r.startsAt) &&
    opt(r.endsAt, when) &&
    text(MEETSRC_LIMITS.calendar)(r.calendar) &&
    opt(r.cal, hex(16)) &&
    opt(r.uidHash, hex(32)) &&
    opt(r.place, (v) => isStr(v) && v.length <= MEETSRC_LIMITS.place) &&
    opt(r.link, isMeetingLink) &&
    opt(r.people, (v) => Array.isArray(v) && v.length <= MEETSRC_LIMITS.people && v.every(text(MEETSRC_LIMITS.person))) &&
    (MEETSRC_RESPONSES as readonly unknown[]).includes(r.myResponse) &&
    opt(r.missed, (v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MEETSRC_LIMITS.missed) &&
    opt(r.inPerson, (v) => typeof v === "boolean") &&
    opt(r.privateOnDue, (v) => typeof v === "boolean") &&
    opt(r.recurring, (v) => typeof v === "boolean")
  );
}
