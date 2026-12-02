// Triggers (Esme, 14 Nov and 1 Dec 2026): "log every trigger, whether or not it became a fight. If
// it was a fight, an entry opens for what happened and the symptoms I felt: a chain analysis and
// body states." Its own Journal tab. What is inside its sealed journal rows ("trigger") once opened
// (only ever in memory), and the pure rules: an entry's day (3am rule), the days that carry its
// words (for the private tick), and how entries are grouped by week. The reads and writes are
// data/triggerRepo.ts; what goes to Together is together/journalNotes.ts.
//
// A NEW kind: an app version from before it never sees these rows (sync holds them in quarantine),
// so it can never show them half or write over them.
//
// Each entry is its own group of VERSION rows, like a highlight's: `trigger:<filed day>:<16 hex
// tid>_<deviceId>_<8 hex vid>`. The filed day is the app day it was first written (it never moves);
// the day it belongs to is the app day of `when` (she can change it). A box session rewrites only
// its own row while she types, naming the versions she had in front of her (`seen`), so two devices
// never write over each other and nothing is ever cleared silently. Delete is a version marked
// `deleted` (a tombstone), which holds over any version that hadn't seen it until she chooses.
//
// No red, no "overdue", no streaks: entries are only listed, by week. Nothing here counts as
// Mental health work, a goal or a streak.

import { isObj, isStr } from "../data/validate";
import { addDays, isValidISODate, mondayOf, todayISO } from "../domain/dates";
import type { ISODate } from "../domain/types";
import type { FormRules } from "./routine";

/** The trigger itself: one short line. */
export const MAX_TRIGGER_TEXT = 200;
/** "What happened", each chain step, skills, what I'd do differently. */
export const MAX_TRIGGER_LONG = 4000;
/** Body sensations' own words. */
export const MAX_BODY_NOTE = 1000;
/** At most this many tapped body sensations. */
export const MAX_BODY = 16;
/** The days that carry an entry's words are kept up to this many (the newest). */
export const MAX_TRIGGER_DAYS = 32;
/** How long a moment can be in the future (a clock a little ahead on another device). */
export const WHEN_LEEWAY_MS = 10 * 60 * 1000;

/** A chain analysis (DBT), in its usual order. Each step optional. */
export const CHAIN_STEPS = ["vulnerability", "prompting", "thoughts", "feelings", "urges", "actions", "consequences"] as const;
export type ChainStep = (typeof CHAIN_STEPS)[number];
export type Chain = Record<ChainStep, string>;

/**
 * The common body sensations offered as taps (PROVISIONAL list: Esme may change it). Stored by
 * these ids, so a reworded label never changes what was saved; an id this version doesn't know
 * (from a later list) is still kept and shown as it is.
 */
export const BODY_SENSATIONS = [
  "racing-heart", "tight-chest", "fast-breathing", "hot-face", "shaking", "tears", "stomach", "tense", "numb", "restless",
] as const;
const BODY_ID = /^[a-z][a-z0-9-]{0,31}$/;

export type FightAnswer = "yes" | "no";

/** One trigger, as she wrote it. */
export interface TriggerFields {
  /** When it happened (ms). Its day is the app day of this (3am rule). */
  when: number;
  /** The trigger (short text). */
  trigger: string;
  /** 0 to 10, or not given. */
  intensity: number | null;
  /** "Did it become a fight?" (null: not answered yet). */
  fight: FightAnswer | null;
  /** If it was a fight: what happened. */
  happened: string;
  /** If it was a fight: the chain analysis. */
  chain: Chain;
  /** If it was a fight: body sensations tapped (BODY_SENSATIONS ids). */
  body: string[];
  /** If it was a fight: body sensations / symptoms in her own words. */
  bodyNote: string;
  /** Skills used (optional). */
  skills: string;
  /** What I'd do differently (optional). */
  differently: string;
  /**
   * Every app day this entry belonged to or was written on (the newest MAX_TRIGGER_DAYS): the days
   * that carry its words. A private tick on ANY of them keeps its words out of Together (the
   * therapy homework rule: "any carrying day private keeps the words out").
   */
  days: ISODate[];
  /** Deleted (a tombstone: nothing else in it). */
  deleted?: true;
}

/** One sealed version (the same stamp as the forms'; never Done). */
export interface TriggerEntry extends TriggerFields {
  v: 1;
  submittedAt: null;
  at: number;
  seen?: string[];
  settled?: string[];
}

export const emptyChain = (): Chain => Object.fromEntries(CHAIN_STEPS.map((s) => [s, ""])) as Chain;

/** A new entry's fields, at `now`. */
export const newTrigger = (now: number): TriggerFields => ({
  when: now, trigger: "", intensity: null, fight: null, happened: "", chain: emptyChain(), body: [], bodyNote: "", skills: "", differently: "", days: [],
});

export const EMPTY_TRIGGER: TriggerFields = newTrigger(0);

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const text = (max: number) => (v: unknown) => isStr(v) && v.length <= max;
const tokens = (v: unknown) => v === undefined || (Array.isArray(v) && v.length <= 64 && v.every((x) => isStr(x) && x.length <= 256));

/** A version as stored: every field, each within its limit. */
export function isTriggerEntry(v: unknown): v is TriggerEntry {
  if (!isObj(v)) return false;
  const chain = v.chain;
  return (
    v.v === 1 && v.submittedAt === null && num(v.at) && tokens(v.seen) && tokens(v.settled) &&
    num(v.when) && (v.when as number) >= 0 && text(MAX_TRIGGER_TEXT)(v.trigger) &&
    (v.intensity === null || (Number.isInteger(v.intensity) && (v.intensity as number) >= 0 && (v.intensity as number) <= 10)) &&
    (v.fight === null || v.fight === "yes" || v.fight === "no") && text(MAX_TRIGGER_LONG)(v.happened) &&
    isObj(chain) && CHAIN_STEPS.every((s) => text(MAX_TRIGGER_LONG)(chain[s])) &&
    Array.isArray(v.body) && v.body.length <= MAX_BODY && v.body.every((b) => isStr(b) && BODY_ID.test(b)) && new Set(v.body).size === v.body.length &&
    text(MAX_BODY_NOTE)(v.bodyNote) && text(MAX_TRIGGER_LONG)(v.skills) && text(MAX_TRIGGER_LONG)(v.differently) &&
    Array.isArray(v.days) && v.days.length <= MAX_TRIGGER_DAYS && v.days.every((d) => isStr(d) && isValidISODate(d)) &&
    (v.deleted === undefined || v.deleted === true)
  );
}

/** Only the entry's own answers (nothing else a version holds), in a fixed shape. */
export function triggerFields(f: TriggerFields): TriggerFields {
  return {
    when: f.when, trigger: f.trigger, intensity: f.intensity, fight: f.fight, happened: f.happened,
    chain: Object.fromEntries(CHAIN_STEPS.map((s) => [s, f.chain?.[s] ?? ""])) as Chain,
    body: [...f.body], bodyNote: f.bodyNote, skills: f.skills, differently: f.differently, days: [...f.days],
    ...(f.deleted ? { deleted: true as const } : {}),
  };
}

/** Anything written or answered (the moment alone isn't an entry). */
export function triggerFilled(f: TriggerFields): boolean {
  if (f.deleted) return false;
  return (
    [f.trigger, f.happened, f.bodyNote, f.skills, f.differently, ...CHAIN_STEPS.map((s) => f.chain[s])].some((t) => t.trim() !== "") ||
    f.intensity !== null || f.fight !== null || f.body.length > 0
  );
}

/** The same entry as she sees it (two versions with these are one). Not its carrying days. */
export const triggerKey = (f: TriggerFields): string =>
  f.deleted
    ? "deleted"
    : JSON.stringify([
        f.when, f.trigger.trim(), f.intensity, f.fight, f.happened.trim(), CHAIN_STEPS.map((s) => f.chain[s].trim()), [...f.body].sort(),
        f.bodyNote.trim(), f.skills.trim(), f.differently.trim(),
      ]);

export const TRIGGER_RULES: FormRules<TriggerFields> = { key: triggerKey, filled: triggerFilled, empty: EMPTY_TRIGGER };

/** The app day (3am rule) of a moment. */
export const dayOfWhen = (when: number): ISODate => todayISO(new Date(when));

/**
 * The days a version carries after a save at `now`: the ones it had, its own day, and the day it
 * is written on (sorted, the newest MAX_TRIGGER_DAYS kept).
 */
export function carryingDays(f: Pick<TriggerFields, "days" | "when">, now: number): ISODate[] {
  const all = [...new Set([...f.days, dayOfWhen(f.when), todayISO(new Date(now))])].sort();
  return all.slice(-MAX_TRIGGER_DAYS);
}

/** Whether the fight's own boxes apply (only what shows is ever sent). */
export const wasFight = (f: Pick<TriggerFields, "fight">): boolean => f.fight === "yes";

/** The trigger as shown and sent: one line, trimmed. */
export const triggerTitle = (f: Pick<TriggerFields, "trigger">): string => f.trigger.replace(/\s*[\r\n]+\s*/g, " ").trim();

/** A moment as "21:40" (local time; the 3am rule only decides its day). */
export function timeOf(when: number): string {
  const d = new Date(when);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** A day as "Tue 1 Dec" (never "Today": it is also what goes to Together). */
export function shortDay(date: ISODate): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

/** A moment as the `datetime-local` input holds it ("2026-12-01T21:40", local time). */
export function toLocalInput(when: number): string {
  const d = new Date(when);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The input's value as a moment (null: not a moment, or later than now allows). */
export function fromLocalInput(value: string, now: number): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime();
  return Number.isFinite(t) && t >= 0 && t <= now + WHEN_LEEWAY_MS ? t : null;
}

// ---- by week ------------------------------------------------------------------------------------

/** An entry as the week list needs it. */
export interface DatedEntry {
  /** The day it belongs to (app day of `when`). */
  day: ISODate;
  fields: { when: number };
}

/** Entries by week (Monday), newest week first, each week's newest first. */
export function byWeek<E extends DatedEntry>(entries: readonly E[]): { week: ISODate; entries: E[] }[] {
  const weeks = new Map<ISODate, E[]>();
  for (const e of entries) {
    const w = mondayOf(e.day);
    weeks.set(w, [...(weeks.get(w) ?? []), e]);
  }
  return [...weeks.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([week, list]) => ({ week, entries: [...list].sort((a, b) => b.fields.when - a.fields.when) }));
}

/** How many entries belong to the week (by its Monday). */
export const countInWeek = (entries: readonly DatedEntry[], monday: ISODate): number =>
  entries.filter((e) => e.day >= monday && e.day <= addDays(monday, 6)).length;
