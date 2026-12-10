// Creators (Content > Study > Creators, 10 Dec 2026, from the claude.ai Reel Lab board): the full reel
// catalogues of the creators she studies, with their cover sprites. Mac only, never synced: the
// exporter (video-library/tools/export_reel_lab.py) copies creators/catalogues.json and the sprite
// sheets <handle>-<n>.jpg into esmeworld/creators/, and the Mac app serves them as
// /reel-lab-files/creators/catalogues.json and /reel-lab-files/creators/<file> (mac/Esmeworld/main.swift,
// ReelLabFiles). Kept in memory for the session. Read with care: what it can't read is left out.

import { isReelCode } from "../../../domain/content";
import { median } from "../../../domain/contentResults";
import { validInspoFile } from "../style/inspo";

export const CATALOGUES_URL = "/reel-lab-files/creators/catalogues.json";
export const spriteUrl = (file: string) => `/reel-lab-files/creators/${file}`;

/** A reel's breakdown (analysed ones): the exporter's shape, read with care. */
export interface CatBreakdown {
  description?: string;
  whyItWorks: string[];
  shotlist: { t?: string; shot?: string; framing?: string; action?: string }[];
  script: { t?: string; beat?: string; said?: string; onScreen?: string }[];
  audio?: string;
  editNotes: string[];
}

export interface CatReel {
  code: string;
  /** YYYY-MM-DD. */
  date: string;
  views?: number;
  likes?: number;
  comments?: number;
  caption: string;
  /** [sheet, tile] in the creator's sprite sheets. */
  sprite?: [number, number];
  t2?: CatBreakdown;
}

export interface Creator {
  handle: string;
  reels: CatReel[];
}

export interface Catalogues {
  /** Tile width, height, columns and rows of a sprite sheet. */
  tile: [number, number, number, number];
  creators: Creator[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 4000): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => str(x)).filter((x): x is string => !!x).slice(0, 40) : []);
const HANDLE = /^[A-Za-z0-9_.-]{1,40}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A text field of a breakdown row (a number becomes text). */
const cell = (v: unknown) => (typeof v === "number" ? String(v) : str(v, 1000));

function readBreakdown(v: unknown): CatBreakdown | undefined {
  if (!isObj(v)) return undefined;
  const rows = <T,>(x: unknown, f: (r: Record<string, unknown>) => T) => (Array.isArray(x) ? x.filter(isObj).slice(0, 80).map(f) : []);
  return {
    description: str(v.description),
    whyItWorks: strs(v.why_it_works),
    shotlist: rows(v.shotlist, (r) => ({ t: cell(r.t), shot: cell(r.shot), framing: cell(r.framing), action: cell(r.action) })),
    script: rows(v.script, (r) => ({ t: cell(r.t), beat: cell(r.beat), said: cell(r.said), onScreen: cell(r.on_screen) })),
    audio: str(v.audio),
    editNotes: strs(v.edit_notes),
  };
}

export type ParsedCatalogues = { ok: true; file: Catalogues } | { ok: false; reason: string };

/** Reads catalogues.json's text. Never throws. */
export function parseCatalogues(text: string): ParsedCatalogues {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: "not JSON" };
  }
  if (!isObj(raw) || !isObj(raw.creators)) return { ok: false, reason: "no creators" };
  const t = Array.isArray(raw.tile) ? raw.tile : [];
  const tile: Catalogues["tile"] =
    t.length === 4 && t.every((x) => Number.isInteger(x) && (x as number) > 0) ? (t as Catalogues["tile"]) : [96, 170, 10, 10];
  const creators: Creator[] = [];
  for (const [handle, c] of Object.entries(raw.creators)) {
    if (!HANDLE.test(handle) || !isObj(c) || !Array.isArray(c.reels)) continue;
    const reels: CatReel[] = [];
    const seen = new Set<string>();
    for (const r of c.reels) {
      if (!isObj(r) || !isReelCode(r.code) || seen.has(r.code) || typeof r.date !== "string" || !DATE.test(r.date)) continue;
      seen.add(r.code);
      const reel: CatReel = { code: r.code, date: r.date, caption: str(r.caption, 2000) ?? "" };
      const views = num(r.views);
      if (views !== undefined) reel.views = views;
      const likes = num(r.likes);
      if (likes !== undefined) reel.likes = likes;
      const comments = num(r.comments);
      if (comments !== undefined) reel.comments = comments;
      const sp = r.sprite;
      if (Array.isArray(sp) && sp.length === 2 && sp.every((x) => Number.isInteger(x) && (x as number) >= 0)) reel.sprite = sp as [number, number];
      if (r.analysed === true) {
        const t2 = readBreakdown(r.t2);
        if (t2) reel.t2 = t2;
      }
      reels.push(reel);
    }
    creators.push({ handle, reels });
  }
  return { ok: true, file: { tile, creators } };
}

/** The sprite sheet's file for a reel ("<handle>-<sheet>.jpg"), when it is a name the Mac serves. */
export function spriteFile(handle: string, reel: CatReel): string | undefined {
  if (!reel.sprite) return undefined;
  const name = `${handle}-${reel.sprite[0]}.jpg`;
  return validInspoFile(name) ? name : undefined;
}

/** The CSS that shows a reel's cover from its sprite sheet (as the board does). */
export function spriteStyle(handle: string, reel: CatReel, tile: Catalogues["tile"]): Record<string, string> | undefined {
  const file = spriteFile(handle, reel);
  if (!file || !reel.sprite) return undefined;
  const [, , cols, rows] = tile;
  const i = reel.sprite[1];
  const x = cols > 1 ? ((i % cols) / (cols - 1)) * 100 : 0;
  const y = rows > 1 ? (Math.floor(i / cols) / (rows - 1)) * 100 : 0;
  return {
    backgroundImage: `url("${spriteUrl(file)}")`,
    backgroundSize: `${cols * 100}% ${rows * 100}%`,
    backgroundPosition: `${x}% ${y}%`,
  };
}

export type CreatorSort = "views" | "date" | "likes" | "old";

/** A creator's reels: in a year (or all), whose caption has the words, sorted. */
export function creatorReels(reels: readonly CatReel[], o: { year?: string; query?: string; sort: CreatorSort }): CatReel[] {
  const q = o.query?.trim().toLowerCase();
  const out = reels.filter((r) => (!o.year || r.date.startsWith(o.year)) && (!q || r.caption.toLowerCase().includes(q)));
  const key: Record<CreatorSort, (r: CatReel) => number> = {
    views: (r) => -(r.views ?? 0),
    likes: (r) => -(r.likes ?? 0),
    date: (r) => -Date.parse(r.date),
    old: (r) => Date.parse(r.date),
  };
  return out.sort((a, b) => key[o.sort](a) - key[o.sort](b) || a.code.localeCompare(b.code));
}

export const yearsOf = (reels: readonly CatReel[]) => [...new Set(reels.map((r) => r.date.slice(0, 4)))].sort().reverse();

export interface CreatorStats {
  reels: number;
  medianViews?: number;
  /** Reels a week, from the first to the last. */
  perWeek: number;
  /** Reels a week over the 26 weeks before `now`. */
  perWeekRecent: number;
  analysed: number;
}

/** The board's numbers for one creator. */
export function creatorStats(reels: readonly CatReel[], now: number): CreatorStats {
  const times = reels.map((r) => Date.parse(r.date)).filter(Number.isFinite);
  const weeks = times.length ? Math.max(1, (Math.max(...times) - Math.min(...times)) / 6048e5) : 1;
  const recent = times.filter((t) => t > now - 182 * 864e5).length;
  return {
    reels: reels.length,
    medianViews: median(reels.map((r) => r.views).filter((v): v is number => v !== undefined)),
    perWeek: reels.length / weeks,
    perWeekRecent: recent / 26,
    analysed: reels.filter((r) => r.t2).length,
  };
}

/** Reads catalogues.json from the Mac app. Never throws. */
export async function fetchCatalogues(fetcher: typeof fetch = fetch): Promise<ParsedCatalogues> {
  try {
    const res = await fetcher(CATALOGUES_URL, { cache: "no-store" });
    if (!res.ok) return { ok: false, reason: `status ${res.status}` };
    return parseCatalogues(await res.text());
  } catch {
    return { ok: false, reason: "could not read" };
  }
}
