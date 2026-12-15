// Creator advice: the playbook (strategy/playbook.json, plus the exporter's "Every tip from your
// Guidance saves" section), as the synced Reel Lab row carries it. Its shape is the exporter's, so
// it is read with care here: anything this version can't read is left out, never thrown.

export interface PlaybookSection {
  id: string;
  title: string;
  lead?: string;
  rules: { kind?: string; rule: string; why?: string; src?: string; srcUrl?: string; ref?: string }[];
  week: { day: string; type: string; what: string }[];
  cards: { name: string; text: string; example?: string; ref?: string }[];
  table?: { head: string[]; rows: string[][] };
}

export interface Playbook {
  updated?: string;
  basis?: string;
  north?: { title: string; text: string };
  sections: PlaybookSection[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);
const each = <T,>(v: unknown, read: (x: Record<string, unknown>) => T | undefined): T[] =>
  Array.isArray(v) ? v.filter(isObj).map(read).filter((x): x is T => x !== undefined) : [];
const https = (v: unknown): string | undefined => (typeof v === "string" && /^https:\/\/\S+$/.test(v) ? v : undefined);
const code = (v: unknown): string | undefined => (typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : undefined);
const cells = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.map((c) => (typeof c === "string" || typeof c === "number" ? String(c) : "")) : undefined);

/** The playbook, or null when there is none (or nothing in it can be read). */
export function readPlaybook(raw: unknown): Playbook | null {
  if (!isObj(raw)) return null;
  const sections = each(raw.sections, (s, ) => {
    const title = str(s.title);
    if (!title) return undefined;
    const t = isObj(s.table) ? s.table : undefined;
    const head = t && cells(t.head);
    const rows = t && Array.isArray(t.rows) ? t.rows.map(cells).filter((r): r is string[] => r !== undefined) : undefined;
    const section: PlaybookSection = {
      id: str(s.id) ?? title,
      title,
      lead: str(s.lead),
      rules: each(s.rules, (r) =>
        str(r.rule) ? { kind: str(r.kind), rule: r.rule as string, why: str(r.why), src: str(r.src), srcUrl: https(r.src_url), ref: code(r.ref) } : undefined,
      ),
      week: each(s.week, (w) => (str(w.day) ? { day: w.day as string, type: str(w.type) ?? "", what: str(w.what) ?? "" } : undefined)),
      cards: each(s.cards, (c) =>
        str(c.name) || str(c.text) ? { name: str(c.name) ?? "", text: str(c.text) ?? "", example: str(c.example), ref: code(c.ref) } : undefined,
      ),
      table: head && rows ? { head, rows } : undefined,
    };
    return section;
  });
  const north = isObj(raw.north) && str(raw.north.title) ? { title: raw.north.title as string, text: str(raw.north.text) ?? "" } : undefined;
  if (!sections.length && !north) return null;
  return { updated: str(raw.updated), basis: str(raw.basis), north, sections };
}
