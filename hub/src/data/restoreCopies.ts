// Bug #50: to-dos and goals restored by a Replace are held, then settled once (design:
// esmeworld-notes reports/restore-merge-50.md).
//
// - A Replace notes every restored to-do and goal, with the stamp it was restored with
//   (`restoreHeld`, this device only: syncMeta never syncs and is never in a backup).
// - Until this device's next full pull has finished, a held row is never sent (sync/engine.ts).
// - When the server's copy of a held row arrives: if it is newer than the restored stamp AND she
//   edited the row here since the Replace, the server's row is kept exactly as it is and hers is
//   kept here as an "Older copy from your backup". Nothing is merged, so nothing can be repeated,
//   made too long or made invalid, and a Bin or emptied status from another device stays.
// - She chooses: Use this copy (it becomes the row, a normal edit that syncs; the version it
//   replaces is kept as a copy in turn) or Remove this copy.
// - Pictures a copy shows count as still shown, so no photo sweep deletes them.

import { db, type HubDB } from "./db";
import { shownPictureIds } from "../domain/page";
import type { Goal, Item } from "../domain/types";

export type HeldTable = "items" | "goals";
export const HELD_TABLES: readonly HeldTable[] = ["items", "goals"];

/** Per table, per restored id: the stamp it was restored with. */
export type Held = Record<HeldTable, Record<string, number>>;

export const HELD_KEY = "restoreHeld";
export const COPIES_KEY = "restoreCopies";

export interface RestoreCopy {
  /** This copy's own id. */
  key: string;
  table: HeldTable;
  id: string;
  /** The row exactly as it was here (her words), never sent by itself. */
  row: Item | Goal;
  /** When it was kept (epoch ms, this device's clock). */
  keptAt: number;
  /** "backup": her restored row, edited after the Replace. "replaced": the version Use this copy replaced. */
  from: "backup" | "replaced";
}

/** Placeholder wording (Esme's call). */
export const COPY_LABEL: Record<RestoreCopy["from"], string> = {
  backup: "Older copy from your backup",
  replaced: "Version you replaced",
};

const isHeld = (v: unknown): v is Held =>
  typeof v === "object" && v !== null && HELD_TABLES.every((t) => typeof (v as Record<string, unknown>)[t] === "object");

/** The held rows (inside the caller's transaction if it includes syncMeta), or null when none. */
export async function readHeld(d: HubDB): Promise<Held | null> {
  const v = (await d.syncMeta.get(HELD_KEY))?.value;
  return isHeld(v) ? v : null;
}

/** Stores the held rows; an empty set is removed. Inside the caller's transaction. */
export async function writeHeld(d: HubDB, held: Held | null): Promise<void> {
  if (!held || HELD_TABLES.every((t) => Object.keys(held[t]).length === 0)) await d.syncMeta.delete(HELD_KEY);
  else await d.syncMeta.put({ key: HELD_KEY, value: held });
}

/** Every copy, oldest first (inside the caller's transaction if it includes syncMeta). */
export async function listRestoreCopies(d: HubDB = db): Promise<RestoreCopy[]> {
  const v = (await d.syncMeta.get(COPIES_KEY))?.value;
  return Array.isArray(v) ? (v as RestoreCopy[]) : [];
}

/** Adds a copy. Inside the caller's transaction, which must include syncMeta. */
export async function keepRestoreCopy(d: HubDB, copy: Omit<RestoreCopy, "key" | "keptAt">): Promise<void> {
  const list = await listRestoreCopies(d);
  list.push({ ...copy, key: crypto.randomUUID(), keptAt: Date.now() });
  await d.syncMeta.put({ key: COPIES_KEY, value: list });
}

async function writeCopies(d: HubDB, list: RestoreCopy[]) {
  if (list.length === 0) await d.syncMeta.delete(COPIES_KEY);
  else await d.syncMeta.put({ key: COPIES_KEY, value: list });
}

/** Forgets one copy. The to-do or goal is unchanged. */
export async function removeRestoreCopy(key: string, d: HubDB = db): Promise<void> {
  await d.transaction("rw", d.syncMeta, async () => {
    await writeCopies(d, (await listRestoreCopies(d)).filter((c) => c.key !== key));
  });
}

/**
 * The copy becomes the to-do or goal: a normal local edit (stamped now, so it syncs and wins).
 * The version it replaces is kept as a copy ("replaced") unless it is the same, so this choice
 * loses nothing either. Throws (nothing changed) if the copy can't be saved.
 */
export async function applyRestoreCopy(key: string, d: HubDB = db): Promise<void> {
  await d.transaction("rw", d.items, d.goals, d.syncMeta, async () => {
    const list = await listRestoreCopies(d);
    const copy = list.find((c) => c.key === key);
    if (!copy) return;
    const table = d.table(copy.table);
    const now = (await table.get(copy.id)) as Item | Goal | undefined;
    const { updatedAt: _u, ...row } = copy.row;
    await table.put(row); // tracked: validated, stamped now and marked to send
    const rest = list.filter((c) => c.key !== key);
    if (now && !sameRow(now, copy.row)) rest.push({ key: crypto.randomUUID(), table: copy.table, id: copy.id, row: now, keptAt: Date.now(), from: "replaced" });
    await writeCopies(d, rest);
  });
}

/** The copies of one to-do or goal. */
export async function copiesOf(table: HeldTable, id: string, d: HubDB = db): Promise<RestoreCopy[]> {
  return (await listRestoreCopies(d)).filter((c) => c.table === table && c.id === id);
}

/**
 * The pictures the copies show, from the stored `restoreCopies` value (they count as still shown:
 * data/photoPurge.ts, repo.ts, sync/engine.ts). Not async on purpose: the callers read the row
 * themselves, since one more awaited async layer loses Dexie's transaction there.
 */
export function copyPictureIds(stored: { value: unknown } | undefined): string[] {
  const list = Array.isArray(stored?.value) ? (stored.value as RestoreCopy[]) : [];
  return list.flatMap((c) => shownPictureIds(c.row as { notes?: string; didPhotos?: Item["didPhotos"] }));
}

/** Two rows hold the same thing (their stamps aside). */
export function sameRow(a: object, b: object): boolean {
  const { updatedAt: _a, ...x } = a as { updatedAt?: number };
  const { updatedAt: _b, ...y } = b as { updatedAt?: number };
  return stable(x) === stable(y);
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}
