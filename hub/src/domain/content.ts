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
  // Reel Lab in the Content area (3 Dec 2026)
  /** A card's sound (the audio it uses). */
  sound: 200,
  /** The reels a card is made from (codes). */
  refs: 20,
  /** The library's reels in the synced row: text only (the Mac serves the pictures). */
  library: 2000,
  /** Her series names in the import. */
  series: 30,
  // Content studio (10 Dec 2026): a card's shot list and results.
  /** Shots in one card's shot list. */
  shots: 60,
  /** Each of a shot's words fields. */
  shotText: 600,
  /** A shot's length ("2", "1.5 s"). */
  shotLen: 20,
  shotId: 32,
  /** What she learned from a post. */
  learned: 1000,
  // Content workflow (15 Dec 2026): a ready card's words and the month's focus note.
  /** "My version": her notes on what she will do. */
  mine: 4000,
  /** Why the reference reel works (copied in). */
  why: 1200,
  /** The reference reel's structure, beat by beat (copied in). */
  structure: 1200,
  focus: 2000,
  /** An ISO day or moment (a reel's first-fetched time, the inbox mark). */
  moment: 40,
} as const;

/** The Board's columns, in order. */
export const CONTENT_STAGES = ["idea", "scripted", "filmed", "edited", "scheduled", "posted"] as const;
export type ContentStage = (typeof CONTENT_STAGES)[number];
export const REELLAB_ID = "reellab";

/**
 * Her posting days (Esme, 3 Dec 2026: Tuesday and Thursday). The Schedule highlights these as
 * slots. THE one place they are set: a constant, not a setting, until she asks to change it.
 */
export const POST_DAYS: readonly Weekday[] = ["tue", "thu"];

/**
 * When a post goes out by default (Esme, 3 Dec 2026: 12–3 pm New York time): 12:30 in New York.
 * A card keeps its time as her local "HH:MM" (defaultPostTime turns this into that).
 */
export const DEFAULT_POST_TIME = { zone: "America/New_York", time: "12:30" } as const;

/** Wall-clock parts of an instant in a time zone. */
function wallIn(ms: number, zone: string): { date: string; time: string; ms: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const time = `${parts.hour}:${parts.minute}`;
  return { date, time, ms: Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute)) };
}

/**
 * The default post time on `date`, as "HH:MM" in her time zone (`zone`: this device's when not
 * given): 12:30 in New York that day. None when that falls on another day where she is (a card
 * never shows a time meant for the day before or after), or the day or zone isn't one.
 */
export function defaultPostTime(date: ISODate, zone?: string): string | undefined {
  if (!isValidISODate(date)) return undefined;
  try {
    const local = zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const [y, m, d] = date.split("-").map(Number);
    const [hh, mm] = DEFAULT_POST_TIME.time.split(":").map(Number);
    const want = Date.UTC(y, m - 1, d, hh, mm);
    // New York's offset that day (twice, so a guess across a clock change settles).
    let at = want;
    for (let i = 0; i < 2; i++) at += want - wallIn(at, DEFAULT_POST_TIME.zone).ms;
    const there = wallIn(at, local);
    return there.date === date ? there.time : undefined;
  } catch {
    return undefined;
  }
}

// Her series names are never kept in the app (the repo is public; review content-reel-lab M7): they
// come from the Reel Lab import (its `series`, from her playbook) and from the cards themselves.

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
  /** The series it is an episode of (one of the import's, or a name of her own). */
  series?: string;
  /** Its format (e.g. "Build with me"). */
  format?: string;
  /** The sound it uses. */
  sound?: string;
  /** Its opening line. */
  hook?: string;
  /** The Reel Lab reels it is made from (their codes). */
  refs?: string[];
  /** Its shot list (Projects, 10 Dec 2026), in filming order. */
  shots?: Shot[];
  // Its results (10 Dec 2026), logged 2–3 days after it went out, from Instagram Insights. The
  // post's link is postedUrl.
  views?: number;
  likes?: number;
  /** Sends (shares). */
  sends?: number;
  saves?: number;
  follows?: number;
  /** Skip rate, in percent (0–100). */
  skip?: number;
  /** What she learned from it. */
  learned?: string;
  // A ready card (Content workflow, 15 Dec 2026): her own notes, and what was copied in from the
  // reference reel so the card reads like a plan.
  /** "My version": what she will do. */
  mine?: string;
  /** Why the reference reel works. */
  why?: string;
  /** The reference reel's structure (its beats). */
  structure?: string;
  createdAt: ISODate;
  deletedAt?: ISODate;
  /** Sync stamp, as on Item. */
  updatedAt?: number;
}

/** One shot of a card's shot list (Projects): words she types, and whether it is filmed. */
export interface Shot {
  /** Its own id within the list (a list is reordered; React and edits follow the id). */
  id: string;
  /** What the shot is (blank while she is about to type it). */
  shot: string;
  framing?: string;
  light?: string;
  action?: string;
  /** How long, in seconds, as she writes it. */
  len?: string;
  /** A reel it comes from (a code). */
  ref?: string;
  /** Filmed. */
  done?: boolean;
}

/** The result fields a card can hold (whole numbers, 0 or more), in the order the form shows them. */
export const RESULT_COUNTS = ["views", "likes", "sends", "saves", "follows"] as const;
export type ResultCount = (typeof RESULT_COUNTS)[number];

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

/**
 * One reel of the library, as the synced row carries it: text only (the pictures, transcript and
 * deep dive stay on the Mac, in reels.json, served by the Mac app).
 */
export interface LibraryReel {
  code: string;
  /** The reel's address when it isn't the usual Instagram one. */
  url?: string;
  account?: string;
  premise?: string;
  /** Its category's name. */
  category?: string;
  formats?: string[];
  fit?: number;
  hook?: string;
  take?: string;
  /** Which collection: her "Reels making" saves, her Guidance saves, or a creator's catalogue. */
  collection?: LibraryCollection;
  /** Its place in the saved order (0 first). */
  saved?: number;
  date?: ISODate;
  /** When it was first fetched (an ISO day or moment): "New saves" are the ones after the inbox mark. */
  added?: string;
}

export const LIBRARY_COLLECTIONS = ["making", "guidance", "creators"] as const;
export type LibraryCollection = (typeof LIBRARY_COLLECTIONS)[number];
export const isLibraryCollection = (v: unknown): v is LibraryCollection => (LIBRARY_COLLECTIONS as readonly unknown[]).includes(v);

/** Her morning triage of a reel (15 Dec 2026). */
export const TRIAGE_CHOICES = ["week", "someday", "inspo", "skip"] as const;
export type TriageChoice = (typeof TRIAGE_CHOICES)[number];

/** A reel she triaged (New saves): one row per reel (id triage-<code>); a new choice replaces the last. */
export interface ReelTriage {
  id: string;
  kind: "triage";
  code: string;
  choice: TriageChoice;
  createdAt: ISODate;
  updatedAt?: number;
}
export const triageId = (code: string) => `triage-${code}`;

/** The New saves inbox: cleared up to this first-fetched moment (one row). */
export interface InboxMark {
  id: typeof INBOX_ID;
  kind: "inbox";
  clearedAt: string;
  createdAt: ISODate;
  updatedAt?: number;
}
export const INBOX_ID = "inbox";

/** "This month's focus" (Direction): one row a month. */
export interface FocusNote {
  id: string;
  kind: "focus";
  /** "YYYY-MM". */
  month: string;
  text: string;
  createdAt: ISODate;
  updatedAt?: number;
}
export const focusId = (month: string) => `focus-${month}`;

/** A reel she starred in the Library: one row per reel (id star-<code>); unstarring keeps it, off. */
export interface ReelStar {
  id: string;
  kind: "star";
  code: string;
  on: boolean;
  createdAt: ISODate;
  updatedAt?: number;
}

/** A star's row id: from the reel's code, so a reel has one star row on every device. */
export const starId = (code: string) => `star-${code}`;
const REEL_CODE = /^[A-Za-z0-9_-]{1,64}$/;
export const isReelCode = (v: unknown): v is string => typeof v === "string" && REEL_CODE.test(v);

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
  /** Her series names (the playbook's), for the Board's series choices. */
  series?: string[];
  /** The library's reels, text only. */
  library?: LibraryReel[];
  /** Creator advice: the playbook as the exporter wrote it (read with care: any shape). */
  playbook?: Record<string, unknown>;
  /**
   * Her style board (10 Dec 2026): strategy/style.json as the exporter wrote it, minus its
   * evidence_pins (read with care: any shape; ui/content/style/style.ts). Not checked by
   * validContent, like any field a later version adds: the Worker takes it as one (no Worker change).
   */
  style?: Record<string, unknown>;
  /**
   * Her shot bank (Content studio, 10 Dec 2026): strategy/shotbank.json as the exporter wrote it
   * (read with care: any shape; domain/contentShots.ts readShotBank). At most MAX_SHOTBANK_BYTES.
   */
  shotbank?: Record<string, unknown>;
  updatedAt?: number;
}

/**
 * A Reel Lab brief she deleted (Esme, 15 Dec 2026: "i should be able to delete them"). Briefs come
 * from the import, so deleting one is a row of its own (id brief-<brief id>, one per brief, synced)
 * that every import and the briefs list respect. status "deleted": hidden, in the Bin (with its
 * title, to show there); "on": restored (shown); "purged": the Bin was emptied (still hidden, a
 * tombstone with none of its words). A card made from the brief is never touched.
 */
export interface BriefRow {
  id: string;
  kind: "brief";
  /** The brief's own id (Reel Lab's ideas/ file). */
  brief: string;
  status: "on" | "deleted" | "purged";
  title?: string;
  deletedAt?: ISODate;
  createdAt: ISODate;
  updatedAt?: number;
}
export const briefRowId = (briefId: string) => `brief-${briefId}`;
const BRIEF_STATUSES = ["on", "deleted", "purged"] as const;

export type ContentRow = ContentCard | ReelLabSnapshot | ReelStar | ReelTriage | InboxMark | FocusNote | BriefRow;

const STATUSES = ["on", "deleted", "purged"];
const FROM = ["brief", "pick", "planner"];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** What a purged card never holds (the Worker's CARD_TOMBSTONE_EMPTY). */
const TOMBSTONE_EMPTY = [
  "title", "notes", "link", "postDate", "postTime", "postedOn", "postedUrl", "from", "goalId", "reminderId", "noReminder",
  "series", "format", "sound", "hook", "refs",
  "shots", "views", "likes", "sends", "saves", "follows", "skip", "learned",
  "mine", "why", "structure",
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
const MOMENT = /^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;
/** An ISO day, or a moment on a real day ("2026-12-14T18:53:34.408Z"), at most 40 characters. */
export function isContentMoment(v: unknown): v is string {
  if (!isStr(v) || v.length > CONTENT_LIMITS.moment) return false;
  const m = MOMENT.exec(v);
  return m !== null && isValidISODate(m[1]);
}
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isContentMonth = (v: unknown): v is string => isStr(v) && MONTH.test(v);
/** One https address, no spaces. */
export const isContentLink = (v: unknown): v is string =>
  isStr(v) && v.length <= CONTENT_LIMITS.link && /^https:\/\/[^\s/?#]+[^\s]*$/.test(v);

const SHOT_ID = /^[A-Za-z0-9_-]{1,32}$/;
export const isShotId = (v: unknown): v is string => isStr(v) && SHOT_ID.test(v);

/** One shot (blank words allowed: a shot just added). */
const validShot = (v: unknown) =>
  isObj(v) &&
  isShotId(v.id) &&
  upTo(CONTENT_LIMITS.shotText)(v.shot) &&
  opt(v.framing, upTo(CONTENT_LIMITS.shotText)) &&
  opt(v.light, upTo(CONTENT_LIMITS.shotText)) &&
  opt(v.action, upTo(CONTENT_LIMITS.shotText)) &&
  opt(v.len, upTo(CONTENT_LIMITS.shotLen)) &&
  opt(v.ref, isReelCode) &&
  opt(v.done, (x) => typeof x === "boolean");

/** A shot list: at most 60 shots, each id once. */
export const validShots = (v: unknown): v is Shot[] =>
  Array.isArray(v) && v.length <= CONTENT_LIMITS.shots && v.every(validShot) &&
  new Set(v.map((x) => (x as Shot).id)).size === v.length;

/** A result count (views, likes…): a whole number, 0 or more. */
export const isResultCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
/** A skip rate in percent. */
export const isSkipRate = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100;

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
    opt(r.from, (v) => isObj(v) && FROM.includes(v.kind as string) && text(CONTENT_LIMITS.ref)(v.ref)) &&
    opt(r.series, text(CONTENT_LIMITS.short)) &&
    opt(r.format, upTo(CONTENT_LIMITS.short)) &&
    opt(r.sound, upTo(CONTENT_LIMITS.sound)) &&
    opt(r.hook, upTo(CONTENT_LIMITS.hook)) &&
    opt(r.refs, list(CONTENT_LIMITS.refs, text(CONTENT_LIMITS.ref))) &&
    opt(r.shots, validShots) &&
    RESULT_COUNTS.every((k) => opt(r[k], isResultCount)) &&
    opt(r.skip, isSkipRate) &&
    opt(r.learned, upTo(CONTENT_LIMITS.learned)) &&
    opt(r.mine, upTo(CONTENT_LIMITS.mine)) &&
    opt(r.why, upTo(CONTENT_LIMITS.why)) &&
    opt(r.structure, upTo(CONTENT_LIMITS.structure))
  );
}

const validLibraryReel = (x: unknown) =>
  isObj(x) &&
  text(CONTENT_LIMITS.ref)(x.code) &&
  opt(x.url, isContentLink) &&
  opt(x.account, upTo(CONTENT_LIMITS.short)) &&
  opt(x.premise, upTo(CONTENT_LIMITS.pickText)) &&
  opt(x.category, upTo(CONTENT_LIMITS.short)) &&
  opt(x.formats, list(CONTENT_LIMITS.formats, upTo(CONTENT_LIMITS.short))) &&
  opt(x.fit, (v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 5) &&
  opt(x.hook, upTo(CONTENT_LIMITS.hook)) &&
  opt(x.take, upTo(CONTENT_LIMITS.pickText)) &&
  opt(x.collection, isLibraryCollection) &&
  opt(x.saved, (v) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0) &&
  opt(x.date, isContentDate) &&
  opt(x.added, isContentMoment);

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
  if (r.kind === "card") return !isReservedId(String(r.id)) && validCard(r);
  if (r.kind === "star") return isReelCode(r.code) && r.id === starId(r.code) && typeof r.on === "boolean";
  if (r.kind === "reellab") {
    return (
      r.id === REELLAB_ID &&
      isContentDate(r.importedAt) &&
      opt(r.exportedAt, upTo(CONTENT_LIMITS.exportedAt)) &&
      opt(r.boardUrl, isContentLink) &&
      list(CONTENT_LIMITS.briefs, validBrief)(r.briefs) &&
      list(CONTENT_LIMITS.picks, validPick)(r.picks) &&
      opt(r.series, list(CONTENT_LIMITS.series, text(CONTENT_LIMITS.short))) &&
      opt(r.library, list(CONTENT_LIMITS.library, validLibraryReel)) &&
      opt(r.playbook, isObj) &&
      opt(r.style, isObj) &&
      opt(r.shotbank, isObj)
    );
  }
  if (r.kind === "triage") return isReelCode(r.code) && r.id === triageId(r.code) && (TRIAGE_CHOICES as readonly unknown[]).includes(r.choice);
  if (r.kind === "inbox") return r.id === INBOX_ID && isContentMoment(r.clearedAt);
  if (r.kind === "focus") return isContentMonth(r.month) && r.id === focusId(r.month) && upTo(CONTENT_LIMITS.focus)(r.text);
  if (r.kind === "brief") {
    return (
      text(CONTENT_LIMITS.ref)(r.brief) &&
      r.id === briefRowId(r.brief as string) &&
      (BRIEF_STATUSES as readonly unknown[]).includes(r.status) &&
      opt(r.title, text(CONTENT_LIMITS.briefTitle)) &&
      opt(r.deletedAt, isContentDate) &&
      (r.status !== "purged" || (r.title === undefined && r.deletedAt === undefined))
    );
  }
  return false;
}

/** Ids a card can never have: the one-row kinds', and the per-reel / per-month rows' prefixes. */
const isReservedId = (id: string) =>
  id === REELLAB_ID || id === INBOX_ID || id.startsWith("star-") || id.startsWith("triage-") || id.startsWith("focus-") || id.startsWith("brief-");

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

// ---- Series (3 Dec 2026): a series' episodes together ----

/** The Board's "No series" choice (and the group of cards in none). */
export const NO_SERIES = "";

/** The series she can choose: the import's in its order (her playbook's), then any other name on a card, A–Z. */
export function seriesOptions(cards: readonly ContentCard[], imported: readonly string[] = []): string[] {
  const mine = [...new Set(imported.map((n) => n.trim()).filter(Boolean))];
  const others = new Set<string>();
  for (const c of cards) if (c.series && !mine.includes(c.series)) others.add(c.series);
  return [...mine, ...[...others].sort((a, b) => a.localeCompare(b))];
}

/** The cards in one series (NO_SERIES: in none); null: every card. */
export function cardsInSeries<T extends ContentCard>(cards: readonly T[], series: string | null): T[] {
  if (series === null) return [...cards];
  return cards.filter((c) => (c.series ?? NO_SERIES) === series);
}

export interface SeriesGroup {
  /** The series' name, or NO_SERIES. */
  series: string;
  /** Its live cards, episodes in order (by post day, then as made). */
  cards: ContentCard[];
}

/** Live cards by series: the import's order first, then others A–Z, then the cards in no series. */
export function seriesGroups(cards: readonly ContentCard[], imported: readonly string[] = []): SeriesGroup[] {
  const live = sortCards(cards.filter((c) => c.status === "on"));
  const names = seriesOptions(live, imported).filter((n) => live.some((c) => c.series === n));
  const groups = names.map((series) => ({ series, cards: live.filter((c) => c.series === series) }));
  const none = live.filter((c) => !c.series);
  return none.length ? [...groups, { series: NO_SERIES, cards: none }] : groups;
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
  series?: string;
  format?: string;
  /** The Planner's "audio". */
  sound?: string;
  /** The reels it is made from (codes). */
  refs?: string[];
}

export type ReelLabImport =
  | {
      ok: true;
      snapshot: ReelLabSnapshot;
      posts: PlannerPost[];
      /** The reels starred on the claude.ai board (stars.json), to star here once. */
      stars: string[];
      skipped: number;
      /** Library reels left out so the row fits one sync row (0 when none). */
      libraryCut: number;
    }
  | { ok: false; reason?: "tooBig" };

/** The most a Planner export brings in at once. */
export const MAX_PLANNER_POSTS = 300;
/**
 * The Reel Lab row's most, encoded as the sync request carries it (the Worker refuses rows over
 * 1,000,000 bytes: review M2). Leaves room for the request's own fields.
 */
export const MAX_REELLAB_BYTES = 900_000;
/** The most the style board may weigh as JSON (hers is about 6 KB): bigger is left out of the import. */
export const MAX_STYLE_BYTES = 64_000;
/** The most the shot bank may weigh as JSON (hers is about 44 KB): bigger is left out of the import. */
export const MAX_SHOTBANK_BYTES = 96_000;
const jsonBytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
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
  const library: LibraryReel[] = [];
  const seenReels = new Set<string>();
  for (const x of Array.isArray(raw.library) ? raw.library : []) {
    const code = isObj(x) && isReelCode(x.code) ? x.code : undefined;
    if (!isObj(x) || !code || seenReels.has(code) || library.length >= CONTENT_LIMITS.library) {
      skipped++;
      continue;
    }
    seenReels.add(code);
    library.push(compact({
      code,
      url: link(x.url),
      account: str(x.account, CONTENT_LIMITS.short),
      premise: str(x.premise, CONTENT_LIMITS.pickText),
      category: str(x.category, CONTENT_LIMITS.short),
      formats: strList(x.formats, CONTENT_LIMITS.formats, CONTENT_LIMITS.short),
      fit: typeof x.fit === "number" && Number.isInteger(x.fit) && x.fit >= 0 && x.fit <= 5 ? x.fit : undefined,
      hook: str(x.hook, CONTENT_LIMITS.hook),
      take: str(x.take, CONTENT_LIMITS.pickText),
      collection: isLibraryCollection(x.collection) ? x.collection : undefined,
      saved: typeof x.saved === "number" && Number.isSafeInteger(x.saved) && x.saved >= 0 ? x.saved : undefined,
      date: date(x.date),
      added: isContentMoment(x.added) ? x.added : undefined,
    }));
  }
  const series = [...new Set(strList(raw.series, 1000, CONTENT_LIMITS.short) ?? [])].slice(0, CONTENT_LIMITS.series);
  const stars = [...new Set(Array.isArray(raw.stars) ? raw.stars.filter(isReelCode) : [])];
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
      notes: str(p.notes, CONTENT_LIMITS.notes),
      hook: str(p.hook, CONTENT_LIMITS.hook),
      series: str(p.series, CONTENT_LIMITS.short),
      format: str(p.format, CONTENT_LIMITS.short),
      sound: str(p.audio ?? p.sound, CONTENT_LIMITS.sound),
      refs: refsOf(p.refs),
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
    series: series.length ? series : undefined,
    library: library.length ? library : undefined,
    playbook: isObj(raw.playbook) ? raw.playbook : undefined,
    style: isObj(raw.style) && jsonBytes(raw.style) <= MAX_STYLE_BYTES ? raw.style : undefined,
    shotbank: isObj(raw.shotbank) && jsonBytes(raw.shotbank) <= MAX_SHOTBANK_BYTES ? raw.shotbank : undefined,
  });
  // Too big for one sync row (the Worker refuses rows over 1 MB): the library is cut from its end
  // (the oldest saves) until it fits; the briefs, picks, playbook, style, shot bank and posts always come in whole.
  const bytes = (row: ReelLabSnapshot) => new TextEncoder().encode(JSON.stringify(JSON.stringify(row))).length;
  let libraryCut = 0;
  if (bytes(snapshot) > MAX_REELLAB_BYTES && snapshot.library) {
    const all = snapshot.library;
    let lo = 0;
    let hi = all.length;
    // The most reels that fit (binary search on the count).
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (bytes({ ...snapshot, library: all.slice(0, mid) }) <= MAX_REELLAB_BYTES) lo = mid;
      else hi = mid - 1;
    }
    libraryCut = all.length - lo;
    if (lo) snapshot.library = all.slice(0, lo);
    else delete snapshot.library;
  }
  if (bytes(snapshot) > MAX_REELLAB_BYTES) return { ok: false, reason: "tooBig" };
  return { ok: true, snapshot, posts, stars, skipped, libraryCut };
}

/** A post's reels: codes only, each once, at most 20 (a list, or text split on commas and spaces). */
function refsOf(v: unknown): string[] | undefined {
  const raw = typeof v === "string" ? v.split(/[,\s]+/) : Array.isArray(v) ? v : [];
  const out = [...new Set(raw.filter(isReelCode))].slice(0, CONTENT_LIMITS.refs);
  return out.length ? out : undefined;
}

/**
 * The card a Planner post becomes: its stage, day, notes, hook, series, format, sound and reels.
 * Given her time zone (`zone`), a post with a day gets the default post time (defaultPostTime).
 */
export function cardFromPlannerPost(p: PlannerPost, zone?: string): CardFromReelLab & { id: string } {
  return compact({
    id: plannerCardId(p.id),
    title: p.title,
    stage: p.stage,
    postDate: p.date,
    postTime: p.date && zone ? defaultPostTime(p.date, zone) : undefined,
    notes: p.notes,
    hook: p.hook,
    series: p.series,
    format: p.format,
    sound: p.sound,
    refs: p.refs,
    from: { kind: "planner" as const, ref: p.id },
  });
}

/** A new card from Reel Lab (Make it a card): what it starts with. */
export type CardFromReelLab = Pick<ContentCard, "title" | "stage"> & { from: NonNullable<ContentCard["from"]> } &
  Partial<Pick<ContentCard, "postDate" | "postTime" | "postedUrl" | "notes" | "link" | "hook" | "series" | "format" | "sound" | "refs">>;

/** A reel's usual address. */
export const reelUrl = (code: string) => `https://www.instagram.com/reel/${code}/`;

/**
 * Plan this (the Library): an Idea made from the reel, with the reel as its source ("pick", so a
 * reel is planned once), its link, its take as notes, its hook, its first format and the reel as its ref.
 */
export function cardFromReel(r: LibraryReel): CardFromReelLab {
  const words = r.premise ?? r.hook ?? r.code;
  return compact({
    title: (r.account ? `${words} (${r.account})` : words).slice(0, CONTENT_LIMITS.title),
    stage: "idea" as const,
    from: { kind: "pick" as const, ref: r.code },
    link: r.url ?? (isReelCode(r.code) ? reelUrl(r.code) : undefined),
    notes: r.take,
    hook: r.hook,
    format: r.formats?.[0],
    refs: [r.code],
  });
}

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
