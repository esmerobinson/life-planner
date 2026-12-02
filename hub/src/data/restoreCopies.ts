// Bug #50: to-dos and goals restored by a Replace are held, then settled once (design:
// esmeworld-notes reports/restore-merge-50.md).
//
// - A Replace notes every restored to-do and goal, with the stamp it was restored with
//   (`restoreHeld`, this device only: syncMeta never syncs and is never in a backup).
// - A held row is never sent until the server's copy of it has come in THIS device's pull after
//   the Replace (an old quarantined row never counts, fix round 1 I4), or that pull has ended
//   without one (sync/engine.ts).
// - When it comes: if it is newer than the restored stamp AND she edited the row here since the
//   Replace, the server's row is kept exactly as it is and hers is kept here as an "Older copy
//   from your backup". Nothing is merged, so nothing can be repeated, made too long or made
//   invalid, and a Bin or emptied status from another device stays.
// - If that pull's copy is one this version can't read, the row stays held ("waiting for an app
//   update"), shown to her, until an update reads it or she chooses to send hers (releaseHeld).
// - She chooses: Use this copy (it becomes the row, a normal edit that syncs; the version it
//   replaces is kept as a copy in turn), never over a to-do or goal in the Bin or emptied
//   (fix round 1 I3); or Remove this copy.
// - Copies keep no picture alive (fix round 1 I1): a picture another device emptied is emptied
//   here too, and the copy says "no longer available". A copy that goes (removed, expired after
//   30 days, past the newest 3 for its row, or its row emptied from the Bin here) notes its
//   pictures for the usual sweep, which deletes only what no to-do or goal shows.

import { db, type HubDB } from "./db";
import { pictureIds, shownPictureIds } from "../domain/page";
import type { FileRow, Goal, Item } from "../domain/types";
import { noteRemovedPhotos } from "./photoPurge";

export type HeldTable = "items" | "goals";
export const HELD_TABLES: readonly HeldTable[] = ["items", "goals"];

/**
 * Per table, per restored id: the stamp it was restored with. `quarantined`: held rows whose
 * server copy came in a pull after the Replace but can't be read by this version yet.
 */
export type Held = Record<HeldTable, Record<string, number>> & {
  quarantined?: Partial<Record<HeldTable, Record<string, true>>>;
};

export const HELD_KEY = "restoreHeld";
export const COPIES_KEY = "restoreCopies";
/** A copy is forgotten this long after it was kept. */
export const COPY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** The newest copies kept per to-do or goal. */
export const MAX_COPIES_PER_ROW = 3;

/** Placeholder wording (Esme's call): Use this copy over a to-do or goal in the Bin or emptied. */
export const COPY_OVER_BIN = "This is in the Bin or was emptied, so the copy was not used. Nothing was changed.";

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

/** Held rows waiting for an app update (their server copy can't be read yet). */
export async function waitingForUpdate(d: HubDB = db): Promise<{ table: HeldTable; id: string }[]> {
  const held = await readHeld(d);
  if (!held) return [];
  return HELD_TABLES.flatMap((table) =>
    Object.keys(held.quarantined?.[table] ?? {}).filter((id) => held[table][id] !== undefined).map((id) => ({ table, id })),
  );
}

/**
 * Her choice for a row waiting for an app update: send this device's version (it is no longer
 * held, so the next sync sends her edit; the unreadable copy stays in quarantine as before).
 */
export async function releaseHeld(table: HeldTable, id: string, d: HubDB = db): Promise<void> {
  await d.transaction("rw", d.syncMeta, async () => {
    const held = await readHeld(d);
    if (!held) return;
    delete held[table][id];
    if (held.quarantined?.[table]) delete held.quarantined[table]![id];
    await writeHeld(d, held);
  });
}

const fresh = (c: RestoreCopy, now: number) => c.keptAt + COPY_TTL_MS > now;
const stored = (v: unknown): RestoreCopy[] => (Array.isArray(v) ? (v as RestoreCopy[]) : []);

/** Every copy not yet expired, oldest first (inside the caller's transaction if it includes syncMeta). */
export async function listRestoreCopies(d: HubDB = db): Promise<RestoreCopy[]> {
  const now = Date.now();
  return stored((await d.syncMeta.get(COPIES_KEY))?.value).filter((c) => fresh(c, now));
}

/** The pictures a copy shows (its page's and its What I did photos). */
export const picturesOf = (c: RestoreCopy): string[] =>
  shownPictureIds(c.row as { notes?: string; didPhotos?: Item["didPhotos"] });

/** `list` without expired copies and with only the newest MAX_COPIES_PER_ROW per row; and what went. */
function prune(list: RestoreCopy[], now = Date.now()): { keep: RestoreCopy[]; gone: RestoreCopy[] } {
  const keep: RestoreCopy[] = [];
  const gone: RestoreCopy[] = [];
  const perRow = new Map<string, number>();
  for (const c of [...list].reverse()) {
    const k = `${c.table}\u0000${c.id}`;
    const n = perRow.get(k) ?? 0;
    if (!fresh(c, now) || n >= MAX_COPIES_PER_ROW) gone.push(c);
    else {
      perRow.set(k, n + 1);
      keep.unshift(c);
    }
  }
  return { keep, gone };
}

/**
 * Stores `list` (pruned); copies that went, with `dropped`, have their pictures noted for the
 * usual sweep. Inside the caller's transaction, which must include syncMeta.
 */
async function writeCopies(d: HubDB, list: RestoreCopy[], dropped: RestoreCopy[] = []) {
  const { keep, gone } = prune(list);
  if (keep.length === 0) await d.syncMeta.delete(COPIES_KEY);
  else await d.syncMeta.put({ key: COPIES_KEY, value: keep });
  // Only when there are any: awaiting a helper that does no IndexedDB work loses Dexie's transaction.
  for (const c of [...gone, ...dropped]) if (picturesOf(c).length) await noteRemovedPhotos(c.id, picturesOf(c), d);
}

/**
 * Adds a copy. Inside the caller's transaction, which must include syncMeta. Flat on purpose (no
 * further async helper unless a pruned copy has pictures): the sync engine calls it deep inside
 * its apply transaction, where each extra awaited layer risks losing Dexie's zone.
 */
export async function keepRestoreCopy(d: HubDB, copy: Omit<RestoreCopy, "key" | "keptAt">): Promise<void> {
  const list = stored((await d.syncMeta.get(COPIES_KEY))?.value);
  list.push({ ...copy, key: crypto.randomUUID(), keptAt: Date.now() });
  const { keep, gone } = prune(list);
  await d.syncMeta.put({ key: COPIES_KEY, value: keep });
  const pictures = gone.flatMap((c) => picturesOf(c).map((id) => [c.id, id] as const));
  for (const [row, id] of pictures) await noteRemovedPhotos(row, [id], d);
}

/** Forgets one copy. The to-do or goal is unchanged; the copy's pictures go to the usual sweep. */
export async function removeRestoreCopy(key: string, d: HubDB = db): Promise<void> {
  await d.transaction("rw", d.syncMeta, async () => {
    const list = stored((await d.syncMeta.get(COPIES_KEY))?.value);
    await writeCopies(d, list.filter((c) => c.key !== key), list.filter((c) => c.key === key));
  });
}

/**
 * The copies of the rows just emptied from the Bin here (`rows`: their ids), taken out of the
 * stored value (sync: Empty Bin's transaction does the reading and writing itself, I2).
 */
export function splitCopiesFor(value: unknown, rows: ReadonlySet<string>): { keep: RestoreCopy[]; gone: RestoreCopy[] } {
  const list = stored(value);
  return { keep: list.filter((c) => !rows.has(c.id)), gone: list.filter((c) => rows.has(c.id)) };
}

/** A to-do or goal in the Bin or emptied from it: no copy is ever used over it. */
export const binned = (r: { status?: string } | undefined) => r?.status === "deleted" || r?.status === "purged";

/**
 * The copy becomes the to-do or goal: a normal local edit (stamped now, so it syncs and wins).
 * Never over one in the Bin or emptied (throws COPY_OVER_BIN; restore it from the Bin first).
 * Pictures emptied since the copy was kept are left out of it. The version it replaces is kept
 * as a copy ("replaced") unless it is the same, so this choice loses nothing either. Throws
 * (nothing changed) if the copy can't be saved.
 */
export async function applyRestoreCopy(key: string, d: HubDB = db): Promise<void> {
  await d.transaction("rw", d.items, d.goals, d.files, d.syncMeta, async () => {
    const list = stored((await d.syncMeta.get(COPIES_KEY))?.value);
    const copy = list.find((c) => c.key === key);
    if (!copy) return;
    const table = d.table(copy.table);
    const now = (await table.get(copy.id)) as Item | Goal | undefined;
    if (binned(now)) throw new Error(COPY_OVER_BIN);
    const gone = new Set<string>();
    for (const id of picturesOf(copy)) {
      const f = (await d.files.get(id)) as FileRow | undefined;
      if (f?.status === "purged") gone.add(id);
    }
    const { updatedAt: _u, ...row } = withoutPictures(copy.row, gone);
    await table.put(row); // tracked: validated, stamped now and marked to send
    const rest = list.filter((c) => c.key !== key);
    if (now && !sameRow(now, copy.row)) rest.push({ key: crypto.randomUUID(), table: copy.table, id: copy.id, row: now, keptAt: Date.now(), from: "replaced" });
    await writeCopies(d, rest);
  });
}

/** The row without the picture lines and What I did photos of `gone` pictures. */
function withoutPictures<T extends Item | Goal>(row: T, gone: ReadonlySet<string>): T {
  if (gone.size === 0) return row;
  const r = { ...row } as T & { notes?: string; didPhotos?: Item["didPhotos"] };
  if (r.notes !== undefined) {
    const lines = r.notes.split("\n").filter((line) => !pictureIds(line).some((id) => gone.has(id)));
    r.notes = lines.join("\n");
    if (!r.notes.trim()) delete r.notes;
  }
  if (r.didPhotos) {
    const photos = r.didPhotos.map((p) => ({ ...p, ids: p.ids.filter((id) => !gone.has(id)) })).filter((p) => p.ids.length > 0);
    if (photos.length) r.didPhotos = photos;
    else delete r.didPhotos;
  }
  return r;
}

/** The copies of one to-do or goal. */
export async function copiesOf(table: HeldTable, id: string, d: HubDB = db): Promise<RestoreCopy[]> {
  return (await listRestoreCopies(d)).filter((c) => c.table === table && c.id === id);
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
