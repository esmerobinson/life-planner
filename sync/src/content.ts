// Content planning (1 Dec 2026): her content pieces (reels) and what she imported from Reel Lab,
// in their own synced table `content`. Plain JSON, like to-dos. Two kinds of row:
//
//   kind "card"     one content piece on the Board (Idea → Scripted → Filmed → Edited → Scheduled →
//                   Posted). A post date puts it on the Posting schedule too: the Board and the
//                   Schedule are two views of the same cards.
//     { id, kind: "card", status "on" | "deleted" | "purged", title, stage, postDate?, postTime?,
//       notes?, link? (https), postedOn?, postedUrl? (https), goalId? (Goals v2 hook),
//       reminderId? (unused since fix round 1: the reminder is the to-do "post:<card id>"),
//       noReminder? (she switched the post reminder off), from? { kind "brief" | "pick" | "planner", ref },
//       series?, format?, sound?, hook?, refs? [reel codes] (3 Dec 2026),
//       shots? [{ id, shot, framing?, light?, action?, len?, ref?, done? }] (its shot list, at most 60),
//       views?, likes?, sends?, saves?, follows? (whole numbers ≥ 0), skip? (0–100), learned? (its
//       results, logged after posting) (Content studio, 10 Dec 2026),
//       createdAt, deletedAt?, updatedAt? }
//
//   kind "reellab"  ONE row, id "reellab": the last Reel Lab export she imported (her briefs and
//                   starred picks), replaced whole on each import. Never in the repo: the data
//                   arrives at run time from a file the reel-lab workflow writes outside it.
//     { id: "reellab", kind: "reellab", createdAt, importedAt, exportedAt?, boardUrl?, briefs[], picks[],
//       series? [names], library? [reels, text only], playbook? {any object} (the last three: 3 Dec 2026),
//       style? {any object} (10 Dec 2026), shotbank? {any object} (Content studio, 10 Dec 2026) }
//
//   kind "triage"   her morning triage of a reel (Content workflow, 15 Dec 2026): id "triage-<code>",
//                   one per reel; choice "week" | "someday" | "inspo" | "skip".
//     { id: "triage-<code>", kind: "triage", code, choice, createdAt, updatedAt? }
//
//   kind "inbox"    ONE row, id "inbox": the New saves inbox was cleared up to `clearedAt` (the newest
//                   first-fetched moment it showed; an ISO day or moment).
//     { id: "inbox", kind: "inbox", clearedAt, createdAt, updatedAt? }
//
//   kind "focus"    one row a month, id "focus-<YYYY-MM>": "This month's focus" (Direction).
//     { id: "focus-YYYY-MM", kind: "focus", month, text (0–2000), createdAt, updatedAt? }
//
//   kind "brief"    a Reel Lab brief she deleted (15 Dec 2026): id "brief-<brief id>", one per brief, so
//                   the next import never brings it back. status "deleted" (in the Bin, title shown
//                   there), "on" (restored) or "purged" (Bin emptied: no title or deletedAt).
//     { id: "brief-<brief id>", kind: "brief", brief, status, title?, deletedAt?, createdAt, updatedAt? }
//   kind "star"     a reel she starred in the Library (3 Dec 2026): id "star-<code>", one per reel;
//                   unstarring keeps the row with on: false (so it syncs).
//     { id: "star-<code>", kind: "star", code, on, createdAt, updatedAt? }
//
// Writing (POST /v1/sync): a row whose known fields are malformed is refused (400 bad_change).
// Unknown fields are allowed, so a later app version can add some. A purged card (emptied from the
// Bin) is a content-free tombstone. The app checks the same rules (hub/src/domain/content.ts
// validContent); both are tested against sync/shared/contentRows.ts. Nothing here is a Due input:
// a card's reminder is an ordinary to-do (with a day and a time), so the Due cron needs no change.

export const CONTENT_TABLE = "content";
export const REELLAB_ID = "reellab";

export const CONTENT_LIMITS = {
  id: 128,
  title: 120,
  notes: 4000,
  link: 2000,
  ref: 64,
  // The Reel Lab snapshot (sized so the row stays well under the 1 MB row cap).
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
  sound: 200,
  refs: 20,
  library: 2000,
  series: 30,
  // Content studio (10 Dec 2026): a card's shot list and results.
  shots: 60,
  shotText: 600,
  shotLen: 20,
  shotId: 32,
  learned: 1000,
  // Content workflow (15 Dec 2026): a ready card's words, and the focus note.
  mine: 4000,
  why: 1200,
  structure: 1200,
  focus: 2000,
  moment: 40,
} as const;

export const CONTENT_STAGES = ["idea", "scripted", "filmed", "edited", "scheduled", "posted"] as const;
export const CONTENT_STATUSES = ["on", "deleted", "purged"] as const;
export const CONTENT_FROM = ["brief", "pick", "planner"] as const;
export const TRIAGE_CHOICES = ["week", "someday", "inspo", "skip"] as const;
export const LIBRARY_COLLECTIONS = ["making", "guidance", "creators"] as const;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** What a purged card never holds. */
export const CARD_TOMBSTONE_EMPTY = [
  "title", "notes", "link", "postDate", "postTime", "postedOn", "postedUrl", "from", "goalId", "reminderId", "noReminder",
  "series", "format", "sound", "hook", "refs",
  "shots", "views", "likes", "sends", "saves", "follows", "skip", "learned",
  "mine", "why", "structure",
] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const opt = (v: unknown, ok: (v: unknown) => boolean) => v === undefined || ok(v);
/** A non-blank string within `max`. */
const text = (max: number) => (v: unknown) => isStr(v) && v.trim() !== "" && v.length <= max;
/** Any string within `max` (blank allowed). */
const upTo = (max: number) => (v: unknown) => isStr(v) && v.length <= max;
const list = (max: number, each: (v: unknown) => boolean) => (v: unknown) => Array.isArray(v) && v.length <= max && v.every(each);
const stamp = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const anId = text(CONTENT_LIMITS.id);

export function isContentDate(v: unknown): v is string {
  if (!isStr(v)) return false;
  const m = DATE.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

const MOMENT = /^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;
/** An ISO day, or a moment on a real day ("2026-12-14T18:53:34.408Z"), at most 40 characters. */
export function isContentMoment(v: unknown): v is string {
  if (!isStr(v) || v.length > CONTENT_LIMITS.moment) return false;
  const m = MOMENT.exec(v);
  return m !== null && isContentDate(m[1]);
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

export const isContentTime = (v: unknown): v is string => isStr(v) && HHMM.test(v);

/** One https address, no spaces. */
export const isContentLink = (v: unknown): v is string =>
  isStr(v) && v.length <= CONTENT_LIMITS.link && /^https:\/\/[^\s/?#]+[^\s]*$/.test(v);

const SHOT_ID = /^[A-Za-z0-9_-]{1,32}$/;
const REF_CODE = /^[A-Za-z0-9_-]{1,64}$/;

/** One shot of a card's shot list (blank words allowed: a shot just added). */
const validShot = (v: unknown) =>
  isObj(v) &&
  isStr(v.id) && SHOT_ID.test(v.id) &&
  upTo(CONTENT_LIMITS.shotText)(v.shot) &&
  opt(v.framing, upTo(CONTENT_LIMITS.shotText)) &&
  opt(v.light, upTo(CONTENT_LIMITS.shotText)) &&
  opt(v.action, upTo(CONTENT_LIMITS.shotText)) &&
  opt(v.len, upTo(CONTENT_LIMITS.shotLen)) &&
  opt(v.ref, (x) => isStr(x) && REF_CODE.test(x)) &&
  opt(v.done, (x) => typeof x === "boolean");

/** A shot list: at most 60 shots, each id once. */
const validShots = (v: unknown) =>
  Array.isArray(v) && v.length <= CONTENT_LIMITS.shots && v.every(validShot) &&
  new Set(v.map((x) => (x as { id: string }).id)).size === v.length;

/** A result count (views, likes…): a whole number, 0 or more. */
const count = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
/** A skip rate in percent. */
const percent = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100;

const validFrom = (v: unknown) =>
  isObj(v) && (CONTENT_FROM as readonly unknown[]).includes(v.kind) && text(CONTENT_LIMITS.ref)(v.ref);

function validCard(r: Record<string, unknown>): boolean {
  if (!(CONTENT_STATUSES as readonly unknown[]).includes(r.status)) return false;
  if (!opt(r.deletedAt, isContentDate)) return false;
  // A tombstone: none of her words, dates or links are kept.
  if (r.status === "purged") return CARD_TOMBSTONE_EMPTY.every((k) => r[k] === undefined);
  return (
    text(CONTENT_LIMITS.title)(r.title) &&
    (CONTENT_STAGES as readonly unknown[]).includes(r.stage) &&
    opt(r.postDate, isContentDate) &&
    // A time means something only on a day.
    opt(r.postTime, (v) => isContentTime(v) && r.postDate !== undefined) &&
    opt(r.notes, upTo(CONTENT_LIMITS.notes)) &&
    opt(r.link, isContentLink) &&
    opt(r.postedOn, isContentDate) &&
    opt(r.postedUrl, isContentLink) &&
    opt(r.goalId, anId) &&
    opt(r.reminderId, anId) &&
    opt(r.noReminder, (v) => typeof v === "boolean") &&
    opt(r.from, validFrom) &&
    opt(r.series, text(CONTENT_LIMITS.short)) &&
    opt(r.format, upTo(CONTENT_LIMITS.short)) &&
    opt(r.sound, upTo(CONTENT_LIMITS.sound)) &&
    opt(r.hook, upTo(CONTENT_LIMITS.hook)) &&
    opt(r.refs, list(CONTENT_LIMITS.refs, text(CONTENT_LIMITS.ref))) &&
    opt(r.shots, validShots) &&
    ["views", "likes", "sends", "saves", "follows"].every((k) => opt(r[k], count)) &&
    opt(r.skip, percent) &&
    opt(r.learned, upTo(CONTENT_LIMITS.learned)) &&
    opt(r.mine, upTo(CONTENT_LIMITS.mine)) &&
    opt(r.why, upTo(CONTENT_LIMITS.why)) &&
    opt(r.structure, upTo(CONTENT_LIMITS.structure))
  );
}

const REEL_CODE = /^[A-Za-z0-9_-]{1,64}$/;
const isReelCode = (v: unknown): v is string => isStr(v) && REEL_CODE.test(v);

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
  opt(x.collection, (v) => (LIBRARY_COLLECTIONS as readonly unknown[]).includes(v)) &&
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

function validReelLab(r: Record<string, unknown>): boolean {
  return (
    r.id === REELLAB_ID &&
    isContentDate(r.importedAt) &&
    opt(r.exportedAt, upTo(CONTENT_LIMITS.exportedAt)) &&
    opt(r.boardUrl, isContentLink) &&
    list(CONTENT_LIMITS.briefs, validBrief)(r.briefs) &&
    list(CONTENT_LIMITS.picks, validPick)(r.picks) &&
    opt(r.series, list(CONTENT_LIMITS.series, text(CONTENT_LIMITS.short))) &&
    opt(r.library, list(CONTENT_LIMITS.library, validLibraryReel)) &&
    // The playbook's, style board's and shot bank's shapes are the exporter's: any object (the
    // row's 1 MB cap bounds them).
    opt(r.playbook, isObj) &&
    opt(r.style, isObj) &&
    opt(r.shotbank, isObj)
  );
}

export const INBOX_ID = "inbox";

/** Ids a card can never have: the one-row kinds' and the per-reel / per-month rows' prefixes. */
const isReservedId = (id: string) =>
  id === REELLAB_ID || id === INBOX_ID || id.startsWith("star-") || id.startsWith("triage-") || id.startsWith("focus-") || id.startsWith("brief-");

/** A content row is well formed (every known field, when present, is valid; the needed ones are there). */
export function validContentRow(r: unknown, id: string): boolean {
  if (!isObj(r) || r.id !== id || !anId(r.id)) return false;
  if (!isContentDate(r.createdAt) || !opt(r.updatedAt, stamp)) return false;
  if (r.kind === "card") return !isReservedId(r.id) && validCard(r);
  if (r.kind === "star") return isReelCode(r.code) && r.id === `star-${r.code}` && typeof r.on === "boolean";
  if (r.kind === "reellab") return validReelLab(r);
  if (r.kind === "triage") {
    return isReelCode(r.code) && r.id === `triage-${r.code}` && (TRIAGE_CHOICES as readonly unknown[]).includes(r.choice);
  }
  if (r.kind === "inbox") return r.id === INBOX_ID && isContentMoment(r.clearedAt);
  if (r.kind === "focus") {
    return isStr(r.month) && MONTH.test(r.month) && r.id === `focus-${r.month}` && upTo(CONTENT_LIMITS.focus)(r.text);
  }
  if (r.kind === "brief") {
    return (
      text(CONTENT_LIMITS.ref)(r.brief) &&
      r.id === `brief-${r.brief}` &&
      (CONTENT_STATUSES as readonly unknown[]).includes(r.status) &&
      opt(r.title, text(CONTENT_LIMITS.briefTitle)) &&
      opt(r.deletedAt, isContentDate) &&
      (r.status !== "purged" || (r.title === undefined && r.deletedAt === undefined))
    );
  }
  return false;
}
