// Suggestions (Meetings Phase 2, 1 Dec 2026): invites she hasn't answered, waiting on Home with
// Accept / Edit / Dismiss. Accept makes the meeting with the SAME id the Mac would give it if she
// accepted the invite in Calendar instead (domain/meetsrc.ts meetingIdOf), so one event is always
// one meeting. Accepting here doesn't reply to the sender (the card says so). Every write goes
// through the change tracker, which checks each row and marks it to sync.

import { db } from "./db";
import { calendarValues, deviceZone, overridesOf, type MeetingView } from "../domain/meetings";
import { meetingIdOf } from "../domain/meetsrc";
import { isWaitingInvite } from "../domain/suggestions";
import type { ISODate, Meeting, MeetSrc, Suggestion } from "../domain/types";
import { tidy, type MeetingPatch } from "./meetingsRepo";

/** A waiting invite as Home shows it: the suggestion and what its calendar copy says, on her clock. */
export interface WaitingSuggestion {
  suggestion: Suggestion;
  /** Its words (title, day, time, place…) from the calendar copy. */
  view: MeetingView;
}

/** Invites waiting for her, soonest first (none whose day is over: they expire by themselves). */
export async function listWaitingSuggestions(today: ISODate, zone: string = deviceZone()): Promise<WaitingSuggestion[]> {
  const waiting = await db.suggestions.where("status").equals("waiting").toArray();
  if (!waiting.length) return [];
  const srcIds = waiting.flatMap((s) => (s.src ? [s.src.id] : []));
  const srcs = new Map<string, MeetSrc>();
  (await db.meetsrc.bulkGet(srcIds)).forEach((r) => r && srcs.set(r.id, r));
  const meetings = new Set((await db.meetings.bulkGet(srcIds.map(meetingIdOf))).flatMap((m) => (m && m.status !== "purged" ? [m.id] : [])));
  const out: WaitingSuggestion[] = [];
  for (const s of waiting) {
    const src = s.src ? srcs.get(s.src.id) : undefined;
    const cal = src ? calendarValues(src, zone) : null;
    if (!src || !cal || !isWaitingInvite(s, src, cal.date, meetings.has(meetingIdOf(src.id)), today)) continue;
    const { allDay, ...fields } = cal;
    const view = {
      ...fields, id: s.id, areaId: "admin", status: "on", createdAt: s.createdAt,
      ...(allDay ? { allDay: true } : {}), from: { kind: src.kind, calendar: src.calendar }, cal: fields,
    } as MeetingView;
    out.push({ suggestion: s, view });
  }
  return out.sort((a, b) => a.view.date.localeCompare(b.view.date) || a.view.start.localeCompare(b.view.start) || a.suggestion.id.localeCompare(b.suggestion.id));
}

/**
 * Accept (or Edit, then save): the meeting is made from its calendar copy, with what she changed in
 * Edit kept as hers. Already made (the Mac imported it meanwhile): only the suggestion is marked.
 * Returns the meeting's id, or null when there is nothing to accept.
 */
export async function acceptSuggestion(id: string, today: ISODate, edits: MeetingPatch = {}, zone: string = deviceZone()): Promise<string | null> {
  return db.transaction("rw", db.suggestions, db.meetings, db.meetsrc, async () => {
    const s = await db.suggestions.get(id);
    if (!s || s.status !== "waiting" || !s.src) return null;
    const src = await db.meetsrc.get(s.src.id);
    const cal = src ? calendarValues(src, zone) : null;
    if (!src || !cal) return null;
    const meetingId = meetingIdOf(src.id);
    const have = await db.meetings.get(meetingId);
    edits = tidy(edits);
    if (!have || have.status === "purged" || have.status === "deleted") {
      const { allDay: _a, ...fields } = cal;
      const mine = overridesOf({ ...fields, ...edits } as Partial<Meeting>, fields);
      const row = Object.fromEntries(Object.entries({
        ...(have && have.status === "deleted" ? have : {}),
        ...edits, ...mine,
        id: meetingId, src: { table: "meetsrc" as const, id: src.id }, areaId: have?.areaId ?? "admin", status: "on" as const,
        createdAt: have?.createdAt ?? today, fromSuggestion: s.id, deletedAt: undefined, updatedAt: undefined,
      }).filter(([, v]) => v !== undefined && v !== "")) as unknown as Meeting;
      await db.meetings.put(row);
    }
    const { updatedAt: _u, ...rest } = s;
    await db.suggestions.put({ ...rest, status: "accepted", meetingId, decidedAt: today });
    return meetingId;
  });
}

/** Dismiss: it leaves Home (Undo brings it back). The calendar invite itself isn't answered. */
export async function dismissSuggestion(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.suggestions, async () => {
    const s = await db.suggestions.get(id);
    if (!s || s.status !== "waiting") return;
    const { updatedAt: _u, ...rest } = s;
    await db.suggestions.put({ ...rest, status: "dismissed", decidedAt: today });
  });
}

/** Undo a Dismiss: waiting again. */
export async function undoDismissSuggestion(id: string): Promise<void> {
  await db.transaction("rw", db.suggestions, async () => {
    const s = await db.suggestions.get(id);
    if (!s || s.status !== "dismissed") return;
    const { updatedAt: _u, decidedAt: _d, reason: _r, ...rest } = s;
    await db.suggestions.put({ ...rest, status: "waiting" });
  });
}
