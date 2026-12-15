// Content workflow (Esme, 15 Dec 2026): "save reels into folder → in the morning look at my plan,
// select reels I want to make that week/that day → logs them, I make notes on what I will do → easy
// way to plan project build and shot list → easy to plan overall direction of the page."
// - New saves: the Reels making saves first fetched after the inbox mark (or in the last 7 days
//   when she never cleared it) that she hasn't triaged yet (one triage row per reel).
// - A ready card: what Make this week / Make someday / Plan this make from a reel, so the card reads
//   like a plan (her version, the reference's hook, why it works, its structure and a starting shot
//   list from its deep dive, else from her shot bank).
// - Direction: her series' progress, this month's mix, her posting rhythm and results so far.

import { addDays, mondayOf, monthOf, weekdayOf } from "./dates";
import {
  compact, CONTENT_LIMITS, isReelCode, POST_DAYS, postedDay, reelUrl,
  type CardFromReelLab, type ContentCard, type LibraryReel, type Shot, type TriageChoice,
} from "./content";
import { bankShotToShot, readShotBank } from "./contentShots";
import type { ISODate } from "./types";

// ---- New saves ----

/** With no inbox mark yet, New saves are what was fetched in the last this-many days. */
export const NEW_SAVES_DAYS = 7;

/** The moment New saves start after: the inbox mark, else 7 days back. */
export const inboxBaseline = (clearedAt: string | undefined, today: ISODate): string => clearedAt ?? addDays(today, -NEW_SAVES_DAYS);

/**
 * A day or moment as milliseconds, so "…07:00:00Z" and "…07:00:00.123Z" compare right (as text they
 * don't); a bare day is its UTC midnight. NaN when it isn't one.
 */
export const momentMs = (v: string): number => Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : v);

/** The New saves inbox: her Reels making saves first fetched after the baseline and not triaged yet, newest first. */
export function newSaves<R extends LibraryReel>(reels: readonly R[], triaged: ReadonlyMap<string, TriageChoice>, clearedAt: string | undefined, today: ISODate): R[] {
  const after = momentMs(inboxBaseline(clearedAt, today));
  return reels
    .filter((r) => (r.collection ?? "making") === "making" && r.added !== undefined && momentMs(r.added) > after && !triaged.has(r.code))
    .sort((a, b) => momentMs(b.added!) - momentMs(a.added!) || a.code.localeCompare(b.code));
}

/** The newest first-fetched moment among these reels: what Clear marks the inbox up to. */
export function newestAdded(reels: readonly LibraryReel[]): string | undefined {
  let best: string | undefined;
  for (const r of reels) if (r.added && !Number.isNaN(momentMs(r.added)) && (!best || momentMs(r.added) > momentMs(best))) best = r.added;
  return best;
}

// ---- The suggested post day ----

/** The next Tue/Thu from today with no live card going out (or gone out) that day; up to a year ahead. */
export function nextFreeSlot(cards: readonly ContentCard[], today: ISODate): ISODate {
  const taken = new Set(
    cards.filter((c) => c.status === "on").map((c) => (c.stage === "posted" ? postedDay(c) : c.postDate)).filter(Boolean) as string[],
  );
  let first: ISODate | undefined;
  for (let i = 0, d = today; i < 366; i++, d = addDays(d, 1)) {
    if (!POST_DAYS.includes(weekdayOf(d))) continue;
    first ??= d;
    if (!taken.has(d)) return d;
  }
  return first ?? today;
}

// ---- A ready card ----

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const words = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : undefined);

/** Text cut to `max` with an ellipsis when it was longer. */
export function cutText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** "0.0-1.0" → "1"; "1.0-2.5" → "1.5"; anything else: none. */
function lengthOf(t: unknown): string | undefined {
  const m = typeof t === "string" ? /^\s*(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*$/.exec(t) : null;
  if (!m) return undefined;
  const len = Math.round((Number(m[2]) - Number(m[1])) * 10) / 10;
  return len > 0 ? String(len) : undefined;
}

/** The deep dive's shot list as hers: shot, framing, action and timing kept (she edits it); the reel as each shot's ref. */
export function shotsFromDeepDive(t2: unknown, code: string): Shot[] {
  const list = isObj(t2) && Array.isArray(t2.shotlist) ? t2.shotlist : [];
  const out: Shot[] = [];
  for (const s of list) {
    if (out.length >= CONTENT_LIMITS.shots) break;
    if (!isObj(s)) continue;
    const shot = words(s.shot);
    if (!shot) continue;
    out.push(compact({
      id: `s${out.length + 1}`,
      shot: shot.slice(0, CONTENT_LIMITS.shotText),
      framing: words(s.framing)?.slice(0, CONTENT_LIMITS.shotText),
      action: words(s.action)?.slice(0, CONTENT_LIMITS.shotText),
      len: lengthOf(s.t),
      ref: isReelCode(code) ? code : undefined,
    }));
  }
  return out;
}

/** The build stages a starter shot list takes one shot from: a build-type format gets the making in between. */
const STARTER_STAGES = ["hook", "reveal", "in-use", "ending"];
const BUILD_STAGES = ["hook", "parts", "opening", "wiring", "soldering", "first-power", "reveal", "ending"];

/** A sensible starter from her shot bank for a format: the first shot of each stage it needs. */
export function starterShots(shotbank: unknown, format: string | undefined): Shot[] {
  const bank = readShotBank(shotbank);
  if (!bank.stages.length) return [];
  const build = /build|making|how|tutorial|diy|wir|solder/i.test(format ?? "");
  const want = build ? BUILD_STAGES : STARTER_STAGES;
  const stages = bank.stages.filter((s) => want.includes(s.id) && s.shots.length);
  return stages.map((s, i) => bankShotToShot(s.shots[0], `s${i + 1}`));
}

/** Why the reel works, one bullet a line. */
export function whyText(t2: unknown): string | undefined {
  const list = isObj(t2) && Array.isArray(t2.why_it_works) ? t2.why_it_works.map(words).filter(Boolean) : [];
  return list.length ? cutText(list.map((w) => `• ${w}`).join("\n"), CONTENT_LIMITS.why) : undefined;
}

/** The reel's beats, one a line: "0.0-2.0 hook: what is said or on screen". */
export function structureText(t2: unknown): string | undefined {
  const list = isObj(t2) && Array.isArray(t2.script) ? t2.script : [];
  const lines = list.filter(isObj).map((b) => {
    const head = [words(b.t), words(b.beat)].filter(Boolean).join(" ");
    const what = words(b.said) ?? words(b.on_screen);
    return what ? `${head}: ${what}` : head;
  }).filter(Boolean);
  return lines.length ? cutText(lines.join("\n"), CONTENT_LIMITS.structure) : undefined;
}

/** A reel as a ready card takes it: the library's text, and its deep dive when the Mac has one. */
export type ReelForCard = LibraryReel & { t2?: unknown };

export interface ReadyOptions {
  postDate?: ISODate;
  postTime?: string;
  series?: string;
  /** Her shot bank (the import's), for a starter shot list when the reel has no deep dive. */
  shotbank?: unknown;
}

/**
 * A ready card from a reel (Make this week, Make someday, Plan this): "My version: <premise>", the
 * reel as its source and reference (code, link), its hook, first format, take (as notes), why it
 * works and structure copied in, and a starting shot list (the deep dive's, else a bank starter).
 */
export function readyCardFromReel(r: ReelForCard, opts: ReadyOptions = {}): CardFromReelLab & Pick<ContentCard, "why" | "structure" | "shots"> {
  const premise = r.premise ?? r.hook;
  const title = premise ? cutText(`My version: ${premise}`, CONTENT_LIMITS.title) : cutText(`My version of ${r.account ?? "a saved reel"}`, CONTENT_LIMITS.title);
  const format = r.formats?.[0];
  const fromDive = shotsFromDeepDive(r.t2, r.code);
  const shots = fromDive.length ? fromDive : starterShots(opts.shotbank, format);
  return compact({
    title,
    stage: "idea" as const,
    from: { kind: "pick" as const, ref: r.code },
    link: r.url ?? (isReelCode(r.code) ? reelUrl(r.code) : undefined),
    hook: r.hook ? r.hook.slice(0, CONTENT_LIMITS.hook) : undefined,
    format: format?.slice(0, CONTENT_LIMITS.short),
    notes: r.take ? `Take: ${r.take}`.slice(0, CONTENT_LIMITS.notes) : undefined,
    why: whyText(r.t2),
    structure: structureText(r.t2),
    shots: shots.length ? shots : undefined,
    refs: isReelCode(r.code) ? [r.code] : undefined,
    postDate: opts.postDate,
    postTime: opts.postDate ? opts.postTime : undefined,
    series: opts.series?.trim() ? opts.series.trim().slice(0, CONTENT_LIMITS.short) : undefined,
  });
}

// ---- A card's title as shown ----

/** The reel a card is made from: its source pick, else its first ref. */
export const cardReelCode = (c: ContentCard): string | undefined =>
  c.from?.kind === "pick" && isReelCode(c.from.ref) ? c.from.ref : c.refs?.find(isReelCode);

/** A title the app made from a bare code ("CODE" or "CODE (@handle)"), never one she wrote. */
export function isCodeTitle(title: string, code: string): boolean {
  if (title === code) return true;
  return title.startsWith(`${code} (`) && /^ \(@?[^()]*\)$/.test(title.slice(code.length));
}

/**
 * The title a card shows: hers, except an auto-made code title, which shows the reel's premise from
 * the library instead (display only: her data is never rewritten).
 */
export function cardTitleShown(c: ContentCard, lookup: ReadonlyMap<string, LibraryReel>): string {
  const code = cardReelCode(c);
  if (!code || !isCodeTitle(c.title, code)) return c.title;
  const r = lookup.get(code);
  return r?.premise ?? r?.hook ?? c.title;
}

// ---- Direction ----

export interface SeriesProgress {
  series: string;
  episodes: number;
  posted: number;
  /** Scripted, filmed, edited or scheduled. */
  inProgress: number;
}

/** Each series she is running (the import's order, then her own), with its episodes and how far along. */
export function seriesProgress(cards: readonly ContentCard[], imported: readonly string[] = []): SeriesProgress[] {
  const live = cards.filter((c) => c.status === "on" && c.series);
  const names = [...new Set([...imported.filter((n) => live.some((c) => c.series === n)), ...live.map((c) => c.series as string).sort((a, b) => a.localeCompare(b))])];
  return names.map((series) => {
    const eps = live.filter((c) => c.series === series);
    return {
      series,
      episodes: eps.length,
      posted: eps.filter((c) => c.stage === "posted").length,
      inProgress: eps.filter((c) => c.stage !== "posted" && c.stage !== "idea").length,
    };
  });
}

export interface MixRow {
  name: string;
  posted: number;
  planned: number;
}

/** This month's mix by format and by series: what went out, and what is still planned for it. */
export function monthMix(cards: readonly ContentCard[], month: string, today: ISODate): { formats: MixRow[]; series: MixRow[] } {
  const live = cards.filter((c) => c.status === "on");
  const posted = live.filter((c) => c.stage === "posted" && monthOf(postedDay(c) ?? "") === month);
  const planned = live.filter((c) => c.stage !== "posted" && c.postDate && monthOf(c.postDate) === month && c.postDate >= today);
  const rows = (key: (c: ContentCard) => string | undefined): MixRow[] => {
    const out = new Map<string, MixRow>();
    for (const [list, field] of [[posted, "posted"], [planned, "planned"]] as const) {
      for (const c of list) {
        const name = key(c);
        if (!name) continue;
        const row = out.get(name) ?? { name, posted: 0, planned: 0 };
        row[field]++;
        out.set(name, row);
      }
    }
    return [...out.values()].sort((a, b) => b.posted + b.planned - (a.posted + a.planned));
  };
  return { formats: rows((c) => c.format), series: rows((c) => c.series) };
}

export interface RhythmWeek {
  monday: ISODate;
  posted: number;
  /** Her posting days a week (Tue and Thu). */
  target: number;
}

/** Posted per week for the last `weeks` weeks (this week last), against her two posting days. */
export function postingRhythm(cards: readonly ContentCard[], today: ISODate, weeks = 6): RhythmWeek[] {
  const days = cards.filter((c) => c.status === "on" && c.stage === "posted").map(postedDay).filter(Boolean) as string[];
  const thisMonday = mondayOf(today);
  return Array.from({ length: weeks }, (_, i) => {
    const monday = addDays(thisMonday, -7 * (weeks - 1 - i));
    const next = addDays(monday, 7);
    return { monday, posted: days.filter((d) => d >= monday && d < next).length, target: POST_DAYS.length };
  });
}

/** Results so far: how many went out, how many have results, all their views and the best post. */
export function resultsSoFar(cards: readonly ContentCard[]): { posted: number; withResults: number; views: number; best?: { id: string; views: number } } {
  const posted = cards.filter((c) => c.status === "on" && c.stage === "posted");
  const withViews = posted.filter((c) => c.views !== undefined);
  let best: { id: string; views: number } | undefined;
  for (const c of withViews) if (!best || (c.views ?? 0) > best.views) best = { id: c.id, views: c.views ?? 0 };
  return compact({ posted: posted.length, withResults: withViews.length, views: withViews.reduce((n, c) => n + (c.views ?? 0), 0), best });
}
