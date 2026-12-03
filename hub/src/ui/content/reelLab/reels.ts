// The Reel library's reels (Reel Lab folded into the Content area, 3 Dec 2026; taken by hand from
// reel-lab-spec). Two sources, one shape (ShownReel):
// - on the Mac: reels.json, which the exporter (video-library/tools/export_reel_lab.py) writes into
//   her Documents and the Mac app serves as /reel-lab-files/reels.json, with the pictures. It is
//   about 1 MB: never synced, never saved to IndexedDB, kept in memory for the session;
// - anywhere else: the library's text in the synced Reel Lab row (domain/content.ts LibraryReel).
// Checked before use: a file this version can't read is refused, never thrown; a reel it can't
// read is dropped.

import { isReelCode, reelUrl, type LibraryReel, type ReelLabPick } from "../../../domain/content";

export const IMAGE_NAMES = ["hook", "f1", "f2", "f3", "strip", "sheet"] as const;
export type ImageName = (typeof IMAGE_NAMES)[number];

export interface DeepDive {
  description?: string;
  why_it_works?: unknown[];
  script?: unknown[];
  shotlist?: unknown[];
  audio?: unknown;
  edit_notes?: unknown[];
  adaptations?: unknown[];
}

export interface ReelAdvice {
  topic?: string;
  summary?: string;
  tips?: string[];
  quote?: string;
}

/** One reel as the Library shows it. */
export interface ShownReel extends LibraryReel {
  url: string;
  likes?: number;
  hookType?: string;
  caption?: string;
  transcript?: string;
  t2?: DeepDive;
  advice?: ReelAdvice;
  /** The pictures the Mac has for it (none off the Mac). */
  images: ImageName[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const strs = (v: unknown): string[] | undefined => {
  const out = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
  return out.length ? out : undefined;
};
const https = (v: unknown): string | undefined => (typeof v === "string" && /^https:\/\/\S+$/.test(v) ? v : undefined);

/** Drops the keys whose value is undefined. */
function tidy<T extends object>(row: T): T {
  return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as T;
}

/** One reel of reels.json, its category id turned into its name. Null when it can't be read. */
function readMacReel(v: unknown, categories: Record<string, string>): ShownReel | null {
  if (!isObj(v) || !isReelCode(v.code)) return null;
  const cat = str(v.category);
  const fit = num(v.fit);
  const saved = num(v.saved);
  return tidy({
    code: v.code,
    url: https(v.url) ?? reelUrl(v.code),
    // "@handle", as the synced library and the picks write it.
    account: str(v.account) ? `@${(v.account as string).replace(/^@/, "")}` : undefined,
    date: typeof v.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? v.date : undefined,
    likes: num(v.likes),
    saved: saved !== undefined && saved >= 0 ? saved : undefined,
    collection: v.collection === "guidance" ? ("guidance" as const) : ("making" as const),
    premise: str(v.premise),
    category: cat ? categories[cat] ?? cat : undefined,
    formats: strs(v.formats),
    hookType: str(v.hookType),
    hook: str(v.hookLine),
    take: str(v.take),
    fit: fit !== undefined && Number.isInteger(fit) && fit >= 0 && fit <= 5 ? fit : undefined,
    caption: str(v.caption),
    transcript: str(v.transcript),
    t2: isObj(v.t2) ? (v.t2 as DeepDive) : undefined,
    advice: isObj(v.advice)
      ? tidy({ topic: str(v.advice.topic), summary: str(v.advice.summary), tips: strs(v.advice.tips), quote: str(v.advice.quote) })
      : undefined,
    images: (strs(v.images) ?? []).filter((n): n is ImageName => (IMAGE_NAMES as readonly string[]).includes(n)),
  });
}

export interface MacReels {
  exportedAt: string;
  reels: ShownReel[];
}

export type ParsedReels = { ok: true; file: MacReels } | { ok: false; reason: string };

/** Reads reels.json's text (version 1). Never throws. */
export function parseReelsFile(text: string): ParsedReels {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: "not JSON" };
  }
  if (!isObj(raw)) return { ok: false, reason: "not an object" };
  if (raw.version !== 1) return { ok: false, reason: "another version" };
  if (!Array.isArray(raw.reels)) return { ok: false, reason: "no reels" };
  const categories = isObj(raw.categories)
    ? Object.fromEntries(Object.entries(raw.categories).filter((e): e is [string, string] => typeof e[1] === "string"))
    : {};
  const seen = new Set<string>();
  const reels: ShownReel[] = [];
  for (const v of raw.reels) {
    const r = readMacReel(v, categories);
    if (r && !seen.has(r.code)) {
      seen.add(r.code);
      reels.push(r);
    }
  }
  return { ok: true, file: { exportedAt: str(raw.exportedAt) ?? "", reels } };
}

/** The synced library's reels (text only). */
export const fromSynced = (list: readonly LibraryReel[]): ShownReel[] =>
  list.map((r) => ({ ...r, url: r.url ?? reelUrl(r.code), images: [] }));

/** An older import with no library: its starred reels ("picks") stand in. */
export const fromPicks = (list: readonly ReelLabPick[]): ShownReel[] =>
  list.map((p) =>
    tidy({
      code: p.code, url: p.url ?? reelUrl(p.code), account: p.account, premise: p.premise, category: p.category, fit: p.fit,
      take: p.take, hook: p.hook, images: [] as ImageName[],
    }),
  );

// ---- search, filters, sort ----

/** Lowercase and accent-free, so "café" finds "Cafe". */
export function normalise(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export interface IndexedReel {
  reel: ShownReel;
  text: string;
}

/** One search string per reel, built once per list. */
export function buildIndex(reels: readonly ShownReel[]): IndexedReel[] {
  return reels.map((reel) => ({
    reel,
    text: normalise(
      [reel.code, reel.premise, reel.caption, reel.account, reel.hook, reel.take, reel.category, ...(reel.formats ?? []), reel.transcript, reel.advice?.summary]
        .filter(Boolean)
        .join("\n"),
    ),
  }));
}

export interface ReelFilters {
  query?: string;
  category?: string;
  format?: string;
  collection?: "making" | "guidance";
  starred?: boolean;
}

export function filterReels(index: readonly IndexedReel[], f: ReelFilters, stars: ReadonlySet<string>): ShownReel[] {
  const q = normalise(f.query?.trim() ?? "");
  const out: ShownReel[] = [];
  for (const { reel, text } of index) {
    if (q && !text.includes(q)) continue;
    if (f.category && reel.category !== f.category) continue;
    if (f.format && !(reel.formats ?? []).includes(f.format)) continue;
    if (f.collection && (reel.collection ?? "making") !== f.collection) continue;
    if (f.starred && !stars.has(reel.code)) continue;
    out.push(reel);
  }
  return out;
}

export type ReelSort = "saved" | "date" | "likes";

export function sortReels(reels: readonly ShownReel[], by: ReelSort): ShownReel[] {
  const list = [...reels];
  if (by === "saved") return list.sort((a, b) => (a.saved ?? 1e9) - (b.saved ?? 1e9));
  if (by === "date") return list.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  return list.sort((a, b) => (b.likes ?? -1) - (a.likes ?? -1));
}

/** Where a reel's picture is served (the Mac app, ReelLabFiles). */
export const imageUrl = (code: string, name: ImageName) => `/reel-lab-files/reels/${code}/${name}.jpg`;
/** The card's one picture: hook.jpg, else f1.jpg, else none (a text-only card). */
export const cardImage = (r: ShownReel): ImageName | null => (r.images.includes("hook") ? "hook" : r.images.includes("f1") ? "f1" : null);

/** A reel's name on its card and panel: its premise, else the start of its caption, else its account or code. */
export const reelTitle = (r: ShownReel) => r.premise || r.caption?.slice(0, 80) || r.account || r.code;
