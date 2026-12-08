/**
 * The Portuguese reader's synced rows. They live in the `prefs` table under a `pt:` id prefix
 * (no Dexie version bump); `validPrefs` routes them here, on sync and on local writes.
 */
import { isValidISODate } from "../domain/dates";
import type { ISODate } from "../domain/types";

export const PT_PREFIX = "pt:";

export const PT_CARD_KINDS = ["vocab", "phrase", "grammar", "conjugation"] as const;
export type PtCardKind = (typeof PT_CARD_KINDS)[number];

export const MAX_QUOTE = 500;
const MAX_NOTE = 1000;
const MAX_REF = 600;
const MAX_FINISHED = 1000;

/** Legacy: no longer written. readPt() derives it from the done rows. */
export interface PtProgressRow { id: "pt:progress"; lastFinished: number; updatedAt?: number }
/** Append-only progress: one row per chapter finished, so two devices can never lower each other's position. */
export interface PtDoneRow { id: `pt:done:${number}`; n: number; date: ISODate; removed?: boolean; updatedAt?: number }
export const doneId = (n: number): PtDoneRow["id"] => `pt:done:${n}`;
/** A day's own flags. Its finished chapters are the done rows dated that day (an old `finished` field is accepted and ignored). */
export interface PtDayRow { id: `pt:day:${ISODate}`; date: ISODate; cardsDone: boolean; tickedByReader: boolean; updatedAt?: number }
export interface PtCardRow {
  id: `pt:card:${string}`;
  kind: PtCardKind;
  /** Entry key, grammar id, or phrase anchor text. */
  ref: string;
  chapter: number;
  para: number;
  quote?: string;
  savedAt: number;
  removed?: boolean;
  /** Opaque in phase 1. */
  srs?: unknown;
  updatedAt?: number;
}
export interface PtLinkRow { id: "pt:link"; habitId: string | null; suggested?: boolean; updatedAt?: number }
export interface PtFlagRow { id: `pt:flag:${string}`; ref: string; chapter: number; para: number; note: string; at: number; updatedAt?: number }
export type PtRow = PtProgressRow | PtDoneRow | PtDayRow | PtCardRow | PtLinkRow | PtFlagRow;

/** The sync server refuses row ids longer than this (sync/src/http.ts MAX_ID_LENGTH). */
const MAX_ROW_ID = 128;

/** A fixed-length fingerprint of a string (two 32-bit FNV-1a passes with different seeds, as hex). */
function fingerprint(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/**
 * Deterministic, so saving the same card twice is one row. A ref that would make the id longer than
 * the sync server allows (a long phrase) is named by its fingerprint instead; the row keeps the full ref.
 */
export const cardId = (kind: PtCardKind, ref: string): `pt:card:${string}` => {
  const plain = `${PT_PREFIX}card:${kind}:${ref}` as const;
  return plain.length <= MAX_ROW_ID ? plain : `${PT_PREFIX}card:${kind}:#${fingerprint(ref)}`;
};

export const isPtRowId = (id: unknown): boolean => typeof id === "string" && id.startsWith(PT_PREFIX);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nat = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const optStamp = (v: unknown) => v === undefined || nat(v);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const ref = (v: unknown): v is string => typeof v === "string" && v !== "" && v.length <= MAX_REF;

/** One `pt:` row is valid. */
export function validPtRow(r: unknown): r is PtRow {
  if (!isObj(r) || typeof r.id !== "string" || !optStamp(r.updatedAt)) return false;
  const id = r.id;
  if (id === "pt:progress") return nat(r.lastFinished);
  if (id === "pt:link") {
    return (r.habitId === null || (typeof r.habitId === "string" && r.habitId !== "" && r.habitId.length <= 128)) &&
      (r.suggested === undefined || typeof r.suggested === "boolean");
  }
  if (id.startsWith("pt:done:")) {
    return typeof r.n === "number" && Number.isInteger(r.n) && r.n >= 1 && r.n <= 148 && id === doneId(r.n) &&
      typeof r.date === "string" && isValidISODate(r.date) && (r.removed === undefined || typeof r.removed === "boolean");
  }
  if (id.startsWith("pt:day:")) {
    return typeof r.date === "string" && isValidISODate(r.date) && id === `pt:day:${r.date}` &&
      (r.finished === undefined || (Array.isArray(r.finished) && r.finished.length <= MAX_FINISHED && r.finished.every(nat))) &&
      typeof r.cardsDone === "boolean" && typeof r.tickedByReader === "boolean";
  }
  if (id.startsWith("pt:card:")) {
    return (PT_CARD_KINDS as readonly unknown[]).includes(r.kind) && ref(r.ref) && id === cardId(r.kind as PtCardKind, r.ref) &&
      nat(r.chapter) && nat(r.para) && nat(r.savedAt) &&
      (r.quote === undefined || str(r.quote, MAX_QUOTE)) &&
      (r.removed === undefined || typeof r.removed === "boolean");
  }
  if (id.startsWith("pt:flag:")) {
    return ref(r.ref) && nat(r.chapter) && nat(r.para) && str(r.note, MAX_NOTE) && nat(r.at);
  }
  return false;
}
