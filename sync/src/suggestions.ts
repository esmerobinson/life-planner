// Suggestions (Meetings Phase 2, 1 Dec 2026; design: meetings-design.md 4.4). A meeting Esmeworld
// found but she hasn't said yes to, waiting on Home for Accept / Edit / Dismiss, in the synced
// table `suggestions`. In Phase 2 they come only from calendar invites she hasn't answered
// (`via: "invite"`): the row then points at the calendar copy (`src`, meetsrc.ts) and holds no
// words of its own. Phase 3 (chats, email) adds suggestions with their own title, day and snippet.
// ONE writer per row: whoever finds it makes it once (her Mac, for an Apple Calendar invite); after
// that only her devices change it (accepted, dismissed).
//
//   { id, updatedAt, createdAt, kind "new" | "change" | "cancel", via "invite" | "whatsapp" | "email",
//     status "waiting" | "accepted" | "dismissed" | "expired" | "purged",
//     src? { table: "meetsrc", id }   (an invite: needed)
//     label? ≤ 60 ("Invite · Work"), meetingId? (the meeting Accept made), reason?, decidedAt?,
//     expiresAt?,
//     title?, date?, start?, end?, place?, link?, people?, snippet?   (Phase 3: needed without src) }
//
// A purged row is a content-free tombstone. Unknown fields are allowed. The app checks the same
// rules (hub/src/domain/suggestions.ts); both are tested against sync/shared/suggestionRows.ts.
// Suggestions never reach Due (only accepted meetings do).

import { isMeetingDate, isMeetingLink, isMeetingTime, MEETING_LIMITS } from "./meetings";

export const SUGGESTIONS_TABLE = "suggestions";

export const SUGGESTION_LIMITS = { title: 120, label: 60, place: 200, people: 8, person: 60, snippet: 140 } as const;
export const SUGGESTION_STATUSES = ["waiting", "accepted", "dismissed", "expired", "purged"] as const;
export const SUGGESTION_KINDS = ["new", "change", "cancel"] as const;
export const SUGGESTION_VIAS = ["invite", "whatsapp", "email"] as const;
export const SUGGESTION_REASONS = ["not-meeting", "not-going", "have-it", "never-chat"] as const;

/** What a purged row never holds. */
export const SUGGESTION_TOMBSTONE_EMPTY = ["title", "date", "start", "end", "place", "link", "people", "snippet", "label"] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const opt = (v: unknown, ok: (v: unknown) => boolean) => v === undefined || ok(v);
const text = (max: number) => (v: unknown) => isStr(v) && v.trim() !== "" && v.length <= max;
const oneOf = (list: readonly string[]) => (v: unknown) => (list as readonly unknown[]).includes(v);
const anId = (v: unknown) => isStr(v) && v !== "" && v.length <= MEETING_LIMITS.id;

/** A suggestions row is well formed. */
export function validSuggestionRow(r: unknown, id: string): boolean {
  if (!isObj(r) || r.id !== id || !anId(r.id)) return false;
  if (!oneOf(SUGGESTION_STATUSES)(r.status) || !oneOf(SUGGESTION_KINDS)(r.kind) || !oneOf(SUGGESTION_VIAS)(r.via)) return false;
  if (!isMeetingDate(r.createdAt)) return false;
  if (!opt(r.updatedAt, (v) => typeof v === "number" && Number.isSafeInteger(v) && v > 0)) return false;
  if (!opt(r.src, (v) => isObj(v) && v.table === "meetsrc" && anId(v.id))) return false;
  if (!opt(r.meetingId, anId) || !opt(r.reason, oneOf(SUGGESTION_REASONS))) return false;
  if (!opt(r.decidedAt, isMeetingDate) || !opt(r.expiresAt, isMeetingDate)) return false;
  if (r.status === "purged") return SUGGESTION_TOMBSTONE_EMPTY.every((k) => r[k] === undefined);
  // An invite's words are its calendar copy's; anything else carries its own.
  if (r.via === "invite" ? r.src === undefined : r.title === undefined || r.date === undefined) return false;
  return (
    opt(r.title, text(SUGGESTION_LIMITS.title)) &&
    opt(r.date, isMeetingDate) &&
    opt(r.start, isMeetingTime) &&
    opt(r.end, isMeetingTime) &&
    opt(r.label, text(SUGGESTION_LIMITS.label)) &&
    opt(r.place, (v) => isStr(v) && v.length <= SUGGESTION_LIMITS.place) &&
    opt(r.link, isMeetingLink) &&
    opt(r.people, (v) => Array.isArray(v) && v.length <= SUGGESTION_LIMITS.people && v.every(text(SUGGESTION_LIMITS.person))) &&
    opt(r.snippet, (v) => isStr(v) && v.length <= SUGGESTION_LIMITS.snippet)
  );
}
