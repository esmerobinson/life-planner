// Her style board (Content > Style, 10 Dec 2026): strategy/style.json as the Reel Lab import
// carries it (the exporter leaves out evidence_pins). Its shape is the exporter's, so it is read
// with care: anything this version can't read is left out, never thrown. A swatch's colour is used
// only when it is a real #rgb / #rrggbb hex.

export interface Swatch {
  name: string;
  /** #rrggbb, lower case; absent when the file's value isn't a hex colour. */
  hex?: string;
  role?: string;
}

export interface TypeUse {
  font: string;
  use?: string;
  why?: string;
}

export interface StyleBoard {
  name?: string;
  line?: string;
  why?: string;
  updated?: string;
  palette: Swatch[];
  type: TypeUse[];
  motifs: string[];
  materials: string[];
  light: string[];
  apply: { where: string; how: string }[];
  creators: { handle: string; take?: string; leave?: string }[];
  dont: string[];
  next: string[];
}

/** The most entries one list shows. */
const MAX_LIST = 60;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(str).filter((x): x is string => x !== undefined).slice(0, MAX_LIST) : [];
const each = <T,>(v: unknown, read: (x: Record<string, unknown>) => T | undefined): T[] =>
  Array.isArray(v) ? v.filter(isObj).map(read).filter((x): x is T => x !== undefined).slice(0, MAX_LIST) : [];
/** Drops the keys whose value is undefined. */
const tidy = <T extends object>(row: T): T => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as T;

/** A #rgb or #rrggbb colour as #rrggbb (lower case), or undefined for anything else. */
export function validHex(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(t)) return t;
  if (/^#[0-9a-f]{3}$/.test(t)) return `#${[...t.slice(1)].map((c) => c + c).join("")}`;
  return undefined;
}

/** The style board, or null when there is none (or nothing in it can be read). */
export function readStyle(raw: unknown): StyleBoard | null {
  if (!isObj(raw)) return null;
  const board: StyleBoard = {
    name: str(raw.name),
    line: str(raw.line),
    why: str(raw.why),
    updated: str(raw.updated),
    palette: each(raw.palette, (p) => {
      const hex = validHex(p.hex);
      const name = str(p.name) ?? hex;
      return name ? tidy({ name, hex, role: str(p.role) }) : undefined;
    }),
    type: each(raw.type, (t) => (str(t.font) ? tidy({ font: str(t.font)!, use: str(t.use), why: str(t.why) }) : undefined)),
    motifs: strs(raw.motifs),
    materials: strs(raw.materials),
    light: strs(raw.light),
    apply: each(raw.apply, (a) => (str(a.where) || str(a.how) ? { where: str(a.where) ?? "", how: str(a.how) ?? "" } : undefined)),
    creators: each(raw.creators, (c) => (str(c.handle) ? tidy({ handle: str(c.handle)!, take: str(c.take), leave: str(c.leave) }) : undefined)),
    dont: strs(raw.dont),
    next: strs(raw.next),
  };
  const lists = [board.palette, board.type, board.motifs, board.materials, board.light, board.apply, board.creators, board.dont, board.next];
  if (!board.name && !board.line && !board.why && lists.every((l) => l.length === 0)) return null;
  return tidy(board);
}
