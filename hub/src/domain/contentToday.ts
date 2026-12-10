// Content > Today (10 Dec 2026, from the claude.ai Reel Lab board's Today): what to film next, this
// week's posting days, and one tip from her playbook a day.

import { addDays, mondayOf, weekdayOf } from "./dates";
import { POST_DAYS, postedDay, sortCards, type ContentCard } from "./content";
import type { ISODate } from "./types";

/**
 * Next to film: the soonest planned card not posted yet (from today on); else the first card with a
 * shot list that isn't edited yet; else none.
 */
export function nextToFilm(cards: readonly ContentCard[], today: ISODate): ContentCard | undefined {
  const open = sortCards(cards.filter((c) => c.status === "on" && c.stage !== "posted"));
  return (
    open.find((c) => c.postDate !== undefined && c.postDate >= today) ??
    open.find((c) => (c.shots?.length ?? 0) > 0 && c.stage !== "edited" && c.stage !== "scheduled")
  );
}

export interface WeekSlot {
  date: ISODate;
  cards: ContentCard[];
}

/** This week's posting days (Tue and Thu), each with the cards going (or gone) out that day. */
export function weekSlots(cards: readonly ContentCard[], today: ISODate): WeekSlot[] {
  const monday = mondayOf(today);
  const live = sortCards(cards.filter((c) => c.status === "on"));
  const dayOf = (c: ContentCard) => (c.stage === "posted" ? postedDay(c) : c.postDate);
  const out: WeekSlot[] = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(monday, i);
    if (POST_DAYS.includes(weekdayOf(date))) out.push({ date, cards: live.filter((c) => dayOf(c) === date) });
  }
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every rule in her playbook (read with care: the exporter's shape). */
export function playbookRules(playbook: unknown): string[] {
  if (!isObj(playbook) || !Array.isArray(playbook.sections)) return [];
  const out: string[] = [];
  for (const s of playbook.sections) {
    if (!isObj(s) || !Array.isArray(s.rules)) continue;
    for (const r of s.rules) if (isObj(r) && typeof r.rule === "string" && r.rule.trim()) out.push(r.rule.trim());
  }
  return out;
}

/** Today's tip: one of her playbook's rules, the same all day, a different one tomorrow. */
export function dailyTip(playbook: unknown, today: ISODate): string | undefined {
  const rules = playbookRules(playbook);
  if (!rules.length) return undefined;
  const days = Math.floor(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10)) / 864e5);
  return rules[days % rules.length];
}
