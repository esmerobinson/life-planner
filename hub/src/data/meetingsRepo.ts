// Meetings (Meetings Phase 1): adding, editing, the Bin. Every write goes through the change
// tracker (data/changeTracking.ts), which checks the row (domain/meetings.ts validMeeting) and marks
// it to sync. Emptying the Bin (repo.ts emptyBin) turns binned meetings into content-free tombstones.

import { db } from "./db";
import { newId } from "../domain/ids";
import { MEETING_LIMITS } from "../domain/meetings";
import type { AreaId, ISODate, Meeting } from "../domain/types";

/** What she fills in: the rest (id, status, dates) is the app's. */
export type MeetingInput = Pick<Meeting, "title" | "date" | "start" | "how"> &
  Partial<Pick<Meeting, "end" | "place" | "link" | "people" | "notes" | "travelMin" | "readyMin" | "tz" | "alerts">> & { areaId?: AreaId };

/** An edit: a field given as undefined is removed. */
export type MeetingPatch = Partial<{ [K in keyof MeetingInput]: MeetingInput[K] | undefined }>;

const OPTIONAL_TEXT = ["end", "place", "link", "notes", "tz"] as const;

/** A link typed without its start ("meet.example.com/x") gets https://. */
export function withHttps(link: string): string {
  const t = link.trim();
  if (t === "" || /^https:\/\//i.test(t)) return t;
  return `https://${t.replace(/^http:\/\//i, "")}`;
}

/** What she typed, tidied: trimmed, blanks left out, a link given https://, at most 8 people. */
function tidy<T extends MeetingPatch>(input: T): T {
  const out: Record<string, unknown> = { ...input };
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

/** Edits a meeting that is on (not in the Bin). A field given as undefined is removed. */
export async function updateMeeting(id: string, patch: MeetingPatch, _today: ISODate): Promise<void> {
  await db.transaction("rw", db.meetings, async () => {
    const m = await db.meetings.get(id);
    if (!m || (m.status !== "on" && m.status !== "cancelled")) return;
    const { updatedAt: _u, ...rest } = m;
    await db.meetings.put(compact({ ...rest, ...tidy(patch) }) as Meeting);
  });
}

export async function getMeeting(id: string): Promise<Meeting | undefined> {
  return db.meetings.get(id);
}

/** Her meetings (not in the Bin), soonest first. */
export async function listMeetings(): Promise<Meeting[]> {
  const all = await db.meetings.toArray();
  return all
    .filter((m) => m.status === "on" || m.status === "cancelled")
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

/** Binned meetings, newest deletion first. */
export async function listMeetingBin(): Promise<Meeting[]> {
  const bin = await db.meetings.where("status").equals("deleted").toArray();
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
