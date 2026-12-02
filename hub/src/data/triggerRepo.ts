// Triggers' reads and writes (journal/triggers.ts): sealed journal rows of the kind "trigger",
// written only through journalRepo's confirmed-key gate (triggerRows), like every journal kind.
//
// Each entry is a group of VERSION rows `trigger:<filed day>:<tid>_<deviceId>_<vid>` (the
// highlight id shape). The routine forms' rules (journal/routine.ts mergeVersions), per entry:
// - A box session (from the first change with nothing unsaved) writes ONE new version, its own row,
//   rewritten while she goes on; it names the versions she had in front of her (`seen`) and
//   replaces only those. No device ever writes over another device's row; another device's
//   version she never saw stays listed under the entry until she uses or removes it.
// - Delete is a tombstone (`deleted`) naming every version she could see. A tombstone nothing has
//   replaced or set aside holds the entry deleted, even under a newer version from a device that
//   hadn't seen it (the therapy homework rule, privacy review I1): that version is listed for her
//   to use (which brings the entry back) or remove, and until then nothing of the entry is anywhere
//   (the tab's weeks, the weekly review's count, Together).
// - Device ids: always this device's current id (restore-safe, bug #31); a session row under a
//   former id is never written again, its words move into a new version that replaces it.

import { db } from "./db";
import { CANT_OPEN, triggerRows } from "./journalRepo";
import { ownDevices } from "./deviceIds";
import type { ISODate, JournalRow } from "../domain/types";
import type { JournalKey } from "../journal/crypto";
import { mergeVersions, names, seenToken, type FormDay, type FormVersion, type RawVersion } from "../journal/routine";
import {
  carryingDays, dayOfWhen, EMPTY_TRIGGER, isTriggerEntry, TRIGGER_RULES, triggerFields, triggerFilled, type TriggerEntry, type TriggerFields,
} from "../journal/triggers";

export type { TriggerFields };

/** Thrown for words longer than a box holds (nothing is written). */
export const TRIGGER_TOO_LONG = "That's too long to save. Nothing was changed.";

/** One entry as the tab, the weekly review and Together see it. */
export interface TriggerView extends FormDay<TriggerFields> {
  /** The entry's id, `trigger:<filed day>:<16 hex>`. */
  tid: string;
  /** The day it was first written (in its id; never moves). */
  filed: ISODate;
  /** The day it belongs to: the app day (3am rule) of its moment. While deleted: the filed day. */
  day: ISODate;
  /** Deleted, with a version from another device still listed (`others`) for her to choose. */
  deleted?: true;
}

/** What a box session writes: its entry, its own row once it has one, what it replaces. */
export interface TriggerSession {
  tid: string;
  version?: string;
  seen: string[];
  settled: string[];
}

const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** A new entry's id, filed under the app day it is first written. */
export const newTriggerId = (today: ISODate): string => `trigger:${today}:${hex(8)}`;

const TID = /^trigger:(\d{4}-\d{2}-\d{2}):[0-9a-f]{16}$/;
const filedOf = (tid: string): ISODate => {
  const m = TID.exec(tid);
  if (!m) throw new Error("That isn't a trigger entry.");
  return m[1]!;
};
const tidOf = (row: JournalRow): string => row.id.slice(0, `trigger:${row.date}:`.length + 16);
const deviceOf = (row: JournalRow): string => {
  const rest = row.id.slice(`trigger:${row.date}:`.length + 17);
  return rest.slice(0, rest.lastIndexOf("_"));
};

/** Whether an entry shows anywhere (the tab's weeks, counts, Together): not deleted, something in it. */
export const triggerShows = (v: Pick<TriggerView, "fields" | "deleted">): boolean => !v.deleted && triggerFilled(v.fields);

async function openGroup(jk: JournalKey, rows: JournalRow[]): Promise<{ versions: RawVersion<TriggerFields>[]; unreadable: number }> {
  const versions: RawVersion<TriggerFields>[] = [];
  let unreadable = 0;
  for (const row of rows) {
    const o = await triggerRows.open(jk, row);
    if (o.state !== "ok") {
      unreadable++;
      continue;
    }
    const e = o.entry;
    versions.push({ id: row.id, date: row.date, device: deviceOf(row), fields: triggerFields(e), submittedAt: null, at: e.at, seen: e.seen ?? [], settled: e.settled ?? [] });
  }
  return { versions, unreadable };
}

function mergeGroup(tid: string, versions: RawVersion<TriggerFields>[], unreadable: number): TriggerView {
  const filed = filedOf(tid);
  const replaced = names(versions.flatMap((v) => v.seen));
  const setAside = names(versions.flatMap((v) => [...v.seen, ...(v.settled ?? [])]));
  const tomb = versions.filter((v) => v.fields.deleted && !setAside(v)).sort((a, b) => b.at - a.at || b.id.localeCompare(a.id))[0];
  if (!tomb) {
    const m = mergeVersions(versions, unreadable, TRIGGER_RULES);
    const deleted = !!m.fields.deleted;
    return { ...m, tid, filed, day: m.id && !deleted ? dayOfWhen(m.fields.when) : filed, ...(deleted ? { deleted: true as const } : {}) };
  }
  // Every other live version with something in it, listed as the box lists other versions.
  const rest = mergeVersions(versions.filter((v) => !v.fields.deleted && !replaced(v)), 0, TRIGGER_RULES);
  const others: FormVersion<TriggerFields>[] = [...(rest.id ? [rest as FormVersion<TriggerFields>] : []), ...rest.others]
    .filter((v) => triggerFilled(v.fields))
    .map(({ id, date, device, fields, submittedAt, doneOn, at, seen }) => ({ id, date, device, fields, submittedAt, doneOn, at, seen }));
  return {
    id: tomb.id, date: tomb.date, device: tomb.device, fields: { ...EMPTY_TRIGGER, deleted: true }, submittedAt: null, doneOn: null, at: tomb.at,
    seen: [seenToken(tomb)], settledTokens: tomb.settled ?? [], done: false, others, unreadable, tid, filed, day: filed, deleted: true,
  };
}

/**
 * Every entry here (one per id), newest moment first: those that show, those deleted with another
 * device's version still listed, and those with a row this device can't open (`unreadable`). An
 * entry deleted for good, or emptied, is left out.
 */
export async function listTriggers(jk: JournalKey): Promise<TriggerView[]> {
  const groups = new Map<string, JournalRow[]>();
  for (const row of await db.journal.where("kind").equals("trigger").toArray()) {
    const tid = tidOf(row);
    groups.set(tid, [...(groups.get(tid) ?? []), row]);
  }
  const out: TriggerView[] = [];
  for (const [tid, rows] of groups) {
    const { versions, unreadable } = await openGroup(jk, rows);
    const v = mergeGroup(tid, versions, unreadable);
    if (triggerShows(v) || v.others.length > 0 || v.unreadable > 0) out.push(v);
  }
  return out.sort((a, b) => b.fields.when - a.fields.when || b.tid.localeCompare(a.tid));
}

/** One entry (an empty view when nothing of it is here yet). */
export async function readTrigger(jk: JournalKey, tid: string): Promise<TriggerView> {
  const filed = filedOf(tid);
  const rows = (await db.journal.where("date").equals(filed).toArray()).filter((r) => r.kind === "trigger" && r.id.startsWith(`${tid}_`));
  const { versions, unreadable } = await openGroup(jk, rows);
  return mergeGroup(tid, versions, unreadable);
}

/** The entries that show (not deleted, something written), for counts. */
export async function shownTriggers(jk: JournalKey): Promise<TriggerView[]> {
  return (await listTriggers(jk)).filter(triggerShows);
}

// ---- writes ---------------------------------------------------------------------------------------

/** Saves go one at a time (a quick second save is written over the first, never beside it). */
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(op: () => Promise<T>): Promise<T> {
  const next = queue.then(op, op);
  queue = next.catch(() => undefined);
  return next;
}

async function atOf(jk: JournalKey, id: string): Promise<number | null> {
  const row = await db.journal.get(id);
  const o = row ? await triggerRows.open(jk, row) : null;
  return o?.state === "ok" ? o.entry.at : null;
}

async function wontOpen(jk: JournalKey, id: string): Promise<boolean> {
  const row = await db.journal.get(id);
  return !!row && (await triggerRows.open(jk, row)).state !== "ok";
}

/** The newest stamp a list of tokens names (a bare id: that row's stamp now). */
async function newestNamed(jk: JournalKey, tokens: string[]): Promise<number> {
  let named = 0;
  for (const t of tokens) {
    const cut = t.lastIndexOf("@");
    const stamp = cut > 0 ? Number(t.slice(cut + 1)) : NaN;
    const at = Number.isFinite(stamp) ? stamp : ((await atOf(jk, t)) ?? 0);
    if (at > named) named = at;
  }
  return named;
}

async function writeVersion(
  jk: JournalKey, deviceId: string, session: TriggerSession, fields: TriggerFields, opts: { fresh?: boolean; at?: number } = {},
): Promise<string> {
  const { tid } = session;
  const filed = filedOf(tid);
  const { current: device, former } = await ownDevices(deviceId);
  const prefix = `${tid}_${device}_`;
  const v = opts.fresh ? undefined : session.version;
  const own = !!v && v.startsWith(prefix);
  if (v && !own && !former.some((f) => v.startsWith(`${tid}_${f}_`))) throw new Error("Only this device's own version can be changed here.");
  const id = own ? v! : `${prefix}${hex(4)}`;
  if (await wontOpen(jk, id)) throw new Error(CANT_OPEN); // never written over (bug #20)
  // A session row under a former id is replaced only as it is now (bug #60), by every later save too.
  if (v && !own) {
    const carriedAt = await atOf(jk, v);
    const t = carriedAt === null ? null : seenToken({ id: v, at: carriedAt });
    if (t && !session.seen.includes(t)) session.seen.push(t);
  }
  const seen = session.seen.filter((x) => x !== id && !x.startsWith(`${id}@`)).slice(-64);
  const settled = session.settled.filter((x) => x !== id && !x.startsWith(`${id}@`)).slice(-64);
  // Strictly newer than this row's last write and than every version it names (which one shows
  // never depends on the clock).
  const prevRow = await db.journal.get(id);
  const prev = prevRow ? await triggerRows.open(jk, prevRow) : null;
  const prevAt = prev?.state === "ok" ? prev.entry.at : 0;
  // The days its own row carried stay carried (a moment moved twice never drops the day between).
  const prevDays = prev?.state === "ok" ? prev.entry.days : [];
  const now = Date.now();
  const at = opts.at ?? Math.max(now, prevAt + 1, (await newestNamed(jk, [...seen, ...settled])) + 1);
  // An emptied version carries no days (nothing of it goes anywhere).
  const body = fields.deleted
    ? { ...EMPTY_TRIGGER, deleted: true as const }
    : { ...triggerFields(fields), days: triggerFilled(fields) ? carryingDays({ ...fields, days: [...prevDays, ...fields.days] }, now) : [] };
  const entry: TriggerEntry = { v: 1, ...body, submittedAt: null, at, ...(seen.length ? { seen } : {}), ...(settled.length ? { settled } : {}) };
  if (!isTriggerEntry(entry)) throw new Error(TRIGGER_TOO_LONG);
  await triggerRows.write(jk, [await triggerRows.seal(jk, filed, id.slice(`trigger:${filed}:`.length), entry)]);
  if (!opts.fresh) session.version = id;
  return id;
}

/**
 * Saves the entry as she goes: the session's own version (its row, or a new one), replacing only
 * what the session names. Returns the version's row id.
 */
export function saveTrigger(jk: JournalKey, deviceId: string, session: TriggerSession, fields: TriggerFields): Promise<string> {
  return oneAtATime(() => writeVersion(jk, deviceId, session, { ...fields, deleted: undefined }));
}

/**
 * Delete (she confirmed): a tombstone naming every version she could see (`seen`: the shown one,
 * every other version listed, and the box's own row by its bare id, as it is now). It is taken out
 * of Together on the next automatic run.
 */
export function deleteTrigger(jk: JournalKey, deviceId: string, tid: string, seen: string[]): Promise<string> {
  return oneAtATime(() => writeVersion(jk, deviceId, { tid, seen: [...new Set(seen)], settled: [] }, { ...EMPTY_TRIGGER, deleted: true }, { fresh: true }));
}

/**
 * Removes one listed version she confirmed: a new, empty version from this device (at 0, so it
 * never shows over the entry) that replaces only that version (and any with the same words).
 */
export function removeTriggerVersion(jk: JournalKey, deviceId: string, tid: string, version: FormVersion<TriggerFields>): Promise<string> {
  if (!version.id || version.seen.length === 0) return Promise.resolve("");
  return oneAtATime(() => writeVersion(jk, deviceId, { tid, seen: [...version.seen], settled: [] }, { ...EMPTY_TRIGGER }, { fresh: true, at: 0 }));
}
