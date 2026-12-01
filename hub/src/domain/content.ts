// Content planning (Esme, 1 Dec 2026). Her content pieces (reels) as cards in their own synced table
// `content` (data/db.ts), plus the Reel Lab import (one row). The Board (Idea → Scripted → Filmed →
// Edited → Scheduled → Posted) and the Posting schedule are TWO VIEWS OF THE SAME CARDS: a card's
// `stage` places it on the Board; a `postDate` (set from either view) puts it on the Schedule.
// The sync Worker checks the same rules (sync/src/content.ts validContentRow; both are tested
// against sync/shared/contentRows.ts). A card's post reminder is an ordinary to-do ("Post: …", with
// the post day and time) linked by `reminderId`, so Due reminds her through the timed to-do path.

import { addDays, isValidISODate, mondayOf, monthOf, weekdayOf } from "./dates";
import type { ISODate, Weekday } from "./types";

export const CONTENT_LIMITS = {
  id: 128,
  title: 120,
  notes: 4000,
  link: 2000,
  ref: 64,
  briefs: 100,
  picks: 200,
  briefTitle: 200,
  short: 80,
  formats: 12,
  concept: 1200,
  inspiredBy: 8,
  pickText: 600,
  hook: 300,
  exportedAt: 40,
} as const;

/** The Board's columns, in order. */
export const CONTENT_STAGES = ["idea", "scripted", "filmed", "edited", "scheduled", "posted"] as const;
export type ContentStage = (typeof CONTENT_STAGES)[number];
export const REELLAB_ID = "reellab";

/**
 * Her posting days (Esme: posting Tue + Fri). The Schedule highlights these as slots. A constant,
 * not a setting, until she asks to change it.
 */
export const POST_DAYS: readonly Weekday[] = ["tue", "fri"];

/** One content piece. */
export interface ContentCard {
  id: string;
  kind: "card";
  /** "deleted": in the Bin; "purged": emptied from the Bin, a content-free tombstone. */
  status: "on" | "deleted" | "purged";
  title: string;
  stage: ContentStage;
  /** The day it is planned to go out: this puts it on the Posting schedule. */
  postDate?: ISODate;
  /** "HH:MM" on the post day (only with a postDate). */
  postTime?: string;
  notes?: string;
  /** One https reference (a reel to film from, a doc). */
  link?: string;
  /** The day it went out (set when it moves to Posted; cleared when it moves back). */
  postedOn?: ISODate;
  /** The live post's address. */
  postedUrl?: string;
  /**
   * HOOK for Goals v2 (not shown yet): the goal this piece counts towards. Kept and synced; an
   * app version without Goals v2 leaves it as it is.
   */
  goalId?: string;
  /** Unused since fix round 1 (the reminder is the to-do "post:<card id>", contentRepo.ts reminderIdFor). */
  reminderId?: string;
  /** She switched "Remind me to post" off for this card: no reminder comes back when the day changes. */
  noReminder?: boolean;
  /** Made from Reel Lab: a brief ("I-007"), a starred reel (its code), or a post in its Planner (its id). */
  from?: { kind: "brief" | "pick" | "planner"; ref: string };
  createdAt: ISODate;
  deletedAt?: ISODate;
  /** Sync stamp, as on Item. */
  updatedAt?: number;
}

/** One brief from Reel Lab's `ideas/` (her filmable plans). */
export interface ReelLabBrief {
  id: string;
  title: string;
  /** Reel Lab's own status words: idea | scripted | filmed | edited | posted | parked. */
  status: string;
  pillar?: string;
  series?: string;
  formats?: string[];
  effort?: string;
  targetPost?: ISODate;
  postedOn?: ISODate;
  postedUrl?: string;
  concept?: string;
  inspiredBy?: string[];
}

/** One starred reel ("pick") from the Reel Lab board. */
export interface ReelLabPick {
  code: string;
  url?: string;
  account?: string;
  premise?: string;
  category?: string;
  pillar?: string;
  /** How well it fits her (Reel Lab's adaptability, 0–5). */
  fit?: number;
  effort?: string;
  take?: string;
  hook?: string;
}

/** The one Reel Lab row: the last export she imported, replaced whole on each import. */
export interface ReelLabSnapshot {
  id: typeof REELLAB_ID;
  kind: "reellab";
  createdAt: ISODate;
  importedAt: ISODate;
  exportedAt?: string;
  boardUrl?: string;
  briefs: ReelLabBrief[];
  picks: ReelLabPick[];
  updatedAt?: number;
}

export type ContentRow = ContentCard | ReelLabSnapshot;

const STATUSES = ["on", "deleted", "purged"];
const FROM = ["brief", "pick", "planner"];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** What a purged card never holds (the Worker's CARD_TOMBSTONE_EMPTY). */
const TOMBSTONE_EMPTY = [
  "title", "notes", "link", "postDate", "postTime", "postedOn", "postedUrl", "from", "goalId", "reminderId", "noReminder",
] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const opt = (v: unknown, ok: (v: unknown) => boolean) => v === undefined || ok(v);
const text = (max: number) => (v: unknown) => isStr(v) && v.trim() !== "" && v.length <= max;
const upTo = (max: number) => (v: unknown) => isStr(v) && v.length <= max;
const list = (max: number, each: (v: unknown) => boolean) => (v: unknown) => Array.isArray(v) && v.length <= max && v.every(each);
const stamp = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const anId = text(CONTENT_LIMITS.id);
export const isContentDate = (v: unknown): v is string => isStr(v) && isValidISODate(v);
export const isContentTime = (v: unknown): v is string => isStr(v) && HHMM.test(v);
/** One https address, no spaces. */
export const isContentLink = (v: unknown): v is string =>
  isStr(v) && v.length <= CONTENT_LIMITS.link && /^https:\/\/[^\s/?#]+[^\s]*$/.test(v);

function validCard(r: Record<string, unknown>): boolean {
  if (!STATUSES.includes(r.status as string) || !opt(r.deletedAt, isContentDate)) return false;
  if (r.status === "purged") return TOMBSTONE_EMPTY.every((k) => r[k] === undefined);
  return (
    text(CONTENT_LIMITS.title)(r.title) &&
    (CONTENT_STAGES as readonly unknown[]).includes(r.stage) &&
    opt(r.postDate, isContentDate) &&
    opt(r.postTime, (v) => isContentTime(v) && r.postDate !== undefined) &&
    opt(r.notes, upTo(CONTENT_LIMITS.notes)) &&
    opt(r.link, isContentLink) &&
    opt(r.postedOn, isContentDate) &&
    opt(r.postedUrl, isContentLink) &&
    opt(r.goalId, anId) &&
    opt(r.reminderId, anId) &&
    opt(r.noReminder, (v) => typeof v === "boolean") &&
    opt(r.from, (v) => isObj(v) && FROM.includes(v.kind as string) && text(CONTENT_LIMITS.ref)(v.ref))
  );
}

const validBrief = (b: unknown) =>
  isObj(b) &&
  text(CONTENT_LIMITS.ref)(b.id) &&
  text(CONTENT_LIMITS.briefTitle)(b.title) &&
  text(CONTENT_LIMITS.short)(b.status) &&
  opt(b.pillar, upTo(CONTENT_LIMITS.short)) &&
  opt(b.series, upTo(CONTENT_LIMITS.short)) &&
  opt(b.formats, list(CONTENT_LIMITS.formats, upTo(CONTENT_LIMITS.short))) &&
  opt(b.effort, upTo(CONTENT_LIMITS.short)) &&
  opt(b.targetPost, isContentDate) &&
  opt(b.postedOn, isContentDate) &&
  opt(b.postedUrl, isContentLink) &&
  opt(b.concept, upTo(CONTENT_LIMITS.concept)) &&
  opt(b.inspiredBy, list(CONTENT_LIMITS.inspiredBy, upTo(CONTENT_LIMITS.short)));

const validPick = (p: unknown) =>
  isObj(p) &&
  text(CONTENT_LIMITS.ref)(p.code) &&
  opt(p.url, isContentLink) &&
  opt(p.account, upTo(CONTENT_LIMITS.short)) &&
  opt(p.premise, upTo(CONTENT_LIMITS.pickText)) &&
  opt(p.category, upTo(CONTENT_LIMITS.short)) &&
  opt(p.pillar, upTo(CONTENT_LIMITS.short)) &&
  opt(p.fit, (v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 5) &&
  opt(p.effort, upTo(CONTENT_LIMITS.short)) &&
  opt(p.take, upTo(CONTENT_LIMITS.pickText)) &&
  opt(p.hook, upTo(CONTENT_LIMITS.hook));

/**
 * A content row is valid (sync, backup, every local write): the sync Worker's rules. Unknown fields
 * are allowed (a later version may add some); an unknown kind is not (it waits in quarantine until
 * this app updates).
 */
export function validContent(r: unknown): r is ContentRow {
  if (!isObj(r) || !anId(r.id) || !isContentDate(r.createdAt) || !opt(r.updatedAt, stamp)) return false;
  if (r.kind === "card") return r.id !== REELLAB_ID && validCard(r);
  if (r.kind === "reellab") {
    return (
      r.id === REELLAB_ID &&
      isContentDate(r.importedAt) &&
      opt(r.exportedAt, upTo(CONTENT_LIMITS.exportedAt)) &&
      opt(r.boardUrl, isContentLink) &&
      list(CONTENT_LIMITS.briefs, validBrief)(r.briefs) &&
      list(CONTENT_LIMITS.picks, validPick)(r.picks)
    );
  }
  return false;
}

export const isCard = (r: ContentRow | undefined): r is ContentCard => r?.kind === "card";
export const isLiveCard = (r: ContentRow | undefined): r is ContentCard => isCard(r) && r.status === "on";

// ---- The Board ----

/** Cards in a column: dated ones first (soonest post day, then time), then the rest oldest first. */
export function sortCards(cards: readonly ContentCard[]): ContentCard[] {
  return [...cards].sort(
    (a, b) =>
      (a.postDate ? 0 : 1) - (b.postDate ? 0 : 1) ||
      (a.postDate ?? "").localeCompare(b.postDate ?? "") ||
      (a.postTime ?? "").localeCompare(b.postTime ?? "") ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}

/** The Board: every live card in its stage's column. */
export function boardColumns(cards: readonly ContentCard[]): Record<ContentStage, ContentCard[]> {
  const live = sortCards(cards.filter((c) => c.status === "on"));
  return Object.fromEntries(CONTENT_STAGES.map((s) => [s, live.filter((c) => c.stage === s)])) as Record<ContentStage, ContentCard[]>;
}

/**
 * What moving a card to `stage` also changes: moving to Posted notes the day it went out (its post
 * day if that has passed, else today); moving out of Posted clears it.
 */
export function stagePatch(card: ContentCard, stage: ContentStage, today: ISODate): Partial<ContentCard> {
  // Posted early: it went out today, not on the (later) day it was planned for (review M1).
  if (stage === "posted") return { stage, postedOn: card.postedOn ?? (card.postDate && card.postDate < today ? card.postDate : today) };
  return { stage, postedOn: undefined };
}

/** Posted late? A live, unposted card whose post day has passed. */
export const isLate = (c: ContentCard, today: ISODate) =>
  c.status === "on" && c.stage !== "posted" && c.postDate !== undefined && c.postDate < today;

// ---- The Posting schedule ----

export interface ScheduleDay {
  date: ISODate;
  /** One of her posting days (POST_DAYS). */
  slot: boolean;
  cards: ContentCard[];
}

export interface ScheduleWeek {
  monday: ISODate;
  days: ScheduleDay[];
}

/** How many weeks the Schedule shows, this week first. */
export const SCHEDULE_WEEKS = 4;

/**
 * The coming weeks, this week first: each posting day (always, from today on) and any other day
 * with a card planned, from today on. A posted card shows on the day it went out.
 */
export function scheduleWeeks(cards: readonly ContentCard[], today: ISODate, weeks = SCHEDULE_WEEKS): ScheduleWeek[] {
  const live = sortCards(cards.filter((c) => c.status === "on"));
  const dayOf = (c: ContentCard) => (c.stage === "posted" ? c.postedOn ?? c.postDate : c.postDate);
  const start = mondayOf(today);
  return Array.from({ length: weeks }, (_, w) => {
    const monday = addDays(start, 7 * w);
    const days: ScheduleDay[] = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(monday, i);
      if (date < today) continue;
      const on = live.filter((c) => dayOf(c) === date);
      const slot = POST_DAYS.includes(weekdayOf(date));
      if (slot || on.length) days.push({ date, slot, cards: on });
    }
    return { monday, days };
  });
}

/** Cards whose post day has passed and that aren't Posted yet, oldest first. */
export const lateCards = (cards: readonly ContentCard[], today: ISODate) => sortCards(cards.filter((c) => isLate(c, today)));

/** Scheduled (ready and queued) but with no post day yet. */
export const undatedScheduled = (cards: readonly ContentCard[]) =>
  sortCards(cards.filter((c) => c.status === "on" && c.stage === "scheduled" && !c.postDate));

/** Cards she can put in an open slot: live, not posted, no post day yet. */
export const unplannedCards = (cards: readonly ContentCard[]) =>
  sortCards(cards.filter((c) => c.status === "on" && c.stage !== "posted" && !c.postDate));

/** The day a posted card went out. */
export const postedDay = (c: ContentCard): ISODate | undefined => c.postedOn ?? c.postDate;

/** The Posted log: every posted card, the most recent first. */
export function postedLog(cards: readonly ContentCard[]): ContentCard[] {
  return cards
    .filter((c) => c.status === "on" && c.stage === "posted")
    .sort((a, b) => (postedDay(b) ?? "").localeCompare(postedDay(a) ?? "") || b.createdAt.localeCompare(a.createdAt));
}

export interface MonthReview {
  /** "YYYY-MM". */
  month: string;
  /** What went out that month, in date order. */
  posted: ContentCard[];
  /** Her posting days in the month. */
  slots: number;
  /** Of those, how many had something go out. */
  slotsUsed: number;
  /** Planned for the month and not posted yet (from today on). */
  planned: ContentCard[];
  /** Not posted yet, by stage: what's in the pipe now. */
  pipeline: Record<Exclude<ContentStage, "posted">, number>;
}

/** The monthly review: what went out in `month`, what's planned, and what's in the pipe now. */
export function monthReview(cards: readonly ContentCard[], month: string, today: ISODate): MonthReview {
  const live = cards.filter((c) => c.status === "on");
  const posted = live
    .filter((c) => c.stage === "posted" && monthOf(postedDay(c) ?? "") === month)
    .sort((a, b) => (postedDay(a) ?? "").localeCompare(postedDay(b) ?? ""));
  const first = `${month}-01`;
  let slots = 0;
  let slotsUsed = 0;
  const days = new Set(posted.map(postedDay));
  for (let d = first; monthOf(d) === month; d = addDays(d, 1)) {
    if (!POST_DAYS.includes(weekdayOf(d))) continue;
    slots++;
    if (days.has(d)) slotsUsed++;
  }
  const planned = sortCards(live.filter((c) => c.stage !== "posted" && c.postDate && monthOf(c.postDate) === month && c.postDate >= today));
  const pipeline = { idea: 0, scripted: 0, filmed: 0, edited: 0, scheduled: 0 };
  for (const c of live) if (c.stage !== "posted") pipeline[c.stage]++;
  return { month, posted, slots, slotsUsed, planned, pipeline };
}

/** The month before or after "YYYY-MM". */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

// ---- Reel Lab ----

/** A brief's Reel Lab status as a Board stage ("parked" and anything new: Idea). */
export function stageOfBrief(status: string): ContentStage {
  const s = status.trim().toLowerCase();
  return (CONTENT_STAGES as readonly string[]).includes(s) ? (s as ContentStage) : "idea";
}

/** A tidy text field: trimmed, cut to `max`, absent when blank or not text. */
function str(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t ? t.slice(0, max) : undefined;
}

function strList(v: unknown, maxItems: number, max: number): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.map((x) => str(x, max)).filter((x): x is string => x !== undefined).slice(0, maxItems);
  return out.length ? out : undefined;
}

const date = (v: unknown) => (isContentDate(v) ? v : undefined);
const link = (v: unknown) => {
  const t = str(v, CONTENT_LIMITS.link);
  return t && isContentLink(t) ? t : undefined;
};

/** Drops the keys whose value is undefined (a row never stores them). */
export function compact<T extends object>(row: T): T {
  return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as T;
}

/** The file the reel-lab exporter writes (LIB/tools/export_esmeworld.py): its format name. */
export const REELLAB_FORMAT = "esmeworld-reellab";

/** One post from the Reel Lab artifact's Planner tab, as the export carries it (made into a Board card). */
export interface PlannerPost {
  /** The Planner's own doc id. */
  id: string;
  title: string;
  stage: ContentStage;
  date?: ISODate;
  notes?: string;
  hook?: string;
}

export type ReelLabImport =
  | { ok: true; snapshot: ReelLabSnapshot; posts: PlannerPost[]; skipped: number }
  | { ok: false; reason?: "tooBig" };

/** The most a Planner export brings in at once. */
export const MAX_PLANNER_POSTS = 300;
/**
 * The Reel Lab row's most, encoded as the sync request carries it (the Worker refuses rows over
 * 1,000,000 bytes: review M2). Leaves room for the request's own fields.
 */
export const MAX_REELLAB_BYTES = 900_000;
const PLANNER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A Planner post's card id: from the post's own, so it is never made twice, on any device. */
export const plannerCardId = (postId: string) => `rlp-${postId}`;

/**
 * Turns the reel-lab export file (already parsed JSON) into the Reel Lab row: every text trimmed
 * and cut to its limit, entries without what they need left out (and counted), at most 100 briefs
 * and 200 picks. Not an export (wrong format, a version this app doesn't know): `ok: false`.
 */
export function readReelLabExport(raw: unknown, today: ISODate): ReelLabImport {
  if (!isObj(raw) || raw.format !== REELLAB_FORMAT || raw.version !== 1 || !Array.isArray(raw.briefs) || !Array.isArray(raw.picks)) {
    return { ok: false };
  }
  let skipped = 0;
  const briefs: ReelLabBrief[] = [];
  const seenBriefs = new Set<string>();
  for (const b of raw.briefs) {
    const id = isObj(b) ? str(b.id, CONTENT_LIMITS.ref) : undefined;
    const title = isObj(b) ? str(b.title, CONTENT_LIMITS.briefTitle) : undefined;
    if (!isObj(b) || !id || !title || seenBriefs.has(id) || briefs.length >= CONTENT_LIMITS.briefs) {
      skipped++;
      continue;
    }
    seenBriefs.add(id);
    const fit = (v: unknown) => str(v, CONTENT_LIMITS.short);
    briefs.push(compact({
      id,
      title,
      status: str(b.status, CONTENT_LIMITS.short) ?? "idea",
      pillar: fit(b.pillar),
      series: fit(b.series),
      formats: strList(b.formats, CONTENT_LIMITS.formats, CONTENT_LIMITS.short),
      effort: fit(b.effort),
      targetPost: date(b.targetPost),
      postedOn: date(b.postedOn),
      postedUrl: link(b.postedUrl),
      concept: str(b.concept, CONTENT_LIMITS.concept),
      inspiredBy: strList(b.inspiredBy, CONTENT_LIMITS.inspiredBy, CONTENT_LIMITS.short),
    }));
  }
  const picks: ReelLabPick[] = [];
  const seenPicks = new Set<string>();
  for (const p of raw.picks) {
    const code = isObj(p) ? str(p.code, CONTENT_LIMITS.ref) : undefined;
    if (!isObj(p) || !code || seenPicks.has(code) || picks.length >= CONTENT_LIMITS.picks) {
      skipped++;
      continue;
    }
    seenPicks.add(code);
    const fit = typeof p.fit === "number" && Number.isInteger(p.fit) && p.fit >= 0 && p.fit <= 5 ? p.fit : undefined;
    picks.push(compact({
      code,
      url: link(p.url),
      account: str(p.account, CONTENT_LIMITS.short),
      premise: str(p.premise, CONTENT_LIMITS.pickText),
      category: str(p.category, CONTENT_LIMITS.short),
      pillar: str(p.pillar, CONTENT_LIMITS.short),
      fit,
      effort: str(p.effort, CONTENT_LIMITS.short),
      take: str(p.take, CONTENT_LIMITS.pickText),
      hook: str(p.hook, CONTENT_LIMITS.hook),
    }));
  }
  const posts: PlannerPost[] = [];
  const seenPosts = new Set<string>();
  for (const p of Array.isArray(raw.posts) ? raw.posts : []) {
    const id = isObj(p) && typeof p.id === "string" && PLANNER_ID.test(p.id) ? p.id : undefined;
    const title = isObj(p) ? str(p.title, CONTENT_LIMITS.title) : undefined;
    if (!isObj(p) || !id || !title || seenPosts.has(id) || posts.length >= MAX_PLANNER_POSTS) {
      skipped++;
      continue;
    }
    seenPosts.add(id);
    posts.push(compact({
      id,
      title,
      stage: stageOfBrief(typeof p.status === "string" ? p.status : "idea"),
      date: date(p.date),
      notes: str(p.notes, CONTENT_LIMITS.notes - CONTENT_LIMITS.hook - 10),
      hook: str(p.hook, CONTENT_LIMITS.hook),
    }));
  }
  const snapshot: ReelLabSnapshot = compact({
    id: REELLAB_ID,
    kind: "reellab" as const,
    createdAt: today,
    importedAt: today,
    exportedAt: str(raw.exportedAt, CONTENT_LIMITS.exportedAt),
    boardUrl: link(raw.boardUrl),
    briefs,
    picks,
  });
  if (new TextEncoder().encode(JSON.stringify(JSON.stringify(snapshot))).length > MAX_REELLAB_BYTES) return { ok: false, reason: "tooBig" };
  return { ok: true, snapshot, posts, skipped };
}

/** The card a Planner post becomes: its stage and day, its hook and notes as the card's notes. */
export function cardFromPlannerPost(p: PlannerPost): CardFromReelLab & { id: string } {
  return compact({
    id: plannerCardId(p.id),
    title: p.title,
    stage: p.stage,
    postDate: p.date,
    notes: [p.hook && `Hook: ${p.hook}`, p.notes].filter(Boolean).join("\n") || undefined,
    from: { kind: "planner" as const, ref: p.id },
  });
}

/** A new card from Reel Lab (Make it a card): what it starts with. */
export type CardFromReelLab = Pick<ContentCard, "title" | "stage"> & { from: NonNullable<ContentCard["from"]> } &
  Partial<Pick<ContentCard, "postDate" | "postedUrl" | "notes" | "link">>;

/**
 * What a new card made from a brief holds. Its stage follows the brief's status; a past target day
 * is left out (unless it was posted: then it is the day it went out).
 */
export function cardFromBrief(b: ReelLabBrief, today: ISODate): CardFromReelLab {
  const stage = stageOfBrief(b.status);
  const posted = stage === "posted";
  return compact({
    title: b.title.slice(0, CONTENT_LIMITS.title),
    stage,
    from: { kind: "brief" as const, ref: b.id },
    postDate: posted ? b.postedOn ?? b.targetPost : b.targetPost && b.targetPost >= today ? b.targetPost : undefined,
    postedUrl: posted ? b.postedUrl : undefined,
    notes: b.concept,
  });
}

/** What a new card made from a starred reel holds: an Idea, with the reel as its link. */
export function cardFromPick(p: ReelLabPick): CardFromReelLab {
  const words = p.premise ?? p.hook ?? p.code;
  const title = (p.account ? `${words} (${p.account})` : words).slice(0, CONTENT_LIMITS.title);
  return compact({
    title,
    stage: "idea" as const,
    from: { kind: "pick" as const, ref: p.code },
    link: p.url,
    notes: p.take,
  });
}
