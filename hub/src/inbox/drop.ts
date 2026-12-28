// What a Claude inbox drop holds once opened, how it is checked, and the Freeform work id it is
// filed under (docs/superpowers/specs/2026-12-01-claude-inbox-design.md). Pure.

import { addDays, isValidISODate } from "../domain/dates";
import type { ISODate } from "../domain/types";
import { validPartAnswers, type PartAnswer } from "../journal/entries";
import { MAX_CARD_ID } from "../journal/exercise";
import { MAX_HIGHLIGHT_NOTE, validAnchor, type TextAnchor } from "../journal/highlights";
import { cleanTitle, FREEFORM_PREFIX, MAX_FREEFORM_TEXT, MAX_FREEFORM_TITLE } from "../journal/freeform";

/** A drop's date may be at most this many days before today. */
export const INBOX_DAYS_BACK = 60;

/** One entry Claude sends: Freeform work for `date`. `sentAt`: when Claude sealed it (ms). */
export interface DropPayload {
  v: 1;
  date: ISODate;
  title: string;
  text: string;
  sentAt: number;
}

/**
 * A workbook card she did (24 Dec 2026: catching up missed days), filed as her answer to that
 * card on `date`, exactly as if she had submitted it that day, so its workbook moves on. Version 2
 * on purpose: a build from before it refuses it whole (bad_shape, kept on the server), never
 * files it as Freeform work. Each part's answer is checked against her own card file when filed.
 */
export interface CardDropPayload {
  v: 2;
  date: ISODate;
  cardId: string;
  /** Her one text, or (a card with parts) each part's answer. */
  answer: string | PartAnswer[];
  sentAt: number;
}

/**
 * Words she highlighted in a workbook card's own text on the catch-up page (28 Dec 2026), with her
 * note ("" for none), filed as a highlight made on `date`. Version 3: older builds refuse it whole.
 */
export interface HighlightDropPayload {
  v: 3;
  date: ISODate;
  cardId: string;
  anchor: TextAnchor;
  note: string;
  sentAt: number;
}

/**
 * Why a drop could not be filed (kept on the server, shown to Esme and in Claude's `status`).
 * Codes only: never any of the words.
 */
export type DropProblem =
  | "cannot_open"
  | "bad_shape"
  | "bad_date"
  | "future_date"
  | "too_old"
  | "no_title"
  | "title_too_long"
  | "no_text"
  | "text_too_long"
  /** A workbook card's answers aren't answers at all (ones that don't fit her card file wait instead). */
  | "bad_answers"
  /** A highlight's words or note aren't the right shape (words not in this device's card wait instead). */
  | "bad_highlight";

export type Checked = { ok: true; entry: DropPayload } | { ok: false; reason: DropProblem };

export type CheckedCard = { ok: true; entry: CardDropPayload } | { ok: false; reason: DropProblem };

export type CheckedHighlight = { ok: true; entry: HighlightDropPayload } | { ok: false; reason: DropProblem };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A day either way for clocks and time zones (her phone behind the Mac, the server in UTC). */
export const INBOX_DATE_LEEWAY = 1;

/** The UTC day of a time (ms). */
export const utcDay = (ms: number): ISODate => new Date(ms).toISOString().slice(0, 10) as ISODate;

/**
 * Checks an opened drop: the same limits as Freeform work typed in the app. Its day is checked
 * against `refDay`, the day it was SENT (on a device: the server's day it took the drop, never the
 * filing device's own today, which may be days later or in another time zone; review 2), with
 * `leeway` days either way. So the same drop always gets the same answer, on every device, any day.
 */
export function checkDrop(value: unknown, refDay: ISODate, leeway = INBOX_DATE_LEEWAY): Checked {
  if (!isObj(value) || value.v !== 1 || typeof value.date !== "string" || typeof value.title !== "string" ||
    typeof value.text !== "string" || typeof value.sentAt !== "number" || !Number.isSafeInteger(value.sentAt) || value.sentAt <= 0) {
    return { ok: false, reason: "bad_shape" };
  }
  const { date, title, text, sentAt } = value;
  const problem = dayProblem(date, refDay, leeway);
  if (problem) return { ok: false, reason: problem };
  const t = cleanTitle(title);
  if (t === "") return { ok: false, reason: "no_title" };
  if (t.length > MAX_FREEFORM_TITLE) return { ok: false, reason: "title_too_long" };
  if (text.trim() === "") return { ok: false, reason: "no_text" };
  if (text.length > MAX_FREEFORM_TEXT) return { ok: false, reason: "text_too_long" };
  return { ok: true, entry: { v: 1, date: date as ISODate, title: t, text, sentAt } };
}

function dayProblem(date: string, refDay: ISODate, leeway: number): DropProblem | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isValidISODate(date)) return "bad_date";
  if (date > addDays(refDay, leeway)) return "future_date";
  if (date < addDays(refDay, -INBOX_DAYS_BACK - leeway)) return "too_old";
  return null;
}

/** Whether an opened drop is a workbook card (else it is checked as Freeform work). */
export const isCardDrop = (value: unknown): boolean => isObj(value) && value.v === 2;

/** Checks an opened workbook card drop, as checkDrop; its answers against the card come later (filer.ts). */
export function checkCardDrop(value: unknown, refDay: ISODate, leeway = INBOX_DATE_LEEWAY): CheckedCard {
  if (!isObj(value) || value.v !== 2 || typeof value.date !== "string" || typeof value.cardId !== "string" || value.cardId.trim() === "" ||
    value.cardId.length > MAX_CARD_ID || value.cardId.startsWith(FREEFORM_PREFIX) ||
    typeof value.sentAt !== "number" || !Number.isSafeInteger(value.sentAt) || value.sentAt <= 0) {
    return { ok: false, reason: "bad_shape" };
  }
  const reason = dayProblem(value.date, refDay, leeway);
  if (reason) return { ok: false, reason };
  const { answer } = value;
  if (typeof answer === "string") {
    if (answer.trim() === "") return { ok: false, reason: "no_text" };
    if (answer.length > MAX_FREEFORM_TEXT) return { ok: false, reason: "text_too_long" };
  } else if (!validPartAnswers(answer) || answer.length === 0) {
    return { ok: false, reason: "bad_answers" };
  }
  return { ok: true, entry: { v: 2, date: value.date as ISODate, cardId: value.cardId, answer, sentAt: value.sentAt } };
}

/** Whether an opened drop is a highlight. */
export const isHighlightDrop = (value: unknown): boolean => isObj(value) && value.v === 3;

/** Checks an opened highlight drop, as checkDrop; whether its words are on the card comes later (filer.ts). */
export function checkHighlightDrop(value: unknown, refDay: ISODate, leeway = INBOX_DATE_LEEWAY): CheckedHighlight {
  if (!isObj(value) || value.v !== 3 || typeof value.date !== "string" || typeof value.cardId !== "string" || value.cardId.trim() === "" ||
    value.cardId.length > MAX_CARD_ID || typeof value.sentAt !== "number" || !Number.isSafeInteger(value.sentAt) || value.sentAt <= 0) {
    return { ok: false, reason: "bad_shape" };
  }
  const reason = dayProblem(value.date, refDay, leeway);
  if (reason) return { ok: false, reason };
  const { anchor: a, note } = value;
  if (!validAnchor(a) || typeof note !== "string" || note.length > MAX_HIGHLIGHT_NOTE) return { ok: false, reason: "bad_highlight" };
  const anchor: TextAnchor = { field: a.field, exact: a.exact, prefix: a.prefix, suffix: a.suffix, start: a.start, end: a.end };
  return { ok: true, entry: { v: 3, date: value.date as ISODate, cardId: value.cardId, anchor, note, sentAt: value.sentAt } };
}

/** The marker between a Claude entry's time and its drop id (never in an id the app makes). */
const CLAUDE_MARK = "-c-";

/**
 * The Freeform work id a drop is filed under: the time Claude sealed it (base 36, so it sorts
 * with the entries she adds) and the drop's id. The same on every device, so two devices filing
 * one drop make one entry.
 */
export const claudeFreeformId = (dropId: string, sentAt: number): string => `${FREEFORM_PREFIX}${sentAt.toString(36)}${CLAUDE_MARK}${dropId}`;

/** An entry Claude added through the inbox (stays so after she edits it). */
export const isClaudeFreeformId = (id: string): boolean => /^freeform:[0-9a-z]{1,12}-c-[0-9a-f]{32}$/.test(id);
