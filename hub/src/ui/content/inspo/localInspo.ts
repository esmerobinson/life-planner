// Her own inspo pictures (Content > Study > Visual inspo, 10 Dec 2026): pasted, dropped or chosen in
// Esmeworld and kept ON THIS DEVICE ONLY, in their own small IndexedDB database. Never synced, never
// in a backup, never in the repo (the screen says so).
//
// Why a database of its own and not a table in the synced one (data/db.ts): the synced database's
// every table is walked by sync, backup and the Bin, and a new table there means a new Dexie version
// (v11) that other branches may also want. Pictures must take none of those paths, so they live
// apart; their words (note, tags, project, mood) stay with them. The Mac pins' hearts (♥ on a pin
// the exporter copied) are kept here too, as `marks`.

import Dexie, { type Table } from "dexie";

export const INSPO_DB_NAME = "esmeworld-inspo-local";

/** Picture types she can add. */
export const INSPO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
/** The largest picture kept (bigger ones are refused with a message). */
export const MAX_INSPO_BYTES = 10 * 1024 * 1024;
/** The most pictures added at once. */
export const MAX_AT_ONCE = 20;
/** The most pictures kept on this device. */
export const MAX_INSPO_PICTURES = 500;

export const INSPO_KINDS = ["pin", "screenshot", "photo", "other"] as const;
export type InspoKind = (typeof INSPO_KINDS)[number];

export const INSPO_LIMITS = { note: 1000, tag: 40, tags: 12, project: 80, source: 500 } as const;

export interface LocalPicture {
  id: string;
  /** The picture itself (bytes, so every browser can keep it). */
  data: ArrayBuffer;
  type: (typeof INSPO_TYPES)[number];
  note: string;
  tags: string[];
  project: string;
  mood: boolean;
  kind: InspoKind;
  /** An https link to where it came from. */
  source: string;
  /** ISO time it was added (newest first on the wall). */
  createdAt: string;
}

/** A heart on one of the Mac's pins (its id), kept on this device. */
export interface PinMark {
  id: string;
  mood: boolean;
}

class InspoDB extends Dexie {
  pictures!: Table<LocalPicture, string>;
  marks!: Table<PinMark, string>;
  constructor() {
    super(INSPO_DB_NAME);
    this.version(1).stores({ pictures: "id, createdAt", marks: "id" });
  }
}

let inspoDb: InspoDB | null = null;
const local = () => (inspoDb ??= new InspoDB());

const newId = () => `in${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export type AddResult = { added: LocalPicture[]; refused: number; full: boolean };

/** What a file's words start as: a screenshot by its name, else a pin. */
const kindOf = (name: string): InspoKind => (/screen ?shot/i.test(name) ? "screenshot" : "pin");

/** Adds pictures (up to 20 at once; not pictures, too big or past 500 kept: refused and counted). */
export async function addPictures(files: readonly File[], project = ""): Promise<AddResult> {
  const db = local();
  let room = MAX_INSPO_PICTURES - (await db.pictures.count());
  const added: LocalPicture[] = [];
  let refused = 0;
  let full = false;
  for (const f of files.slice(0, MAX_AT_ONCE)) {
    if (!(INSPO_TYPES as readonly string[]).includes(f.type) || f.size > MAX_INSPO_BYTES || f.size === 0) {
      refused++;
      continue;
    }
    if (room <= 0) {
      full = true;
      refused++;
      continue;
    }
    const pic: LocalPicture = {
      id: newId(),
      data: await f.arrayBuffer(),
      type: f.type as LocalPicture["type"],
      note: "",
      tags: [],
      project: project.slice(0, INSPO_LIMITS.project),
      mood: false,
      kind: kindOf(f.name ?? ""),
      source: "",
      createdAt: new Date().toISOString(),
    };
    await db.pictures.add(pic);
    added.push(pic);
    room--;
  }
  refused += Math.max(0, files.length - MAX_AT_ONCE);
  return { added, refused, full };
}

export type PictureWords = Partial<Pick<LocalPicture, "note" | "tags" | "project" | "mood" | "kind" | "source">>;

/** Tags typed as "a, b, c": trimmed, lower case, each once, 12 at most. */
export function readTags(text: string): string[] {
  const out = text.split(",").map((t) => t.trim().toLowerCase().slice(0, INSPO_LIMITS.tag)).filter(Boolean);
  return [...new Set(out)].slice(0, INSPO_LIMITS.tags);
}

/** Saves a picture's words (a source that isn't an https link is dropped). */
export async function updatePicture(id: string, words: PictureWords): Promise<void> {
  const patch: Partial<LocalPicture> = {};
  if (words.note !== undefined) patch.note = words.note.trim().slice(0, INSPO_LIMITS.note);
  if (words.tags !== undefined) patch.tags = readTags(words.tags.join(","));
  if (words.project !== undefined) patch.project = words.project.trim().slice(0, INSPO_LIMITS.project);
  if (words.mood !== undefined) patch.mood = words.mood;
  if (words.kind !== undefined && (INSPO_KINDS as readonly string[]).includes(words.kind)) patch.kind = words.kind;
  if (words.source !== undefined) {
    const s = words.source.trim();
    patch.source = /^https:\/\/\S+$/.test(s) && s.length <= INSPO_LIMITS.source ? s : "";
  }
  await local().pictures.update(id, patch);
}

export async function deletePicture(id: string): Promise<void> {
  await local().pictures.delete(id);
}

/** Every picture kept here, newest first. */
export async function listPictures(): Promise<LocalPicture[]> {
  return (await local().pictures.orderBy("createdAt").reverse().toArray()) as LocalPicture[];
}

/** The hearts on Mac pins. */
export async function listMarks(): Promise<Map<string, boolean>> {
  return new Map((await local().marks.toArray()).map((m) => [m.id, m.mood]));
}

export async function setPinMark(id: string, mood: boolean): Promise<void> {
  await local().marks.put({ id, mood });
}

/** Test hook: closes and forgets the database. */
export async function resetInspoDb(): Promise<void> {
  if (inspoDb) {
    await inspoDb.delete();
    inspoDb = null;
  }
}
