// Suggestions (Meetings Phase 2, 1 Dec 2026; design: meetings-design.md 4.4, 7.1): the rules for a
// `suggestions` row, the same as the sync Worker's (sync/src/suggestions.ts; both are tested against
// sync/shared/suggestionRows.ts), and which ones wait on Home. No database import here.

import { isValidISODate } from "./dates";
import type { ISODate, MeetSrc, Suggestion } from "./types";
import { isMeetingLink, isMeetingTime, MEETING_LIMITS } from "./meetings";

export const SUGGESTION_LIMITS = { title: 120, label: 60, place: 200, people: 8, person: 60, snippet: 140 } as const;

const STATUSES = ["waiting", "accepted", "dismissed", "expired", "purged"];
const KINDS = ["new", "change", "cancel"];
const VIAS = ["invite", "whatsapp", "email"];
const REASONS = ["not-meeting", "not-going", "have-it", "never-chat"];
const TOMBSTONE_EMPTY = ["title", "date", "start", "end", "place", "link", "people", "snippet", "label"] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const opt = (v: unknown, ok: (v: unknown) => boolean) => v === undefined || ok(v);
const text = (max: number) => (v: unknown) => isStr(v) && v.trim() !== "" && v.length <= max;
const isDate = (v: unknown): v is string => isStr(v) && isValidISODate(v);
const anId = (v: unknown) => isStr(v) && v !== "" && v.length <= MEETING_LIMITS.id;

/** A suggestions row is valid (sync, every local write). Unknown fields are allowed. */
export function validSuggestion(r: unknown): r is Suggestion {
  if (!isObj(r) || !anId(r.id)) return false;
  if (!STATUSES.includes(r.status as string) || !KINDS.includes(r.kind as string) || !VIAS.includes(r.via as string)) return false;
  if (!isDate(r.createdAt)) return false;
  if (!opt(r.updatedAt, (v) => typeof v === "number" && Number.isSafeInteger(v) && v > 0)) return false;
  if (!opt(r.src, (v) => isObj(v) && v.table === "meetsrc" && anId(v.id))) return false;
  if (!opt(r.meetingId, anId) || !opt(r.reason, (v) => REASONS.includes(v as string))) return false;
  if (!opt(r.decidedAt, isDate) || !opt(r.expiresAt, isDate)) return false;
  if (r.status === "purged") return TOMBSTONE_EMPTY.every((k) => r[k] === undefined);
  if (r.via === "invite" ? r.src === undefined : r.title === undefined || r.date === undefined) return false;
  return (
    opt(r.title, text(SUGGESTION_LIMITS.title)) &&
    opt(r.date, isDate) &&
    opt(r.start, isMeetingTime) &&
    opt(r.end, isMeetingTime) &&
    opt(r.label, text(SUGGESTION_LIMITS.label)) &&
    opt(r.place, (v) => isStr(v) && v.length <= SUGGESTION_LIMITS.place) &&
    opt(r.link, isMeetingLink) &&
    opt(r.people, (v) => Array.isArray(v) && v.length <= SUGGESTION_LIMITS.people && v.every(text(SUGGESTION_LIMITS.person))) &&
    opt(r.snippet, (v) => isStr(v) && v.length <= SUGGESTION_LIMITS.snippet)
  );
}

/**
 * An invite still waiting for her on Home: waiting, its calendar copy here and still an unanswered
 * invite (she hasn't accepted or declined it in the calendar, it isn't cancelled or gone), its
 * meeting not already made, and its day not over (it expires by itself: never "missed").
 */
export function isWaitingInvite(s: Suggestion, src: MeetSrc | undefined, srcDay: ISODate | undefined, hasMeeting: boolean, today: ISODate): boolean {
  if (s.status !== "waiting" || s.via !== "invite" || !src || src.status !== "confirmed") return false;
  if (src.myResponse !== "needsAction" && src.myResponse !== "tentative") return false;
  if (hasMeeting || srcDay === undefined) return false;
  return srcDay >= today;
}
