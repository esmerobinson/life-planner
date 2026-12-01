// Calendar copies (Meetings Phase 2, 1 Dec 2026; design: meetings-design.md 4.3): the rules for a
// `meetsrc` row, the same as the sync Worker's (sync/src/meetsrc.ts validMeetsrcRow; both are
// tested against sync/shared/meetsrcRows.ts). No database import here (the change tracker uses it).

import { isValidISODate } from "./dates";
import type { MeetSrc } from "./types";
import { isMeetingLink } from "./meetings";

export const MEETSRC_LIMITS = { title: 120, calendar: 60, place: 200, people: 8, person: 60, missed: 9 } as const;
/** A calendar copy missing from this many successful reads in a row has gone (never "cancelled"). */
export const GONE_AFTER_MISSES = 2;

const ID = /^(ek|gcal)-[0-9a-f]{32}$/;
const INSTANT = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?(Z|[+-](0\d|1[0-4]):[0-5]\d)$/;
const HEX16 = /^[0-9a-f]{16}$/;
const HEX32 = /^[0-9a-f]{32}$/;
const STATUSES = ["confirmed", "cancelled", "gone", "replaced", "purged"];
const RESPONSES = ["accepted", "tentative", "needsAction", "declined", "organizer"];
const TOMBSTONE_EMPTY = ["title", "startsAt", "endsAt", "calendar", "place", "link", "people", "uidHash"] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const opt = (v: unknown, ok: (v: unknown) => boolean) => v === undefined || ok(v);
const text = (max: number) => (v: unknown) => isStr(v) && v.trim() !== "" && v.length <= max;
const isDate = (v: unknown): v is string => isStr(v) && isValidISODate(v);

export const isMeetsrcId = (v: unknown): v is string => isStr(v) && ID.test(v);

/** A moment with its offset, on a real day. */
export function isInstant(v: unknown): v is string {
  if (!isStr(v)) return false;
  const m = INSTANT.exec(v);
  return m !== null && isDate(m[1]) && Number.isFinite(Date.parse(v));
}

/** A calendar copy is valid (sync, every local write). Unknown fields are allowed. */
export function validMeetsrc(r: unknown): r is MeetSrc {
  if (!isObj(r) || !isMeetsrcId(r.id)) return false;
  if ((r.kind !== "ek" && r.kind !== "gcal") || !r.id.startsWith(`${r.kind}-`)) return false;
  if (!STATUSES.includes(r.status as string)) return false;
  if (!opt(r.createdAt, isDate)) return false;
  if (!opt(r.updatedAt, (v) => typeof v === "number" && Number.isSafeInteger(v) && v > 0)) return false;
  if (r.status === "purged") return TOMBSTONE_EMPTY.every((k) => r[k] === undefined);
  const when = r.allDay === true ? isDate : isInstant;
  return (
    opt(r.allDay, (v) => typeof v === "boolean") &&
    text(MEETSRC_LIMITS.title)(r.title) &&
    when(r.startsAt) &&
    opt(r.endsAt, when) &&
    text(MEETSRC_LIMITS.calendar)(r.calendar) &&
    opt(r.cal, (v) => isStr(v) && HEX16.test(v)) &&
    opt(r.uidHash, (v) => isStr(v) && HEX32.test(v)) &&
    opt(r.place, (v) => isStr(v) && v.length <= MEETSRC_LIMITS.place) &&
    opt(r.link, isMeetingLink) &&
    opt(r.people, (v) => Array.isArray(v) && v.length <= MEETSRC_LIMITS.people && v.every(text(MEETSRC_LIMITS.person))) &&
    RESPONSES.includes(r.myResponse as string) &&
    opt(r.missed, (v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MEETSRC_LIMITS.missed) &&
    opt(r.inPerson, (v) => typeof v === "boolean") &&
    opt(r.privateOnDue, (v) => typeof v === "boolean") &&
    opt(r.recurring, (v) => typeof v === "boolean")
  );
}

/** The content-free tombstone of a calendar copy (an old event, or a calendar she stopped using). */
export function meetsrcTombstone(s: Pick<MeetSrc, "id" | "kind" | "createdAt">): MeetSrc {
  return { id: s.id, kind: s.kind, status: "purged", ...(s.createdAt ? { createdAt: s.createdAt } : {}) } as MeetSrc;
}

/** The ids that go with a calendar copy: its meeting's and its suggestion's (one per event, everywhere). */
export const meetingIdOf = (srcId: string) => `m-${srcId}`;
export const suggestionIdOf = (srcId: string) => `s-${srcId}`;
