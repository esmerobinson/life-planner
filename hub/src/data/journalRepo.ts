// The journal's reads and writes (journal brief; review C1, C2, I3): part of the repo layer
// (re-exported from repo.ts), so every write goes through the change tracker like any other
// synced row.
//
// - Every part of a day is its own row (types.ts JOURNAL_KINDS): a finished page, a photo, an
//   answer, one device's draft. Rows are only ever written whole by the one action that owns
//   them, so two devices can never overwrite each other's part of a day.
// - Rows are sealed with the CONFIRMED journal key before they reach IndexedDB; the plaintext
//   exists only in memory. Every write checks, inside its transaction, that the key it seals
//   with is still this device's confirmed key (a stale or unconfirmed key never writes).
// - A row this key can't open (another fingerprint, tampered, unknown shape) is reported on its
//   own and skipped; it never blocks anything and is never written over.
// - Morning pages' text is only decrypted for Read back, MORNING_LOCK_DAYS after its date.
// - The earlier one-row-per-day shape ("morning" / "checkin" rows) is read and split into
//   parts on the fly; it is never written again.

import { db } from "./db";
import { addDays } from "../domain/dates";
import { journalId, MAX_JOURNAL_CT, validJournal } from "./validate";
import {
  exerciseCardIdKey, exerciseCardKey, fileAad, journalAad, openBytes, openJson, promptKey, sealBytes, sealJson,
  type JournalKey,
} from "../journal/crypto";
import {
  ENTRY_CHECK, MAX_LEARNED, MORNING_LOCK_DAYS, type AnswerEntry, type ExerciseEntryV2, type ExerciseResponseEntry, type NoteEntry, type PartAnswer,
} from "../journal/entries";
import { JOURNAL_KEY_META } from "../journal/keyStore";
import { formerDeviceIds, ownDevices } from "./deviceIds";
import {
  legacyCardId, MAX_PARTS, mergeStars, partFilled, readStoredSet, storedCards, storedTracks, tableUpTo, type CardSet, type ExerciseCard, type ExerciseMark, type StarMark,
} from "../journal/exercise";
import type { FileRow, ISODate, JournalKind, JournalRow } from "../domain/types";
import { cleanTitle, freeformReady, isFreeformId, newFreeformId } from "../journal/freeform";

/** Shown for any row (or photo) that does not open on this device. */
export const CANT_OPEN = "Can't open this entry on this device";
/** Thrown when the key in hand is not (or no longer) this device's confirmed key. */
export const NOT_CONFIRMED = "The journal is locked on this device.";
/** Thrown (never expected) for a write to a row with a former device id: try again with the current one. */
const FORMER_DEVICE_ROW = "That journal entry could not be saved. Try again.";

type Shape<K extends keyof typeof ENTRY_CHECK> = (typeof ENTRY_CHECK)[K] extends (v: unknown) => v is infer T ? T : never;
export type Opened<T> = { state: "ok"; entry: T } | { state: "unreadable" };

/** Opens one row as `kind`. Another key's fingerprint is not even tried. */
async function openRow<K extends keyof typeof ENTRY_CHECK>(jk: JournalKey, row: JournalRow, kind: K): Promise<Opened<Shape<K>>> {
  if (row.fp !== undefined && row.fp !== jk.fp) return { state: "unreadable" };
  try {
    const value = await openJson(jk.key, row, journalAad(row.id));
    return ENTRY_CHECK[kind](value) ? { state: "ok", entry: value as Shape<K> } : { state: "unreadable" };
  } catch {
    return { state: "unreadable" };
  }
}

async function seal(jk: JournalKey, kind: JournalKind, date: ISODate, suffix: string | undefined, entry: unknown): Promise<JournalRow> {
  const id = journalId(kind, date, suffix);
  const row: JournalRow = { id, kind, date, fp: jk.fp, ...(await sealJson(jk.key, entry, journalAad(id))) };
  if (!validJournal(row)) throw new Error("That journal entry could not be saved.");
  return row;
}

/**
 * Writes rows (and files) in ONE transaction, only while `jk` is still this device's
 * confirmed key. `onlyIfAbsent` rows are skipped when a row with that id already exists.
 */
async function write(
  jk: JournalKey, rows: JournalRow[], opts: { files?: FileRow[]; onlyIfAbsent?: boolean; absent?: string[] } = {},
): Promise<boolean> {
  return db.transaction("rw", [db.journal, db.files, db.syncMeta], async () => {
    const confirmed = (await db.syncMeta.get(JOURNAL_KEY_META))?.value as { fp?: string } | undefined;
    if (!confirmed || confirmed.fp !== jk.fp) throw new Error(NOT_CONFIRMED);
    // A row with one of this device's former ids (from before a Replace) is never written again:
    // the server may hold newer words in it (bug #31, deviceIds.ts). Every writer here writes with
    // the current id; this only stops one that didn't (or a Replace that happened meanwhile).
    const former = await formerDeviceIds(db.syncMeta);
    if (rows.some((r) => former.some((d) => r.id.includes(d)))) throw new Error(FORMER_DEVICE_ROW);
    if (opts.onlyIfAbsent) {
      for (const r of rows) if (await db.journal.get(r.id)) return false;
    }
    // Nothing is written when any of these rows is already here (`absent`: the Claude inbox).
    for (const id of opts.absent ?? []) if (await db.journal.get(id)) return false;
    if (opts.files?.length) await db.files.bulkPut(opts.files);
    await db.journal.bulkPut(rows);
    return true;
  });
}

/**
 * Highlights' own rows (highlightRepo.ts), and only those: opened as a highlight, sealed as one,
 * and written through the same confirmed-key gate (`write`) as every journal row.
 */
export const highlightRows = {
  open: (jk: JournalKey, row: JournalRow) => openRow(jk, row, "highlight"),
  seal: (jk: JournalKey, date: ISODate, suffix: string, entry: unknown) => seal(jk, "highlight", date, suffix, entry),
  write: async (jk: JournalKey, rows: JournalRow[], opts: { onlyIfAbsent?: boolean } = {}) => {
    // Only highlight rows, under highlight ids (review M1: never a row of another kind's id).
    if (rows.some((r) => r.kind !== "highlight" || !r.id.startsWith("highlight:") || !validJournal(r))) {
      throw new Error("Only highlight rows are written here.");
    }
    return write(jk, rows, { onlyIfAbsent: opts.onlyIfAbsent });
  },
} as const;

/** The daily log's, weekly reviews', monthly reflections' and therapy homework's own rows (routineRepo.ts), and only those. */
export type FormKind = "day-log" | "week-review" | "weekly-review" | "month-reflection" | "therapy";
export const formRows = {
  open: (jk: JournalKey, row: JournalRow, kind: FormKind) => openRow(jk, row, kind),
  seal: (jk: JournalKey, kind: FormKind, date: ISODate, suffix: string, entry: unknown) => seal(jk, kind, date, suffix, entry),
  write: async (jk: JournalKey, kind: FormKind, rows: JournalRow[]) => {
    if (rows.some((r) => r.kind !== kind || !r.id.startsWith(`${kind}:`) || !validJournal(r))) {
      throw new Error("Only daily log, review, reflection and therapy homework rows are written here.");
    }
    return write(jk, rows);
  },
} as const;

/** Triggers' own rows (triggerRepo.ts), and only those, through the same confirmed-key gate. */
export const triggerRows = {
  open: (jk: JournalKey, row: JournalRow) => openRow(jk, row, "trigger"),
  seal: (jk: JournalKey, date: ISODate, suffix: string, entry: unknown) => seal(jk, "trigger", date, suffix, entry),
  write: async (jk: JournalKey, rows: JournalRow[]) => {
    if (rows.some((r) => r.kind !== "trigger" || !r.id.startsWith("trigger:") || !validJournal(r))) {
      throw new Error("Only trigger rows are written here.");
    }
    return write(jk, rows);
  },
} as const;

const rowsOn = (date: ISODate) => db.journal.where("date").equals(date).toArray();

/**
 * A row already here under this id that this key can't open (another key's, or damaged).
 * Such a row is never written over (bug #20): the write skips it or refuses.
 */
async function wontOpen<K extends keyof typeof ENTRY_CHECK>(jk: JournalKey, id: string, kind: K): Promise<boolean> {
  const row = await db.journal.get(id);
  return !!row && (await openRow(jk, row, kind)).state !== "ok";
}
const suffixOf = (row: JournalRow) => row.id.slice(`${row.kind}:${row.date}:`.length);

/** The id this device writes its own rows with now (deviceIds.ts: a former id means the current one). */
const writerId = async (deviceId: string) => (await ownDevices(deviceId)).current;

const newestRow = (rows: (JournalRow | undefined)[]) =>
  rows.reduce<JournalRow | undefined>((a, b) => (b && (!a || (b.updatedAt ?? 0) > (a.updatedAt ?? 0)) ? b : a), undefined);

/**
 * This device's own row (`idFor(device)`): the one with its current id when that is here, else
 * the newest with a former id (what came back with a Replace, or a newer copy of it since).
 * `former` tells which one it is: such a row is read, never written over.
 */
async function ownRow(deviceId: string, idFor: (device: string) => string): Promise<{ row: JournalRow; former: boolean } | undefined> {
  const { current, former } = await ownDevices(deviceId);
  const here = await db.journal.get(idFor(current));
  if (here) return { row: here, former: false };
  const old = former.length ? newestRow(await db.journal.bulkGet(former.map(idFor))) : undefined;
  return old && { row: old, former: true };
}

// ---- morning pages -----------------------------------------------------------------------

/** One day's morning pages as the page may see them: never a finished page's text. */
export interface MorningDay {
  date: ISODate;
  done: boolean;
  /** Finished pages that day (from any device). */
  pages: number;
  /** This device's draft for the day. */
  draft: string;
  /**
   * When `draft` is a draft under a former id that no "I'm done" has dealt with (ownMorningDraft):
   * its mark, for the box to pass back with its saves (saveMorningDraft `from`).
   */
  draftFrom?: string;
  /** Photo file ids for the day. */
  photos: string[];
  /** Rows for the day this device can't open (each skipped on its own). */
  unreadable: number;
}

/** One day's morning pages. Finished pages and photos count from their rows alone. */
export async function readMorningDay(jk: JournalKey, date: ISODate, deviceId: string): Promise<MorningDay> {
  const day: MorningDay = { date, done: false, pages: 0, draft: "", photos: [], unreadable: 0 };
  let legacyDraft = "";
  for (const row of await rowsOn(date)) {
    if (row.kind === "page") day.pages++;
    else if (row.kind === "photo") day.photos.push(suffixOf(row));
    else if (row.kind === "morning") {
      const o = await openRow(jk, row, "morning");
      if (o.state === "ok") {
        day.pages += o.entry.pages > 0 ? 1 : 0;
        day.photos.push(...o.entry.photos);
        legacyDraft = o.entry.draft ?? "";
      } else day.unreadable++;
    }
  }
  const own = await ownMorningDraft(jk, date, deviceId);
  day.unreadable += own.unreadable;
  day.draft = own.text ?? legacyDraft;
  if (own.from) day.draftFrom = own.from;
  day.done = day.pages > 0 || day.photos.length > 0;
  return day;
}

/**
 * This device's draft for a day, decided each time the day is read (restore-safe review I1):
 * - its current-id draft, when that has words;
 * - else a draft under a former id (deviceIds.ts) with words that no "I'm done" has dealt with
 *   yet (its `<id>@<updatedAt>` is in no `kept` list): words written before a Replace that came
 *   back from the server, perhaps after she had already finished that day's page. The box opens
 *   on them (an earlier day's is offered with "Open that page"), so they are never hidden;
 * - else the current-id draft (empty), or nothing (`text` null: no draft of this device's here).
 */
async function ownMorningDraft(
  jk: JournalKey, date: ISODate, deviceId: string,
): Promise<{ text: string | null; from?: string; unreadable: number }> {
  const { current, former } = await ownDevices(deviceId);
  let unreadable = 0;
  const kept = new Set<string>();
  const open = async (row: JournalRow | undefined) => {
    if (!row) return null;
    const o = await openRow(jk, row, "draft");
    if (o.state !== "ok") {
      unreadable++;
      return null;
    }
    (o.entry.kept ?? []).forEach((k) => kept.add(k));
    return { mark: `${row.id}@${row.updatedAt ?? 0}`, text: o.entry.text, at: row.updatedAt ?? 0 };
  };
  const cur = await open(await db.journal.get(journalId("draft", date, current)));
  const olds = [];
  for (const row of former.length ? await db.journal.bulkGet(former.map((d) => journalId("draft", date, d))) : []) {
    const o = await open(row);
    if (o) olds.push(o);
  }
  if (cur && cur.text.trim() !== "") return { text: cur.text, unreadable };
  const waiting = olds.sort((a, b) => b.at - a.at).find((o) => o.text.trim() !== "" && !kept.has(o.mark));
  if (waiting) return { text: waiting.text, from: waiting.mark, unreadable };
  if (cur) return { text: cur.text, unreadable };
  return { text: olds.length ? "" : null, unreadable };
}

/**
 * This device's newest unfinished morning page before `before` (a draft with words that "I'm
 * done" never emptied), or null. Never hidden however old (bug #6): the page offers it back.
 */
export async function latestMorningDraft(
  jk: JournalKey, before: ISODate, deviceId: string,
): Promise<{ date: ISODate; text: string; from?: string } | null> {
  const rows = await db.journal.where("kind").anyOf("draft", "morning").toArray();
  const { current, former } = await ownDevices(deviceId);
  const mine = new Set([current, ...former]);
  const dates = [...new Set(rows.filter((r) => r.date < before && (r.kind === "morning" || mine.has(suffixOf(r)))).map((r) => r.date))];
  dates.sort((a, b) => b.localeCompare(a));
  for (const date of dates) {
    const day = await readMorningDay(jk, date, deviceId);
    if (day.draft.trim() !== "") return { date, text: day.draft, ...(day.draftFrom ? { from: day.draftFrom } : {}) };
  }
  return null;
}

/**
 * The days with a morning page or photo (for the star calendar and the streak). Page and
 * photo rows count by their clear kind and date, readable here or not: a star means she did
 * it. Only rows of the earlier one-row-per-day shape are opened (to see if they were done).
 */
export async function listMorningDone(jk: JournalKey): Promise<Set<ISODate>> {
  const done = new Set<ISODate>();
  for (const row of await db.journal.where("kind").anyOf("page", "photo").toArray()) done.add(row.date);
  for (const row of await db.journal.where("kind").equals("morning").toArray()) {
    if (done.has(row.date)) continue;
    const o = await openRow(jk, row, "morning");
    if (o.state === "ok" && (o.entry.pages > 0 || o.entry.photos.length > 0)) done.add(row.date);
  }
  return done;
}

/**
 * The days with a finished morning page, a morning photo or a check-in answer, from the rows'
 * clear kind and date alone: nothing is opened, so it needs no key (goals redesign: "Journal
 * daily" counts these). Read only.
 */
export async function listJournalledDays(): Promise<Set<ISODate>> {
  const rows = await db.journal.where("kind").anyOf("page", "photo", "answer").toArray();
  return new Set(rows.map((r) => r.date));
}

/**
 * Autosaves this device's draft for the day (sealed). Only this device writes it. `from`: the
 * former-id draft the box opened on (MorningDay.draftFrom), now dealt with: her words carry on here.
 */
export async function saveMorningDraft(jk: JournalKey, date: ISODate, device: string, text: string, from?: string): Promise<void> {
  const deviceId = await writerId(device);
  const kept = await keptDrafts(jk, date, deviceId); // never written over if it won't open
  if (from && !kept.includes(from)) kept.push(from);
  await write(jk, [await seal(jk, "draft", date, deviceId, { v: 1, text, ...(kept.length ? { kept } : {}) })]);
}

/** This device's draft row's `kept` list (DraftEntry). Throws CANT_OPEN for a row that won't open. */
async function keptDrafts(jk: JournalKey, date: ISODate, deviceId: string): Promise<string[]> {
  const row = await db.journal.get(journalId("draft", date, deviceId));
  if (!row) return [];
  const o = await openRow(jk, row, "draft");
  if (o.state !== "ok") throw new Error(CANT_OPEN);
  return o.entry.kept ?? [];
}

/**
 * "I'm done": the page becomes its own row (a new one each time, so a later page that day
 * never touches an earlier one) and this device's draft is emptied, in one transaction.
 * A draft of the day under one of this device's former ids (deviceIds.ts) whose words aren't
 * in the page is kept as a page of its own too: words written before a Replace and synced,
 * which came back after she had typed on from the backup's (bug #31). That row itself is never
 * written; this device's draft notes it as dealt with (`kept`), so it is kept once.
 */
export async function finishMorningPage(jk: JournalKey, date: ISODate, device: string, text: string): Promise<string> {
  const { current: deviceId, former } = await ownDevices(device);
  const at = Date.now();
  const page = await seal(jk, "page", date, crypto.randomUUID(), { v: 1, text, at });
  // A draft row this key can't open is kept as it is (bug #20); the page is still saved.
  const keep = await wontOpen(jk, journalId("draft", date, deviceId), "draft");
  const done = keep ? [] : await keptDrafts(jk, date, deviceId);
  // The former drafts that open, each with its mark; what they noted as dealt with counts too
  // (a draft from before a second Replace already kept its own former drafts).
  const olds: { mark: string; text: string }[] = [];
  for (const old of await db.journal.bulkGet(former.map((d) => journalId("draft", date, d)))) {
    if (!old) continue;
    const o = await openRow(jk, old, "draft");
    if (o.state !== "ok") continue; // counted as can't open; never written over
    olds.push({ mark: `${old.id}@${old.updatedAt ?? 0}`, text: o.entry.text });
    done.push(...(o.entry.kept ?? []));
  }
  const pages: JournalRow[] = [];
  const handled: string[] = [];
  const inPages = [text.trim()];
  for (const old of olds) {
    if (done.includes(old.mark)) continue;
    handled.push(old.mark);
    const words = old.text.trim();
    if (words === "" || inPages.some((t) => t.includes(words))) continue;
    inPages.push(words);
    pages.push(await seal(jk, "page", date, crypto.randomUUID(), { v: 1, text: old.text, at }));
  }
  const kept = [...new Set([...done, ...handled])];
  const draft = keep ? [] : [await seal(jk, "draft", date, deviceId, { v: 1, text: "", ...(kept.length ? { kept } : {}) })];
  await write(jk, [page, ...pages, ...draft]);
  return page.id;
}

/**
 * "Add photo": the downscaled JPEG is sealed into an encrypted file row and the day gets a
 * photo row, in one transaction. Returns the file id.
 */
export async function addMorningPhoto(
  jk: JournalKey,
  date: ISODate,
  picture: { mime: string; data: string; width: number; height: number },
): Promise<string> {
  const fileId = crypto.randomUUID();
  const bytes = Uint8Array.from(atob(picture.data), (c) => c.charCodeAt(0));
  const sealed = await sealBytes(jk.key, bytes, fileAad(fileId));
  const file: FileRow = {
    id: fileId, mime: picture.mime, data: sealed.ct, width: picture.width, height: picture.height, createdAt: date,
    encrypted: true, iv: sealed.iv, fp: jk.fp,
  };
  const row = await seal(jk, "photo", date, fileId, { v: 1, fileId, at: Date.now() });
  await write(jk, [row], { files: [file] });
  return fileId;
}

/** A journal photo, opened: "missing" until it has synced here, "unreadable" if it won't open. */
export async function openJournalPhoto(
  jk: JournalKey,
  fileId: string,
): Promise<{ state: "ok"; blob: Blob } | { state: "missing" } | { state: "unreadable" }> {
  const f = await db.files.get(fileId);
  if (!f || f.status === "purged") return { state: "missing" };
  if (f.encrypted !== true || !f.iv || (f.fp !== undefined && f.fp !== jk.fp)) return { state: "unreadable" };
  try {
    const bytes = await openBytes(jk.key, { iv: f.iv, ct: f.data }, fileAad(f.id));
    return { state: "ok", blob: new Blob([bytes as BlobPart], { type: f.mime }) };
  } catch {
    return { state: "unreadable" };
  }
}

/** The day a morning page opens in Read back. */
export const morningOpensOn = (date: ISODate): ISODate => addDays(date, MORNING_LOCK_DAYS);

/** Every finished page (row ids, no content), newest day first. Nothing is decrypted. */
export async function listReadBack(): Promise<{ id: string; date: ISODate }[]> {
  const rows = await db.journal.where("kind").anyOf("page", "morning").toArray();
  return rows
    .sort((a, b) => b.date.localeCompare(a.date) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0))
    .map((r) => ({ id: r.id, date: r.date }));
}

export type MorningText =
  | { state: "locked"; opensOn: ISODate }
  | { state: "ok"; text: string }
  | { state: "none" }
  | { state: "unreadable" };

/**
 * Read back: one finished page, only once MORNING_LOCK_DAYS have passed since its day
 * (`today` is injected). While locked the row is not even decrypted.
 */
export async function readMorningPage(jk: JournalKey, id: string, today: ISODate): Promise<MorningText> {
  const row = await db.journal.get(id);
  if (!row || (row.kind !== "page" && row.kind !== "morning")) return { state: "none" };
  const opensOn = morningOpensOn(row.date);
  if (today < opensOn) return { state: "locked", opensOn };
  if (row.kind === "page") {
    const o = await openRow(jk, row, "page");
    return o.state === "ok" ? { state: "ok", text: o.entry.text } : { state: "unreadable" };
  }
  const o = await openRow(jk, row, "morning");
  if (o.state === "unreadable") return { state: "unreadable" };
  return o.entry.pages > 0 ? { state: "ok", text: o.entry.text } : { state: "none" };
}

// ---- check-in ----------------------------------------------------------------------------

/**
 * One question's answer for the day, merged across devices (each device writes its own row):
 * the newest non-empty answer, moved past if any device moved past it.
 */
export interface CheckinAnswer {
  answer: string | null;
  done: boolean;
  at: number;
  /** Cleared on purpose with Edit (bug #30). */
  cleared?: boolean;
  /**
   * Skipped on purpose, with nothing written, on every device that has a row for it (bug #40).
   * Anything less sure (a blank from Next, a lost answer, an older row) leaves it unset, so the
   * finished check-in shows the question.
   */
  skipped?: boolean;
}

/**
 * The day's answer to a question from every device's rows: the newest answer with words, or
 * the newest she cleared on purpose (Edit, bug #30). A skipped or empty one never erases
 * another device's words.
 */
function mergeAnswer(prev: CheckinAnswer | undefined, next: CheckinAnswer): CheckinAnswer {
  if (!prev) return next;
  const counts = (x: CheckinAnswer) => x.answer !== null || x.cleared === true;
  const pick = (a: CheckinAnswer, b: CheckinAnswer) => {
    if (counts(a) !== counts(b)) return counts(a) ? a : b;
    return a.at >= b.at ? a : b;
  };
  const best = pick(prev, next);
  const skipped = !counts(best) && prev.skipped === true && next.skipped === true;
  return {
    answer: best.answer, done: prev.done || next.done, at: Math.max(prev.at, next.at),
    ...(best.cleared ? { cleared: true } : {}), ...(skipped ? { skipped: true } : {}),
  };
}

/** One answer row as the day reads it: `skipped` only on an empty one she skipped (bug #40). */
function answerOfEntry(e: AnswerEntry): CheckinAnswer {
  return {
    answer: e.answer, done: e.done, at: e.at,
    ...(e.cleared ? { cleared: true } : {}),
    ...(e.skipped === true && e.answer === null && !e.cleared ? { skipped: true } : {}),
  };
}

export interface CheckinDay {
  date: ISODate;
  /** The day's questions: the set (if any), then any other answered prompts (nothing is lost). */
  prompts: string[];
  /** Whether a set row exists for the day (another device may have opened it first). */
  hasSet: boolean;
  answers: Map<string, CheckinAnswer>;
  /** Rows for the day this device can't open (each skipped on its own). */
  unreadable: number;
}

/** One day's check-in, from its set and answer rows (and the earlier shape, split). */
export async function readCheckinDay(jk: JournalKey, date: ISODate): Promise<CheckinDay> {
  let set: string[] | null = null;
  let legacy: Shape<"checkin"> | null = null;
  const answers = new Map<string, CheckinAnswer>();
  const byPrompt = new Map<string, { e: AnswerEntry; row: JournalRow }[]>();
  let unreadable = 0;
  for (const row of await rowsOn(date)) {
    if (row.kind === "set") {
      const o = await openRow(jk, row, "set");
      if (o.state === "ok") set = o.entry.prompts;
      else unreadable++;
    } else if (row.kind === "answer") {
      const o = await openRow(jk, row, "answer");
      if (o.state === "ok") {
        const list = byPrompt.get(o.entry.prompt) ?? [];
        list.push({ e: o.entry, row });
        byPrompt.set(o.entry.prompt, list);
      } else unreadable++;
    } else if (row.kind === "checkin") {
      const o = await openRow(jk, row, "checkin");
      if (o.state === "ok") legacy = o.entry;
      else unreadable++;
    }
  }
  // After a Replace (deviceIds.ts), what this device saved for a question since (under its
  // current id) stands over its own earlier rows (former ids) that were here when it was written
  // (`over`): a clear or a Skip on purpose stays (bug #52). Words of its own that synced in later
  // (newer than that), and every other device's answers, merge as always.
  const here = (await db.syncMeta.get("deviceId"))?.value;
  const former = await formerDeviceIds();
  for (const [prompt, list] of byPrompt) {
    const mine = typeof here === "string" ? list.filter((r) => answerFrom(r.row, here)) : [];
    const over = Math.max(-1, ...mine.map((r) => r.e.over ?? -1));
    for (const r of list) {
      if (r.e.at <= over && former.some((d) => answerFrom(r.row, d))) continue;
      answers.set(prompt, mergeAnswer(answers.get(prompt), answerOfEntry(r.e)));
    }
  }
  if (legacy) {
    legacy.prompts.forEach((p, i) => {
      if (answers.has(p)) return;
      const reached = legacy!.finished || i < legacy!.step;
      if (reached || legacy!.answers[i] !== null) answers.set(p, { answer: legacy!.answers[i] ?? null, done: reached, at: 0 });
    });
  }
  const base = set ?? legacy?.prompts ?? [];
  const extra = [...answers.entries()]
    .filter(([p]) => !base.includes(p))
    .sort((a, b) => a[1].at - b[1].at)
    .map(([p]) => p);
  return { date, prompts: [...base, ...extra], hasSet: set !== null || legacy !== null, answers, unreadable };
}

/**
 * The questions she wrote an answer to that day, in order. Skipped ones (and ones never
 * reached) aren't kept for looking back at (Esme, 2026-11-04); they go back into circulation.
 */
export function answeredPrompts(day: CheckinDay): string[] {
  return day.prompts.filter((p) => (day.answers.get(p)?.answer ?? "").trim() !== "");
}

/**
 * The questions a past check-in shows (Esme, 2026-11-06: whatever she completes stays easy to
 * revisit): any with words, and any she moved past that has none (saved blank, cleared or lost,
 * shown as "No answer saved"). Only a question she skipped on purpose is left out.
 */
export function shownPrompts(day: CheckinDay): string[] {
  return day.prompts.filter((p) => {
    const a = day.answers.get(p);
    if ((a?.answer ?? "").trim() !== "") return true;
    return a?.done === true && a.skipped !== true;
  });
}

/** The first question not yet moved past (Next / Skip), or -1 once every one is. */
export function currentStep(day: CheckinDay): number {
  return day.prompts.findIndex((p) => !day.answers.get(p)?.done);
}

/**
 * The first device to open the check-in for a day writes the day's questions; every other
 * device then uses them. Returns false when a set was already there (nothing written).
 */
export async function ensureCheckinSet(jk: JournalKey, date: ISODate, prompts: string[]): Promise<boolean> {
  const row = await seal(jk, "set", date, undefined, { v: 1, prompts, at: Date.now() });
  return write(jk, [row], { onlyIfAbsent: true });
}

/**
 * Saves this device's answer to one question: its own row
 * `answer:<date>:<promptKey>:<deviceId>`, so it can never replace another device's answer
 * (or another question's). The prompt id is only inside the sealed entry; the row id carries
 * an opaque HMAC of it.
 */
export async function saveAnswer(
  jk: JournalKey,
  date: ISODate,
  prompt: string,
  deviceId: string,
  answer: string | null,
  done: boolean,
  /**
   * A finished check-in's Edit: `session` writes this Edit's own new row
   * (`<promptKey>:<deviceId>-e<session>`), never over an earlier one (bug #24), and an emptied
   * answer is saved as cleared on purpose (bug #30).
   */
  edit?: { session: string; seenAt?: number },
  /** Skip pressed: an empty answer is saved as skipped (bug #40); words are kept as words. */
  skip = false,
): Promise<void> {
  deviceId = await writerId(deviceId);
  const text = answer && answer.trim() ? answer : null;
  const pk = await promptKey(jk, prompt);
  // An Edit is always newer than the answer she had in front of her (`seenAt`; without it, every
  // answer here now), whatever this device's clock says (bug #32: a phone's clock ahead never
  // wins over her change here). Words that arrive from elsewhere while she edits can still be newer.
  const before = edit ? (edit.seenAt !== undefined ? [edit.seenAt] : (await answersTo(jk, date, pk)).map((e) => e.at)) : [];
  const at = Math.max(Date.now(), ...before.map((t) => t + 1));
  const suffix = edit ? `${pk}:${deviceId}-e${edit.session}` : await ownAnswerSuffix(jk, date, prompt, deviceId);
  const over = await answerOver(jk, date, prompt, deviceId, edit ? undefined : suffix);
  const entry: AnswerEntry = {
    v: 1, prompt, answer: text, done, at,
    ...(edit && text === null ? { cleared: true as const } : {}),
    ...(skip && !edit && text === null ? { skipped: true as const } : {}),
    ...(over !== undefined ? { over } : {}),
  };
  await write(jk, [await seal(jk, "answer", date, suffix, entry)]);
}

/**
 * `over` for this device's answer row (AnswerEntry): the row it already has keeps its own (what
 * was here when it was first written); a new one takes the newest of this device's answers to
 * the question under a former id here now (deviceIds.ts), or none.
 */
async function answerOver(jk: JournalKey, date: ISODate, prompt: string, deviceId: string, suffix?: string): Promise<number | undefined> {
  if (suffix) {
    const have = await db.journal.get(journalId("answer", date, suffix));
    if (have) {
      const o = await openRow(jk, have, "answer");
      return o.state === "ok" ? o.entry.over : undefined;
    }
  }
  const old = await formerAnswer(jk, date, prompt, deviceId);
  return old?.state === "ok" ? old.entry.at : undefined;
}

/**
 * Whether an answer row (`<promptKey>:<deviceId>`, or with `-2` or an Edit's `-e<session>`) is
 * from `device`. Matched against the id itself: a device id may end in "-e…" of its own.
 */
const answerFrom = (row: JournalRow, device: string) => {
  const rest = suffixOf(row);
  const part = rest.slice(rest.indexOf(":") + 1);
  if (rest.indexOf(":") < 0 || !part.startsWith(device)) return false;
  const tail = part.slice(device.length);
  return tail === "" || tail === "-2" || /^-e[0-9a-z]+$/.test(tail);
};

/** Every answer row to one question on a day (any device) that opens here. */
async function answersTo(jk: JournalKey, date: ISODate, pk: string): Promise<AnswerEntry[]> {
  const prefix = `answer:${date}:${pk}:`;
  const out: AnswerEntry[] = [];
  for (const row of (await rowsOn(date)).filter((r) => r.kind === "answer" && r.id.startsWith(prefix))) {
    const o = await openRow(jk, row, "answer");
    if (o.state === "ok") out.push(o.entry);
  }
  return out;
}

/**
 * This device's answer row for a question: `<promptKey>:<deviceId>`, or, when that row is here
 * and won't open (damaged), `<promptKey>:<deviceId>-2` beside it: the row that won't open is
 * never written over (bug #20, re-review m4), and she can still answer and move on.
 */
async function ownAnswerSuffix(jk: JournalKey, date: ISODate, prompt: string, deviceId: string): Promise<string> {
  const pk = await promptKey(jk, prompt);
  for (const device of [deviceId, `${deviceId}-2`]) {
    if (!(await wontOpen(jk, journalId("answer", date, `${pk}:${device}`), "answer"))) return `${pk}:${device}`;
  }
  throw new Error(CANT_OPEN);
}

/**
 * Next / Skip on a box with nothing new typed: marks this device's row moved past and keeps
 * whatever answer that row already holds (typed here earlier), with the time it was typed.
 * Never copies another device's answer, never blanks this device's own one, and never makes
 * its words look newer than they are.
 */
export async function moveAnswerOn(
  jk: JournalKey, date: ISODate, prompt: string, deviceId: string, how: { skip?: boolean } = {},
): Promise<void> {
  const skip = how.skip === true;
  deviceId = await writerId(deviceId);
  const suffix = await ownAnswerSuffix(jk, date, prompt, deviceId);
  const own = await db.journal.get(journalId("answer", date, suffix));
  // With no row of its own since a Replace, this device starts from its own earlier answer (under
  // a former id, deviceIds.ts), with the time it was typed, so Next keeps those words (bug #52).
  const o = own ? await openRow(jk, own, "answer") : await formerAnswer(jk, date, prompt, deviceId);
  if (!o) return saveAnswer(jk, date, prompt, deviceId, null, true, undefined, skip); // nothing here: an empty answer never wins
  if (o.state !== "ok") throw new Error("That answer could not be read, so it was left as it is.");
  // Only "moved past" changes: the words keep the time they were written, so they never look
  // newer than an answer (or a clear) made since on another device (bug #33).
  // Skip on a row with no words marks it skipped (bug #40); Next, or words, never do.
  const { skipped: _was, ...entry } = own ? o.entry : { ...o.entry, over: o.entry.at };
  const skipped = skip && entry.answer === null && !entry.cleared;
  await write(jk, [await seal(jk, "answer", date, suffix, { ...entry, done: true, ...(skipped ? { skipped: true as const } : {}) })]);
}

/** This device's newest answer to a question under a former id (deviceIds.ts), opened, or null. */
async function formerAnswer(jk: JournalKey, date: ISODate, prompt: string, deviceId: string): Promise<Opened<AnswerEntry> | null> {
  const { former } = await ownDevices(deviceId);
  if (former.length === 0) return null;
  const pk = await promptKey(jk, prompt);
  let best: AnswerEntry | null = null;
  for (const row of (await rowsOn(date)).filter((r) => r.kind === "answer" && r.id.startsWith(`answer:${date}:${pk}:`))) {
    if (!former.some((d) => answerFrom(row, d))) continue;
    const o = await openRow(jk, row, "answer");
    if (o.state === "ok" && (!best || o.entry.at > best.at)) best = o.entry;
  }
  return best && { state: "ok", entry: best };
}

/** Every day with a check-in, newest first. */
export async function listCheckinDays(jk: JournalKey): Promise<CheckinDay[]> {
  const rows = await db.journal.where("kind").anyOf("set", "answer", "checkin").toArray();
  const dates = [...new Set(rows.map((r) => r.date))].sort((a, b) => b.localeCompare(a));
  return Promise.all(dates.map((d) => readCheckinDay(jk, d)));
}

// ---- Choose questions (synced) -------------------------------------------------------------

/** The chosen questions, or null when never chosen (or not readable here). */
export async function readPromptSettings(jk: JournalKey): Promise<string[] | null> {
  const row = await db.journal.get("settings");
  if (!row) return null;
  const o = await openRow(jk, row, "settings");
  return o.state === "ok" ? o.entry.active : null;
}

export async function savePromptSettings(jk: JournalKey, active: string[], today: ISODate): Promise<void> {
  if (await wontOpen(jk, "settings", "settings")) throw new Error(CANT_OPEN); // never written over (bug #20)
  await write(jk, [await seal(jk, "settings", today, undefined, { v: 1, active: [...new Set(active)] })]);
}

// ---- mental health exercise (exercise brief) ------------------------------------------------

/** Shown when a card file is too big to store at all. */
export const CARDS_TOO_BIG = "That card file is too big to store. Nothing was changed.";
/** The most card text (JSON) one chunk row holds before sealing (split on card boundaries). */
export const CARDS_CHUNK_BYTES = 250_000;
/** The most card text (JSON) a whole set may have. */
export const MAX_CARDS_BYTES = 8_000_000;

/** "syncing": the set's manifest is here but not all its chunks yet. */
export type CardsState = { state: "none" } | { state: "ok"; set: CardSet } | { state: "unreadable" } | { state: "syncing" };

/**
 * The imported exercise cards, if any: the chunks the `cards` manifest names, joined (or the
 * earlier single-row set). A chunk that hasn't arrived yet, or is from another import, means
 * the set is still syncing; a chunk this key can't open makes it unreadable.
 */
export async function readExerciseCards(jk: JournalKey): Promise<CardsState> {
  const row = await db.journal.get("cards");
  if (!row) return { state: "none" };
  const o = await openRow(jk, row, "cards");
  if (o.state !== "ok") return { state: "unreadable" };
  const e = o.entry;
  if (e.v === 4) return { state: "unreadable" };
  if (e.v === 1 || e.v === 2) {
    const set = readStoredSet(e.v, e.source, e.cards, e.tracks);
    return set ? { state: "ok", set } : { state: "unreadable" };
  }
  if (e.v !== 3) return { state: "unreadable" };
  const chunks = await Promise.all(Array.from({ length: e.chunks }, (_, k) => db.journal.get(journalId("cards", row.date, String(k)))));
  // The same manifest and chunks as last time: the set already opened (review M7: not every
  // database change decrypts and checks the whole set again).
  const key = [jk.fp, row.iv, ...chunks.map((c) => c?.iv ?? "-")].join("|");
  if (opened?.key === key) return opened.state;
  const cards: Record<string, unknown>[] = [];
  for (const [k, chunk] of chunks.entries()) {
    if (!chunk) return { state: "syncing" };
    const c = await openRow(jk, chunk, "cards");
    if (c.state !== "ok") return { state: "unreadable" };
    if (c.entry.v !== 4 || c.entry.k !== k) return { state: "unreadable" };
    if (c.entry.setId !== e.setId) return { state: "syncing" }; // an earlier import's chunk: the new one is on its way
    cards.push(...c.entry.cards);
  }
  const set = readStoredSet(e.version, e.source, cards, e.tracks);
  const state: CardsState = set ? { state: "ok", set } : { state: "unreadable" };
  if (set) opened = { key, state };
  return state;
}

/** The last card set opened from chunks, by its rows (one at a time; it holds no plaintext beyond memory). */
let opened: { key: string; state: CardsState } | null = null;

/** The stored cards in chunks of at most CARDS_CHUNK_BYTES of JSON, on card boundaries. */
function chunked(cards: Record<string, unknown>[]): Record<string, unknown>[][] {
  const enc = new TextEncoder();
  const out: Record<string, unknown>[][] = [[]];
  let size = 0;
  for (const c of cards) {
    const n = enc.encode(JSON.stringify(c)).length + 1;
    if (size + n > CARDS_CHUNK_BYTES && out[out.length - 1]!.length > 0) {
      out.push([]);
      size = 0;
    }
    out[out.length - 1]!.push(c);
    size += n;
  }
  return out;
}

/**
 * Import: the cards sealed in chunks `cards:0` … `cards:<n-1>` (each its own synced row, at most
 * CARDS_CHUNK_BYTES of card text), then the manifest `cards` naming this import and n, all in
 * one transaction (the manifest last). A new import writes a new set of chunks and manifest; an
 * earlier import's higher-numbered chunks are left as they are and never read (readers read only
 * the n the manifest names). Refused (nothing stored) if the set is too big to store at all.
 */
export async function importExerciseCards(jk: JournalKey, set: CardSet, today: ISODate): Promise<void> {
  const stored = storedCards(set);
  if (new TextEncoder().encode(JSON.stringify(stored)).length > MAX_CARDS_BYTES) throw new Error(CARDS_TOO_BIG);
  const setId = crypto.randomUUID();
  const parts = chunked(stored);
  const rows: JournalRow[] = [];
  for (const [k, cards] of parts.entries()) {
    const id = journalId("cards", today, String(k));
    const sealed = await sealJson(jk.key, { v: 4, setId, k, cards }, journalAad(id));
    if (sealed.ct.length > MAX_JOURNAL_CT) throw new Error(CARDS_TOO_BIG);
    rows.push({ id, kind: "cards", date: today, fp: jk.fp, ...sealed });
  }
  // An earlier import's higher chunks are emptied, so they don't linger (review M3).
  for (const old of await db.journal.where("kind").equals("cards").toArray()) {
    const k = old.id.startsWith("cards:") ? Number(old.id.slice("cards:".length)) : -1;
    if (k < parts.length) continue;
    const id = journalId("cards", today, String(k));
    rows.push({ id, kind: "cards", date: today, fp: jk.fp, ...(await sealJson(jk.key, { v: 4, setId, k, cards: [] }, journalAad(id))) });
  }
  const tracks = storedTracks(set);
  const manifest = {
    v: 3, setId, chunks: parts.length, version: set.version, source: set.source, ...(tracks ? { tracks } : {}),
    importedAt: Date.now(), at: Date.now(),
  };
  const id = journalId("cards", today);
  rows.push({ id, kind: "cards", date: today, fp: jk.fp, ...(await sealJson(jk.key, manifest, journalAad(id))) });
  if (!rows.every(validJournal)) throw new Error("That journal entry could not be saved.");
  await write(jk, rows);
}

export interface ExerciseProgress {
  /** Every device's cards for each day, and whether each was done. */
  marks: ExerciseMark[];
  /** Starred cards by id (per card, the newest mark from any device). */
  starred: Set<string>;
  /** Rows this device can't open (each skipped on its own). */
  unreadable: number;
}

/**
 * The days with an exercise progress row or a card response row this device can't open (their
 * dates are in clear), so a reader can hold back only those days (Together link review M9).
 */
export async function unreadableExerciseDates(jk: JournalKey): Promise<Set<ISODate>> {
  const out = new Set<ISODate>();
  for (const row of await db.journal.where("kind").anyOf("exercise", "exercise-entry").toArray()) {
    if (out.has(row.date)) continue;
    const o = row.kind === "exercise" ? await openRow(jk, row, "exercise") : await openRow(jk, row, "exercise-entry");
    if (o.state !== "ok") out.add(row.date);
  }
  return out;
}

/** All exercise progress and stars, from every device's rows (version 1 rows, by day, read as "day-N"). */
export async function readExerciseProgress(jk: JournalKey): Promise<ExerciseProgress> {
  const marks: ExerciseMark[] = [];
  const stars: StarMark[][] = [];
  let unreadable = 0;
  for (const row of await db.journal.where("kind").anyOf("exercise", "stars").toArray()) {
    if (row.kind === "exercise") {
      const o = await openRow(jk, row, "exercise");
      if (o.state !== "ok") {
        unreadable++;
        continue;
      }
      const e = o.entry;
      const device = suffixOf(row);
      marks.push({ date: row.date, device, id: e.v === 1 ? legacyCardId(e.day) : e.id, done: e.done, primary: true });
      if (e.v === 2) for (const id of e.also) marks.push({ date: row.date, device, id, done: true, primary: false });
      if (e.v === 2) for (const id of e.logged ?? []) marks.push({ date: row.date, device, id, done: false, primary: false, logged: true });
    } else {
      const o = await openRow(jk, row, "stars");
      if (o.state !== "ok") unreadable++;
      else if (o.entry.v === 1) stars.push(o.entry.marks.map((m) => ({ id: legacyCardId(m.day), on: m.on, at: m.at })));
      else stars.push(o.entry.marks);
    }
  }
  // Freeform work she deleted no longer counts (its mark may be on another device's row).
  const gone = await deletedFreeform(jk, marks);
  return { marks: gone.size ? marks.filter((m) => !gone.has(`${m.date}|${m.id}`)) : marks, starred: mergeStars(stars), unreadable };
}

/**
 * This device's own progress row for the day, opened (never written over if it won't open).
 * Without one under its current id, the newest under a former id (deviceIds.ts) is where its
 * new row starts from; one of those that won't open is left out.
 */
async function ownMarks(jk: JournalKey, date: ISODate, deviceId: string): Promise<ExerciseEntryV2 | null> {
  const own = await ownRow(deviceId, (d) => journalId("exercise", date, d));
  if (!own) return null;
  const o = await openRow(jk, own.row, "exercise");
  if (o.state !== "ok" && own.former) return null;
  if (o.state !== "ok") throw new Error(CANT_OPEN);
  const e = o.entry;
  return e.v === 2 ? e : { v: 2, id: legacyCardId(e.day), done: e.done, also: [], at: e.at };
}

/**
 * This device's row for the day with one card marked: today's card (`todayId`) is the row's
 * own card; any other card done that day goes in `also`.
 */
function marked(prev: ExerciseEntryV2 | null, todayId: string, cardId: string, done: boolean, log = false): ExerciseEntryV2 {
  let id = prev?.id ?? todayId;
  let ownDone = prev?.done ?? false;
  let also = (prev?.also ?? []).filter((x) => x !== cardId);
  const logged = (prev?.logged ?? []).filter((x) => x !== cardId);
  if (log) return { v: 2, id, done: ownDone, also, logged: [...logged, cardId], at: Date.now() };
  if (cardId === todayId) {
    if (id !== todayId && ownDone) also = [...also.filter((x) => x !== id), id]; // the earlier card stays done
    id = todayId;
    ownDone = done;
  } else if (done) {
    also = [...also, cardId];
  }
  return { v: 2, id, done: ownDone, also, ...(logged.length ? { logged } : {}), at: Date.now() };
}

/**
 * This device's marks row is read, changed and written outside one transaction (sealing can't
 * run inside it), so its changes go one at a time (review M5: two quick submits never lose a mark).
 */
let marksQueue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(op: () => Promise<T>): Promise<T> {
  const next = marksQueue.then(op, op);
  marksQueue = next.catch(() => undefined);
  return next;
}

/** Marks today's card done or not on this device's own row for the day (further cards stay). */
export function saveExerciseMark(jk: JournalKey, date: ISODate, device: string, cardId: string, done: boolean): Promise<void> {
  return oneAtATime(async () => {
    const deviceId = await writerId(device);
    const next = marked(await ownMarks(jk, date, deviceId), cardId, cardId, done);
    await write(jk, [await seal(jk, "exercise", date, deviceId, next)]);
  });
}

/**
 * Records the card shown today on this device (not done), so it stays today's card all day.
 * Returns false (nothing written) if this device already has a row for the day.
 */
export async function recordExerciseShown(jk: JournalKey, date: ISODate, device: string, cardId: string): Promise<boolean> {
  const deviceId = await writerId(device);
  const entry: ExerciseEntryV2 = { v: 2, id: cardId, done: false, also: [], at: Date.now() };
  return write(jk, [await seal(jk, "exercise", date, deviceId, entry)], { onlyIfAbsent: true });
}

// ---- exercise responses (journal polish brief) ---------------------------------------------

/**
 * The card a response belongs to. A version 1 card's responses are keyed (and stored) by its
 * day and theme, as before; a version 2 card's by its id.
 */
export interface ExerciseCardRef {
  id: string;
  day: number | null;
  theme: string;
  legacy: boolean;
}

export const cardRef = (c: ExerciseCard): ExerciseCardRef => ({ id: c.id, day: c.day, theme: c.theme, legacy: c.legacy });

/** A day's response to one card, merged across devices. */
export interface ExerciseResponse {
  date: ISODate;
  /** The card's id ("day-N" for a version 1 card). */
  id: string;
  day: number | null;
  theme: string;
  /** The newest non-empty response from any device (else the newest). */
  text: string;
  /** A card with parts: each part's answer (with its prompt); null for a single response. */
  parts: PartAnswer[] | null;
  at: number;
  /** The text shown is exactly what was last submitted (nothing typed since). */
  saved: boolean;
  /** Submitted on some device at least once (a draft only, if not). */
  submitted: boolean;
  /**
   * Every other version of it with something written (another device's, an unsent draft, the
   * card's earlier key), newest first, so nothing she wrote is ever hidden. A version with the
   * same words as the one shown is left out.
   */
  others: ResponseVersion[];
}

/** One stored version of a response (one row). */
export interface ResponseVersion {
  text: string;
  parts: PartAnswer[] | null;
  at: number;
  /** Exactly what was submitted (not a draft typed after). */
  submitted: boolean;
  /** Submitted before the one shown, which is her edit of it (review I4: "Earlier version"). */
  earlier?: boolean;
}

const ENTRY_PREFIX = "exercise-entry:";

const cardKey = (jk: JournalKey, card: ExerciseCardRef) =>
  card.legacy ? exerciseCardKey(jk, card.day!, card.theme) : exerciseCardIdKey(jk, card.id);

async function entryRowId(jk: JournalKey, date: ISODate, card: ExerciseCardRef, deviceId: string): Promise<string> {
  return journalId("exercise-entry", date, `${await cardKey(jk, card)}:${deviceId}`);
}

/**
 * This device's drafts of a card go in their own row (`…:<deviceId>-draft`), never in the row
 * Submit writes, so an autosave can't overwrite what she submitted (Esme, 2026-11-04). Earlier
 * code still reads it: it groups it with the card's other rows, like another device's.
 */
const DRAFT_SUFFIX = "-draft";
const draftRowId = (jk: JournalKey, date: ISODate, card: ExerciseCardRef, deviceId: string) =>
  entryRowId(jk, date, card, `${deviceId}${DRAFT_SUFFIX}`);
/**
 * An edit of a submitted answer (review I4) is a NEW submitted row (`…:<deviceId>-e<time>`), so
 * the one it replaces stays, shown as "Earlier version". Earlier code groups it with the rest.
 */
const EDIT_ROW = /-e[0-9a-z]+$/;
/** The device a submitted row came from (an edit row's own suffix taken off). */
const baseDevice = (e: ExerciseResponseEntry) => (e.edit ? deviceOf(e).replace(EDIT_ROW, "") : deviceOf(e));
/** Each opened response's row id (to tell this device's draft and an edit apart). */
const rowOf = new WeakMap<ExerciseResponseEntry, string>();
const deviceOf = (e: ExerciseResponseEntry) => {
  const id = rowOf.get(e) ?? "";
  return id.slice(id.lastIndexOf(":") + 1);
};

export type { PartAnswer };

/** What she wrote for a card: one text, or (a card with parts) each part's answer. */
export type ResponseValue = string | PartAnswer[];

const line = (x: unknown) => typeof x === "string" && x.trim() !== "";
const fullRow = (r: unknown) => Array.isArray(r) && r.length > 0 && r.every(line);
const emptyRow = (r: unknown) => Array.isArray(r) && !r.some(line);

/** One part's answer is there in full (a list or chain: every line; a table: every row, or the first for "up to"; a tracker: every day). */
export function answerFilled(a: PartAnswer): boolean {
  const v = a.answer;
  switch (a.kind) {
    case "text":
      return line(v);
    case "list":
    case "chain":
      return Array.isArray(v) && v.length > 0 && (v as unknown[]).every(line);
    case "table":
      if (!Array.isArray(v) || v.length === 0) return false;
      return tableUpTo(a.prompt) ? fullRow(v[0]) && (v as unknown[]).every((r) => fullRow(r) || emptyRow(r)) : (v as unknown[]).every(fullRow);
    case "tracker":
      return Array.isArray(v) && v.length > 0 && (v as unknown[]).every(fullRow);
    case "checklist":
      // Every item has its choice (the second of its [item, choice, note] row); the note is optional.
      return Array.isArray(v) && v.length > 0 && (v as unknown[]).every((r) => Array.isArray(r) && line(r[1]));
    case "rating":
    case "scale":
      return typeof v === "number";
    default:
      return typeof v === "string" && v !== "";
  }
}

/** Anything at all written or chosen (a draft worth keeping and showing). */
const started = (v: unknown): boolean => (Array.isArray(v) ? v.some(started) : typeof v === "string" ? v.trim() !== "" : v !== null);
/** A checklist's rows start with the item's own words, which are not hers: only the choice and note count. */
const partStarted = (a: PartAnswer) =>
  a.kind === "checklist" && Array.isArray(a.answer) ? started((a.answer as unknown[]).map((r) => (Array.isArray(r) ? r.slice(1) : r))) : started(a.answer);

/**
 * Something new in a tracker since `baseline` (the days carried forward from an earlier day):
 * a field filled now that was empty then (review I2: only new input logs a day).
 */
export function trackerNewInput(value: ResponseValue, baseline: ResponseValue | null | undefined): boolean {
  if (typeof value === "string") return false;
  return value.some((a, i) => {
    if (a.kind !== "tracker" || !Array.isArray(a.answer)) return false;
    const before = typeof baseline === "string" || !baseline ? undefined : (baseline.find((b) => b.prompt === a.prompt && b.kind === a.kind) ?? baseline[i]);
    const was = Array.isArray(before?.answer) ? (before!.answer as unknown[]) : [];
    return (a.answer as unknown[]).some((day, d) =>
      Array.isArray(day) && day.some((cell, f) => line(cell) && !line(Array.isArray(was[d]) ? (was[d] as unknown[])[f] : undefined)),
    );
  });
}

/**
 * A card with a tracker, not finished: every other part filled and at least one tracker day
 * filled in. It can be saved for the day ("logged") without the card being done.
 */
export const responseLoggable = (value: ResponseValue): boolean =>
  typeof value !== "string" &&
  value.some((a) => a.kind === "tracker") &&
  value.every((a) => (a.kind === "tracker" ? Array.isArray(a.answer) && (a.answer as unknown[]).some(fullRow) : answerFilled(a)));
const hasContent = (e: { text: string; parts?: PartAnswer[] | null }) => e.text.trim() !== "" || (e.parts ?? []).some(partStarted);

/** Complete enough to submit: some text, or every part filled in. */
export const responseComplete = (value: ResponseValue): boolean =>
  typeof value === "string" ? value.trim() !== "" : value.length > 0 && value.every(answerFilled);

/**
 * The entry sealed for a card's response: a version 1 card keeps the earlier shape. `prev` is
 * the row being written over: whatever it holds that the new value has no place for (a part the
 * re-imported card no longer has, or its one text once the card has parts) is kept in the new
 * row, so a write never drops anything she wrote.
 */
function responseEntry(
  card: ExerciseCardRef, value: ResponseValue, submittedAt: number | null, at: number, prev: ExerciseResponseEntry | null = null,
): ExerciseResponseEntry {
  let text = typeof value === "string" ? value : "";
  let parts = typeof value === "string" ? undefined : value;
  if (prev && parts) {
    if (text.trim() === "" && prev.text.trim() !== "") text = prev.text;
    const now = parts;
    const kept = prev.v === 2 ? (prev.parts ?? []).filter((p) => partStarted(p) && !now.some((a) => a.prompt === p.prompt && a.kind === p.kind)) : [];
    if (kept.length) parts = [...now, ...kept].slice(0, MAX_PARTS);
  }
  if (card.legacy) return { v: 1, day: card.day!, theme: card.theme, text, submittedAt, at };
  return { v: 2, id: card.id, day: card.day, theme: card.theme, text, ...(parts ? { parts } : {}), submittedAt, at };
}

/** A row holds exactly what was submitted (not a draft typed after a submit). */
const isSubmitted = (r: ExerciseResponseEntry) => r.submittedAt !== null && r.submittedAt === r.at;
const partsOf = (r: ExerciseResponseEntry) => (r.v === 2 ? (r.parts ?? null) : null);
const contentKey = (r: ExerciseResponseEntry) => JSON.stringify([r.text, partsOf(r)]);

/**
 * One card's rows on one day (each device writes its own, and its drafts apart), merged.
 * - "read" (Read back, Past exercises, All cards): the newest SUBMITTED response shows; only
 *   with none, the newest draft. A draft never hides a submitted response (Esme, 2026-11-04).
 * - "edit" (the response box): the newest with anything written, so the box opens on what she
 *   typed last; "Saved" only while that is what was last submitted.
 * Every other version with something written is in `others`: nothing is hidden.
 */
function mergeResponses(
  date: ISODate, rows: ExerciseResponseEntry[], mode: "read" | "edit" = "read", devices: readonly string[] = [],
): ExerciseResponse | null {
  if (rows.length === 0) return null;
  const newest = (list: ExerciseResponseEntry[]) => list.reduce((a, b) => (b.at > a.at ? b : a));
  const filled = rows.filter((r) => hasContent({ text: r.text, parts: partsOf(r) }));
  const sent = filled.filter(isSubmitted);
  const lastSent = sent.length ? newest(sent) : null;
  // The box (edit): this device's own draft when it is the newest row, even emptied (bug #19:
  // she cleared her answer to rewrite it, and the old words must not come back).
  // This device's drafts: under its current id and, after a Replace, its former ids (bug #52: an
  // answer she emptied before the backup stays empty after it).
  const drafts = new Set(devices.map((d) => `${d}${DRAFT_SUFFIX}`));
  const ownDrafts = rows.filter((r) => drafts.has(deviceOf(r)));
  const own = ownDrafts.length ? newest(ownDrafts) : undefined;
  const ownLast = mode === "edit" && own && newest(rows) === own ? own : null;
  const best = ownLast ?? (mode === "read" && lastSent ? lastSent : newest(filled.length ? filled : rows));
  // Her edit (flagged in the sealed entry, never guessed from a device id: re-review m1).
  const edited = best.edit === true && isSubmitted(best);
  const seen = new Set([contentKey(best)]);
  const others: ResponseVersion[] = [];
  for (const r of [...filled].sort((a, b) => b.at - a.at)) {
    if (seen.has(contentKey(r))) continue;
    seen.add(contentKey(r));
    // "Earlier version" is only this device's own answer that the edit changed; another
    // device's stays "Also submitted" (re-review m1).
    const earlier = edited && isSubmitted(r) && r.at < best.at && baseDevice(r) === baseDevice(best);
    others.push({ text: r.text, parts: partsOf(r), at: r.at, submitted: isSubmitted(r), ...(earlier ? { earlier } : {}) });
  }
  return {
    date, id: best.v === 2 ? best.id : legacyCardId(best.day), day: best.day, theme: best.theme, text: best.text,
    parts: partsOf(best), at: best.at,
    saved: isSubmitted(best) || (lastSent !== null && contentKey(lastSent) === contentKey(best)),
    submitted: rows.some((r) => r.submittedAt !== null),
    others,
  };
}

/** One row group per day and card (the row id without its device), opened. */
async function openResponses(jk: JournalKey, rows: JournalRow[]) {
  const groups = new Map<string, { date: ISODate; entries: ExerciseResponseEntry[] }>();
  let unreadable = 0;
  for (const row of rows) {
    if (row.kind !== "exercise-entry") continue;
    const o = await openRow(jk, row, "exercise-entry");
    if (o.state !== "ok") {
      unreadable++;
      continue;
    }
    rowOf.set(o.entry, row.id);
    const group = row.id.slice(0, row.id.lastIndexOf(":"));
    const g = groups.get(group) ?? { date: row.date, entries: [] };
    g.entries.push(o.entry);
    groups.set(group, g);
  }
  return { groups: [...groups.values()], unreadable };
}

/**
 * A day's response to one card, from every device's row, as the box opens it. With `deviceId`,
 * this device's own draft shows when it is the newest row, even emptied.
 */
export async function readExerciseEntry(
  jk: JournalKey,
  date: ISODate,
  card: ExerciseCardRef,
  deviceId?: string,
): Promise<{ entry: ExerciseResponse | null; unreadable: number }> {
  const prefix = `${ENTRY_PREFIX}${date}:${await cardKey(jk, card)}:`;
  const { groups, unreadable } = await openResponses(jk, (await rowsOn(date)).filter((r) => r.id.startsWith(prefix)));
  const own = deviceId === undefined ? undefined : await ownDevices(deviceId);
  const devices = own ? [own.current, ...own.former] : [];
  return { entry: groups[0] ? mergeResponses(date, groups[0].entries, "edit", devices) : null, unreadable };
}

/** This device's own response row for the card, opened (never written over if it won't open). */
async function ownResponse(jk: JournalKey, id: string): Promise<ExerciseResponseEntry | null> {
  const existing = await db.journal.get(id);
  if (!existing) return null;
  const o = await openRow(jk, existing, "exercise-entry");
  if (o.state !== "ok") throw new Error(CANT_OPEN);
  return o.entry;
}

/**
 * What a new write of this device's response row starts from: its own row (`idFor(current)`),
 * else the newest under a former id (deviceIds.ts; one that won't open is left out).
 */
async function ownResponseOrFormer(
  jk: JournalKey, device: string, idFor: (device: string) => Promise<string>,
): Promise<ExerciseResponseEntry | null> {
  const { current, former } = await ownDevices(device);
  const here = await ownResponse(jk, await idFor(current));
  if (here || former.length === 0) return here;
  const old = newestRow(await db.journal.bulkGet(await Promise.all(former.map(idFor))));
  if (!old) return null;
  const o = await openRow(jk, old, "exercise-entry");
  return o.state === "ok" ? o.entry : null;
}

/**
 * Autosaves this device's response as typed (a draft: never marks the card Done). After a
 * Submit it keeps the submit time, so the response stays submitted but no longer "Saved".
 */
export async function saveExerciseDraft(
  jk: JournalKey,
  date: ISODate,
  deviceId: string,
  card: ExerciseCardRef,
  value: ResponseValue,
  /** The earlier day her words in the box came from (bug #9): once they're kept here, that day's draft is emptied. */
  carriedFrom?: ISODate,
): Promise<void> {
  const device = deviceId;
  deviceId = await writerId(device);
  const id = await draftRowId(jk, date, card, deviceId);
  const prev = await ownResponseOrFormer(jk, device, (d) => draftRowId(jk, date, card, d));
  const entry = responseEntry(card, value, null, Date.now(), prev);
  const row = await seal(jk, "exercise-entry", date, id.slice(`${ENTRY_PREFIX}${date}:`.length), entry);
  await write(jk, [row, ...(await carriedDraftEmptied(jk, card, deviceId, value, carriedFrom))]);
}

/**
 * A draft carried into today's box from an earlier day (bug #9: an unsent answer stays in the
 * box until she submits or clears it), emptied once her words are in today's row, so Read back
 * doesn't list the card twice. Only this device's own row, and only while today's has words.
 */
async function carriedDraftEmptied(
  jk: JournalKey, card: ExerciseCardRef, deviceId: string, value: ResponseValue, from: ISODate | undefined,
): Promise<JournalRow[]> {
  if (!from || !hasContent(typeof value === "string" ? { text: value } : { text: "", parts: value })) return [];
  const id = await draftRowId(jk, from, card, deviceId);
  const prev = await ownResponse(jk, id).catch(() => null); // one that won't open is never written over
  if (!prev || !hasContent({ text: prev.text, parts: partsOf(prev) })) return [];
  const empty = responseEntry(card, typeof value === "string" ? "" : [], null, Date.now());
  return [await seal(jk, "exercise-entry", from, id.slice(`${ENTRY_PREFIX}${from}:`.length), empty)];
}

/**
 * Submit: this device's response row (written whole, again on each Submit) and the card's
 * done mark on this device's progress row, in one transaction. `todayId` is today's card;
 * submitting another card ("Do the next one") marks that one done too, on the same day.
 */
export async function submitExerciseEntry(
  jk: JournalKey,
  date: ISODate,
  deviceId: string,
  card: ExerciseCardRef,
  value: ResponseValue,
  todayId: string = card.id,
  carriedFrom?: ISODate,
): Promise<void> {
  if (!responseComplete(value)) throw new Error("There is nothing to submit yet.");
  const device = deviceId;
  deviceId = await writerId(device);
  const id = await entryRowId(jk, date, card, deviceId);
  const prev = await ownResponseOrFormer(jk, device, (d) => entryRowId(jk, date, card, d));
  const carried = await carriedDraftEmptied(jk, card, deviceId, value, carriedFrom);
  await oneAtATime(async () => {
    const marks = marked(await ownMarks(jk, date, deviceId), todayId, card.id, true);
    const at = Date.now();
    const response = await seal(jk, "exercise-entry", date, id.slice(`${ENTRY_PREFIX}${date}:`.length), responseEntry(card, value, at, at, prev));
    const mark = await seal(jk, "exercise", date, deviceId, { ...marks, at });
    await write(jk, [response, mark, ...carried]);
  });
}

/**
 * Saves a change to a submitted answer (review I4: "Edit" on today's answer): a NEW submitted
 * row, so the answer it changes stays, shown under it as "Earlier version". The card stays done.
 * What the answer held that the card no longer has a place for is kept, as on every save.
 */
export async function saveExerciseEdit(
  jk: JournalKey,
  date: ISODate,
  deviceId: string,
  card: ExerciseCardRef,
  value: ResponseValue,
): Promise<void> {
  if (!responseComplete(value)) throw new Error("There is nothing to save yet.");
  deviceId = await writerId(deviceId);
  const prefix = `${ENTRY_PREFIX}${date}:${await cardKey(jk, card)}:`;
  const { groups } = await openResponses(jk, (await rowsOn(date)).filter((r) => r.id.startsWith(prefix)));
  const all = groups[0]?.entries ?? [];
  const sent = all.filter(isSubmitted);
  const prev = sent.length ? sent.reduce((a, b) => (b.at > a.at ? b : a)) : null;
  // Always newer than every version it was made over, whatever this device's clock says.
  const at = Math.max(Date.now(), ...all.map((e) => e.at + 1));
  const id = await entryRowId(jk, date, card, `${deviceId}-e${at.toString(36)}`);
  const entry = { ...responseEntry(card, value, at, at, prev), edit: true as const };
  await write(jk, [await seal(jk, "exercise-entry", date, id.slice(`${ENTRY_PREFIX}${date}:`.length), entry)]);
}

/**
 * A tracker card's day saved (Journal v2): this device's response row (submitted, so it shows
 * "Saved") and, on its progress row, the card logged for the day (not done: it comes back
 * tomorrow until every day is filled). The day counts on the Home row.
 */
export async function logExerciseEntry(
  jk: JournalKey,
  date: ISODate,
  deviceId: string,
  card: ExerciseCardRef,
  value: ResponseValue,
  todayId: string = card.id,
): Promise<void> {
  if (!responseLoggable(value)) throw new Error("There is nothing to save yet.");
  const carried = await readLatestExerciseEntry(jk, date, card);
  if (!trackerNewInput(value, carried?.parts)) throw new Error("There is nothing new to save yet.");
  const device = deviceId;
  deviceId = await writerId(device);
  const id = await entryRowId(jk, date, card, deviceId);
  const prev = await ownResponseOrFormer(jk, device, (d) => entryRowId(jk, date, card, d));
  await oneAtATime(async () => {
    const marks = marked(await ownMarks(jk, date, deviceId), todayId, card.id, false, true);
    const at = Date.now();
    const response = await seal(jk, "exercise-entry", date, id.slice(`${ENTRY_PREFIX}${date}:`.length), responseEntry(card, value, at, at, prev));
    const mark = await seal(jk, "exercise", date, deviceId, { ...marks, at });
    await write(jk, [response, mark]);
  });
}

/**
 * The newest response to a card before `date` and since it was last done (a tracker card
 * carries its earlier days forward; a new round starts empty, review M6), or null.
 */
export async function readLatestExerciseEntry(jk: JournalKey, date: ISODate, card: ExerciseCardRef): Promise<ExerciseResponse | null> {
  const key = `:${await cardKey(jk, card)}:`;
  const lastDone = (await readExerciseProgress(jk)).marks
    .filter((m) => m.id === card.id && m.done && m.date < date)
    .reduce<ISODate>((a, m) => (m.date > a ? m.date : a), "");
  const rows = (await db.journal.where("kind").equals("exercise-entry").toArray()).filter(
    (r) => r.date < date && r.date > lastDone && r.id.includes(key),
  );
  const { groups } = await openResponses(jk, rows);
  const all = groups.map((g) => mergeResponses(g.date, g.entries, "edit")!).sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at);
  return all[0] ?? null;
}

/**
 * Every response before `before` (one per day and card, merged across devices), newest
 * first. Empty drafts are left out; responses are readable any time.
 */
export async function listExerciseEntries(jk: JournalKey, before: ISODate): Promise<{ entries: ExerciseResponse[]; unreadable: number }> {
  const rows = (await db.journal.where("kind").equals("exercise-entry").toArray()).filter((r) => r.date < before);
  const { groups, unreadable } = await openResponses(jk, rows);
  // One entry per card and day, by the card's full id (a version 1 row by its own day and theme,
  // apart from every id'd card): never by day number alone, since two books each have a Day 1
  // (Esme, 2026-11-04).
  const byCard = new Map<string, { date: ISODate; entries: ExerciseResponseEntry[] }>();
  for (const g of groups) {
    const e = g.entries[0]!;
    const k = JSON.stringify(e.v === 2 ? [g.date, "id", e.id] : [g.date, "v1", e.day, e.theme]);
    const have = byCard.get(k);
    if (have) have.entries.push(...g.entries);
    else byCard.set(k, { date: g.date, entries: [...g.entries] });
  }
  const entries = [...byCard.values()]
    .filter((g) => !freeformDeletedIn(g.entries))
    .map((g) => mergeResponses(g.date, g.entries)!)
    .filter(hasContent)
    .sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at);
  return { entries, unreadable };
}

// ---- freeform work (journal/freeform.ts) ---------------------------------------------------
//
// Her own work for a day (today or the 7 days before it), stored exactly as a response to a card
// that is in no card file: `exercise-entry:<date>:<cardKey of its freeform id>:<deviceId>`, always
// submitted, its title as the response's theme. Its done mark goes on this device's progress row
// for THAT day as a further card done (`also`), never as the day's own card (which keeps today's
// card today's card all day). An edit is a new row (as "Edit" on an answer); a delete is a new
// row saying so, with nothing in it. No row is ever written over or removed.

/** What a freeform entry needs to be stored. */
const freeformRef = (id: string, title: string): ExerciseCardRef => ({ id, day: null, theme: cleanTitle(title), legacy: false });

/** Thrown when a title or the words are missing or too long (the form never lets that through). */
export const FREEFORM_NOT_READY = "A title and some words are needed.";

/** A freeform entry's newest row says it was deleted. */
function freeformDeletedIn(entries: ExerciseResponseEntry[]): boolean {
  const first = entries[0];
  if (!first || first.v !== 2 || !isFreeformId(first.id)) return false;
  return entries.reduce((a, b) => (b.at > a.at ? b : a)).deleted === true;
}

/**
 * The freeform entries among `marks` that she deleted, as `<date>|<id>`. Only their own rows are
 * opened (by their card key); a row that won't open is no sign of a delete (its day is held back
 * as unreadable where that matters).
 */
export async function deletedFreeform(jk: JournalKey, marks: readonly { date: ISODate; id: string }[]): Promise<Set<string>> {
  const out = new Set<string>();
  const seen = new Set<string>();
  for (const m of marks) {
    const k = `${m.date}|${m.id}`;
    if (!isFreeformId(m.id) || seen.has(k)) continue;
    seen.add(k);
    const prefix = `${ENTRY_PREFIX}${m.date}:${await exerciseCardIdKey(jk, m.id)}:`;
    const { groups } = await openResponses(jk, await db.journal.where("id").startsWith(prefix).toArray());
    if (freeformDeletedIn(groups.flatMap((g) => g.entries))) out.add(k);
  }
  return out;
}

/**
 * This device's progress row for `date` with the freeform entry marked done (or not): a further
 * card done that day. With no row yet, the row's own card is `todayId` (today's card, not done)
 * when there is one, else the entry itself. null: nothing to change.
 */
async function freeformMarked(
  jk: JournalKey, date: ISODate, deviceId: string, id: string, done: boolean, todayId?: string,
): Promise<JournalRow | null> {
  const prev = await ownMarks(jk, date, deviceId);
  if (!done) {
    if (!prev || (prev.id !== id && !prev.also.includes(id))) return null;
    const next: ExerciseEntryV2 = { ...prev, done: prev.id === id ? false : prev.done, also: prev.also.filter((x) => x !== id), at: Date.now() };
    return seal(jk, "exercise", date, deviceId, next);
  }
  if (prev && (prev.also.includes(id) || (prev.id === id && prev.done))) return null;
  return seal(jk, "exercise", date, deviceId, marked(prev, prev?.id ?? todayId ?? id, id, true));
}

/** The rows of one freeform entry on its day, opened (every device's, every version). */
async function freeformVersions(jk: JournalKey, date: ISODate, ref: ExerciseCardRef): Promise<ExerciseResponseEntry[]> {
  const prefix = `${ENTRY_PREFIX}${date}:${await cardKey(jk, ref)}:`;
  const { groups } = await openResponses(jk, await db.journal.where("id").startsWith(prefix).toArray());
  return groups.flatMap((g) => g.entries);
}

/** A new row of a freeform entry (an edit or a delete): `…:<deviceId>-<tag><time>`. */
async function freeformRow(jk: JournalKey, date: ISODate, ref: ExerciseCardRef, deviceId: string, tag: "e" | "x", entry: ExerciseResponseEntry) {
  const id = await entryRowId(jk, date, ref, `${deviceId}-${tag}${entry.at.toString(36)}`);
  return seal(jk, "exercise-entry", date, id.slice(`${ENTRY_PREFIX}${date}:`.length), entry);
}

/**
 * Adds freeform work for `date` (today or an earlier day): her words (submitted) and the day's
 * done mark, in one transaction. `todayId`: today's card, when the day is today and there is one.
 * Returns the entry's id.
 */
export async function addFreeform(
  jk: JournalKey, date: ISODate, deviceId: string, title: string, text: string, todayId?: string,
): Promise<string> {
  if (!freeformReady(title, text)) throw new Error(FREEFORM_NOT_READY);
  deviceId = await writerId(deviceId);
  const id = newFreeformId();
  const ref = freeformRef(id, title);
  const suffix = (await entryRowId(jk, date, ref, deviceId)).slice(`${ENTRY_PREFIX}${date}:`.length);
  await oneAtATime(async () => {
    const mark = await freeformMarked(jk, date, deviceId, id, true, todayId);
    const at = Date.now();
    const response = await seal(jk, "exercise-entry", date, suffix, responseEntry(ref, text, at, at));
    await write(jk, [response, ...(mark ? [mark] : [])]);
  });
  return id;
}

/**
 * Changes freeform work (its title and words): a new submitted row, so what it changes stays as
 * its earlier version. Its day's done mark is made sure of on this device's row too (an entry
 * deleted on another device meanwhile is back, and counts again).
 */
export async function editFreeform(
  jk: JournalKey, date: ISODate, deviceId: string, id: string, title: string, text: string, todayId?: string,
): Promise<void> {
  if (!isFreeformId(id) || !freeformReady(title, text)) throw new Error(FREEFORM_NOT_READY);
  deviceId = await writerId(deviceId);
  const ref = freeformRef(id, title);
  await oneAtATime(async () => {
    // Always newer than every version it was made over, whatever this device's clock says.
    const at = Math.max(Date.now(), ...(await freeformVersions(jk, date, ref)).map((e) => e.at + 1));
    const row = await freeformRow(jk, date, ref, deviceId, "e", { ...responseEntry(ref, text, at, at), edit: true });
    const mark = await freeformMarked(jk, date, deviceId, id, true, todayId);
    await write(jk, [row, ...(mark ? [mark] : [])]);
  });
}

/**
 * Deletes freeform work: a new row saying so (nothing in it), newer than every version, so it is
 * left out everywhere; the versions stay stored, as every journal row does. Its done mark comes
 * off this device's row; a mark on another device's row is left out when read (deletedFreeform).
 */
export async function deleteFreeform(jk: JournalKey, date: ISODate, deviceId: string, id: string, title: string): Promise<void> {
  if (!isFreeformId(id)) throw new Error("Only freeform work is deleted here.");
  deviceId = await writerId(deviceId);
  const ref = freeformRef(id, title);
  await oneAtATime(async () => {
    const all = await freeformVersions(jk, date, ref);
    if (all.length === 0) throw new Error("That freeform work isn't here.");
    const at = Math.max(Date.now(), ...all.map((e) => e.at + 1));
    const row = await freeformRow(jk, date, ref, deviceId, "x", { v: 2, id, day: null, theme: ref.theme, text: "", submittedAt: null, at, deleted: true });
    const mark = await freeformMarked(jk, date, deviceId, id, false);
    await write(jk, [row, ...(mark ? [mark] : [])]);
  });
}

// ---- the Claude inbox (inbox/filer.ts) -----------------------------------------------------
//
// An entry Claude dropped is filed as freeform work exactly as one she adds, with two
// differences: its id comes from the drop (inbox/drop.ts claudeFreeformId) and its response row's
// last part is the fixed `claude-inbox`, not a device id, so every device files a drop under the
// SAME row id: two devices filing at once write one row (the same words; last write wins), and a
// device that already has the row writes nothing at all.

/** The fixed last part of a Claude entry's response row (8+ characters, like a device id). */
export const INBOX_ROW_SUFFIX = "claude-inbox";

/** The response row a Claude entry `id` on `date` is filed in. */
export function inboxEntryRowId(jk: JournalKey, date: ISODate, id: string): Promise<string> {
  return entryRowId(jk, date, freeformRef(id, ""), INBOX_ROW_SUFFIX);
}

/**
 * Files one Claude entry: its words (submitted, at `at`) and that day's done mark on this
 * device's row, in ONE transaction, only while its response row isn't here yet. Resolves once
 * both are stored on this device (IndexedDB committed); false when the row was already here
 * (nothing written).
 */
export async function fileInboxEntry(
  jk: JournalKey, date: ISODate, deviceId: string, id: string, title: string, text: string, at: number, todayId?: string,
): Promise<boolean> {
  if (!isFreeformId(id) || !freeformReady(title, text)) throw new Error(FREEFORM_NOT_READY);
  deviceId = await writerId(deviceId);
  const ref = freeformRef(id, title);
  const rowId = await inboxEntryRowId(jk, date, id);
  return oneAtATime(async () => {
    if (await db.journal.get(rowId)) return false;
    const mark = await freeformMarked(jk, date, deviceId, id, true, todayId);
    const response = await seal(jk, "exercise-entry", date, rowId.slice(`${ENTRY_PREFIX}${date}:`.length), responseEntry(ref, text, at, at));
    return write(jk, [response, ...(mark ? [mark] : [])], { absent: [rowId] });
  });
}

/**
 * The response row a workbook card from a drop is filed in: the drop's own row (never one of her
 * devices' rows, nor another drop's), the same on every device.
 */
export function inboxCardRowId(jk: JournalKey, date: ISODate, card: ExerciseCardRef, dropId: string): Promise<string> {
  return entryRowId(jk, date, card, `${INBOX_ROW_SUFFIX}-c${dropId}`);
}

/** Whether `value` answers exactly this card's parts, each filled in (what Submit asks for). */
export function answersCard(card: ExerciseCard, value: ResponseValue): boolean {
  if (typeof value === "string") return card.parts.length === 0 && responseComplete(value);
  return value.length === card.parts.length && card.parts.every((p, i) => {
    const a = value[i]!;
    return a.kind === p.kind && a.prompt === p.prompt && partFilled(p, a.answer) &&
      (p.kind !== "checklist" || (a.answer as string[][]).every((r, k) => r[0] === p.items![k]));
  });
}

/**
 * Files one workbook card from the inbox as her submitted answer on `date`, with the card's done
 * mark on this device's row for that day, in ONE transaction and only while its row isn't here
 * yet (as fileInboxEntry). A card already shown that day keeps its place: this one is a further
 * card done. Nothing she wrote for the card is touched. False when it was already here.
 */
export async function fileInboxCard(
  jk: JournalKey, date: ISODate, deviceId: string, card: ExerciseCard, dropId: string, value: ResponseValue, at: number, todayId?: string,
): Promise<boolean> {
  if (!answersCard(card, value)) throw new Error("The answers don't match the card.");
  deviceId = await writerId(deviceId);
  const ref = cardRef(card);
  const rowId = await inboxCardRowId(jk, date, ref, dropId);
  return oneAtATime(async () => {
    if (await db.journal.get(rowId)) return false;
    const prev = await ownMarks(jk, date, deviceId);
    const mark = await seal(jk, "exercise", date, deviceId, marked(prev, prev?.id ?? todayId ?? card.id, card.id, true));
    const response = await seal(jk, "exercise-entry", date, rowId.slice(`${ENTRY_PREFIX}${date}:`.length), responseEntry(ref, value, at, at));
    return write(jk, [response, mark], { absent: [rowId] });
  });
}

/** The Claude inbox's key rows (inbox/keys.ts), and only those. */
export const inboxKeyRows = {
  open: (jk: JournalKey, row: JournalRow) => openRow(jk, row, "inbox-key"),
  seal: (jk: JournalKey, date: ISODate, kid: string, entry: unknown) => seal(jk, "inbox-key", date, kid, entry),
  /** Writes one key row unless one with its id is here already. */
  write: async (jk: JournalKey, row: JournalRow) => {
    if (row.kind !== "inbox-key" || !validJournal(row)) throw new Error("Only an inbox key row is written here.");
    return write(jk, [row], { onlyIfAbsent: true });
  },
} as const;

// ---- notes to myself (journal v3) ----------------------------------------------------------
//
// A note is a group of rows `note:<date>:<nid>_<deviceId>_<vid>`, one row per VERSION (review
// I1, R-I1): a save always writes a new row, so no device ever writes over anything, not even its
// own earlier words. The note's id is `note:<date>:<nid>` (the day it was first written and a
// random key). Each version has its own random id and names the version she was changing
// (`seen`), so it replaces that one only: never by clocks, which differ between devices, and
// never another version she didn't have open. The view shows the newest, and every version not
// replaced as "another version", each of which she can change or let go of on its own.
// Her note while she writes it is that device's draft row, `…_<deviceId>_draft` (review I2).

const NOTE_DRAFT = "_draft";

/** One version of a note (one row). */
export interface NoteVersion {
  /** This version's id: what changing or deleting it replaces. */
  vid: string;
  prompt: string | null;
  thought: string;
  steady: string;
  memory: string;
  skill: string;
  at: number;
}

/** One note as the page sees it (`id` is the note's id, not a row's). Always readable: no lock applies. */
export interface Note extends NoteVersion {
  id: string;
  /** The day it was first written (in its id). */
  date: ISODate;
  createdAt: number;
  /** The version shown (by id): what an edit of it opened now replaces (never the others). */
  seen: string[];
  /** Other versions with different words, written without seeing this one (newest first). */
  others: NoteVersion[];
}

/** This device's note in progress (an edit, or a new note not saved yet). */
export interface NoteDraft {
  id: string;
  date: ISODate;
  fields: NoteFields;
  /** The versions she started from (none: a new note). */
  seen: string[];
  at: number;
}

/** What she typed for a note. */
export type NoteFields = Pick<Note, "prompt" | "thought" | "steady" | "memory" | "skill">;

/** A new note's id (`note:<today>:<16 hex>`), made when she starts it so its draft has a home. */
export function newNoteId(today: ISODate): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return journalId("note", today, [...bytes].map((b) => b.toString(16).padStart(2, "0")).join(""));
}

/**
 * A note row's note id, device and whether it is a draft: `<nid>_<deviceId>_<vid>` (a version),
 * `<nid>_<deviceId>_draft`, or `<nid>_<deviceId>` (round 1's one row per device). An earlier
 * single-row note is its own note.
 */
function noteRowParts(row: JournalRow): { id: string; device: string; draft: boolean } {
  const [nid, device, tail] = suffixOf(row).split("_");
  if (device === undefined) return { id: row.id, device: "", draft: false };
  return { id: `note:${row.date}:${nid}`, device, draft: `_${tail}` === NOTE_DRAFT };
}
const noteRowId = (id: string, deviceId: string, draft = false) => `${id}_${deviceId}${draft ? NOTE_DRAFT : ""}`;
/** A version's own row: never written again (the vid is 8 hex here, so the id fits SUFFIX). */
const versionRowId = (id: string, deviceId: string, vid: string) => `${id}_${deviceId}_${vid}`;
const noteDate = (id: string) => id.slice("note:".length, "note:".length + 10);
const filled = (f: Pick<NoteFields, "thought" | "steady" | "memory" | "skill">) =>
  [f.thought, f.steady, f.memory, f.skill].some((x) => x.trim() !== "");
const noteKey = (v: NoteVersion) => JSON.stringify([v.prompt, v.thought, v.steady, v.memory, v.skill]);
/** A version's id (the earliest notes had none: their row and time stand in). */
const vidOf = (rowId: string, e: NoteEntry) => e.vid ?? `${rowId}@${e.at}`;
const newVid = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");
const versionOf = (e: NoteEntry, vid: string): NoteVersion => ({ vid, prompt: e.prompt, thought: e.thought, steady: e.steady, memory: e.memory, skill: e.skill, at: e.at });

/**
 * Every note (deleted ones left out), oldest first, how many rows wouldn't open here, and this
 * device's notes in progress. A note's versions merge: those no later version was written over
 * are its heads; the newest head with words shows, the others with different words under it.
 * It is gone only when every head is a delete (a delete never takes words it didn't see).
 */
export async function listNotes(jk: JournalKey, deviceId?: string): Promise<{ notes: Note[]; unreadable: number; drafts: NoteDraft[] }> {
  const groups = new Map<string, { date: ISODate; versions: { e: NoteEntry; vid: string }[] }>();
  const { current, former } = deviceId === undefined ? { current: undefined, former: [] as string[] } : await ownDevices(deviceId);
  // This device's drafts of each note: under its current id, and under its former ids (deviceIds.ts).
  type OwnDraft = { e: NoteEntry; date: ISODate; at: number; tag: string };
  const own = new Map<string, { current?: OwnDraft; former: OwnDraft[] }>();
  /** Every `seen` entry of a note's rows (any device): a former draft's tag here was dealt with. */
  const acks = new Map<string, Set<string>>();
  let unreadable = 0;
  for (const row of await db.journal.where("kind").equals("note").toArray()) {
    const o = await openRow(jk, row, "note");
    if (o.state !== "ok") {
      unreadable++;
      continue;
    }
    const part = noteRowParts(row);
    const e = o.entry;
    const ack = acks.get(part.id) ?? new Set<string>();
    (e.seen ?? []).forEach((x) => ack.add(x));
    acks.set(part.id, ack);
    if (part.draft) {
      const mine = own.get(part.id) ?? { former: [] };
      const d = { e, date: row.date, at: row.updatedAt ?? 0, tag: formerDraftTag(row) };
      if (part.device === current) mine.current = d;
      else if (former.includes(part.device)) mine.former.push(d);
      else continue;
      own.set(part.id, mine);
      continue;
    }
    const g = groups.get(part.id) ?? { date: row.date, versions: [] };
    g.versions.push({ e, vid: vidOf(row.id, e) });
    groups.set(part.id, g);
  }
  // Her draft of a note: the one under the current id; with none, the newest under a former id
  // that nothing has dealt with yet (it opens with its tag in `seen`, so saving, cancelling or
  // deleting from it deals with it). Any other former draft with words nothing has dealt with
  // (words written before a Replace that synced in after she changed the restored draft here:
  // restore-safe review I2) is shown as another version of the note, never hidden.
  const drafts: NoteDraft[] = [];
  const fieldsOfEntry = (e: NoteEntry): NoteFields => ({ prompt: e.prompt, thought: e.thought, steady: e.steady, memory: e.memory, skill: e.skill });
  for (const [id, mine] of own) {
    const dealt = acks.get(id) ?? new Set<string>();
    const waiting = mine.former.filter((d) => filled(d.e) && !dealt.has(d.tag)).sort((a, b) => b.at - a.at);
    let opened: OwnDraft | undefined = mine.current;
    if (mine.current) {
      if (filled(mine.current.e)) {
        const e = mine.current.e;
        drafts.push({ id, date: mine.current.date, fields: fieldsOfEntry(e), seen: e.seen ?? [], at: e.at });
      }
    } else if (waiting[0]) {
      opened = waiting[0];
      const e = opened.e;
      drafts.push({ id, date: opened.date, fields: fieldsOfEntry(e), seen: [...(e.seen ?? []), opened.tag], at: e.at });
    }
    for (const d of waiting) {
      if (d === opened || (opened && filled(opened.e) && noteKey(versionOf(opened.e, "")) === noteKey(versionOf(d.e, "")))) continue;
      const g = groups.get(id) ?? { date: d.date, versions: [] };
      g.versions.push({ e: { ...d.e, seen: [], deleted: undefined, draft: undefined }, vid: d.tag });
      groups.set(id, g);
    }
  }
  const notes: Note[] = [];
  for (const [id, { date, versions }] of groups) {
    const heads = versions.filter((v) => !versions.some((w) => w !== v && (w.e.seen ?? []).includes(v.vid)));
    const live = heads.filter((v) => !v.e.deleted).sort((a, b) => b.e.at - a.e.at);
    if (live.length === 0) continue;
    const shown = versionOf(live[0]!.e, live[0]!.vid);
    const seen = new Set([noteKey(shown)]);
    const others: NoteVersion[] = [];
    for (const v of live.slice(1).map((h) => versionOf(h.e, h.vid))) {
      if (seen.has(noteKey(v))) continue;
      seen.add(noteKey(v));
      others.push(v);
    }
    notes.push({
      ...shown, id, date, others,
      createdAt: Math.min(...versions.map((v) => v.e.createdAt)),
      seen: [shown.vid],
    });
  }
  notes.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  drafts.sort((a, b) => b.at - a.at);
  return { notes, unreadable, drafts };
}

/**
 * A former-id draft's tag (`draft@<row id>@<updatedAt>`): in a version's or a draft's `seen`
 * once she saved, cancelled or deleted from it, so it is dealt with (restore-safe I2). A newer
 * copy of that row (synced in later) has another tag, so it shows again.
 */
const formerDraftTag = (row: JournalRow) => `draft@${row.id}@${row.updatedAt ?? 0}`;

/**
 * A note's rows here, opened. This device's draft row that won't open is never written over.
 * `hasDraft`: this device has a draft of it, under its current id or a former one (deviceIds.ts),
 * so letting it go writes an emptied one under the current id (the former one is never written).
 */
async function noteRows(jk: JournalKey, id: string, deviceId: string) {
  const { former } = await ownDevices(deviceId);
  const rows = (await db.journal.where("date").equals(noteDate(id)).toArray()).filter(
    (r) => r.kind === "note" && (r.id === id || r.id.startsWith(`${id}_`)),
  );
  const versions: NoteEntry[] = [];
  for (const row of rows) {
    const o = await openRow(jk, row, "note");
    const part = noteRowParts(row);
    if (o.state !== "ok") {
      if (part.draft && part.device === deviceId) throw new Error(CANT_OPEN);
      continue;
    }
    if (!part.draft) versions.push(o.entry);
  }
  const draft = rows.find((r) => [deviceId, ...former].some((d) => r.id === noteRowId(id, d, true)));
  return { versions, hasDraft: draft !== undefined };
}

/** This device's draft row for a note, emptied (only when there is one). */
async function clearedNoteDraft(jk: JournalKey, id: string, deviceId: string, hasDraft: boolean, seen: string[] = []): Promise<JournalRow[]> {
  if (!hasDraft) return [];
  // `seen`: what she had open (a former draft's tag in it is dealt with: listNotes).
  const empty = { v: 1, prompt: null, thought: "", steady: "", memory: "", skill: "", createdAt: 0, at: Date.now(), draft: true, ...(seen.length ? { seen } : {}) };
  return [await seal(jk, "note", noteDate(id), noteRowId(id, deviceId, true).slice(`note:${noteDate(id)}:`.length), empty)];
}

/**
 * Saves a note: this device's version of it (a new note with `id` from newNoteId, or one she
 * edited), written over `seen` (the versions she had in front of her; none for a new note),
 * and this device's draft of it emptied, in one transaction. The thought and her answer must
 * have words.
 */
export async function saveNote(
  jk: JournalKey, today: ISODate, deviceId: string, fields: NoteFields, opts: { id?: string; seen?: string[] } = {},
): Promise<string> {
  if (!fields.thought.trim() || !fields.steady.trim()) throw new Error("A note needs the thought and your answer.");
  deviceId = await writerId(deviceId);
  const id = opts.id ?? newNoteId(today);
  const { versions, hasDraft } = await noteRows(jk, id, deviceId);
  const at = Date.now();
  const vid = newVid();
  const entry = {
    v: 1, prompt: fields.prompt, thought: fields.thought, steady: fields.steady, memory: fields.memory, skill: fields.skill,
    createdAt: versions.length ? Math.min(...versions.map((v) => v.createdAt)) : at, at, vid, seen: opts.seen ?? [],
  };
  const date = noteDate(id);
  const row = await seal(jk, "note", date, versionRowId(id, deviceId, vid).slice(`note:${date}:`.length), entry);
  await write(jk, [row, ...(await clearedNoteDraft(jk, id, deviceId, hasDraft))]);
  return id;
}

/** Autosaves this device's note in progress (sealed). Only this device writes it. */
export async function saveNoteDraft(jk: JournalKey, deviceId: string, id: string, fields: NoteFields, seen: string[]): Promise<void> {
  deviceId = await writerId(deviceId);
  await noteRows(jk, id, deviceId); // this device's rows that won't open stop it here
  const date = noteDate(id);
  const at = Date.now();
  const entry = { v: 1, prompt: fields.prompt, thought: fields.thought, steady: fields.steady, memory: fields.memory, skill: fields.skill, createdAt: at, at, seen, draft: true };
  await write(jk, [await seal(jk, "note", date, noteRowId(id, deviceId, true).slice(`note:${date}:`.length), entry)]);
}

/** Cancel: this device's note in progress is let go (its draft row emptied). `seen`: what she had open. */
export async function clearNoteDraft(jk: JournalKey, deviceId: string, id: string, seen: string[] = []): Promise<void> {
  deviceId = await writerId(deviceId);
  const { hasDraft } = await noteRows(jk, id, deviceId);
  const rows = await clearedNoteDraft(jk, id, deviceId, hasDraft, seen);
  if (rows.length) await write(jk, rows);
}

/** Deletes the version(s) in `seen` (a new row saying so, nothing in it): any other version stays. */
export async function deleteNote(jk: JournalKey, deviceId: string, id: string, seen: string[]): Promise<void> {
  deviceId = await writerId(deviceId);
  const { versions, hasDraft } = await noteRows(jk, id, deviceId);
  // A note never saved shows in the list from this device's draft under a former id (listNotes,
  // after a Replace): Delete works on it too (bug #51). The delete row names what she had open
  // (`seen`), so only that goes; any other words stay.
  if (versions.length === 0 && !hasDraft) throw new Error("That note isn't here.");
  const at = Date.now();
  const vid = newVid();
  const createdAt = versions.length ? Math.min(...versions.map((v) => v.createdAt)) : at;
  const empty = { v: 1, prompt: null, thought: "", steady: "", memory: "", skill: "", createdAt, at, vid, seen, deleted: true };
  const date = noteDate(id);
  const row = await seal(jk, "note", date, versionRowId(id, deviceId, vid).slice(`note:${date}:`.length), empty);
  await write(jk, [row, ...(await clearedNoteDraft(jk, id, deviceId, hasDraft, seen))]);
}

/** Which notes were read on which day, from every device's "I read this today" rows. */
export interface NoteReads {
  /** The notes read each day (any device). */
  byDay: Map<ISODate, Set<string>>;
  /** Each note's last day read (any device). */
  lastRead: Map<string, ISODate>;
  /** The notes read on a day (any device). */
  readOn: (date: ISODate) => Set<string>;
  /** The notes one device ticked on a day (its own tick box). */
  ownOn: (date: ISODate, deviceId: string) => Set<string>;
}

export async function listNoteReads(jk: JournalKey): Promise<NoteReads> {
  const byDay = new Map<ISODate, Set<string>>();
  const lastRead = new Map<string, ISODate>();
  const own = new Map<string, { ids: Set<string>; at: number }>();
  const here = (await db.syncMeta.get("deviceId"))?.value;
  const former = await formerDeviceIds();
  for (const row of await db.journal.where("kind").equals("note-read").toArray()) {
    const o = await openRow(jk, row, "note-read");
    if (o.state !== "ok") continue;
    own.set(row.id, { ids: new Set(o.entry.ids), at: row.updatedAt ?? 0 });
    const day = byDay.get(row.date) ?? new Set<string>();
    for (const id of o.entry.ids) {
      day.add(id);
      if ((lastRead.get(id) ?? "") < row.date) lastRead.set(id, row.date);
    }
    byDay.set(row.date, day);
  }
  return {
    byDay, lastRead, readOn: (date) => new Set(byDay.get(date) ?? []),
    // This device's box: its row under the current id, else the newest under a former id (deviceIds.ts).
    ownOn: (date, deviceId) => {
      const mine = typeof here === "string" && (deviceId === here || former.includes(deviceId));
      const exact = own.get(journalId("note-read", date, mine ? (here as string) : deviceId));
      if (exact || !mine) return new Set(exact?.ids ?? []);
      const old = former.map((d) => own.get(journalId("note-read", date, d))).reduce<{ ids: Set<string>; at: number } | undefined>(
        (a, b) => (b && (!a || b.at > a.at) ? b : a), undefined,
      );
      return new Set(old?.ids ?? []);
    },
  };
}

/** Ticks (or unticks) "I read this today" for a note, on this device's own row for the day. */
export function setNoteRead(jk: JournalKey, today: ISODate, deviceId: string, noteId: string, on: boolean): Promise<void> {
  // Read, changed and written one at a time (review M2: two quick ticks never lose one).
  return oneAtATime(() => writeNoteRead(jk, today, deviceId, noteId, on));
}

async function writeNoteRead(jk: JournalKey, today: ISODate, device: string, noteId: string, on: boolean): Promise<void> {
  const deviceId = await writerId(device);
  // This device's row for the day, else (after a Replace) the newest under a former id to start from.
  const existing = await ownRow(device, (d) => journalId("note-read", today, d));
  let ids: string[] = [];
  if (existing) {
    const o = await openRow(jk, existing.row, "note-read");
    if (o.state === "ok") ids = o.entry.ids;
    else if (!existing.former) throw new Error(CANT_OPEN); // never written over
  }
  ids = ids.filter((x) => x !== noteId);
  if (on) ids.push(noteId);
  await write(jk, [await seal(jk, "note-read", today, deviceId, { v: 1, ids, at: Date.now() })]);
}

/** Stars or un-stars a card (by id) in this device's own stars row (only this device writes it). */
export async function setExerciseStar(jk: JournalKey, today: ISODate, device: string, cardId: string, on: boolean): Promise<void> {
  const deviceId = await writerId(device);
  // This device's row for the day, else (after a Replace) the newest under a former id to start from.
  const existing = await ownRow(device, (d) => journalId("stars", today, d));
  let marks: StarMark[] = [];
  if (existing) {
    const o = await openRow(jk, existing.row, "stars");
    if (o.state === "ok") marks = o.entry.v === 1 ? o.entry.marks.map((m) => ({ id: legacyCardId(m.day), on: m.on, at: m.at })) : o.entry.marks;
    else if (!existing.former) throw new Error(CANT_OPEN); // never written over
  }
  marks = [...marks.filter((m) => m.id !== cardId), { id: cardId, on, at: Date.now() }];
  await write(jk, [await seal(jk, "stars", today, deviceId, { v: 2, marks })]);
}

// ---- Together link: "Keep my answers private" ----------------------------------------------
//
// Each tick is its own sealed row, `share:<date>:exercise` and `share:<date>:checkin`, so ticking
// one never touches the other (on one device or across devices). Ticks are saved one at a time.
// Only the Together sender and the ticks read them. A row this device can't open counts as
// ticked: a tick is never taken for "shared" because it couldn't be read.

/** One day's "Keep my answers private" ticks. */
export interface SharePrivate {
  exercise: boolean;
  checkin: boolean;
}
export type SharePart = keyof SharePrivate;
const SHARE_PARTS: SharePart[] = ["exercise", "checkin"];

/** The row id of one day's tick. */
export const shareId = (date: ISODate, part: SharePart): string => journalId("share", date, part);

async function openShare(jk: JournalKey, row: JournalRow | undefined): Promise<boolean> {
  if (!row) return false;
  const o = await openRow(jk, row, "share");
  return o.state === "ok" ? o.entry.private : true;
}

/** The day's ticks (off when never ticked). */
export async function readSharePrivate(jk: JournalKey, date: ISODate): Promise<SharePrivate> {
  const [exercise, checkin] = await Promise.all(SHARE_PARTS.map(async (p) => openShare(jk, await db.journal.get(shareId(date, p)))));
  return { exercise: exercise!, checkin: checkin! };
}

/** Every day with a tick row (ticked or not), by date. */
export async function listSharePrivate(jk: JournalKey): Promise<Map<ISODate, SharePrivate>> {
  const out = new Map<ISODate, SharePrivate>();
  for (const row of await db.journal.where("kind").equals("share").toArray()) {
    const part = row.id.slice(`share:${row.date}:`.length) as SharePart;
    const day = out.get(row.date) ?? { exercise: false, checkin: false };
    day[part] = await openShare(jk, row);
    out.set(row.date, day);
  }
  return out;
}

/** Ticks or unticks one part of the day, in its own row; saves go one at a time. */
export function saveSharePrivate(jk: JournalKey, date: ISODate, part: SharePart, on: boolean): Promise<void> {
  return oneAtATime(async () => {
    const id = shareId(date, part);
    if (await wontOpen(jk, id, "share")) throw new Error(CANT_OPEN); // never written over (bug #20)
    await write(jk, [await seal(jk, "share", date, part, { v: 1, private: on, at: Date.now() })]);
  });
}

// ---- "What I learned today" (Mental health exercise, optional) ------------------------------
//
// One row per saved version, `learned:<date>:<deviceId>_<vid>` (the notes pattern, bug #41): a
// box session (from the first word typed until the box is left) writes its own row only, and
// names the version it started from (`seen`), which it replaces. No device ever writes over
// another's words, and a version she didn't see is never replaced: it stays, shown read-only.
// The day shows the newest version not replaced. An earlier one-row-per-device row
// (`learned:<date>:<deviceId>`) still reads as one version.

/** One version of the day's words, as the box and Read back see it. */
export interface LearnedVersion {
  /** Its row id. */
  id: string;
  text: string;
  at: number;
  /** The device that wrote it. */
  device: string;
  /**
   * What to put in `seen` to replace this version as she sees it: `<id>@<at>` for it and for
   * every other live version with the same words (shown once, so replaced together: bug #55).
   * A later write to any of those rows has a newer stamp, so it shows again (bug #56).
   */
  seen: string[];
}

export interface Learned extends LearnedVersion {
  /** Every other version not replaced, with something written, newest first. */
  others: LearnedVersion[];
  /** Rows for the day this device can't open. */
  unreadable: number;
}

const learnedDevice = (row: JournalRow) => {
  const suffix = suffixOf(row);
  const cut = suffix.lastIndexOf("_");
  return cut > 0 ? suffix.slice(0, cut) : suffix;
};

/** A `seen` entry: the row id and the stamp she saw (`<id>@<at>`); a bare id (earlier rows) covers every stamp. */
const seenToken = (v: { id: string; at: number }) => `${v.id}@${v.at}`;

/** Replaced by some version's `seen`: only as written when she saw it, never a later write. */
function replacedBy(seen: Set<string>, sawAt: Map<string, number>, v: { id: string; at: number }): boolean {
  if (seen.has(v.id)) return true;
  const at = sawAt.get(v.id);
  return at !== undefined && at >= v.at;
}

async function mergeLearned(jk: JournalKey, rows: JournalRow[]): Promise<Learned> {
  const versions: { id: string; text: string; at: number; device: string; seen: string[] }[] = [];
  let unreadable = 0;
  for (const row of rows) {
    const o = await openRow(jk, row, "learned");
    if (o.state === "ok") versions.push({ id: row.id, text: o.entry.text, at: o.entry.at, device: learnedDevice(row), seen: o.entry.seen ?? [] });
    else unreadable++;
  }
  const bare = new Set<string>();
  const sawAt = new Map<string, number>();
  for (const t of versions.flatMap((v) => v.seen)) {
    const cut = t.lastIndexOf("@");
    const at = cut > 0 ? Number(t.slice(cut + 1)) : NaN;
    if (cut > 0 && Number.isFinite(at)) sawAt.set(t.slice(0, cut), Math.max(at, sawAt.get(t.slice(0, cut)) ?? -Infinity));
    else bare.add(t);
  }
  const live = versions.filter((v) => !replacedBy(bare, sawAt, v)).sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
  // Versions with the same words are one entry: replacing it replaces all of them (bug #55).
  const sameWords = (text: string) => live.filter((v) => v.text.trim() === text.trim()).map(seenToken);
  const top = live[0];
  const shown: LearnedVersion = top
    ? { id: top.id, text: top.text, at: top.at, device: top.device, seen: sameWords(top.text) }
    : { id: "", text: "", at: 0, device: "", seen: [] };
  const words = new Set([shown.text.trim()]);
  const others: LearnedVersion[] = [];
  for (const v of live.slice(1)) {
    const t = v.text.trim();
    if (t === "" || words.has(t)) continue;
    words.add(t);
    others.push({ id: v.id, text: v.text, at: v.at, device: v.device, seen: sameWords(v.text) });
  }
  return { ...shown, others, unreadable };
}

/** The day's "what I learned" words: the newest version, and every other one not replaced. */
export async function readLearned(jk: JournalKey, date: ISODate): Promise<Learned> {
  return mergeLearned(jk, (await rowsOn(date)).filter((r) => r.kind === "learned"));
}

/** Every day with "what I learned" words before `before`, newest first (empty days left out). */
export async function listLearned(jk: JournalKey, before: ISODate): Promise<({ date: ISODate } & Learned)[]> {
  const rows = (await db.journal.where("kind").equals("learned").toArray()).filter((r) => r.date < before);
  const dates = [...new Set(rows.map((r) => r.date))].sort((a, b) => b.localeCompare(a));
  const out: ({ date: ISODate } & Learned)[] = [];
  for (const date of dates) {
    const day = await mergeLearned(jk, rows.filter((r) => r.date === date));
    if (day.text.trim() !== "" || day.others.length > 0) out.push({ date, ...day });
  }
  return out;
}

/**
 * Removes one version from the day (she confirmed it): a new, empty version from this device
 * that replaces only that one. Its words are gone from the box, Read back and Together on every
 * device; nothing else changes. Returns the new row's id.
 */
export async function removeLearnedVersion(jk: JournalKey, date: ISODate, deviceId: string, versionId: string): Promise<string> {
  // As it is now (and every live version with the same words): a later write to it shows again.
  const day = await readLearned(jk, date);
  const v = [day, ...day.others].find((x) => x.id === versionId || x.seen.some((t) => t.startsWith(`${versionId}@`)));
  const row = v ? null : await db.journal.get(versionId);
  const opened = row ? await openRow(jk, row, "learned") : null;
  const seen = v ? v.seen : opened?.state === "ok" ? [seenToken({ id: versionId, at: opened.entry.at })] : [];
  if (seen.length === 0) return "";
  const id = newLearnedId(date, await writerId(deviceId)); // its current id (restore-safe)
  // At 0, so it never shows in place of another version's words.
  await write(jk, [await seal(jk, "learned", date, id.slice(`learned:${date}:`.length), { v: 1, text: "", at: 0, seen })]);
  return id;
}

/** A new version's row id for this device. */
export function newLearnedId(date: ISODate, deviceId: string): string {
  const vid = `${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36)}`;
  return journalId("learned", date, `${deviceId}_${vid}`);
}

/**
 * Saves her words as a version. Without `version`, a new version (replacing only what `seen`
 * names). With it, that version is rewritten: only one this device made (a box session's own
 * row), never another device's. Returns the version's row id.
 */
export async function saveLearned(
  jk: JournalKey, date: ISODate, deviceId: string, text: string, session: { version?: string; seen?: string[] } = {},
): Promise<string> {
  if (text.length > MAX_LEARNED) throw new Error("That's too long to save. Nothing was changed.");
  // Always this device's current id (restore-safe): a page still holding a former id (from before
  // a Replace) writes with the new one; a box session's row under a former id is never written
  // again, so its words move into a new version that replaces it.
  const device = await writerId(deviceId);
  const own = (id: string) => id.startsWith(`learned:${date}:${device}_`);
  const carry = session.version && !own(session.version) && (await ownDevices(deviceId)).former.some((f) => session.version!.startsWith(`learned:${date}:${f}_`));
  if (session.version && !own(session.version) && !carry) throw new Error("Only this device's own version can be changed here.");
  const id = session.version && own(session.version) ? session.version : newLearnedId(date, device);
  if (await wontOpen(jk, id, "learned")) throw new Error(CANT_OPEN); // never written over (bug #20)
  // The former-id row is replaced only as it is here now (bug #60): a newer copy of it from the
  // server (words written after the backup) shows again.
  let carried: string[] = [];
  if (carry) {
    const row = await db.journal.get(session.version!);
    const o = row ? await openRow(jk, row, "learned") : null;
    carried = o?.state === "ok" ? [seenToken({ id: session.version!, at: o.entry.at })] : [];
  }
  const seen = [...(session.seen ?? []), ...carried].filter((x) => x !== id && !x.startsWith(`${id}@`));
  // Each write of a row is strictly newer than the one before it, even within a millisecond, so a
  // version hidden as <id>@<stamp> always shows again once written to after (bugs #56, #60).
  const prev = await db.journal.get(id);
  const prevAt = prev ? await openRow(jk, prev, "learned").then((o) => (o.state === "ok" ? o.entry.at : 0)) : 0;
  const entry = { v: 1, text, at: Math.max(Date.now(), prevAt + 1), ...(seen.length ? { seen } : {}) };
  await write(jk, [await seal(jk, "learned", date, id.slice(`learned:${date}:`.length), entry)]);
  return id;
}
