/** Pure daily rules for the Portuguese reader: next chapter, day-done, minutes left. */
import type { ISODate } from "../domain/types";
import type { Chapter } from "./content";
import type { PtDayRow, PtProgressRow } from "./rows";

const LAST_CHAPTER = 148;
const WORDS_PER_MINUTE = 120;

/** Only `lastFinished` is read, so callers and tests may pass a partial row. */
type ProgressLike = Pick<PtProgressRow, "lastFinished"> | undefined;
/** Only `finished` and `cardsDone` are read. */
type DayLike = Pick<PtDayRow, "finished" | "cardsDone"> | undefined;

/** The chapter she reads next: lastFinished + 1, within 1..148. */
export function nextChapter(progress: ProgressLike): number {
  return Math.min(LAST_CHAPTER, Math.max(1, (progress?.lastFinished ?? 0) + 1));
}

/** Any chapter up to the next one; reading ahead is finishing and moving on. */
export function canOpen(n: number, progress: ProgressLike): boolean {
  return n <= nextChapter(progress);
}

/** At least one chapter finished, and the day's due cards done (or none due). */
export function dayDone(day: DayLike, dueCount: number): boolean {
  return !!day && day.finished.length >= 1 && (day.cardsDone || dueCount === 0);
}

/**
 * Calendar days (by each row's own date) she finished a chapter and her cards.
 * A row carries no due count, so this is the reading half only (dayDone with none due); callers apply cards. A set, so many chapters in a day count once.
 */
export function readerDoneDays(days: PtDayRow[]): Set<ISODate> {
  const out = new Set<ISODate>();
  for (const d of days) if (dayDone(d, 0)) out.add(d.date);
  return out;
}

/** Reading minutes from paragraph `fromPara` to the end, at least 1. */
export function minutesLeft(chapter: Chapter, fromPara: number): number {
  const words = chapter.paragraphs.slice(fromPara).reduce((sum, p) => sum + p.words, 0);
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}
