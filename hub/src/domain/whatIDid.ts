// "What I did" (Esme, 19 Nov 2026; esme-list.md, decisions-record.md): what she actually did when
// she ticked a to-do off, with the files she kept with it, as a log she can look back on each
// week and search. The pure part: the shape, its checks, the log by week, the weekly review's
// "Completed this week", and the folder a file is copied into on the Mac.

import { addDays, isValidISODate, mondayOf } from "./dates";
import { HABIT_WORDS, isFlexible, isHabit, perWeek, weekProgress } from "./habits";
import { isProject } from "./projects";
import type { AreaId, DidEntry, DidFile, DidPhotos, ISODate, Item } from "./types";

/** The longest note (characters). */
export const MAX_DID_NOTE = 10_000;
/** The most notes one to-do keeps (a project has at most 20 sessions; room to spare). */
export const MAX_DID_ENTRIES = 60;
/** The most files one note keeps. */
export const MAX_DID_FILES = 100;
/** The most photos one note keeps. */
export const MAX_DID_PHOTOS = 20;
/** The most removed photo ids a to-do remembers (review M2; the oldest are forgotten first). */
export const MAX_DID_GONE = 200;
/** The longest file name and folder path kept (macOS allows 255 bytes a name, 1024 a path). */
export const MAX_FILE_NAME = 255;
export const MAX_FOLDER = 1024;
/** Where files go on the Mac until she chooses another folder (Esme, 19 Nov: the Desktop). */
export const DEFAULT_FILES_ROOT = "~/Desktop";

const ENTRY_KEYS = new Set(["id", "on", "note", "files", "session"]);
const FILE_KEYS = new Set(["name", "folder"]);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";

function validFile(f: unknown): boolean {
  return (
    isObj(f) &&
    Object.keys(f).every((k) => FILE_KEYS.has(k)) &&
    isStr(f.name) && f.name !== "" && f.name.length <= MAX_FILE_NAME &&
    isStr(f.folder) && f.folder !== "" && f.folder.length <= MAX_FOLDER
  );
}

function validEntry(e: unknown): boolean {
  return (
    isObj(e) &&
    Object.keys(e).every((k) => ENTRY_KEYS.has(k)) &&
    isStr(e.id) && e.id !== "" && e.id.length <= 64 &&
    isStr(e.on) && isValidISODate(e.on) &&
    (e.note === undefined || (isStr(e.note) && e.note.length <= MAX_DID_NOTE)) &&
    (e.session === undefined || (isStr(e.session) && e.session !== "" && e.session.length <= 64)) &&
    (e.files === undefined || (Array.isArray(e.files) && e.files.length <= MAX_DID_FILES && e.files.every(validFile)))
  );
}

/** An item's `did`: absent, or a list of well-formed notes with distinct ids. */
export function validDid(v: unknown): boolean {
  if (v === undefined) return true;
  if (!Array.isArray(v) || v.length > MAX_DID_ENTRIES || !v.every(validEntry)) return false;
  return new Set(v.map((e) => (e as DidEntry).id)).size === v.length;
}

/** A picture id (files table): the characters a page's `![](file:<id>)` takes. */
const PHOTO_ID = /^[A-Za-z0-9_-]{1,128}$/;
const PHOTOS_KEYS = new Set(["entry", "ids"]);

/**
 * An item's `didPhotos`: absent, or one set per note (distinct notes), each with 1 to
 * MAX_DID_PHOTOS distinct picture ids. Never an empty list (the field goes instead).
 */
export function validDidPhotos(v: unknown): boolean {
  if (v === undefined) return true;
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_DID_ENTRIES) return false;
  const ok = v.every(
    (p) =>
      isObj(p) &&
      Object.keys(p).every((k) => PHOTOS_KEYS.has(k)) &&
      isStr(p.entry) && p.entry !== "" && p.entry.length <= 64 &&
      Array.isArray(p.ids) && p.ids.length > 0 && p.ids.length <= MAX_DID_PHOTOS &&
      p.ids.every((id) => isStr(id) && PHOTO_ID.test(id)) &&
      new Set(p.ids).size === p.ids.length,
  );
  return ok && new Set(v.map((p) => (p as DidPhotos).entry)).size === v.length;
}

/** An item's `didPhotosGone`: absent, or 1 to MAX_DID_GONE distinct picture ids. */
export function validDidPhotosGone(v: unknown): boolean {
  if (v === undefined) return true;
  return (
    Array.isArray(v) && v.length > 0 && v.length <= MAX_DID_GONE &&
    v.every((id) => isStr(id) && PHOTO_ID.test(id)) && new Set(v).size === v.length
  );
}

/** One note's photo ids (none: []). */
export function photosOf(it: Pick<Item, "didPhotos">, entryId: string): string[] {
  return it.didPhotos?.find((p) => p.entry === entryId)?.ids ?? [];
}

/** What to change in one note. */
export interface DidPatch {
  /** The whole note as typed; blank removes it. */
  note?: string;
  /** Files just copied, added at the end. */
  addFiles?: DidFile[];
  /** Forget one file (by its place in the list). The file itself is never touched. */
  removeFile?: number;
  /** Photos just stored (files table ids), added at the end. */
  addPhotos?: string[];
  /** Take one photo off the note (its file row follows the Bin's rules, like a page's picture). */
  removePhoto?: string;
}

/**
 * The list with one note changed (made if it is new: `at` gives its id, day and session). A note
 * left with no words and no files goes; an empty list is undefined (the field goes).
 */
export function withDidEntry(
  list: DidEntry[] | undefined, at: Pick<DidEntry, "id" | "on" | "session">, patch: DidPatch,
  /** The note has photos: it stays even with no words and no files. */
  keep = false,
): DidEntry[] | undefined {
  const all = [...(list ?? [])];
  const i = all.findIndex((e) => e.id === at.id);
  const was: DidEntry = i >= 0 ? all[i]! : { id: at.id, on: at.on, ...(at.session ? { session: at.session } : {}) };
  // The day is the caller's: the side panel keeps the note's own, a re-tick moves it (review M7).
  const next: DidEntry = { ...was, on: at.on };
  if (patch.note !== undefined) {
    if (patch.note.trim()) next.note = patch.note.slice(0, MAX_DID_NOTE);
    else delete next.note;
  }
  let files = [...(was.files ?? [])];
  if (patch.removeFile !== undefined) files = files.filter((_, k) => k !== patch.removeFile);
  if (patch.addFiles?.length) files = [...files, ...patch.addFiles].slice(0, MAX_DID_FILES);
  if (files.length) next.files = files;
  else delete next.files;
  const empty = next.note === undefined && next.files === undefined && !keep;
  if (i >= 0) {
    if (empty) all.splice(i, 1);
    else all[i] = next;
  } else if (!empty) all.push(next);
  return all.length ? all : undefined;
}

/**
 * One note changed, photos included: the to-do's new `did` and `didPhotos` (undefined: the field
 * goes). A note with photos stays even with no words or files; the last photo gone from a note
 * with nothing else takes the note with it.
 */
export function applyDidPatch(
  it: Pick<Item, "did" | "didPhotos" | "didPhotosGone">, at: Pick<DidEntry, "id" | "on" | "session">, patch: DidPatch,
): { did: DidEntry[] | undefined; didPhotos: DidPhotos[] | undefined; didPhotosGone: string[] | undefined } {
  let ids = photosOf(it, at.id).filter((id) => id !== patch.removePhoto);
  for (const id of patch.addPhotos ?? []) if (!ids.includes(id)) ids.push(id);
  ids = ids.slice(0, MAX_DID_PHOTOS);
  const others = (it.didPhotos ?? []).filter((p) => p.entry !== at.id);
  const sets = ids.length ? [...(it.didPhotos ?? []).map((p) => (p.entry === at.id ? { entry: at.id, ids } : p))] : others;
  if (ids.length && !sets.some((p) => p.entry === at.id)) sets.push({ entry: at.id, ids });
  // A removed photo is listed as gone, so a device that syncs later doesn't bring it back (M2).
  let gone = it.didPhotosGone ?? [];
  if (patch.removePhoto !== undefined && photosOf(it, at.id).includes(patch.removePhoto)) {
    gone = [...gone.filter((id) => id !== patch.removePhoto), patch.removePhoto].slice(-MAX_DID_GONE);
  }
  return {
    did: withDidEntry(it.did, at, patch, ids.length > 0),
    didPhotos: sets.length ? sets : undefined,
    didPhotosGone: gone.length ? gone : undefined,
  };
}

/**
 * A newer row from another device is about to replace this device's copy of a to-do (sync). Rows
 * are last-write-wins, so photos added here meanwhile would vanish (review M2). The merge: every
 * photo either copy has, minus every photo either has removed (`didPhotosGone`), each in its own
 * note (made if the newer row lacks it, with this copy's day and session). Returns the changed
 * fields, or null when nothing changes (or the newer row was emptied from the Bin).
 */
export function mergeDidPhotos(
  incoming: Item, local: Item | undefined,
): Pick<Item, "did" | "didPhotos" | "didPhotosGone"> | null {
  if (!local || incoming.status === "purged" || (!local.didPhotos && !local.didPhotosGone)) return null;
  const goneHere = local.didPhotosGone ?? [];
  let row: Pick<Item, "did" | "didPhotos" | "didPhotosGone"> = {
    did: incoming.did, didPhotos: incoming.didPhotos,
    didPhotosGone: [...(incoming.didPhotosGone ?? []), ...goneHere.filter((id) => !(incoming.didPhotosGone ?? []).includes(id))].slice(-MAX_DID_GONE),
  };
  if (!row.didPhotosGone!.length) row.didPhotosGone = undefined;
  const gone = new Set([...(incoming.didPhotosGone ?? []), ...goneHere]);
  const theirs = new Set((incoming.didPhotos ?? []).flatMap((p) => p.ids));
  // Removed here: taken off theirs.
  for (const p of incoming.didPhotos ?? []) {
    for (const id of p.ids) {
      if (!goneHere.includes(id)) continue;
      const e = didEntries({ ...incoming, ...row } as Item).find((x) => x.id === p.entry)!;
      row = { ...row, ...applyDidPatch(row, { id: e.id, on: e.on, ...(e.session ? { session: e.session } : {}) }, { removePhoto: id }) };
    }
  }
  // Added here: put on theirs.
  for (const e of didEntries(local)) {
    const add = e.photos.filter((id) => !theirs.has(id) && !gone.has(id));
    if (!add.length) continue;
    const there = didEntries({ ...incoming, ...row } as Item).find((x) => x.id === e.id);
    const at = there ?? e;
    row = { ...row, ...applyDidPatch(row, { id: at.id, on: at.on, ...(at.session ? { session: at.session } : {}) }, { addPhotos: add }) };
  }
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  if (same(row.did, incoming.did) && same(row.didPhotos, incoming.didPhotos) && same(row.didPhotosGone, incoming.didPhotosGone)) return null;
  return row;
}

/** A note with its photos. */
export type DidEntryWithPhotos = DidEntry & { photos: string[] };

/**
 * Every note on a to-do with its photos. Photos whose note is missing (an older app version
 * removes a note it sees as empty) still show, as that note: a session's on the session's day,
 * else on the day the to-do was done.
 */
export function didEntries(it: Item): DidEntryWithPhotos[] {
  const out: DidEntryWithPhotos[] = (it.did ?? []).map((e) => ({ ...e, photos: photosOf(it, e.id) }));
  for (const p of it.didPhotos ?? []) {
    if (out.some((e) => e.id === p.entry)) continue;
    const session = it.sessions?.find((s) => s.id === p.entry);
    const on = session?.doneOn ?? it.completedAt ?? it.touchedAt;
    out.push({ id: p.entry, on, ...(session ? { session: session.id } : {}), photos: p.ids });
  }
  return out;
}

/** The most a folder name may be (UTF-8 bytes; macOS allows 255, room kept for " (2)"). */
const MAX_NAME_BYTES = 200;

/** Whole characters (graphemes where the browser can tell them, else code points). */
function chars(s: string): string[] {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(t: string): Iterable<{ segment: string }> } }).Segmenter;
  return Seg ? [...new Seg(undefined, { granularity: "grapheme" }).segment(s)].map((x) => x.segment) : [...s];
}

/**
 * A name macOS takes for a file or folder: "/" and ":" become "-", control characters and
 * leading dots go, spaces trimmed, at most 100 characters and 200 UTF-8 bytes, never cutting a
 * character in two (review M3); "Untitled" when nothing is left.
 */
export function safeName(name: string): string {
  const clean = name
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[/:]/g, "-")
    .trim()
    .replace(/^\.+/, "")
    .trim();
  const enc = new TextEncoder();
  let out = "";
  let bytes = 0;
  let n = 0;
  for (const c of chars(clean)) {
    const b = enc.encode(c).length;
    if (n + 1 > 100 || bytes + b > MAX_NAME_BYTES) break;
    out += c;
    bytes += b;
    n++;
  }
  const s = out.trim();
  return s === "" ? "Untitled" : s;
}

/** The folder a file is copied into: `<root>/<Area>`, or `<root>/<Area>/<Project>`. */
export function folderFor(root: string, area: string, project?: string): string {
  const r = root.replace(/\/+$/, "") || "/";
  const parts = [safeName(area), ...(project !== undefined ? [safeName(project)] : [])];
  return `${r === "/" ? "" : r}/${parts.join("/")}`;
}

/** One note in the log. */
export interface LogEntry {
  /** `<itemId>:<entryId>`, unique across the log. */
  key: string;
  itemId: string;
  entryId: string;
  on: ISODate;
  /** The to-do's title, or a project's session ("Session 2: Inking"). */
  todo: string;
  /** The project's title, for a session's note. */
  project?: string;
  area: AreaId;
  areaLabel: string;
  note?: string;
  files: DidFile[];
  /** The note's photos (files table ids). */
  photos: string[];
}

/** What a note is on: a plain to-do, or a project's session. */
function noteTitle(it: Item, e: Pick<DidEntry, "session">): { todo: string; project?: string } {
  const list = it.sessions ?? [];
  const k = e.session ? list.findIndex((s) => s.id === e.session) : -1;
  if (k >= 0) return { todo: `Session ${k + 1}${list[k]!.title ? `: ${list[k]!.title}` : ""}`, project: it.title };
  return { todo: it.title };
}

/** Rows in the Bin, or emptied from it, have no log. */
const live = (it: Item) => it.status !== "deleted" && it.status !== "purged";

/** Every note, newest first (same day: the later in the lists first). */
export function didLog(items: readonly Item[], areaLabel: (id: AreaId) => string): LogEntry[] {
  const out: LogEntry[] = [];
  for (const it of items) {
    if (!live(it)) continue;
    for (const e of didEntries(it)) {
      out.push({
        key: `${it.id}:${e.id}`, itemId: it.id, entryId: e.id, on: e.on, ...noteTitle(it, e),
        area: it.areaId, areaLabel: areaLabel(it.areaId), ...(e.note ? { note: e.note } : {}), files: e.files ?? [],
        photos: e.photos,
      });
    }
  }
  return out.map((e, i) => ({ e, i })).sort((a, b) => b.e.on.localeCompare(a.e.on) || b.i - a.i).map((x) => x.e);
}

/** A week of the log, Monday to Sunday. */
export interface LogWeek {
  monday: ISODate;
  sunday: ISODate;
  entries: LogEntry[];
}

/** The log by week (Monday to Sunday), newest week first; `log` is newest first already. */
export function logWeeks(log: readonly LogEntry[]): LogWeek[] {
  const weeks: LogWeek[] = [];
  for (const e of log) {
    const monday = mondayOf(e.on);
    let w = weeks.find((x) => x.monday === monday);
    if (!w) weeks.push((w = { monday, sunday: addDays(monday, 6), entries: [] }));
    w.entries.push(e);
  }
  return weeks.sort((a, b) => b.monday.localeCompare(a.monday));
}

/** One line of the weekly review's "Completed this week". */
export interface DoneRow {
  key: string;
  on: ISODate;
  todo: string;
  project?: string;
  area: AreaId;
  areaLabel: string;
  note?: string;
  files: DidFile[];
  photos: string[];
  /** An N-times-a-week habit met that week: the week's count ("1 of 1 this week"). */
  count?: string;
}

/**
 * "Completed this week" in the Sunday weekly review: to-dos ticked done in `today`'s week
 * (Monday to Sunday) and project sessions ticked that week, each with its note, newest first;
 * and (2026-11-25) each N-times-a-week habit whose N were done that week, once, on the day it was
 * met, with the week's count. Never other habits, never ideas. Display only: nothing here ever
 * goes to Together (or anywhere).
 */
export function completedInWeek(items: readonly Item[], today: ISODate, areaLabel: (id: AreaId) => string): DoneRow[] {
  const monday = mondayOf(today);
  const sunday = addDays(monday, 6);
  const inWeek = (d: ISODate | undefined): d is ISODate => d !== undefined && d >= monday && d <= sunday;
  const rows: DoneRow[] = [];
  const noteFor = (it: Item, session?: string) => {
    const list = didEntries(it);
    return session ? list.find((e) => e.session === session) : (list.find((e) => !e.session) ?? list[0]);
  };
  const row = (it: Item, on: ISODate, key: string, session?: string): DoneRow => {
    const e = noteFor(it, session);
    return {
      key, on, ...noteTitle(it, { session }), area: it.areaId, areaLabel: areaLabel(it.areaId),
      ...(e?.note ? { note: e.note } : {}), files: e?.files ?? [], photos: e?.photos ?? [],
    };
  };
  for (const it of items) {
    const week = live(it) && isFlexible(it) ? weekProgress(it, monday) : undefined;
    if (week?.met) {
      const metOn = [...new Set(it.doneDates)].filter(inWeek).sort()[perWeek(it)! - 1]!;
      rows.push({
        key: `${it.id}:week`, on: metOn, todo: it.title, area: it.areaId, areaLabel: areaLabel(it.areaId), files: [], photos: [],
        count: HABIT_WORDS.weekCount(week.done, week.goal),
      });
    }
    if (!live(it) || it.kind !== "task" || isHabit(it)) continue;
    if (isProject(it)) {
      for (const s of it.sessions ?? []) if (inWeek(s.doneOn)) rows.push(row(it, s.doneOn, `${it.id}:${s.id}`, s.id));
      continue;
    }
    if (it.status === "done" && inWeek(it.completedAt)) rows.push(row(it, it.completedAt, it.id));
  }
  return rows.map((r, i) => ({ r, i })).sort((a, b) => b.r.on.localeCompare(a.r.on) || b.i - a.i).map((x) => x.r);
}

/**
 * Which note a tick (or the side panel) writes to: a plain to-do's one note (any it has, else id
 * "note"), a session's own note (else the session's id). The ids are fixed, so two boxes on the
 * same to-do never make two notes (review M4). Nothing is written until she types. `onTick`: a
 * re-tick moves an existing note to `today` once she writes (review M7); the side panel keeps its day.
 */
export function didTarget(it: Item, today: ISODate, session?: string, onTick = false): Pick<DidEntry, "id" | "on" | "session"> {
  const list = it.did ?? [];
  const found = session ? list.find((e) => e.session === session) : (list.find((e) => !e.session) ?? (isProject(it) ? undefined : list[0]));
  if (found) return { id: found.id, on: onTick ? today : found.on, ...(found.session ? { session: found.session } : {}) };
  return session ? { id: session, on: today, session } : { id: "note", on: today };
}
