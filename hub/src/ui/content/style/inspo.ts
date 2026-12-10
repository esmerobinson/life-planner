// The moodboard's pins on the Mac (Content > Style, 10 Dec 2026): esmeworld/inspo.json, which the
// exporter (video-library/tools/export_reel_lab.py) writes next to reels.json, and the pictures it
// copies into esmeworld/inspo/. The Mac app serves both as /reel-lab-files/inspo.json and
// /reel-lab-files/inspo/<file> (mac/Esmeworld/main.swift, ReelLabFiles). Never synced, never saved
// to IndexedDB: kept in memory for the session. Read with care: a pin it can't read is dropped.

export const INSPO_URL = "/reel-lab-files/inspo.json";

export interface InspoPin {
  id: string;
  file: string;
  board?: string;
  /** Its Pinterest page: https only. */
  link?: string;
  /** One of the pins her style was read from (the collage at the top). */
  mood: boolean;
}

export interface MacInspo {
  exportedAt: string;
  pins: InspoPin[];
}

export type ParsedInspo = { ok: true; file: MacInspo } | { ok: false; reason: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A plain picture name, exactly as the Mac app serves one (ReelLabFiles.validInspoFile). */
export function validInspoFile(name: string): boolean {
  return name.length >= 1 && name.length <= 100 && /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(jpe?g|png|webp)$/i.test(name);
}

const https = (v: unknown): string | undefined => (typeof v === "string" && /^https:\/\/\S+$/.test(v) && v.length <= 2000 ? v : undefined);

/** Reads inspo.json's text (version 1). Never throws. */
export function parseInspoFile(text: string): ParsedInspo {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: "not JSON" };
  }
  if (!isObj(raw)) return { ok: false, reason: "not an object" };
  if (raw.version !== 1) return { ok: false, reason: "another version" };
  if (!Array.isArray(raw.pins)) return { ok: false, reason: "no pins" };
  const seen = new Set<string>();
  const pins: InspoPin[] = [];
  for (const p of raw.pins) {
    if (!isObj(p) || typeof p.id !== "string" || !ID.test(p.id) || seen.has(p.id)) continue;
    if (typeof p.file !== "string" || !validInspoFile(p.file)) continue;
    seen.add(p.id);
    const pin: InspoPin = { id: p.id, file: p.file, mood: p.mood === true };
    const board = str(p.board);
    if (board) pin.board = board;
    const link = https(p.link);
    if (link) pin.link = link;
    pins.push(pin);
  }
  return { ok: true, file: { exportedAt: str(raw.exportedAt) ?? "", pins } };
}

/** Where a pin's picture is served (the Mac app). The name is checked, so it needs no escaping. */
export const inspoImageUrl = (file: string) => `/reel-lab-files/inspo/${file}`;

/** Reads inspo.json from the Mac app. Never throws. */
export async function fetchInspo(fetcher: typeof fetch = fetch): Promise<ParsedInspo> {
  try {
    const res = await fetcher(INSPO_URL, { cache: "no-store" });
    if (!res.ok) return { ok: false, reason: `status ${res.status}` };
    return parseInspoFile(await res.text());
  } catch {
    return { ok: false, reason: "could not read" };
  }
}
