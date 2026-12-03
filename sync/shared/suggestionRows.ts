// Suggestion rows both halves must judge the same way: the sync Worker (sync/src/suggestions.ts)
// and the app (hub/src/domain/suggestions.ts) each test their validators against these. Meetings
// Phase 2 owns the `suggestions` format (merge plan, review I5): the invite form is here; Phase 3's
// message form joins this file when it is rebased onto Phase 2. Made-up data only.

import { SRC_ID } from "./meetsrcRows.js";

/** A waiting invite (Phase 2: its words are its calendar copy's). */
export const GOOD_SUGGESTION: Record<string, unknown> = {
  id: "s-ek-0123456789abcdef0123456789abcdef",
  kind: "new",
  via: "invite",
  status: "waiting",
  src: { table: "meetsrc", id: SRC_ID },
  label: "Invite · Pretend Work",
  createdAt: "2026-12-01",
  updatedAt: 1,
};

const g = (p: Record<string, unknown>, drop: string[] = []) => {
  const row: Record<string, unknown> = { ...GOOD_SUGGESTION, ...p };
  for (const k of drop) delete row[k];
  return row;
};

export const VALID_SUGGESTIONS: [string, Record<string, unknown>][] = [
  ["a waiting invite", GOOD_SUGGESTION],
  ["accepted, with the meeting it made", g({ status: "accepted", meetingId: "m-ek-0123456789abcdef0123456789abcdef", decidedAt: "2026-12-01" })],
  ["dismissed, with a reason", g({ status: "dismissed", reason: "not-going", decidedAt: "2026-12-01" })],
  ["expired", g({ status: "expired", expiresAt: "2026-12-03" })],
  ["emptied (a tombstone)", { id: "s-1", kind: "new", via: "whatsapp", status: "purged", createdAt: "2026-12-01", reason: "not-meeting", decidedAt: "2026-12-01" }],
  ["a chat suggestion with its own words (Phase 3)", { id: "s-2", kind: "new", via: "whatsapp", status: "waiting", title: "Pretend lunch", date: "2026-12-04", start: "13:00", snippet: "lunch thursday at 1?", label: "WhatsApp · Bea", createdAt: "2026-12-01" }],
  ["a later version's field", g({ later: true })],
];

export const INVALID_SUGGESTIONS: [string, Record<string, unknown>][] = [
  ["an invite with no calendar copy", g({}, ["src"])],
  ["a chat suggestion with no title", { id: "s-2", kind: "new", via: "whatsapp", status: "waiting", date: "2026-12-04", createdAt: "2026-12-01" }],
  ["an unknown status", g({ status: "maybe" })],
  ["an unknown kind", g({ kind: "old" })],
  ["an unknown via", g({ via: "pigeon" })],
  ["no createdAt", g({}, ["createdAt"])],
  ["a source that isn't a calendar copy", g({ src: { table: "items", id: "x" } })],
  ["an unknown reason", g({ reason: "bored" })],
  ["a label over 60", g({ label: "l".repeat(61) })],
  ["a snippet over 140", { id: "s-2", kind: "new", via: "email", status: "waiting", title: "Pretend", date: "2026-12-04", snippet: "x".repeat(141), createdAt: "2026-12-01" }],
  ["a tombstone that keeps its label", { ...GOOD_SUGGESTION, status: "purged" }],
  ["an empty id", g({ id: "" })],
];
