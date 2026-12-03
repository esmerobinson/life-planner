// The Mental health exercise and Daily check-in days that go to Together, as the two parts of
// one challenge note per day (challenge brief, 2026-11-09). Read on this device through the
// journal repo, with the journal key, which never leaves it. Nothing sealed is sent; only text
// built here. Each part comes in two shapes: titles and questions only, and with her answers.
//
// The note (plain text; Together shows `## ` headings, `**…**` bold, "• " bullets and keeps line
// breaks; Esme's rulings, 2026-11-09):
//
//   <summary: "N exercises · Check In">          (one line: Together's list shows only this)
//
//   ## Mental Health Exercise
//
//   ## Research notes
//   • <her typed "What I learned" words, one bullet per line>
//   • <each highlight's words> — <her highlight note, if any>
//
//   ### <card title>                              (one block per card)
//   **<question>**
//   <answer, written for its kind: see partAnswerText>
//
//   ## Check In
//   **<question>**
//   <answer>
//
// - Exercise: a day where any card was ticked done. Its questions are the prompts of the parts
//   she answered (a single-box card's answer has no question of its own: just the answer). Only
//   what she submitted, never a draft. Each part's answer is written using that card's part
//   definition (its columns, fields, steps and scale labels); without it, plainly. Research
//   notes: that day's "What I learned" (the newest version) and the highlights made that day and
//   not removed (bug #57: that day's own rows).
// - Freeform work (journal/freeform.ts): stored as a card done that day, so it is one here, by the
//   same rules and code: its own block "### <title>" then her words (no question; line breaks
//   kept), after the day's cards in the order she added them, counted in the summary, titles only
//   when private, words that are just "n/a" left out (the title stays, as a card's), research
//   notes on its day. One she deleted is left out (readExerciseProgress / listExerciseEntries).
//   An earlier build makes exactly the same block from the same rows.
// - Weekly review (either kind, Done pressed): ONLY the line "Weekly review done", after the cards
//   (and "· Weekly review done" in the summary), on the day she pressed Done (Esme, 23 Nov 2026:
//   "Oliver must see ONLY that it was done"). Never a question, an answer, a count or a yes/no,
//   with or without the private tick. Research notes still go only on a day with a card.
// - Therapy homework (journal/therapy.ts; Esme, 1 Dec 2026: "Together gets everything, including
//   notes"): one "### Therapy homework" block in the exercise part, after the cards (and before
//   "Weekly review done"), with "Therapy homework" in the summary. On a session's day: the session
//   and each of its items (title, details, by day, done or not yet or carried over, how it went).
//   On each other day she ticked items done: those items (done, which session, how it went). Titles
//   only (private, or something of it wouldn't open): only counts, never her words. A deleted item
//   or session is gone from its days; an item's key goes in `freeform.keys`, so the sender takes
//   the day's words out on the next automatic run, as it does for deleted freeform work.
// - Triggers (journal/triggers.ts; Esme, 1 Dec 2026: it goes to Together "through the usual path"):
//   one "### Triggers" block in the exercise part, after the cards (and before "Weekly review
//   done"), with "Triggers" in the summary, on each entry's day (the 3am day of its moment): each
//   entry with its time, the trigger, intensity, whether it became a fight and, only if it did,
//   what happened, the chain analysis and the body; skills and what she'd do differently. The
//   therapy homework rule: an entry's words go only when NONE of the days that carry them (its day
//   and every day she wrote in it) is ticked private; otherwise only how many. Titles only (private,
//   partly unreadable, held after a Replace): only how many, never her words. Each entry's key
//   (its words and whether it is private) goes in `freeform.keys`, so an edit, a delete or a private
//   tick takes the day's words out on the next automatic run. A deleted entry is gone from its day.
// - Check-in: a day she finished ("Checked in for today"): each question she answered.
// - Skipped: any question whose answer is "n/a" (any case or punctuation, Esme 2026-11-09), and
//   n/a lines or cells within an answer. A part with nothing left is left out; a day with nothing
//   sends nothing.
// - Every day before `before` (the sender passes tomorrow: today goes too), back to her first journal day.
// - Never read or sent: morning pages (not even dates), photos, drafts, Notes to myself, Hard
//   moment, stars, the card file beyond the titles and part definitions (prompts, columns,
//   fields, steps, labels) of cards she did, learned words or highlights of a day with no card.

import { db } from "../data/db";
import {
  answeredPrompts, highlightRows, listExerciseEntries, listReviewWeeks, readCheckinDay, readSharePrivate, readExerciseCards, readExerciseProgress, readLearned,
  unreadableExerciseDates, type WeekReviewFields,
  type ExerciseResponse, type PartAnswer,
} from "../data/repo";
import type { ISODate } from "../domain/types";
import { mondayOf } from "../domain/dates";
import type { JournalKey } from "../journal/crypto";
import { trackTitle, type CardPart } from "../journal/exercise";
import { isFreeformId } from "../journal/freeform";
import type { HighlightEntry } from "../journal/highlights";
import { PROMPTS } from "../journal/prompts";
import { checkedIn } from "../journal/rows";
import { cardTitle } from "../ui/journal/ResponseView";
import { ROUTINE_WORDS, WEEKDAY_NAMES } from "../ui/journal/routineWording";
import { THERAPY_TOGETHER as TH } from "../ui/journal/therapyWording";
import { byDay, carriedIds, itemFilled, itemTitle, nextSession, shortDay, type SessionLike, type TherapyItem } from "../journal/therapy";
import { listTherapySessions } from "../data/repo";
import { weekReviewFields } from "../journal/routine";
import { listTriggers, triggerShows, type TriggerView } from "../data/triggerRepo";
import { CHAIN_STEPS, timeOf, triggerTitle, wasFight } from "../journal/triggers";
import { TRIGGER_TOGETHER as TT, TRIGGER_WORDS } from "../ui/journal/triggerWording";

/** The two parts of a day's note (named like the private ticks). */
export type Part = "exercise" | "checkin";
export const PARTS: Part[] = ["exercise", "checkin"];

/** The part headings in the note (Esme's layout and rulings, 2026-11-09). */
export const PART_HEADINGS: Record<Part, string> = {
  exercise: "## Mental Health Exercise",
  checkin: "## Check In",
};
export const RESEARCH_HEADING = "## Research notes";
/** A part's name in the summary line when it has no card titles. */
export const PART_SUMMARY: Record<Part, string> = { exercise: "Mental Health Exercise", checkin: "Check In" };
export const BULLET = "• ";
const SEP = " · ";

/** One day's part: titles and questions only, and with her answers ("" when nothing is left). */
export interface DayNote {
  titles: string;
  full: string;
  /** Its words in the summary line: "N exercises" (never the titles), or "Check In". */
  summary: string;
  /**
   * The exercise part as an earlier build could have sent it, with the first weekly review's
   * questions (and answers) in it: what an automatic run may replace with this note, if one of
   * these is exactly what is there (weekly review v2: only "Weekly review done" goes). `answers`:
   * the cards went with her answers (so `full` replaces it), else titles only (`titles`).
   */
  earlier?: { summary: string; text: string; answers: boolean }[];
  /**
   * The exercise part's freeform work (one she deleted isn't here): `keys`, "<card id>\n<title>"
   * per entry (in memory only: the sender keeps only their hashes), and what the part's titles are
   * made from, so an automatic run (which only takes words out) can leave out each entry whose
   * title Together never had (its title is her own words): exerciseTitlesKeeping.
   */
  freeform?: { keys: string[]; cards: { title: string; qas: QA[]; key?: string }[]; review: boolean; therapy?: string; triggers?: string };
}

/**
 * The exercise part's titles with only the freeform work `keep` says (every card kept). Empty
 * titles: nothing of the part is left.
 */
export function exerciseTitlesKeeping(ff: NonNullable<DayNote["freeform"]>, keep: (key: string) => boolean): { titles: string; summary: string } {
  const cards = ff.cards.filter((c) => c.key === undefined || keep(c.key));
  // Therapy homework's and the triggers' titles-only blocks hold no words of hers (only counts): always kept.
  const extra = [ff.therapy ?? "", ff.triggers ?? ""].filter((x) => x !== "");
  const summary = [...(ff.therapy ? [TH.summary] : []), ...(ff.triggers ? [TT.summary] : [])];
  return { titles: exerciseSection(cards, [], false, ff.review, extra), summary: exerciseSummary(cards.length, ff.review, summary) };
}

/**
 * One part's days. `partial`: a day whose note was made from what could be read, but something of
 * it wouldn't open here; `unknown`: a day with no note at all because of that. Neither is ever
 * sent with answers; either can still be hidden (titles only) when ticked private (bug #59).
 */
export interface DayNotes {
  notes: Map<ISODate, DayNote>;
  unknown: Set<ISODate>;
  partial: Set<ISODate>;
}

export interface JournalDays {
  /** null: couldn't be read this time (nothing changes in Together). */
  exercise: DayNotes | null;
  checkin: DayNotes | null;
  /** Her first exercise or check-in day found (undefined: none). */
  earliest?: ISODate;
}

const filled = (s: unknown): s is string => typeof s === "string" && s.trim() !== "";
const clean = (s: string) => s.trim();
/** One line (a bullet never breaks across lines). */
const oneLine = (s: string) => s.replace(/\s*[\r\n]+\s*/g, " ").trim();

/** "n/a", "n.a", "na", "N/A." …: the question is left out with it (Esme, 2026-11-09). */
export const isNA = (answer: string): boolean => /^n\.?\s*\/?\s*a\.?$/i.test(answer.trim());
/** Something written that isn't "n/a". */
const said = (s: unknown): s is string => filled(s) && !isNA(s);

/** A question and her answer (`q` is "" for a single-box card's answer). */
export interface QA {
  q: string;
  a: string;
}

/** Kept: answered, and not "n/a". */
const kept = (qas: QA[]) => qas.filter((x) => said(x.a)).map((x) => ({ q: clean(x.q), a: clean(x.a) }));

const qaText = (x: QA, answers: boolean) => (x.q ? (answers ? `**${x.q}**\n${x.a}` : `**${x.q}**`) : answers ? x.a : "");

/** A group of questions: each with its answer, blank lines between; or the questions alone. */
function qaBlock(qas: QA[], answers: boolean): string {
  return qas.map((x) => qaText(x, answers)).filter((s) => s !== "").join(answers ? "\n\n" : "\n");
}

/** The research notes' bullets: her words, one per line, then each highlight. */
export function researchBullets(learned: string, highlights: { words: string; note: string }[]): string[] {
  const own = learned.split(/[\r\n]+/).map(clean).filter((s) => s !== "");
  const hl = highlights
    .map((h) => ({ words: oneLine(h.words), note: oneLine(h.note) }))
    .filter((h) => h.words !== "")
    .map((h) => (h.note ? `${h.words} — ${h.note}` : h.words));
  return [...own, ...hl];
}

/**
 * Weekly review v2 (Esme, 23 Nov 2026): "Oliver must see ONLY that it was done." All a done weekly
 * review (either kind) ever puts in Together: this line, in the exercise part and in the summary.
 * Never an answer, a question, a count or a yes or no; the same whatever she answered, whether
 * the day is ticked private or not.
 */
export const REVIEW_DONE = "Weekly review done";

/**
 * The exercise part's words in the summary line: how many cards she did ("1 exercise", "6
 * exercises"), and "Weekly review done" on a day with one.
 */
export const exerciseSummary = (cards: number, review = false, extra: string[] = []): string =>
  [cards <= 0 ? "" : cards === 1 ? "1 exercise" : `${cards} exercises`, ...extra, review ? REVIEW_DONE : ""].filter((x) => x !== "").join(SEP);

// ---- what an earlier build sent: ONLY to recognise it in Together and replace it -----------------

/** The first review's heading and summary words as an earlier build sent them. */
const EARLIER_REVIEW_HEADING = "### Weekly review";
const EARLIER_REVIEW_SUMMARY = "Weekly review";
const earlierSummary = (cards: number): string =>
  [cards <= 0 ? "" : cards === 1 ? "1 exercise" : `${cards} exercises`, EARLIER_REVIEW_SUMMARY].filter((x) => x !== "").join(SEP);

/** The first review's questions and her answers, as an earlier build wrote them. */
function reviewQAs(f: WeekReviewFields): QA[] {
  const w = ROUTINE_WORDS;
  const n = weekReviewFields(f);
  return [
    { q: w.well, a: n.well },
    { q: w.inWay, a: n.inWay },
    { q: w.values, a: n.values === null ? "" : `${n.values} out of 10` },
    { q: w.ifThen, a: n.ifThen },
    { q: w.minDays, a: n.minDays.map((d) => WEEKDAY_NAMES[d]).join(", ") },
  ];
}

/** A card's own heading in the note. */
export const CARD_HEADING = "### ";

/** The cards' blocks: the heading, research notes (with answers, on a day with a card), each card. */
function cardBlocks(cards: { title: string; qas: QA[] }[], research: string[], answers: boolean): string[] {
  const blocks = [PART_HEADINGS.exercise];
  if (answers && research.length > 0 && cards.length > 0) blocks.push([RESEARCH_HEADING, ...research.map((b) => `${BULLET}${b}`)].join("\n"));
  for (const c of cards) {
    const qa = qaBlock(kept(c.qas), answers);
    blocks.push(qa ? `${CARD_HEADING}${oneLine(c.title)}\n${qa}` : `${CARD_HEADING}${oneLine(c.title)}`);
  }
  return blocks;
}

/**
 * The exercise part (Esme, 2026-11-09: her days have 5-8 cards): its heading, research notes,
 * then each card as a block: "### <title>", then its questions and answers (blank lines between
 * them, and between cards). A card with nothing kept (all n/a), or on a titles-only or private
 * day, still shows its title (and, titles-only, its questions). A done weekly review adds only
 * "Weekly review done" after the cards (v2: nothing of it, with or without answers).
 */
export function exerciseSection(cards: { title: string; qas: QA[] }[], research: string[], answers: boolean, review = false, extra: string[] = []): string {
  const more = extra.filter((x) => x !== "");
  if (cards.length === 0 && !review && more.length === 0) return "";
  const blocks = cardBlocks(cards, research, answers);
  // Other blocks of the day (Triggers), after the cards.
  blocks.push(...more);
  if (review) blocks.push(REVIEW_DONE);
  return blocks.join("\n\n");
}

/** The exercise part with the first review as an earlier build wrote it (only to recognise it). */
function earlierSection(cards: { title: string; qas: QA[] }[], research: string[], answers: boolean, review: QA[], reviewAnswers: boolean): string {
  const blocks = cardBlocks(cards, research, answers);
  const qa = qaBlock(kept(review), answers && reviewAnswers);
  blocks.push(qa ? `${EARLIER_REVIEW_HEADING}\n${qa}` : EARLIER_REVIEW_HEADING);
  return blocks.join("\n\n");
}

/** The check-in part: each question in bold with her answer below ("" when nothing is left). */
export function checkinSection(qas: QA[], answers: boolean): string {
  const qa = qaBlock(kept(qas), answers);
  return qa ? `${PART_HEADINGS.checkin}\n${qa}` : "";
}

/**
 * The day's note: one summary line (Together's list shows only the first line), then each part
 * that has something (an empty part is left out). "" when nothing is left.
 */
export function dayNote(parts: { summary: string; text: string }[]): string {
  const kept = parts.filter((p) => p.text.trim() !== "");
  if (kept.length === 0) return "";
  const summary = kept.map((p) => oneLine(p.summary)).filter((s) => s !== "").join(SEP);
  return [summary, ...kept.map((p) => p.text)].join("\n\n");
}

// ---- one part's answer, written for its kind (Esme, 2026-11-09) ---------------------------------

const bullets = (lines: string[]) => lines.map((l) => `${BULLET}${l}`).join("\n");
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : "")) : []);
const rowsOf = (v: unknown): string[][] => (Array.isArray(v) ? v.map(strs) : []);
/** "a: b" pairs with something said, joined with " · ". */
const pairs = (names: (string | undefined)[], values: string[]) =>
  values
    .map((v, i) => (said(v) ? (filled(names[i]) ? `${oneLine(names[i]!)}: ${oneLine(v)}` : oneLine(v)) : ""))
    .filter((s) => s !== "")
    .join(SEP);

/** As plain as before (no part definition to go by): every value, lines and cells as they are. */
function plainText(p: PartAnswer): string {
  const v = p.answer;
  if (v === null) return "";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return said(v) ? clean(v) : "";
  if (v.every((x) => typeof x === "string")) return (v as string[]).filter(said).map(clean).join("\n");
  return rowsOf(v)
    .map((row) => row.filter(said).map(oneLine).join(SEP))
    .filter((s) => s !== "")
    .join("\n");
}

/**
 * One part's answer as Together shows it, by its kind, using the card's part definition `def`
 * (columns, fields, steps, scale ends and labels) when there is one. Never drops what she wrote:
 * without a definition a part that needs one is written plainly. n/a lines and cells are left out.
 */
export function partAnswerText(p: PartAnswer, def?: CardPart): string {
  const v = p.answer;
  const d = def && def.kind === p.kind ? def : undefined;
  switch (p.kind) {
    case "text":
      return typeof v === "string" && said(v) ? clean(v) : "";
    case "list":
      return bullets(strs(v).filter(said).map(oneLine));
    case "rating":
      return num(v) ? `${v} out of ${num(d?.max) ? d!.max : 10}` : "";
    case "choice":
      return typeof v === "string" && said(v) ? clean(v) : "";
    case "scale": {
      if (!num(v)) return "";
      if (!d || !num(d.min) || !num(d.max)) return plainText(p);
      const ends = [filled(d.minLabel) ? `${d.min} = ${oneLine(d.minLabel)}` : "", filled(d.maxLabel) ? `${d.max} = ${oneLine(d.maxLabel)}` : ""].filter(Boolean);
      return `${v} out of ${d.max}${ends.length ? ` (${ends.join(", ")})` : ""}`;
    }
    case "chain": {
      if (!d?.steps) return bullets(strs(v).filter(said).map(oneLine));
      return bullets(strs(v).map((a, i) => (said(a) ? `${filled(d.steps![i]) ? `${oneLine(d.steps![i]!)}: ` : ""}${oneLine(a)}` : "")).filter((s) => s !== ""));
    }
    case "table":
      return bullets(rowsOf(v).map((row) => pairs(d?.columns ?? [], row)).filter((s) => s !== ""));
    case "tracker": {
      if (!d?.fields) return plainText(p);
      return bullets(
        rowsOf(v)
          .map((day, i) => {
            const got = pairs(d.fields!, day);
            return got ? `Day ${i + 1}: ${got}` : "";
          })
          .filter((s) => s !== ""),
      );
    }
    case "checklist":
      return bullets(
        rowsOf(v)
          .map(([item, choice, note]) => {
            if (!said(choice) && !said(note)) return "";
            return `${oneLine(item ?? "")}: ${[said(choice) ? oneLine(choice) : "", said(note) ? `(${oneLine(note)})` : ""].filter(Boolean).join(" ")}`;
          })
          .filter((s) => s !== ""),
      );
    default:
      return plainText(p);
  }
}

/** The card part an answer answers: the same prompt and kind (its own place first). */
function defFor(parts: CardPart[] | undefined, p: PartAnswer, i: number): CardPart | undefined {
  if (!parts) return undefined;
  const at = parts[i];
  if (at && at.prompt === p.prompt && at.kind === p.kind) return at;
  return parts.find((d) => d.prompt === p.prompt && d.kind === p.kind);
}

/** Her answer to a card: its one text (no question), then each part's prompt with her answer. */
export function cardQAs(r: Pick<ExerciseResponse, "text" | "parts">, defs?: CardPart[]): QA[] {
  const out: QA[] = [{ q: "", a: said(r.text) ? clean(r.text) : "" }];
  (r.parts ?? []).forEach((p, i) => out.push({ q: p.prompt, a: partAnswerText(p, defFor(defs, p, i)) }));
  return out;
}

const twinKey = (v: HighlightEntry) => `${v.at}|${v.note}`;

/**
 * For each note version written at once onto several days' highlight ids (the note box on the
 * same words highlighted on two days, shown as one: bug #57), the latest of those days.
 */
async function noteTwins(jk: JournalKey): Promise<Map<string, ISODate>> {
  const latest = new Map<string, ISODate>();
  for (const row of await db.journal.where("kind").equals("highlight").toArray()) {
    const o = await highlightRows.open(jk, row);
    if (o.state !== "ok" || o.entry.note.trim() === "") continue;
    const k = twinKey(o.entry);
    if ((latest.get(k) ?? "") < row.date) latest.set(k, row.date);
  }
  return latest;
}

/**
 * The day's highlights (bug #57): read per highlight id, from that day's own rows only, never
 * merged with the same words highlighted on another day. Each id's note is its newest version
 * still there with a note, unless that note was written at once onto a later day's highlight of
 * the same words too (then it belongs to that day, which she may have ticked private). A removed
 * one is left out. `partial`: a row of the day wouldn't open here.
 */
async function dayHighlights(
  jk: JournalKey, date: ISODate, twins: Map<string, ISODate>,
): Promise<{ list: { words: string; note: string }[]; partial: boolean }> {
  const byHid = new Map<string, HighlightEntry[]>();
  let partial = false;
  for (const row of await db.journal.where("date").equals(date).toArray()) {
    if (row.kind !== "highlight") continue;
    const o = await highlightRows.open(jk, row);
    if (o.state !== "ok") {
      partial = true;
      continue;
    }
    const rest = row.id.slice(`highlight:${row.date}:`.length);
    const hid = rest.slice(0, rest.indexOf("_"));
    byHid.set(hid, [...(byHid.get(hid) ?? []), o.entry]);
  }
  const keep: { hid: string; words: string; note: string; createdAt: number }[] = [];
  for (const [hid, versions] of byHid) {
    const heads = versions.filter((v) => !versions.some((w) => w !== v && w.seen.includes(v.vid)));
    const live = heads.filter((v) => !v.deleted).sort((a, b) => b.at - a.at || b.vid.localeCompare(a.vid));
    if (live.length === 0) continue;
    const top = live.find((v) => v.note.trim() !== "" && (twins.get(twinKey(v)) ?? date) === date);
    keep.push({ hid, words: live[0]!.anchor.exact, note: top?.note ?? "", createdAt: Math.min(...versions.map((v) => v.createdAt)) });
  }
  // A fixed order, so the note (and its hash) never changes by itself.
  keep.sort((a, b) => a.createdAt - b.createdAt || a.hid.localeCompare(b.hid));
  return { list: keep.map(({ words, note }) => ({ words, note })), partial };
}

// ---- therapy homework (journal/therapy.ts) -------------------------------------------------------

/** One day's therapy homework block: with her words, titles only (counts), and its items' keys. */
export interface TherapyDay {
  full: string;
  titles: string;
  /** One per item shown (session day: `therapy:<session>:<id>`; done day: `therapy-done:<id>`), with its title. */
  keys: string[];
  /** A version of a session it comes from wouldn't open here. */
  partial: boolean;
}

const itemName = (i: TherapyItem) => itemTitle(i) || TH.fallbackTitle;
const lines = (...xs: (string | false | undefined)[]) => xs.filter((x): x is string => typeof x === "string" && x !== "").join("\n");

/**
 * Every day's therapy homework block, before `today`: each session's day (the session, every item
 * with its status) and each day she ticked items done (those items). `unknown`: a session's day
 * where nothing of it opens here (held back like a card's day that won't open). Pure.
 *
 * Private (privacy review C1, re-review R1): an item's words (title, details, note) go only when
 * NONE of the days that carry them (its session's day, its done day, and the day its note was last
 * written) is in `priv` (that day's Mental health
 * exercise ticked private); otherwise both days carry only a count of it. Each item's key holds
 * its words and whether it is private, so an edit, a cleared note or a private tick on either day
 * changes the key on every day that carried it, and the next automatic run takes those words out.
 */
export function therapyDays(
  sessions: readonly (SessionLike & { unreadable?: number })[], today: ISODate, priv: ReadonlySet<ISODate> = new Set(),
): { days: Map<ISODate, TherapyDay>; unknown: Set<ISODate> } {
  const unknown = new Set<ISODate>();
  const carried = carriedIds(sessions);
  type Acc = {
    session?: { day: string; full: string[]; items: number; done: number; hidden: number; hiddenDone: number };
    done: string[];
    doneHidden: number;
    keys: string[];
    partial: boolean;
  };
  const acc = new Map<ISODate, Acc>();
  const at = (d: ISODate): Acc => acc.get(d) ?? (acc.set(d, { done: [], doneHidden: 0, keys: [], partial: false }), acc.get(d)!);
  for (const s of [...sessions].sort((a, b) => a.date.localeCompare(b.date))) {
    const items = s.items.filter(itemFilled);
    const bad = (s.unreadable ?? 0) > 0;
    const next = nextSession(sessions, s.date);
    if (items.length === 0) {
      if (bad && s.date < today) unknown.add(s.date);
      continue;
    }
    // Its days: the session's, the day it was ticked done, and the day its note was last written (R1).
    const hidden = (i: TherapyItem) =>
      priv.has(s.date) || (i.done !== null && priv.has(i.done)) || (!!i.noteOn && i.note.trim() !== "" && priv.has(i.noteOn));
    const key = (kind: string, i: TherapyItem) =>
      [`${kind}:${s.date}:${i.id}`, itemName(i), i.details.trim(), i.note.trim(), hidden(i) ? "private" : "shared"].join("\n");
    if (s.date < today) {
      const day = at(s.date);
      day.partial ||= bad;
      const shown = items.filter((i) => !hidden(i));
      const kept = items.filter(hidden);
      day.session = {
        day: shortDay(s.date),
        items: items.length,
        done: items.filter((i) => i.done !== null).length,
        hidden: kept.length,
        hiddenDone: kept.filter((i) => i.done !== null).length,
        full: shown.map((i) => {
          const moved = carried.get(i.id);
          const status = i.done ? TH.doneOn(shortDay(i.done)) : moved ? TH.carriedTo(shortDay(moved)) : TH.notDoneYet;
          return lines(`**${itemName(i)}**`, said(i.details) && clean(i.details), [TH.by(shortDay(byDay(i, s.date, next))), status].join(SEP), said(i.note) && TH.note(clean(i.note)));
        }),
      };
      for (const i of items) day.keys.push(key("therapy", i));
    }
    for (const i of items) {
      if (!i.done || i.done === s.date || !(i.done < today)) continue;
      const day = at(i.done);
      day.partial ||= bad;
      if (hidden(i)) day.doneHidden++;
      else day.done.push(lines(`**${itemName(i)}**`, [TH.done, TH.fromSession(shortDay(s.date))].join(SEP), said(i.note) && TH.note(clean(i.note))));
      day.keys.push(key("therapy-done", i));
    }
  }
  const out = new Map<ISODate, TherapyDay>();
  for (const [date, a] of acc) {
    const se = a.session;
    const doneCount = a.done.length + a.doneHidden;
    const sessionPart = se
      ? [TH.session(se.day), ...se.full, ...(se.hidden > 0 ? [TH.keptPrivate(se.hidden, se.hiddenDone)] : [])]
      : [];
    const donePart = [...a.done, ...(a.doneHidden > 0 ? [a.done.length > 0 ? TH.moreDoneKeptPrivate(a.doneHidden) : TH.doneCount(a.doneHidden)] : [])];
    const parts = [...sessionPart, ...donePart];
    if (parts.length === 0) continue;
    // The session line sits right under the heading; every other part after a blank line.
    const full = `${TH.heading}\n${parts.join("\n\n")}`;
    const counts = [se && TH.sessionCount(se.day, se.items, se.done), doneCount > 0 && TH.doneCount(doneCount)];
    out.set(date, { full, titles: lines(TH.heading, ...counts), keys: a.keys, partial: a.partial });
  }
  return { days: out, unknown };
}

// ---- triggers (journal/triggers.ts) ------------------------------------------------------------

/** One day's triggers block: with her words, titles only (how many), and its entries' keys. */
export interface TriggerDay {
  full: string;
  titles: string;
  /** One per entry on the day: its id, day, words and whether it is private (in memory only). */
  keys: string[];
  /** Something of an entry on the day wouldn't open here. */
  partial: boolean;
}

/** One entry's words as Together shows them (only what shows in the app; n/a left out). */
export function triggerText(v: Pick<TriggerView, "fields">): string {
  const f = v.fields;
  const lines: string[] = [TT.title(timeOf(f.when), oneLine(triggerTitle(f)) || TT.untitled)];
  const facts = [f.intensity !== null ? TT.intensity(f.intensity) : "", f.fight ? TT.fight[f.fight] : ""].filter((x) => x !== "");
  if (facts.length) lines.push(facts.join(SEP));
  if (wasFight(f)) {
    if (said(f.happened)) lines.push(TT.happened(clean(f.happened)));
    const chain = CHAIN_STEPS.filter((s) => said(f.chain[s])).map((s) => `${BULLET}${TT.chain[s]}: ${oneLine(f.chain[s])}`);
    if (chain.length) lines.push(TT.chainHeading, ...chain);
    const body = [
      ...f.body.map((b) => (TRIGGER_WORDS.body as Record<string, string>)[b] ?? b),
      ...(said(f.bodyNote) ? [oneLine(f.bodyNote)] : []),
    ];
    if (body.length) lines.push(TT.body(body.join(", ")));
  }
  if (said(f.skills)) lines.push(TT.skills(clean(f.skills)));
  if (said(f.differently)) lines.push(TT.differently(clean(f.differently)));
  return lines.join("\n");
}

/**
 * Every day's triggers block, before `today`. Pure. An entry's words go only when NONE of the
 * days that carry them (its day, and every day she wrote in it) is in `priv` (that day's Mental
 * health exercise ticked private): otherwise it is only counted. Each entry's key holds its words
 * and whether it is private, so an edit, a delete or a private tick on any of those days changes
 * the day's keys, and the next automatic run takes its words out. Something of an entry that
 * won't open here holds its day (and the day it was filed under) to titles only.
 */
export function triggerDays(entries: readonly TriggerView[], today: ISODate, priv: ReadonlySet<ISODate> = new Set()): Map<ISODate, TriggerDay> {
  type Acc = { shown: { when: number; text: string }[]; hidden: number; keys: string[]; partial: boolean };
  const acc = new Map<ISODate, Acc>();
  const at = (d: ISODate): Acc => acc.get(d) ?? (acc.set(d, { shown: [], hidden: 0, keys: [], partial: false }), acc.get(d)!);
  const partialDays = new Set<ISODate>();
  for (const v of entries) {
    if (v.unreadable > 0) {
      if (v.filed < today) partialDays.add(v.filed);
      if (triggerShows(v) && v.day < today) partialDays.add(v.day);
    }
    if (!triggerShows(v) || !(v.day < today)) continue;
    const day = at(v.day);
    const hidden = [v.day, ...v.fields.days].some((d) => priv.has(d));
    const text = triggerText(v);
    if (hidden) day.hidden++;
    else day.shown.push({ when: v.fields.when, text });
    day.keys.push([v.tid, v.day, text, hidden ? "private" : "shared"].join("\n"));
  }
  const out = new Map<ISODate, TriggerDay>();
  for (const [date, a] of acc) {
    const shown = [...a.shown].sort((x, y) => x.when - y.when).map((x) => x.text);
    const parts = [...shown, ...(a.hidden > 0 ? [shown.length > 0 ? TT.moreKept(a.hidden) : TT.count(a.hidden)] : [])];
    out.set(date, {
      full: `${TT.heading}\n${parts.join("\n\n")}`,
      titles: `${TT.heading}\n${TT.count(shown.length + a.hidden)}`,
      keys: [...a.keys].sort(),
      partial: partialDays.has(date),
    });
  }
  return out;
}

/** The days that carry triggers' words, ticked private (each day's exercise tick), before `today`. */
async function triggerPrivate(jk: JournalKey, entries: readonly TriggerView[], today: ISODate): Promise<Set<ISODate>> {
  const priv = new Set<ISODate>();
  const carriers = new Set(entries.filter(triggerShows).flatMap((v) => [v.day, ...v.fields.days]));
  for (const d of carriers) if (d < today && (await readSharePrivate(jk, d)).exercise) priv.add(d);
  return priv;
}

const PROMPT_TEXT = new Map(PROMPTS.map((p) => [p.id, p.text]));

/** Every exercise and check-in day before `today`, from her first one. */
export async function readJournalDays(jk: JournalKey, today: ISODate): Promise<JournalDays> {
  const exercise = await exerciseDays(jk, today);
  const checkin = await checkinDays(jk, today);
  const dates = [exercise, checkin].flatMap((k) => (k ? [...k.notes.keys(), ...k.unknown, ...k.partial] : [])).sort();
  return { exercise, checkin, earliest: dates[0] };
}

async function exerciseDays(jk: JournalKey, today: ISODate): Promise<DayNotes | null> {
  const progress = await readExerciseProgress(jk);
  const cards = await readExerciseCards(jk);
  if (cards.state !== "ok" && cards.state !== "none") return null;
  // A progress or response row that won't open here holds back only its own day (review M9).
  const bad = progress.unreadable > 0 ? await unreadableExerciseDates(jk) : new Set<ISODate>();
  const set = cards.state === "ok" ? cards.set : null;
  const ids = new Map<ISODate, string[]>();
  for (const m of progress.marks) {
    if (!m.done || !(m.date < today)) continue;
    const list = ids.get(m.date) ?? [];
    if (!list.includes(m.id)) list.push(m.id);
    ids.set(m.date, list);
  }
  const notes = new Map<ISODate, DayNote>();
  const unknown = new Set<ISODate>();
  const partial = new Set<ISODate>();
  const { entries, unreadable } = await listExerciseEntries(jk, today);
  if (unreadable > 0) for (const d of await unreadableExerciseDates(jk)) bad.add(d);
  for (const d of bad) if (d < today) unknown.add(d);
  // Each week's review she pressed Done on (either kind; one per week, never both: listReviewWeeks),
  // under the day she pressed it (review C1; a draft never goes). It adds only "Weekly review done"
  // (v2). A week with a review row that won't open here holds that day to titles only.
  const reviews = new Map<ISODate, { partial: boolean }>();
  // The first kind's done reviews, on their own Done day, as an earlier build sent them (with the
  // questions, and her words unless a day of that week holding a version was ticked private):
  // only so an automatic run can recognise that in Together and replace it.
  const earlier = new Map<ISODate, { qas: QA[]; words: boolean }>();
  const reviewRows = await db.journal.where("kind").equals("week-review").toArray();
  for (const w of await listReviewWeeks(jk, today)) {
    const unreadable = (w.v1?.unreadable ?? 0) + (w.v2?.unreadable ?? 0);
    if (w.day && w.day < today) reviews.set(w.day, { partial: unreadable > 0 || (reviews.get(w.day)?.partial ?? false) });
    const r = w.v1;
    if (!r?.done || !r.day || !(r.day < today)) continue;
    const days = new Set(reviewRows.filter((x) => mondayOf(x.date) === w.week).map((x) => x.date));
    days.delete(r.day);
    let words = true;
    for (const d of days) if ((await readSharePrivate(jk, d)).exercise) words = false;
    earlier.set(r.day, { qas: reviewQAs(r.fields), words });
  }
  // Therapy homework: its session days and its done days (a session that won't open holds its days to titles only).
  const sessions = (await listTherapySessions(jk)).map((t) => ({ date: t.date, items: t.fields.items, unreadable: t.unreadable }));
  // Each day that carries homework words: ticked private (C1: a tick on either of an item's days keeps it off both).
  const priv = new Set<ISODate>();
  const carriers = new Set(sessions.flatMap((t) => [t.date, ...t.items.flatMap((i) => [...(i.done ? [i.done] : []), ...(i.noteOn ? [i.noteOn] : [])])]));
  for (const d of carriers) if (d < today && (await readSharePrivate(jk, d)).exercise) priv.add(d);
  const { days: therapy, unknown: therapyUnknown } = therapyDays(sessions, today, priv);
  for (const d of therapyUnknown) {
    bad.add(d);
    unknown.add(d);
  }
  // Triggers: each entry on its day (a private tick on any day that carries its words: only how many).
  const triggerList = await listTriggers(jk);
  const triggers = triggerDays(triggerList, today, await triggerPrivate(jk, triggerList, today));
  // An entry with a row that won't open here: the day it was filed under goes titles only too.
  for (const v of triggerList) if (v.unreadable > 0 && v.filed < today) partial.add(v.filed);
  if (ids.size === 0 && reviews.size === 0 && therapy.size === 0 && triggers.size === 0) return { notes, unknown, partial };
  const twins = await noteTwins(jk);
  const dates = new Set<ISODate>([...ids.keys(), ...reviews.keys(), ...therapy.keys(), ...triggers.keys()]);
  for (const date of [...dates].sort()) {
    const cardIds = ids.get(date) ?? [];
    if (bad.has(date)) continue;
    const review = reviews.get(date) ?? null;
    if (review?.partial) partial.add(date);
    const homework = therapy.get(date) ?? null;
    if (homework?.partial) partial.add(date);
    const trig = triggers.get(date) ?? null;
    if (trig?.partial) partial.add(date);
    const learned = await readLearned(jk, date);
    const hl = await dayHighlights(jk, date, twins);
    if (learned.unreadable > 0 || hl.partial) partial.add(date);
    const done: { title: string; qas: QA[]; ff?: string }[] = [];
    // In the card file's order (her books' order), a card no longer in it last: always the same order.
    const place = (id: string) => {
      const i = set?.cards.findIndex((c) => c.id === id) ?? -1;
      return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    };
    for (const id of [...cardIds].sort((a, b) => place(a) - place(b) || a.localeCompare(b))) {
      const card = set?.cards.find((c) => c.id === id);
      // Only what she submitted: a draft never goes.
      const entry = entries.find((e) => e.date === date && e.id === id && e.saved && e.submitted);
      const title = card
        ? cardTitle(card, (set && trackTitle(set, card)) || undefined, true)
        : entry
          ? cardTitle(entry, undefined, false)
          : "An exercise card";
      // Its parts written using the card's own part definitions (when the card is still here).
      done.push({ title, qas: entry ? cardQAs(entry, card?.parts) : [], ...(isFreeformId(id) ? { ff: id } : {}) });
    }
    const research = researchBullets(learned.text, hl.list);
    const old = earlier.get(date);
    const keyed = done.map(({ ff, ...d }) => (ff !== undefined ? { ...d, key: `${ff}\n${d.title}` } : d));
    const keys = [...keyed.flatMap((d) => ("key" in d && d.key ? [d.key] : [])), ...(homework?.keys ?? []), ...(trig?.keys ?? [])];
    // After the cards: the therapy homework block, then the triggers block.
    const extraTitles = [...(homework ? [homework.titles] : []), ...(trig ? [trig.titles] : [])];
    const extraFull = [...(homework ? [homework.full] : []), ...(trig ? [trig.full] : [])];
    const summaryExtra = [...(homework ? [TH.summary] : []), ...(trig ? [TT.summary] : [])];
    notes.set(date, {
      ...(keys.length > 0
        ? { freeform: { keys, cards: keyed, review: !!review, ...(homework ? { therapy: homework.titles } : {}), ...(trig ? { triggers: trig.titles } : {}) } }
        : {}),
      titles: exerciseSection(done, [], false, !!review, extraTitles),
      full: exerciseSection(done, research, true, !!review, extraFull),
      summary: exerciseSummary(done.length, !!review, summaryExtra),
      // An earlier build never sent therapy homework or triggers: replacing its note with this one would ADD
      // their words on an automatic run (which only ever takes words out), so a day with either is never such a note.
      ...(old && !homework && !trig
        ? {
            earlier: [
              { summary: earlierSummary(done.length), text: earlierSection(done, research, true, old.qas, old.words), answers: true },
              { summary: earlierSummary(done.length), text: earlierSection(done, research, true, old.qas, false), answers: true },
              { summary: earlierSummary(done.length), text: earlierSection(done, [], false, old.qas, false), answers: false },
            ],
          }
        : {}),
    });
  }
  return { notes, unknown, partial };
}

async function checkinDays(jk: JournalKey, today: ISODate): Promise<DayNotes> {
  const notes = new Map<ISODate, DayNote>();
  const unknown = new Set<ISODate>();
  const partial = new Set<ISODate>();
  // Only days before today are opened (the kind and date of a row are in clear).
  const rows = await db.journal.where("date").below(today).toArray();
  const dates = [...new Set(rows.filter((r) => r.kind === "set" || r.kind === "answer" || r.kind === "checkin").map((r) => r.date))].sort();
  for (const date of dates) {
    const day = await readCheckinDay(jk, date);
    if (day.unreadable > 0) {
      // Made from what opens (titles still go if it is ticked private); never sent with answers.
      if (!checkedIn(day)) {
        unknown.add(date);
        continue;
      }
      partial.add(date);
    }
    if (!checkedIn(day)) continue;
    const qas = answeredPrompts(day).map((id) => ({ q: PROMPT_TEXT.get(id) ?? id, a: day.answers.get(id)?.answer ?? "" }));
    const titles = checkinSection(qas, false);
    if (titles === "") continue; // every answer was "n/a": nothing of the check-in goes
    notes.set(date, { titles, full: checkinSection(qas, true), summary: PART_SUMMARY.checkin });
  }
  return { notes, unknown, partial };
}
