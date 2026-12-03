// Meetings (Meetings Phase 1): adding, editing, the Bin. Every write goes through the change
// tracker (data/changeTracking.ts), which checks the row (domain/meetings.ts validMeeting) and marks
// it to sync. Emptying the Bin (repo.ts emptyBin) turns binned meetings into content-free tombstones.

// Meetings Phase 2 (1 Dec 2026): a meeting imported from a calendar is stored as only HER changes;
// every read here gives its view (domain/meetings.ts meetingView: the calendar copy with her
// changes on top), and an edit of one stores only what differs from the calendar (overridesOf).

import { db } from "./db";
import { newId } from "../domain/ids";
import { deviceZone, meetingView, MEETING_LIMITS, overridesOf, type MeetingView } from "../domain/meetings";
import type { AreaId, ISODate, Meeting, MeetSrc } from "../domain/types";

/** What she fills in: the rest (id, status, dates) is the app's. */
export type MeetingInput = Pick<Meeting, "title" | "date" | "start" | "how"> &
  Partial<Pick<Meeting, "end" | "place" | "link" | "people" | "notes" | "travelMin" | "readyMin" | "tz" | "alerts" | "privateOnDue">> & { areaId?: AreaId };

/** An edit: a field given as undefined is removed. */
export type MeetingPatch = Partial<{ [K in keyof MeetingInput]: MeetingInput[K] | undefined }>;

const OPTIONAL_TEXT = ["end", "place", "link", "notes", "tz"] as const;

/** A link typed without its start ("meet.example.com/x") gets https://. */
export function withHttps(link: string): string {
  const t = link.trim();
  if (t === "" || /^https:\/\//i.test(t)) return t;
  return `https://${t.replace(/^http:\/\//i, "")}`;
}

/** Never taken from an edit: the app's own fields, and a view's (meetingView) extras. */
const NOT_EDITABLE = [
  "id", "src", "status", "createdAt", "updatedAt", "deletedAt", "fromSuggestion", "keepDespiteCancel", "stillOn", "allDay",
  "from", "cal", "upstream",
] as const;

/** What she typed, tidied: trimmed, blanks left out, a link given https://, at most 8 people. */
export function tidy<T extends MeetingPatch>(input: T): T {
  const out: Record<string, unknown> = { ...input };
  for (const k of NOT_EDITABLE) delete out[k];
  if (typeof out.title === "string") out.title = out.title.trim();
  for (const k of OPTIONAL_TEXT) {
    if (!(k in out)) continue;
    const v = out[k];
    const t = typeof v === "string" ? (k === "link" ? withHttps(v) : k === "notes" ? v.trimEnd() : v.trim()) : undefined;
    out[k] = t ? t : undefined;
  }
  if ("people" in out) {
    const list = Array.isArray(out.people) ? (out.people as string[]).map((p) => p.trim()).filter(Boolean).slice(0, MEETING_LIMITS.people) : [];
    out.people = list.length ? list : undefined;
  }
  return out as T;
}

/** Drops keys whose value is undefined (a row never stores them). */
function compact<T extends object>(row: T): T {
  return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as T;
}

/** Adds a meeting (area Admin unless chosen). Throws, storing nothing, when it isn't one. */
export async function createMeeting(input: MeetingInput, today: ISODate): Promise<Meeting> {
  const row = compact({ areaId: "admin" as AreaId, ...tidy(input), id: newId(), status: "on" as const, createdAt: today }) as Meeting;
  await db.meetings.add(row);
  return (await db.meetings.get(row.id)) ?? row; // as stored, with its updatedAt
}

/**
 * Edits a meeting that is on (not in the Bin). A field given as undefined is removed. For one
 * imported from a calendar only what differs from the calendar is kept (her day and time together).
 */
export async function updateMeeting(id: string, patch: MeetingPatch, _today: ISODate, zone: string = deviceZone()): Promise<void> {
  await db.transaction("rw", db.meetings, db.meetsrc, async () => {
    const m = await db.meetings.get(id);
    if (!m || (m.status !== "on" && m.status !== "cancelled")) return;
    const { updatedAt: _u, ...rest } = m;
    let changes: Partial<Meeting> = tidy(patch);
    if (m.src) {
      const view = meetingView(m, await db.meetsrc.get(m.src.id), zone);
      if (!view?.cal) return; // its calendar copy isn't here: nothing to compare with
      const edited = { ...view, ...changes };
      changes = { ...changes, ...overridesOf(edited, view.cal) };
    }
    await db.meetings.put(compact({ ...rest, ...changes }) as Meeting);
  });
}

/** Sets flags of hers on a meeting (Keep it, Still on): nothing else changes. */
async function setFlag(id: string, flag: Partial<Pick<Meeting, "keepDespiteCancel" | "stillOn">>): Promise<void> {
  await db.transaction("rw", db.meetings, async () => {
    const m = await db.meetings.get(id);
    if (!m || (m.status !== "on" && m.status !== "cancelled")) return;
    const { updatedAt: _u, ...rest } = m;
    await db.meetings.put({ ...rest, ...flag });
  });
}

/** "Keep it": the calendar cancelled it (or she declined it there), and she is going anyway. */
export const keepMeeting = (id: string) => setFlag(id, { keepDespiteCancel: true });

/** "Still on": it went from the calendar without a cancellation, and it is still on. */
export const stillOnMeeting = (id: string) => setFlag(id, { stillOn: true });

/** The meetings rows as views (an imported one whose calendar copy isn't here is left out). */
async function viewsOf(rows: Meeting[], zone: string): Promise<MeetingView[]> {
  const ids = [...new Set(rows.flatMap((m) => (m.src ? [m.src.id] : [])))];
  const srcs = ids.length ? await db.meetsrc.bulkGet(ids) : [];
  const byId = new Map<string, MeetSrc>();
  srcs.forEach((s) => s && byId.set(s.id, s));
  return rows.map((m) => meetingView(m, m.src ? byId.get(m.src.id) : undefined, zone)).filter((v): v is MeetingView => v !== null);
}

/** One meeting as screens see it. */
export async function getMeeting(id: string, zone: string = deviceZone()): Promise<MeetingView | undefined> {
  const m = await db.meetings.get(id);
  return m ? (await viewsOf([m], zone))[0] : undefined;
}

/** Her meetings (not in the Bin), soonest first, as screens see them. */
export async function listMeetings(zone: string = deviceZone()): Promise<MeetingView[]> {
  const all = (await db.meetings.toArray()).filter((m) => m.status === "on" || m.status === "cancelled");
  return (await viewsOf(all, zone))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
}

/** Delete: it goes to the Bin (its Due reminders are cancelled on the next run). */
export async function deleteMeeting(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.meetings, async () => {
    const m = await db.meetings.get(id);
    if (!m || m.status === "deleted" || m.status === "purged") return;
    await db.meetings.put({ ...m, status: "deleted", deletedAt: today });
  });
}

/** Binned meetings, newest deletion first (an imported one whose calendar copy has gone is left out). */
export async function listMeetingBin(zone: string = deviceZone()): Promise<MeetingView[]> {
  const bin = await viewsOf(await db.meetings.where("status").equals("deleted").toArray(), zone);
  return bin.sort((a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? "") || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

export async function restoreMeetingFromBin(id: string): Promise<void> {
  await db.transaction("rw", db.meetings, async () => {
    const m = await db.meetings.get(id);
    if (!m || m.status !== "deleted") return;
    const { deletedAt: _d, ...rest } = m;
    await db.meetings.put({ ...rest, status: "on" });
  });
}

/** The tombstone of an emptied meeting: none of her words or times (repo.ts emptyBin). */
export function meetingTombstone(m: Meeting): Meeting {
  return { id: m.id, status: "purged", areaId: m.areaId, createdAt: m.createdAt } as Meeting;
}
