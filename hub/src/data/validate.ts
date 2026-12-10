// The row validators: the backup file's rules for one item or goal. The same functions
// check rows from the sync server AND every local write (data/changeTracking.ts), so the
// app can never store or send a row another device would refuse.
// No database import here, so the change tracker can use it without an import cycle.

import { isValidISODate } from "../domain/dates";
import { MAX_DONE_DATES, validPerWeek } from "../domain/habits";
import { MAX_SESSION_DETAILS, MAX_SESSION_TITLE, MAX_SESSIONS, MIN_SESSIONS } from "../domain/projects";
import { BOOK_LIMITS, isWebLink } from "../domain/books";
import { validDid, validDidPhotos, validDidPhotosGone } from "../domain/whatIDid";
import { isRemindAt } from "../domain/remindAt";
import { AREA_IDS, BOOK_STATUSES, COUNT_SOURCE_KINDS, JOURNAL_KINDS, JOURNAL_LINK_SOURCES, OVERALL_KINDS, SOURCE_KINDS, WEEKDAYS, type FileRow, type Goal, type Item, type JournalRow } from "../domain/types";
import {
  MAX_AFTER, MAX_FORMER_GOALS, MAX_CHECKPOINTS, MAX_DREAM_WHY, MAX_FOCUS, MAX_IF_THEN, MAX_IF_THEN_TEXT, MAX_JOURNAL_LINKS, MAX_MEASURE_LOG, MAX_MEASURE_NUMBER,
  MAX_MEASURE_UNIT,
} from "../domain/goalsV2Limits";

/** The longest goal why / cadence text (characters). */
export const MAX_GOAL_TEXT = 4000;
/**
 * The most the page editor lets anyone type into a task's or idea's page. Item notes have
 * never had a validator cap and still don't, so no existing row can become invalid.
 */
export const MAX_NOTES_TEXT = 20_000;
/**
 * The longest page (notes) a goal may hold. Stays at 4000 in round 3b: a pre-3b device
 * refuses a longer goal and could then overwrite it with its older copy.
 * TODO(after every device runs 3b): raise to MAX_NOTES_TEXT (validator, repo and editor).
 */
export const MAX_GOAL_NOTES = 4000;

const AREAS: readonly string[] = AREA_IDS;
/** A to-do's time: "HH:MM", 24-hour. */
export const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
const ITEM_KINDS = ["task", "idea"];
const STATUSES = ["open", "done", "archived", "deleted", "purged"];
const GOAL_KINDS = ["finite", "practice"];

export const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const isStr = (v: unknown): v is string => typeof v === "string";
const isStrArray = (v: unknown) => Array.isArray(v) && v.every(isStr);

/** One item row is valid (backup, sync, local writes). */
export function validItem(r: unknown): r is Item {
  return (
    isObj(r) &&
    isStr(r.id) && r.id !== "" &&
    ITEM_KINDS.includes(r.kind as string) &&
    isStr(r.title) &&
    isStrArray(r.links) &&
    AREAS.includes(r.areaId as string) &&
    (r.priority === 1 || r.priority === 2 || r.priority === 3) &&
    STATUSES.includes(r.status as string) &&
    isStr(r.createdAt) && isValidISODate(r.createdAt) &&
    isStr(r.touchedAt) && isValidISODate(r.touchedAt) &&
    optStr(r.notes) &&
    optStrArray(r.tags) &&
    optStr(r.goalId) &&
    // Content planning (2026-12-01): the card it is for. An older version ignores it.
    (r.contentId === undefined || (isStr(r.contentId) && r.contentId !== "" && r.contentId.length <= 128)) &&
    optDate(r.due) &&
    (r.recur === undefined || (Array.isArray(r.recur) && r.recur.every((d) => WEEKDAY_LIST.includes(d as string)))) &&
    // "N times a week, any day" (2026-11-25): 1–7. An older version ignores it.
    (r.perWeek === undefined || validPerWeek(r.perWeek)) &&
    optDate(r.pinnedDate) &&
    (r.time === undefined || (isStr(r.time) && TIME_OF_DAY.test(r.time))) &&
    (r.remindAt === undefined || isRemindAt(r.remindAt)) &&
    // Goals v2: a habit's "After I…" anchor.
    (r.after === undefined || (isStr(r.after) && r.after.trim() !== "" && r.after.length <= MAX_AFTER)) &&
    // Goals v2 (review C1): the goals it fed before, each up to a day.
    (r.formerGoals === undefined ||
      (Array.isArray(r.formerGoals) && r.formerGoals.length <= MAX_FORMER_GOALS &&
        r.formerGoals.every((f) => isObj(f) && Object.keys(f).every((k) => k === "goalId" || k === "until") &&
          isStr(f.goalId) && f.goalId !== "" && f.goalId.length <= 128 && isStr(f.until) && isValidISODate(f.until)))) &&
    optDate(r.weekOf) &&
    optDate(r.hiddenOn) &&
    optDate(r.completedAt) &&
    optDate(r.deletedAt) &&
    (r.milestone === undefined || typeof r.milestone === "boolean") &&
    (r.order === undefined || (typeof r.order === "number" && Number.isFinite(r.order))) &&
    (r.doneDates === undefined ||
      (Array.isArray(r.doneDates) &&
        r.doneDates.length <= MAX_DONE_DATES &&
        r.doneDates.every((d) => isStr(d) && isValidISODate(d)))) &&
    optStamp(r.updatedAt) &&
    validSource(r.source) &&
    validTogetherLink(r.together) &&
    validTogetherTick(r.togetherTick) &&
    // Sessions are checked for their shape only. What makes a project (a to-do that does not
    // repeat) is domain/projects.ts isProject: an older app version may turn a project into an
    // idea and keep its sessions, and that row must still apply here (fix round 1, I-3).
    (r.sessions === undefined || validSessions(r.sessions)) &&
    // Reading list fields (shape only, any kind: an older device may change a book to a to-do).
    validBookFields(r) &&
    validStash(r.stash) &&
    // "What I did" notes (2026-11-19).
    validDid(r.did) &&
    validDidPhotos(r.didPhotos) &&
    validDidPhotosGone(r.didPhotosGone) &&
    // An emptied-from-the-Bin tombstone carries no content.
    (r.status !== "purged" ||
      (r.title === "" && r.notes === undefined && r.tags === undefined && r.sessions === undefined && r.did === undefined &&
        r.didPhotos === undefined && r.didPhotosGone === undefined &&
        (r.links as unknown[]).length === 0))
  );
}

const BOOK_STATUS_LIST: readonly string[] = BOOK_STATUSES;
const pageCount = (v: unknown, min: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= BOOK_LIMITS.pages;

/**
 * A book's fields, each optional: a status, a non-empty author within its cap, whole page
 * numbers (the page reached never past the page count), a real finished date, and an http(s)
 * link within its cap.
 */
function validBookFields(r: Record<string, unknown>): boolean {
  return (
    (r.bookStatus === undefined || BOOK_STATUS_LIST.includes(r.bookStatus as string)) &&
    (r.author === undefined || (isStr(r.author) && r.author !== "" && r.author.length <= BOOK_LIMITS.author)) &&
    (r.pages === undefined || pageCount(r.pages, 1)) &&
    (r.pageAt === undefined || pageCount(r.pageAt, 0)) &&
    (r.pages === undefined || r.pageAt === undefined || (r.pageAt as number) <= (r.pages as number)) &&
    optDate(r.finishedOn) &&
    (r.link === undefined || (isStr(r.link) && r.link.length <= BOOK_LIMITS.link && isWebLink(r.link)))
  );
}

const TASK_STASH_KEYS = new Set(["due", "recur", "pinnedDate", "hiddenOn", "milestone", "completedAt"]);
const BOOK_STASH_KEYS = new Set(["bookStatus", "author", "pages", "pageAt", "finishedOn", "link"]);

/**
 * Absent, or the fields Change to put away (types.ts ItemStash): `task` holds only a to-do's
 * due date, repeat, day pin, hide, milestone flag and done date; `book` only a book's fields;
 * each checked as the field itself is.
 */
function validStash(v: unknown): boolean {
  if (v === undefined) return true;
  if (!isObj(v) || !Object.keys(v).every((k) => k === "task" || k === "book")) return false;
  const t = v.task;
  if (
    t !== undefined &&
    !(
      isObj(t) &&
      Object.keys(t).every((k) => TASK_STASH_KEYS.has(k)) &&
      optDate(t.due) && optDate(t.pinnedDate) && optDate(t.hiddenOn) && optDate(t.completedAt) &&
      (t.recur === undefined || (Array.isArray(t.recur) && t.recur.every((d) => WEEKDAY_LIST.includes(d as string)))) &&
      (t.milestone === undefined || typeof t.milestone === "boolean")
    )
  ) {
    return false;
  }
  const b = v.book;
  return b === undefined || (isObj(b) && Object.keys(b).every((k) => BOOK_STASH_KEYS.has(k)) && validBookFields(b));
}

const SESSION_KEYS = new Set(["id", "title", "details", "doneOn", "plannedFor"]);

/** One session: an id, and optional non-empty title / details within their caps, and real dates. Nothing else. */
function validSession(s: unknown): boolean {
  return (
    isObj(s) &&
    Object.keys(s).every((k) => SESSION_KEYS.has(k)) &&
    isStr(s.id) && s.id !== "" && s.id.length <= 64 &&
    (s.title === undefined || (isStr(s.title) && s.title !== "" && s.title.length <= MAX_SESSION_TITLE)) &&
    (s.details === undefined || (isStr(s.details) && s.details !== "" && s.details.length <= MAX_SESSION_DETAILS)) &&
    optDate(s.doneOn) &&
    optDate(s.plannedFor)
  );
}

/** 1–20 valid sessions with distinct ids. */
function validSessions(v: unknown): boolean {
  if (!Array.isArray(v) || v.length < MIN_SESSIONS || v.length > MAX_SESSIONS || !v.every(validSession)) return false;
  return new Set(v.map((s) => (s as { id: string }).id)).size === v.length;
}

/**
 * One goal row is valid (backup, sync, local writes). A dream (goals v2) lives in the same table
 * with `kind: "dream"` and has its own rule (validDream); an older version refuses that kind.
 */
export function validGoal(r: unknown): r is Goal {
  if (isObj(r) && r.kind === "dream") return validDream(r);
  return (
    isObj(r) &&
    isStr(r.id) && r.id !== "" &&
    isStr(r.title) &&
    AREAS.includes(r.areaId as string) &&
    GOAL_KINDS.includes(r.kind as string) &&
    Array.isArray(r.milestones) &&
    r.milestones.every(
      (m) => isObj(m) && isStr(m.id) && isStr(m.title) && typeof m.done === "boolean",
    ) &&
    isStr(r.createdAt) && isValidISODate(r.createdAt) &&
    optDate(r.deadline) &&
    optText(r.why) && optText(r.cadence) &&
    (r.notes === undefined || (isStr(r.notes) && r.notes.length <= MAX_GOAL_NOTES)) &&
    validGoalSource(r.source) &&
    (r.onHome === undefined || typeof r.onHome === "boolean") &&
    (r.active === undefined || typeof r.active === "boolean") &&
    (r.rhythm === undefined || r.rhythm === "daily") &&
    validCountsFrom(r.countsFrom) &&
    validMonthGoals(r.monthGoals) &&
    validGoalsV2Fields(r) &&
    optStamp(r.updatedAt) &&
    (r.status === undefined || r.status === "deleted" || r.status === "purged") &&
    optDate(r.deletedAt) &&
    // An emptied-from-the-Bin tombstone carries no content.
    (r.status !== "purged" ||
      (r.title === "" && r.why === undefined && r.cadence === undefined && r.notes === undefined &&
        r.monthGoals === undefined && (r.milestones as unknown[]).length === 0)) &&
    (r.monthlyTarget === undefined ||
      (typeof r.monthlyTarget === "number" && Number.isFinite(r.monthlyTarget) && r.monthlyTarget > 0))
  );
}

const OVERALL_LIST: readonly string[] = OVERALL_KINDS;
const LINK_SOURCES: readonly string[] = JOURNAL_LINK_SOURCES;
const shortId = (v: unknown): v is string => isStr(v) && v !== "" && v.length <= 128;
const measureNumber = (v: unknown, min: number) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= MAX_MEASURE_NUMBER;
const onlyKeys = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));
const distinctIds = (list: unknown[]) => new Set(list.map((x) => (x as { id: string }).id)).size === list.length;
const text = (v: unknown, max: number) => isStr(v) && v.trim() !== "" && v.length <= max;

/** Goals v2's fields on a goal (each optional; types.ts Goal says what each is). */
function validGoalsV2Fields(r: Record<string, unknown>): boolean {
  return (
    (r.dreamId === undefined || shortId(r.dreamId)) &&
    (r.focus === undefined || (Number.isInteger(r.focus) && (r.focus as number) >= 1 && (r.focus as number) <= MAX_FOCUS)) &&
    optDate(r.doneOn) &&
    validMeasure(r.measure) &&
    (r.overall === undefined || OVERALL_LIST.includes(r.overall as string)) &&
    listOf(r.checkpoints, MAX_CHECKPOINTS, (c) =>
      isObj(c) && onlyKeys(c, ["id", "by", "target"]) && shortId(c.id) && isStr(c.by) && isValidISODate(c.by) && measureNumber(c.target, 0)) &&
    listOf(r.ifThen, MAX_IF_THEN, (p) =>
      isObj(p) && onlyKeys(p, ["id", "if", "then"]) && shortId(p.id) && text(p.if, MAX_IF_THEN_TEXT) && text(p.then, MAX_IF_THEN_TEXT)) &&
    listOf(r.journalLinks, MAX_JOURNAL_LINKS, (j) =>
      isObj(j) && onlyKeys(j, ["id", "source", "perWeek", "since"]) && shortId(j.id) && LINK_SOURCES.includes(j.source as string) &&
      (j.perWeek === undefined || validPerWeek(j.perWeek)) && optDate(j.since))
  );
}

/** Absent, or at most `max` entries that each pass, with distinct ids. */
function listOf(v: unknown, max: number, ok: (x: unknown) => boolean): boolean {
  return v === undefined || (Array.isArray(v) && v.length <= max && v.every(ok) && distinctIds(v));
}

/** Absent, or a unit, a target above 0 and a log of dated numbers. */
function validMeasure(v: unknown): boolean {
  if (v === undefined) return true;
  return (
    isObj(v) && onlyKeys(v, ["unit", "target", "log", "hidden"]) &&
    (v.hidden === undefined || v.hidden === true) &&
    text(v.unit, MAX_MEASURE_UNIT) &&
    measureNumber(v.target, 0) && (v.target as number) > 0 &&
    (v.log === undefined ||
      (Array.isArray(v.log) && v.log.length <= MAX_MEASURE_LOG &&
        v.log.every((e) => isObj(e) && onlyKeys(e, ["on", "value"]) && isStr(e.on) && isValidISODate(e.on) && measureNumber(e.value, 0))))
  );
}

const DREAM_KEYS = ["id", "kind", "title", "why", "areaId", "notes", "milestones", "createdAt", "status", "deletedAt", "updatedAt"];

/**
 * A dream row (goals v2): a title, its line, an area, notes, an empty milestones list (older
 * validators need it), the Bin fields. Nothing goal-only (a dream has no parent or focus); a
 * field a later version adds is refused too, so it waits in quarantine.
 */
export function validDream(r: unknown): boolean {
  return (
    isObj(r) &&
    onlyKeys(r, DREAM_KEYS) &&
    r.kind === "dream" &&
    isStr(r.id) && r.id !== "" &&
    isStr(r.title) &&
    AREAS.includes(r.areaId as string) &&
    Array.isArray(r.milestones) && r.milestones.length === 0 &&
    isStr(r.createdAt) && isValidISODate(r.createdAt) &&
    (r.why === undefined || (isStr(r.why) && r.why.length <= MAX_DREAM_WHY)) &&
    (r.notes === undefined || (isStr(r.notes) && r.notes.length <= MAX_GOAL_NOTES)) &&
    (r.status === undefined || r.status === "deleted" || r.status === "purged") &&
    optDate(r.deletedAt) &&
    optStamp(r.updatedAt) &&
    (r.status !== "purged" || (r.title === "" && r.why === undefined && r.notes === undefined))
  );
}

/** The most monthly goals one goal keeps (years of a few a month; with MAX_MONTH_LOG it keeps a row near the sync cap of 1 MB, review M8). */
export const MAX_MONTH_GOALS = 200;
/** The most +1s one monthly goal keeps. */
export const MAX_MONTH_LOG = 400;
/** The longest monthly goal title (characters). */
export const MAX_MONTH_TITLE = 200;
/** The largest monthly count target. */
export const MAX_MONTH_TARGET = 100_000;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const COUNT_KINDS: readonly string[] = COUNT_SOURCE_KINDS;

/** Absent, or a list of sources: "journal", "exercise", "linked" or { area } (each once). */
function validCountsFrom(v: unknown): boolean {
  if (v === undefined) return true;
  if (!Array.isArray(v) || v.length > COUNT_KINDS.length + AREAS.length) return false;
  const keys = v.map((s) =>
    isStr(s) && COUNT_KINDS.includes(s)
      ? s
      : isObj(s) && Object.keys(s).length === 1 && AREAS.includes(s.area as string) && s.area !== "inbox"
        ? `area:${s.area as string}`
        : null,
  );
  return keys.every((k) => k !== null) && new Set(keys).size === keys.length;
}

/** One monthly goal: a count (with a whole-number target) or a step. */
function validMonthGoal(m: unknown): boolean {
  return (
    isObj(m) &&
    isStr(m.id) && m.id !== "" && m.id.length <= 128 &&
    isStr(m.month) && MONTH.test(m.month) &&
    (m.kind === "count" || m.kind === "step") &&
    isStr(m.title) && m.title.length <= MAX_MONTH_TITLE &&
    (m.target === undefined ||
      (typeof m.target === "number" && Number.isInteger(m.target) && m.target >= 1 && m.target <= MAX_MONTH_TARGET)) &&
    (m.done === undefined || typeof m.done === "boolean") &&
    (m.auto === undefined || typeof m.auto === "boolean") &&
    (m.log === undefined ||
      (Array.isArray(m.log) && m.log.length <= MAX_MONTH_LOG && m.log.every((d) => isStr(d) && isValidISODate(d))))
  );
}

/** Absent, or at most MAX_MONTH_GOALS valid monthly goals with distinct ids. */
function validMonthGoals(v: unknown): boolean {
  if (v === undefined) return true;
  if (!Array.isArray(v) || v.length > MAX_MONTH_GOALS || !v.every(validMonthGoal)) return false;
  return new Set(v.map((m) => (m as { id: string }).id)).size === v.length;
}

const WEEKDAY_LIST: readonly string[] = WEEKDAYS;
const SOURCE_LIST: readonly string[] = SOURCE_KINDS;
/** Absent, or a real "YYYY-MM-DD" date. */
const optDate = (v: unknown) => v === undefined || (isStr(v) && isValidISODate(v));
const optStr = (v: unknown) => v === undefined || isStr(v);
const optStrArray = (v: unknown) => v === undefined || isStrArray(v);
/** Absent, or a sync stamp (epoch ms). Restored rows are re-stamped on write anyway. */
const optStamp = (v: unknown) => v === undefined || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0);

/** Absent, or a string of at most MAX_GOAL_TEXT characters. */
const optText = (v: unknown) => v === undefined || (isStr(v) && v.length <= MAX_GOAL_TEXT);

function validGoalSource(v: unknown) {
  if (v === undefined) return true;
  return isObj(v) && v.kind === "obsidian" && isStr(v.key);
}

/**
 * Absent, or `{ id }`: a Together to-do's id (at most 64 characters). Other keys are allowed, so a
 * later version can add one without this version holding its rows in quarantine (review M5).
 */
function validTogetherLink(v: unknown) {
  if (v === undefined) return true;
  return isObj(v) && isStr(v.id) && v.id !== "" && v.id.length <= 64 && (v.v === undefined || (isStr(v.v) && v.v.length <= 64));
}

/** Absent, or `{ done, at, device? }` (other keys allowed, for a later version). */
function validTogetherTick(v: unknown) {
  if (v === undefined) return true;
  return (
    isObj(v) && typeof v.done === "boolean" && typeof v.at === "number" && Number.isSafeInteger(v.at) && v.at > 0 &&
    (v.device === undefined || (isStr(v.device) && v.device.length <= 64)) &&
    (v.seen === undefined || (isStr(v.seen) && v.seen.length <= 64))
  );
}

function validSource(v: unknown) {
  if (v === undefined) return true;
  return isObj(v) && SOURCE_LIST.includes(v.kind as string) && isStr(v.key);
}

/** Picture types a file row may hold (the app writes JPEG; the others are accepted for later). */
export const FILE_MIMES = ["image/jpeg", "image/png", "image/webp"] as const;
/**
 * The most base64 text one picture may hold. The app keeps pictures under 700 KB of JPEG
 * (about 933,000 base64 characters); this leaves room under the sync server's 1 MB row cap.
 */
export const MAX_FILE_DATA = 960_000;
/** The largest width or height a picture row may claim (pixels). */
const MAX_FILE_SIDE = 20_000;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const side = (v: unknown, min: number) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= MAX_FILE_SIDE;

/** One file (picture) row is valid (backup, sync, local writes). */
export function validFile(r: unknown): r is FileRow {
  if (!isObj(r)) return false;
  const purged = r.status === "purged";
  return (
    isStr(r.id) && r.id !== "" &&
    isStr(r.mime) && (FILE_MIMES as readonly string[]).includes(r.mime) &&
    isStr(r.data) && r.data.length <= MAX_FILE_DATA && r.data.length % 4 === 0 && BASE64.test(r.data) &&
    isStr(r.createdAt) && isValidISODate(r.createdAt) &&
    (r.status === undefined || purged) &&
    // A live picture has pixels; a purged tombstone has no data and no size.
    (purged
      ? r.data === "" && r.width === 0 && r.height === 0
      : r.data !== "" && side(r.width, 1) && side(r.height, 1)) &&
    // A journal photo (sealed with the journal key) carries its IV; a plain picture has neither.
    ((r.encrypted === undefined && r.iv === undefined && r.fp === undefined) ||
      (r.encrypted === true && !purged && validIv(r.iv) && (r.fp === undefined || validFp(r.fp)))) &&
    optStamp(r.updatedAt)
  );
}

/** A key fingerprint: 16 lowercase hex characters. */
const validFp = (v: unknown) => isStr(v) && /^[0-9a-f]{16}$/.test(v);

/** Base64 of a 12-byte AES-GCM IV (always 16 characters, no padding). */
const IV = /^[A-Za-z0-9+/]{16}$/;
const validIv = (v: unknown) => isStr(v) && IV.test(v);
/** The most base64 ciphertext one journal entry may hold (the same room as a picture). */
export const MAX_JOURNAL_CT = MAX_FILE_DATA;
const JOURNAL_KEYS = new Set(["id", "kind", "date", "fp", "iv", "ct", "updatedAt"]);
const JOURNAL_KIND_LIST: readonly string[] = JOURNAL_KINDS;
/** The part after `<kind>:<date>:` in a part id (a uuid, file id, device id or prompt id). */
const SUFFIX = /^[A-Za-z0-9_-]{1,64}$/;
/** One chunk of the exercise card set: `cards:<0..999>`. */
const CARDS_CHUNK = /^cards:(0|[1-9][0-9]{0,2})$/;
/** A keywrap row's id: `keywrap:<16 hex kekFp>`. */
const KEYWRAP_ID = /^keywrap:[0-9a-f]{16}$/;
/** A highlight version's suffix: `<16 hex hid>_<deviceId>_<8 hex vid>` (at most 64, like every suffix). */
const HIGHLIGHT_SUFFIX = /^(?=.{1,64}$)[0-9a-f]{16}_[A-Za-z0-9-]{1,37}_[0-9a-f]{8}$/;
/** A per-device answer's suffix: `<12 hex promptKey>:<deviceId>`. */
const ANSWER_SUFFIX = /^[0-9a-f]{12}:[A-Za-z0-9_-]{8,64}$/;

/** A journal row's id for its kind, day and (for parts) suffix. */
export function journalId(kind: JournalRow["kind"], date: string, suffix?: string): string {
  switch (kind) {
    case "settings":
    case "verifier":
      return kind;
    case "cards":
      // The card set's manifest is `cards`; its chunks `cards:0`, `cards:1`, …
      return suffix === undefined ? kind : `${kind}:${suffix}`;
    case "stars":
    case "keywrap":
    case "inbox-key":
      return `${kind}:${suffix ?? ""}`;
    case "set":
    case "morning":
    case "checkin":
      return `${kind}:${date}`;
    default:
      return `${kind}:${date}:${suffix ?? ""}`;
  }
}

/** The id rule for one row: the id matches its kind and day (and a part has a plain suffix). */
function validJournalId(kind: JournalRow["kind"], date: string, id: string): boolean {
  // One version of a highlight: `highlight:<date>:<16 hex hid>_<deviceId>_<8 hex vid>` (highlightRepo.ts).
  if (kind === "highlight") return id.startsWith(`highlight:${date}:`) && HIGHLIGHT_SUFFIX.test(id.slice(`highlight:${date}:`.length));
  // One version of a trigger entry: `trigger:<date>:<16 hex tid>_<deviceId>_<8 hex vid>` (triggerRepo.ts).
  if (kind === "trigger") return id.startsWith(`trigger:${date}:`) && HIGHLIGHT_SUFFIX.test(id.slice(`trigger:${date}:`.length));
  if (kind === "stars") return id.startsWith("stars:") && SUFFIX.test(id.slice("stars:".length));
  if (kind === "cards") return id === "cards" || CARDS_CHUNK.test(id);
  // A passphrase's wrap is named only by its key-wrap key's fingerprint.
  if (kind === "keywrap") return KEYWRAP_ID.test(id);
  // The Claude inbox's key row (inbox/keys.ts): named only by the key's id.
  if (kind === "inbox-key") return /^inbox-key:[0-9a-f]{16}$/.test(id);
  // A private tick is one row per part of the day (Together link).
  if (kind === "share") return id === `share:${date}:exercise` || id === `share:${date}:checkin`;
  // A month's reflections are filed under the month's first day (journal/monthReflection.ts).
  if (kind === "month-reflection" && !date.endsWith("-01")) return false;
  if (["page", "photo", "draft", "answer", "exercise", "exercise-entry", "note", "note-read", "learned", "day-log", "week-review", "weekly-review", "month-reflection", "therapy"].includes(kind)) {
    const prefix = `${kind}:${date}:`;
    if (!id.startsWith(prefix)) return false;
    const rest = id.slice(prefix.length);
    // An exercise response names its card only by an opaque key: `<12 hex cardKey>:<deviceId>`.
    if (kind === "exercise-entry") return ANSWER_SUFFIX.test(rest);
    // An answer is per device and names its prompt only by an opaque key:
    // `answer:<date>:<12 hex promptKey>:<deviceId>` (the earlier shared `answer:<date>:<promptId>` still reads).
    if (kind === "answer" && ANSWER_SUFFIX.test(rest)) return true;
    return SUFFIX.test(rest);
  }
  return id === journalId(kind, date);
}

/**
 * One journal row is valid (backup, sync, local writes). Nothing but the sealed entry and
 * its clear kind/date/id/fingerprint may be in it: any other field (say, plaintext by
 * mistake) makes the row invalid, so it is never stored or sent. Every new row carries the
 * fingerprint of the key that sealed it; only the earlier one-row-per-day shape may lack it.
 */
/**
 * A journal row of any kind, even one only a later app version knows: the sealed shape alone
 * (its id, kind and day, the key fingerprint, iv and ciphertext; nothing typed in clear). A
 * backup keeps such rows as they are, for after the update (review I3).
 */
export function sealedJournalShape(r: unknown): r is JournalRow {
  return (
    isObj(r) &&
    Object.keys(r).every((k) => JOURNAL_KEYS.has(k)) &&
    isStr(r.kind) && /^[a-z][a-z0-9-]{0,31}$/.test(r.kind) &&
    isStr(r.date) && (r.date === "" || isValidISODate(r.date)) &&
    isStr(r.id) && r.id.length >= r.kind.length && r.id.length <= 256 && r.id.startsWith(r.kind) &&
    (r.fp === undefined || validFp(r.fp)) &&
    validIv(r.iv) &&
    isStr(r.ct) && r.ct !== "" && r.ct.length <= MAX_JOURNAL_CT && r.ct.length % 4 === 0 && BASE64.test(r.ct) &&
    optStamp(r.updatedAt)
  );
}

export function validJournal(r: unknown): r is JournalRow {
  return (
    isObj(r) &&
    Object.keys(r).every((k) => JOURNAL_KEYS.has(k)) &&
    isStr(r.kind) && JOURNAL_KIND_LIST.includes(r.kind) &&
    isStr(r.date) && isValidISODate(r.date) &&
    isStr(r.id) && validJournalId(r.kind as JournalRow["kind"], r.date, r.id) &&
    (r.kind === "morning" || r.kind === "checkin" ? r.fp === undefined || validFp(r.fp) : validFp(r.fp)) &&
    validIv(r.iv) &&
    isStr(r.ct) && r.ct !== "" && r.ct.length <= MAX_JOURNAL_CT && r.ct.length % 4 === 0 && BASE64.test(r.ct) &&
    optStamp(r.updatedAt)
  );
}
