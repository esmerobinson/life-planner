// Therapy homework (Esme, 1 Dec 2026): its own Journal tab. After each therapy session she adds
// "Session · <date>" with the homework from it; during the week she ticks items done and writes
// how it went. What is inside its sealed journal rows ("therapy") once opened (only ever in
// memory), and the pure rules: which week an item belongs to, its "by" day, carrying over, the
// days that count as Mental health work, and Home's rows. The reads and writes are
// data/routineRepo.ts.
//
// A NEW kind: an app version from before it never sees these rows (sync holds them in
// quarantine), so it can never show them half or write over them.
//
// Versions work exactly like the weekly review v2's (journal/routine.ts): one row per version,
// `therapy:<session date>:<deviceId>_<vid>`, filed under the SESSION's date. Saved as she types;
// a version from another device is never cleared silently. There is no Done for the session:
// each item has its own done day (`done`), the app day (3am rule) she ticked it.
//
// No red, no "overdue", no streaks: an item past its "by" day just says its day, and stays on
// Home only until its week ends.

import { isObj, isStr } from "../data/validate";
import { addDays, isValidISODate, mondayOf, todayISO } from "../domain/dates";
import type { ISODate } from "../domain/types";
import type { FormRules, VersionStamp } from "./routine";

/** At most this many items in one session. */
export const MAX_THERAPY_ITEMS = 30;
/** A title is one line, at most this long. */
export const MAX_THERAPY_TITLE = 200;
/** Details and "how it went" each hold this much. */
export const MAX_THERAPY_TEXT = 4000;
/** How far back a session's day can be chosen: today and the 7 days before it. */
export const THERAPY_DAYS_BACK = 7;
/** With no later session, the week runs this many days from the session (the next weekly session). */
export const THERAPY_WEEK_DAYS = 7;

/** One homework item. */
export interface TherapyItem {
  /** Its own random id (kept through every version, and by a carried-over copy's `from`). */
  id: string;
  title: string;
  /** Optional details. */
  details: string;
  /** The day she means to do it by; null: the next session (or 7 days after this one). */
  by: ISODate | null;
  /** The app day (3am rule) she ticked it done; null: not done. */
  done: ISODate | null;
  /** How it went (optional). */
  note: string;
  /**
   * The app day (3am rule) the note was last written (re-review R1): one of the days that carry the
   * item's words, so that day's private tick keeps them out of Together too.
   */
  noteOn?: ISODate;
  /** Carried over from this item of an earlier session. */
  from?: string;
}

/** A session's homework: its items, in her order. */
export interface TherapyFields {
  items: TherapyItem[];
  /**
   * The session was deleted (privacy review I1): a tombstone, with no items. It holds the session
   * deleted over any version that didn't see it (another device's, written before it synced) until
   * she uses or removes that version (data/routineRepo.ts).
   */
  deleted?: true;
}

/** One sealed version (the same stamp as the daily log's and the weekly reviews'; never Done). */
export type TherapyEntry = VersionStamp & TherapyFields;

export const EMPTY_THERAPY: TherapyFields = { items: [] };

const ITEM_ID = /^[a-z0-9]{6,32}$/;
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const tokens = (v: unknown) => v === undefined || (Array.isArray(v) && v.length <= 64 && v.every((x) => isStr(x) && x.length <= 256));
const day = (v: unknown) => v === null || (isStr(v) && isValidISODate(v));
const text = (max: number) => (v: unknown) => isStr(v) && v.length <= max;

function isTherapyItem(v: unknown): v is TherapyItem {
  return (
    isObj(v) && isStr(v.id) && ITEM_ID.test(v.id) && text(MAX_THERAPY_TITLE)(v.title) && text(MAX_THERAPY_TEXT)(v.details) &&
    text(MAX_THERAPY_TEXT)(v.note) && day(v.by) && day(v.done) && (v.from === undefined || (isStr(v.from) && ITEM_ID.test(v.from))) &&
    (v.noteOn === undefined || (isStr(v.noteOn) && isValidISODate(v.noteOn)))
  );
}

/** A sealed version: the stamp, then at most MAX_THERAPY_ITEMS items, each id once. */
export function isTherapyEntry(v: unknown): v is TherapyEntry {
  if (!isObj(v)) return false;
  const stampOk =
    v.v === 1 && (v.submittedAt === null || num(v.submittedAt)) && num(v.at) && tokens(v.seen) && tokens(v.settled) &&
    (v.doneOn === undefined || (isStr(v.doneOn) && isValidISODate(v.doneOn)));
  return (
    stampOk && Array.isArray(v.items) && v.items.length <= MAX_THERAPY_ITEMS && v.items.every(isTherapyItem) &&
    new Set((v.items as TherapyItem[]).map((i) => i.id)).size === v.items.length &&
    (v.deleted === undefined || (v.deleted === true && v.items.length === 0))
  );
}

/** Only the session's own answers (nothing else a version holds). */
export function therapyFields(f: TherapyFields): TherapyFields {
  if (f.deleted) return { items: [], deleted: true };
  return {
    items: f.items.map((i) => ({
      id: i.id, title: i.title, details: i.details, by: i.by, done: i.done, note: i.note, ...(i.from ? { from: i.from } : {}),
      ...(i.noteOn ? { noteOn: i.noteOn } : {}),
    })),
  };
}

/** An item with anything written in it (an empty one is never kept as homework). */
export const itemFilled = (i: TherapyItem): boolean => [i.title, i.details, i.note].some((t) => t.trim() !== "");

/** Anything written. */
export const therapyFilled = (f: TherapyFields): boolean => f.items.some(itemFilled);

/** The same homework (two versions with these are one, as she sees it). */
export const therapyKey = (f: TherapyFields): string =>
  f.deleted ? "deleted" : JSON.stringify(f.items.filter(itemFilled).map((i) => [i.id, i.title.trim(), i.details.trim(), i.by, i.done, i.note.trim(), i.from ?? null, i.noteOn ?? null]));

export const THERAPY_RULES: FormRules<TherapyFields> = { key: therapyKey, filled: therapyFilled, empty: EMPTY_THERAPY };

/** A new item's id (random; never her words). */
export function newItemId(): string {
  return [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A new, empty item. */
export const newItem = (): TherapyItem => ({ id: newItemId(), title: "", details: "", by: null, done: null, note: "" });

/** The title as shown and sent: one line, trimmed. */
export const itemTitle = (i: TherapyItem): string => i.title.replace(/\s*[\r\n]+\s*/g, " ").trim();

/** A day as "Tue 1 Dec" (never "Today": it is also what goes to Together). */
export function shortDay(date: ISODate): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

/**
 * The app day (3am rule) of a moment. The tab never calls this with the device clock: a tick or a
 * note takes the app's own `today` (the same day every other part of the app is on).
 */
export const doneToday = (now: Date): ISODate => todayISO(now);

/** The days she can file a new session under: today first, then each day before it. */
export const sessionDays = (today: ISODate): ISODate[] => Array.from({ length: THERAPY_DAYS_BACK + 1 }, (_, i) => addDays(today, -i));

// ---- the weeks ----------------------------------------------------------------------------------

/** A session as the rules need it: its day and its items (only those with something written). */
export interface SessionLike {
  date: ISODate;
  items: TherapyItem[];
}

/** The next session after `date` among `sessions` (null: none yet). */
export function nextSession(sessions: readonly SessionLike[], date: ISODate): ISODate | null {
  const later = sessions.map((s) => s.date).filter((d) => d > date).sort();
  return later[0] ?? null;
}

/** The "by" day an item shows: its own, else the next session, else 7 days after its session. */
export const byDay = (item: TherapyItem, session: ISODate, next: ISODate | null): ISODate =>
  item.by ?? next ?? addDays(session, THERAPY_WEEK_DAYS);

/** The last day of a session's week: the day before the next session, else 7 days after it. */
export const weekLast = (session: ISODate, next: ISODate | null): ISODate => (next ? addDays(next, -1) : addDays(session, THERAPY_WEEK_DAYS));

/** The ids of items carried over into a later session. */
export function carriedIds(sessions: readonly SessionLike[]): Map<string, ISODate> {
  const out = new Map<string, ISODate>();
  for (const s of sessions) for (const i of s.items) if (i.from && itemFilled(i)) out.set(i.from, s.date);
  return out;
}

/** The session "this week" is: the newest one on or before today (null: none yet). */
export function currentSession<S extends SessionLike>(sessions: readonly S[], today: ISODate): S | null {
  return [...sessions].filter((s) => s.date <= today).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
}

/**
 * What "Carry over" would bring into `current`: the session before it, its items not done,
 * with something written, and not carried over already (into this or any other session).
 */
export function toCarry(sessions: readonly SessionLike[], current: ISODate): TherapyItem[] {
  const before = [...sessions].filter((s) => s.date < current).sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!before) return [];
  const carried = carriedIds(sessions);
  return before.items.filter((i) => itemFilled(i) && i.done === null && !carried.has(i.id));
}

/** Copies of `items` for a new session: the same words, not done, "by" the next session, a note of their own. */
export const carriedCopies = (items: readonly TherapyItem[]): TherapyItem[] =>
  items.map((i) => ({ id: newItemId(), title: i.title, details: i.details, by: null, done: null, note: "", from: i.id }));

/** One of Home's rows: an item not done yet in its week. */
export interface HomeworkRow {
  id: string;
  title: string;
  session: ISODate;
  by: ISODate;
}

/**
 * Home's Today rows (Esme, 1 Dec 2026): every item not done yet, from its session's day until its
 * week ends (or its own later "by" day); never one carried over (its copy shows instead). In
 * session order, then her order.
 */
export function homeworkRows(sessions: readonly SessionLike[], today: ISODate): HomeworkRow[] {
  const carried = carriedIds(sessions);
  const out: HomeworkRow[] = [];
  for (const s of [...sessions].sort((a, b) => a.date.localeCompare(b.date))) {
    if (s.date > today) continue;
    const next = nextSession(sessions, s.date);
    for (const i of s.items) {
      if (!itemFilled(i) || i.done !== null || carried.has(i.id)) continue;
      const last = i.by && i.by > weekLast(s.date, next) ? i.by : weekLast(s.date, next);
      if (today > last) continue;
      out.push({ id: i.id, title: itemTitle(i), session: s.date, by: byDay(i, s.date, next) });
    }
  }
  return out;
}

/**
 * Each item done, on the day she ticked it: Mental health work that day, like an exercise card done
 * (the Journal's green row and its week bars, the farm, goals counting exercises, Together).
 */
export function homeworkDone(sessions: readonly SessionLike[]): { date: ISODate; id: string }[] {
  const out: { date: ISODate; id: string }[] = [];
  for (const s of sessions) for (const i of s.items) if (itemFilled(i) && i.done) out.push({ date: i.done, id: i.id });
  return out;
}

// ---- quick entry (Esme, 1 Dec 2026: "I will get homework every week on mondays and tuesdays") -----

/** A list mark at a line's start ("- ", "• ", "* ", "1. ", "2) ", "[ ] "), dropped. */
const LIST_MARK = /^\s*(?:[-•*·‣◦]|\d{1,3}[.)]|\[[ xX]?\])\s+/;

/**
 * Her lines as new items, at most `room` of them: one per line with something on it, list marks
 * dropped. A line longer than a title keeps every word: the title is its start (cut at a space,
 * with "…"), the whole line its details. Nothing is ever dropped (re-review R3): lines past `room`,
 * and a line too long to keep whole, come back in `rest`, as typed (blank lines left out).
 */
export function quickSplit(text: string, room: number): { items: TherapyItem[]; rest: string } {
  const items: TherapyItem[] = [];
  const rest: string[] = [];
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.replace(LIST_MARK, "").trim();
    if (!line) continue;
    if (items.length >= room || line.length > MAX_THERAPY_TEXT) {
      rest.push(raw.trimEnd());
      continue;
    }
    if (line.length <= MAX_THERAPY_TITLE) {
      items.push({ ...newItem(), title: line });
      continue;
    }
    const cut = line.slice(0, MAX_THERAPY_TITLE - 1);
    const at = cut.lastIndexOf(" ");
    items.push({ ...newItem(), title: `${(at > 40 ? cut.slice(0, at) : cut).trimEnd()}…`, details: line });
  }
  return { items, rest: rest.join("\n") };
}

/** Her lines as new items (as many as a session holds). */
export const quickItems = (text: string): TherapyItem[] => quickSplit(text, MAX_THERAPY_ITEMS).items;

/**
 * Home's "Add this week's therapy homework" (Esme, 1 Dec 2026): on Mondays and Tuesdays, until a
 * session this week (Monday on) has homework written in it.
 */
export function homeworkPrompt(sessions: readonly SessionLike[], today: ISODate): boolean {
  const dow = new Date(`${today}T12:00:00`).getDay();
  if (dow !== 1 && dow !== 2) return false;
  const monday = mondayOf(today);
  return !sessions.some((s) => s.date >= monday && s.date <= today && s.items.some(itemFilled));
}

/** Whether a session this week (Monday on, up to today) has homework: else the tab opens on the quick entry. */
export const sessionThisWeek = (sessions: readonly SessionLike[], today: ISODate): boolean =>
  sessions.some((s) => s.date >= mondayOf(today) && s.date <= today && s.items.some(itemFilled));

/** An item's id as goals and the farm count it (never a card file's id). */
export const HOMEWORK_PREFIX = "therapy:";
