// A card's shot list (Content > Make > Projects, 10 Dec 2026, from the claude.ai Reel Lab board's
// Projects): each episode (a card in a series) has its own list of shots she edits, reorders, ticks
// off as filmed and copies out. Saved on the card (content table, synced). The shot bank is her
// strategy/shotbank.json, carried in the Reel Lab import (`shotbank`), read here with care.

import { CONTENT_LIMITS, isReelCode, isShotId, type ContentCard, type Shot } from "./content";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | undefined => {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t ? t.slice(0, max) : undefined;
};

/** A new shot id: short, and not one the list already has. */
function freshId(taken: ReadonlySet<string>, make: () => string = () => Math.random().toString(36).slice(2, 10)): string {
  for (let i = 0; i < 20; i++) {
    const id = make();
    if (isShotId(id) && !taken.has(id)) return id;
  }
  // `make` keeps giving a taken id (a test's fixed maker): count up instead.
  let n = taken.size;
  while (taken.has(`s${n}`)) n++;
  return `s${n}`;
}

/** The words fields a shot has (each up to 600 characters; len up to 20). */
type ShotWords = Partial<Pick<Shot, "shot" | "framing" | "light" | "action" | "len">>;

/** One shot made valid: words cut to their limits, blank optional fields dropped. */
function tidyShot(id: string, x: Record<string, unknown>): Shot {
  const out: Shot = { id, shot: typeof x.shot === "string" ? x.shot.slice(0, CONTENT_LIMITS.shotText) : "" };
  for (const k of ["framing", "light", "action"] as const) {
    const v = str(x[k], CONTENT_LIMITS.shotText);
    if (v) out[k] = v;
  }
  const len = str(x.len, CONTENT_LIMITS.shotLen);
  if (len) out.len = len;
  if (isReelCode(x.ref)) out.ref = x.ref;
  if (x.done === true) out.done = true;
  return out;
}

/** Any list made into a valid shot list: shots it can't read dropped, ids made unique, 60 at most. */
export function tidyShots(v: unknown): Shot[] {
  if (!Array.isArray(v)) return [];
  const taken = new Set<string>();
  const out: Shot[] = [];
  for (const x of v) {
    if (out.length >= CONTENT_LIMITS.shots) break;
    if (!isObj(x) || typeof x.shot !== "string" || (x.id !== undefined && typeof x.id !== "string")) continue;
    const id = isShotId(x.id) && !taken.has(x.id) ? x.id : freshId(taken);
    taken.add(id);
    out.push(tidyShot(id, x));
  }
  return out;
}

/** A blank shot added at the end (never past 60: the same list back). */
export function addShot(list: Shot[], make?: () => string): Shot[] {
  if (list.length >= CONTENT_LIMITS.shots) return list;
  return [...list, { id: freshId(new Set(list.map((s) => s.id)), make), shot: "" }];
}

/** A shot from the bank added at the end (never past 60). */
export function addBankShot(list: Shot[], shot: BankShot, make?: () => string): Shot[] {
  if (list.length >= CONTENT_LIMITS.shots) return list;
  return [...list, bankShotToShot(shot, freshId(new Set(list.map((s) => s.id)), make))];
}

/** One shot one place up (-1) or down (+1); at an end, or not there, the list is unchanged. */
export function moveShot(list: Shot[], id: string, by: -1 | 1): Shot[] {
  const i = list.findIndex((s) => s.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export const removeShot = (list: Shot[], id: string): Shot[] => list.filter((s) => s.id !== id);

/** One shot's words (and tick) changed; the rest as they were. */
export function updateShot(list: Shot[], id: string, patch: ShotWords & { done?: boolean }): Shot[] {
  return list.map((s) => {
    if (s.id !== id) return s;
    const merged: Record<string, unknown> = { ...s, ...patch };
    if (patch.done === false) delete merged.done;
    return tidyShot(id, merged);
  });
}

/** Filmed shots of all. */
export function shotProgress(list: readonly Shot[] | undefined): { done: number; all: number } {
  const all = list ?? [];
  return { done: all.filter((s) => s.done).length, all: all.length };
}

/** "Copy shot list": the title, its hook, then one line per shot ("[x] 1. …"). */
export function shotListText(card: ContentCard): string {
  const lines = [card.title];
  if (card.hook) lines.push(`Hook: ${card.hook}`);
  (card.shots ?? []).forEach((s, i) => {
    const bits = [s.shot, s.framing, s.light && `light: ${s.light}`, s.action].filter(Boolean).join(" — ");
    lines.push(`${s.done ? "[x]" : "[ ]"} ${i + 1}. ${bits}${s.len ? ` (${s.len} s)` : ""}`);
  });
  return lines.join("\n");
}

// ---- The shot bank ----

export interface BankRef {
  code: string;
  account?: string;
  /** Where in the reel (e.g. "0:02"). */
  t?: string;
}

export interface BankShot {
  name: string;
  how?: string;
  light?: string;
  why?: string;
  length?: string;
  refs: BankRef[];
}

export interface BankStage {
  id: string;
  name: string;
  shots: BankShot[];
}

export interface ShotBank {
  lead?: string;
  stages: BankStage[];
}

const TEXT = 2000;

/** The import's shot bank, read with care: stages need an id and a name, shots a name. */
export function readShotBank(raw: unknown): ShotBank {
  if (!isObj(raw) || !Array.isArray(raw.stages)) return { stages: [] };
  const stages: BankStage[] = [];
  for (const st of raw.stages) {
    if (!isObj(st)) continue;
    const id = str(st.id, 64);
    const name = str(st.name, 120);
    if (!id || !name) continue;
    const shots: BankShot[] = [];
    for (const sh of Array.isArray(st.shots) ? st.shots : []) {
      if (!isObj(sh)) continue;
      const shotName = str(sh.name, CONTENT_LIMITS.shotText);
      if (!shotName) continue;
      const refs: BankRef[] = [];
      for (const r of Array.isArray(sh.refs) ? sh.refs : []) {
        if (!isObj(r) || !isReelCode(r.code)) continue;
        const ref: BankRef = { code: r.code };
        const account = str(r.account, 80);
        if (account) ref.account = account;
        const t = str(r.t, 20);
        if (t) ref.t = t;
        refs.push(ref);
      }
      const shot: BankShot = { name: shotName, refs };
      for (const k of ["how", "light", "why", "length"] as const) {
        const v = str(sh[k], TEXT);
        if (v) shot[k] = v;
      }
      shots.push(shot);
    }
    stages.push({ id, name, shots });
  }
  const lead = str(raw.lead, TEXT);
  return lead ? { lead, stages } : { stages };
}

/** A bank shot as one of an episode's shots: its name, how as framing, light, length, first reel. */
export function bankShotToShot(b: BankShot, id: string): Shot {
  return tidyShot(id, { shot: b.name, framing: b.how, light: b.light, len: b.length, ref: b.refs[0]?.code });
}
