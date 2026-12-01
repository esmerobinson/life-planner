// Bug #50: after a Replace with an older backup, an edit to a restored to-do or goal must not wipe
// newer words the server has (written after the backup, e.g. on the phone). To-dos and goals are
// one shared row per id on every device, so a new device id (the journal's fix, bug #31) can't
// help. Instead:
//   - the Replace keeps the backup's own copy of each to-do and goal (the "base": what an edit
//     made here before the next pull was made on);
//   - until the first pull after the Replace has finished, a restored to-do or goal is not sent
//     (sync/engine.ts buildBatch), so its edit can't overwrite the server's newer copy unseen;
//   - when that pull brings a copy newer than the backup's, and it was edited here since the
//     Replace, the two are merged field by field against the base (mergeRestoredRow): whatever
//     only one side changed is taken from that side; notes both sides changed keep both texts;
//   - once the pull's last page is in, the base is forgotten and everything waiting is sent.

import { MAX_DONE_DATES } from "../domain/habits";
import type { Goal, Item } from "../domain/types";
import type { HubDB } from "./db";

/** syncMeta key: the rows a Replace put back, as the backup had them, until the next full pull. */
export const RESTORE_BASE_META = "restoreBase";

/** The tables whose restored rows are merged (one shared row per id on every device). */
export const MERGED_TABLES = ["items", "goals"] as const;
export type MergedTable = (typeof MERGED_TABLES)[number];

export interface RestoreBase {
  items: Record<string, Item>;
  goals: Record<string, Goal>;
}

/** The base to keep for a Replace with these rows. */
export function restoreBaseOf(items: readonly Item[], goals: readonly Goal[]): RestoreBase {
  return {
    items: Object.fromEntries(items.map((r) => [r.id, r])),
    goals: Object.fromEntries(goals.map((r) => [r.id, r])),
  };
}

/**
 * The base kept by the last Replace (undefined: none, or its pull has finished). Dexie's own
 * promise (no async wrapper), so it can be awaited inside a sync transaction without it
 * committing early.
 */
export function readRestoreBase(db: HubDB): PromiseLike<RestoreBase | undefined> {
  return db.syncMeta.get(RESTORE_BASE_META).then((row) => {
    const v = row?.value as Partial<RestoreBase> | undefined;
    if (!v || typeof v !== "object") return undefined;
    return { items: v.items ?? {}, goals: v.goals ?? {} };
  });
}

/** The base row for a table and id, when that row was restored and not pulled since. */
export function restoredRow(base: RestoreBase | undefined, table: string, id: string): Record<string, unknown> | undefined {
  if (!base || !(MERGED_TABLES as readonly string[]).includes(table)) return undefined;
  return (base[table as MergedTable] as unknown as Record<string, Record<string, unknown>>)[id];
}

/** JSON with object keys sorted, so two equal values always compare equal. */
function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : x,
  );
}
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/**
 * Notes both sides changed: hers (written here after the Replace) first, then the newer words
 * from the server, so neither is lost. A plain blank line between them (WORDING/LAYOUT PROVISIONAL).
 */
export function joinNotes(mine: string, theirs: string): string {
  if (mine.trim() === "") return theirs;
  if (theirs.trim() === "" || mine.includes(theirs)) return mine;
  if (theirs.includes(mine)) return theirs;
  return `${mine}\n\n${theirs}`;
}

/**
 * Merges this device's copy of a restored row (`local`, edited since the Replace) with the
 * server's newer copy (`server`), field by field against the backup's copy (`base`). A field only
 * one side changed takes that side's value. A field both changed: notes keep both texts (her
 * words first), habit ticks keep every day ticked on either, anything else keeps hers (her latest
 * edit). `updatedAt` is left to the caller.
 */
export function mergeRestoredRow(
  base: Record<string, unknown>,
  local: Record<string, unknown>,
  server: Record<string, unknown>,
): Record<string, unknown> {
  const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(server)]);
  keys.delete("updatedAt");
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const b = base[k];
    const l = local[k];
    const s = server[k];
    let v: unknown;
    if (same(l, b)) v = s;
    else if (same(s, b) || same(l, s)) v = l;
    else if (k === "notes" && typeof l === "string" && typeof s === "string") v = joinNotes(l, s);
    else if (k === "doneDates" && Array.isArray(l) && Array.isArray(s)) v = [...new Set([...l, ...s] as string[])].sort().slice(-MAX_DONE_DATES);
    else v = l;
    if (v !== undefined) out[k] = v;
  }
  return out;
}
