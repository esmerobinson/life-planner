// A post's results (Content > Make > Planner > Results, 10 Dec 2026, from the claude.ai Reel Lab
// board's Planner Results): she logs views, likes, sends, saves, skip rate and follows on the card
// 2–3 days after it goes out; this works out sends per 1K views and the medians by format, series and
// sound. Same sums as the board (lower median).

import { postedDay, type ContentCard } from "./content";

/** A count as Insights shows it ("1.2K", "12,400", "3M"): the number; blank: undefined; not one: null. */
export function parseCount(text: string): number | undefined | null {
  const t = text.trim().replace(/[,\s]/g, "");
  if (!t) return undefined;
  const m = /^(\d+(?:\.\d+)?)([kKmM]?)$/.exec(t);
  if (!m) return null;
  const n = Math.round(parseFloat(m[1]) * ({ k: 1e3, m: 1e6 }[m[2].toLowerCase()] ?? 1));
  return Number.isSafeInteger(n) ? n : null;
}

/** A skip rate ("38.5", "40%"), 0–100: the number; blank: undefined; not one: null. */
export function parsePercent(text: string): number | undefined | null {
  const t = text.trim().replace(/%$/, "").trim();
  if (!t) return undefined;
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = parseFloat(t);
  return n >= 0 && n <= 100 ? n : null;
}

/** 950, 1.3K, 12K, 2.5M; none: "—". */
export function formatK(n: number | undefined): string {
  if (n === undefined) return "—";
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K`;
  return String(n);
}

/** The lower middle value (the board's median); none for an empty list. */
export function median(values: readonly number[]): number | undefined {
  const a = [...values].sort((x, y) => x - y);
  return a.length ? a[Math.floor((a.length - 1) / 2)] : undefined;
}

export interface ResultRow {
  card: ContentCard;
  views: number;
  /** Sends for every 1,000 views (none without sends). */
  sendsPer1K?: number;
}

/** Every live card with views logged. */
export function resultRows(cards: readonly ContentCard[]): ResultRow[] {
  return cards
    .filter((c) => c.status === "on" && c.views !== undefined)
    .map((c) => ({ card: c, views: c.views!, sendsPer1K: c.sends !== undefined && c.views! > 0 ? (1000 * c.sends) / c.views! : undefined }));
}

export interface ResultGroup {
  /** The format, series or sound ("—": none). */
  name: string;
  posts: number;
  views?: number;
  sendsPer1K?: number;
  skip?: number;
}

const has = (v: number | undefined): v is number => v !== undefined;

/** Medians by format, series or sound, the most viewed first. */
export function groupResults(rows: readonly ResultRow[], by: "format" | "series" | "sound"): ResultGroup[] {
  const groups = new Map<string, ResultRow[]>();
  for (const r of rows) {
    const k = r.card[by]?.trim() || "—";
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.entries()]
    .map(([name, rs]) => ({
      name,
      posts: rs.length,
      views: median(rs.map((r) => r.views)),
      sendsPer1K: median(rs.map((r) => r.sendsPer1K).filter(has)),
      skip: median(rs.map((r) => r.card.skip).filter(has)),
    }))
    .sort((a, b) => (b.views ?? 0) - (a.views ?? 0) || a.name.localeCompare(b.name));
}

/** The day a result belongs to: the day it went out (or was planned). */
export const resultDay = (c: ContentCard) => postedDay(c) ?? c.postDate ?? c.createdAt;

/** The latest posts with results, newest first. */
export function latestResults(cards: readonly ContentCard[], n = 3): ResultRow[] {
  return resultRows(cards)
    .sort((a, b) => resultDay(b.card).localeCompare(resultDay(a.card)))
    .slice(0, n);
}
