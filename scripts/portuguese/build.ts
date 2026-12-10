// Builds the Portuguese reader's content (hub/src/portuguese/content/) from the annotation sources.
//
//   cd hub && npm run pt:build
//
// Inputs (scripts/portuguese/):
//   book.txt            corrected text, H| heading / P| paragraph lines (a stray P| line before the first heading is skipped)
//   page_map.json       per chapter: [heading page, page of paragraph 1, page of paragraph 2, ...]
//   src/chapters/NNN.md one annotated chapter (format: ANNOTATION-GUIDE.md, "Chapter source")
//   src/dictionary.json every entry, keyed lemma#sense (the "key" field is added by the build)
//   src/grammar.json    every grammar card
//   src/aliases.json    old key -> new key, so cards saved under an old key still open
//   src/splits.json     lemmas confirmed to have more than one sense (checked by the validator)
//
// Outputs: chapters/NNN.json, dictionary/<chunk>.json, grammar.json, occurrences.json, aliases.json, book.json,
// in exactly the shapes of hub/src/portuguese/content.ts. Nothing is written if anything is wrong.
// The validator is hub/src/portuguese/content.validate.test.ts.
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Book, Chapter, Entry, GrammarPoint, Paragraph, Token } from "../../hub/src/portuguese/content";

export type SourceEntry = Omit<Entry, "key">;

export interface Inputs {
  book: string;
  pageMap: number[][];
  /** chapter number -> source text */
  chapters: Record<number, string>;
  dictionary: Record<string, SourceEntry>;
  grammar: Record<string, GrammarPoint>;
  aliases: Record<string, string>;
  splits: Record<string, string[]>;
  /** The raw text of the JSON sources, so repeated keys (which JSON.parse silently drops) can be caught. */
  raw?: Partial<Record<"dictionary" | "grammar" | "aliases" | "splits", string>>;
}

export interface Outputs {
  chapters: Record<number, Chapter>;
  /** chunk name -> entries */
  dictionary: Record<string, Record<string, Entry>>;
  grammar: Record<string, GrammarPoint>;
  occurrences: Record<string, [number, number][]>;
  aliases: Record<string, string>;
  book: Book;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const OUT = resolve(ROOT, "hub/src/portuguese/content");

/** Same rule as dictionaryChunk() in hub/src/portuguese/content.ts (the validator checks they agree). */
export function dictionaryChunk(key: string): string {
  const first = key.charAt(0).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  return /^[a-z]$/.test(first) ? first : "common";
}

export function roman(n: number): string {
  const table: [number, string][] = [
    [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
  ];
  let out = "";
  for (const [v, s] of table) while (n >= v) (out += s), (n -= v);
  return out;
}

/** The names a verb's why may start with: its form, as listed in the guide (section 10). */
export const FORM_NAMES = [
  "Presente do subjuntivo", "Imperfeito do subjuntivo", "Futuro do subjuntivo", "Futuro do pretérito",
  "Presente", "Pretérito perfeito", "Imperfeito", "Mais-que-perfeito", "Futuro", "Imperativo",
  "Personal infinitive", "Infinitive", "Gerúndio", "Past participle",
];
/** A verb's why: a form name, then the rest of the form up to the first colon, then the reason. */
export const WHY_SHAPE = new RegExp(`^(?:${FORM_NAMES.join("|")})(?=[\\s,:(+])[^:]{0,120}: \\S`);

/** Keys that appear more than once at the top level of a JSON object's text (JSON.parse keeps only the last). */
export function duplicateTopLevelKeys(text: string): string[] {
  const seen = new Set<string>();
  const dups: string[] = [];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") depth--;
    else if (ch === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
      if (depth === 1 && /^\s*:/.test(text.slice(i + 1, i + 64))) {
        const key = JSON.parse(text.slice(start, i + 1)) as string;
        if (seen.has(key)) dups.push(key);
        seen.add(key);
      }
    }
  }
  return dups;
}

// ---------------------------------------------------------------------------------------------
// book.txt
// ---------------------------------------------------------------------------------------------

export interface BookChapter {
  heading: string;
  paragraphs: string[];
}

export function readBook(text: string): BookChapter[] {
  const out: BookChapter[] = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("H|")) out.push({ heading: line.slice(2).trim(), paragraphs: [] });
    else if (line.startsWith("P|") && out.length) out[out.length - 1].paragraphs.push(line.slice(2));
  }
  return out;
}

/** "CAPÍTULO II/ DO LIVRO" -> ["CAPÍTULO II", "DO LIVRO"] */
const splitHeading = (h: string) => h.split("/").map((s) => s.trim()) as [string, string];

// ---------------------------------------------------------------------------------------------
// Markup: word{key}, word{key|why}, [[phrase text|key]]
// ---------------------------------------------------------------------------------------------

const KEY = /^[^\s#{}[\]|]+#[a-z0-9-]+$/;
const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

class MarkupError extends Error {}

/**
 * Tokenise one paragraph of markup into the reader's Token[]. A line break inside the markup counts as one
 * space. Words are runs of letters/digits (with inner hyphens or apostrophes: fi-la, Mata-cavalos, d'água);
 * everything between words (spaces, punctuation, dashes) is one null token, split only where a phrase starts
 * or ends. `where` names the place for error messages.
 */
export function tokenize(md: string, where: string): Token[] {
  const src = md.replace(/\s*\n\s*/g, " ");
  // pass 1: strip markup into plain text, remembering word marks and phrase spans by character offset
  let text = "";
  const marks: { end: number; key: string; why?: string }[] = [];
  const phrases: { start: number; end: number; key: string }[] = [];
  let open: number | null = null;
  let i = 0;
  const fail = (msg: string): never => {
    throw new MarkupError(`${where}: ${msg} (near "${src.slice(Math.max(0, i - 15), i + 15)}")`);
  };
  while (i < src.length) {
    if (src.startsWith("[[", i)) {
      if (open !== null) fail("a phrase inside a phrase");
      open = text.length;
      i += 2;
    } else if (src.startsWith("]]", i)) {
      fail("]] without a |key");
    } else if (src[i] === "|" && open !== null) {
      const close = src.indexOf("]]", i);
      if (close < 0) fail("phrase not closed with ]]");
      const key = src.slice(i + 1, close).trim();
      if (!KEY.test(key)) fail(`phrase key "${key}" is not lemma#sense`);
      if (text.length === open) fail("empty phrase");
      phrases.push({ start: open!, end: text.length, key });
      open = null;
      i = close + 2;
    } else if (src[i] === "{") {
      const close = src.indexOf("}", i);
      if (close < 0) fail("{ not closed");
      const [key, why, ...rest] = src.slice(i + 1, close).split("|").map((s) => s.trim());
      if (rest.length) fail("too many | inside {}");
      if (!KEY.test(key ?? "")) fail(`key "${key}" is not lemma#sense`);
      if (why !== undefined && why === "") fail("empty why id");
      if (!/[\p{L}\p{N}]$/u.test(text)) fail("{key} must follow a word directly, with no space");
      marks.push({ end: text.length, key, ...(why ? { why } : {}) });
      i = close + 1;
    } else if ("}|".includes(src[i]) || src.startsWith("]]", i)) {
      fail(`stray "${src[i]}"`);
    } else {
      text += src[i++];
    }
  }
  if (open !== null) fail("phrase not closed");

  // pass 2: words and the gaps between them; gaps are cut where a phrase starts or ends
  const cuts = new Set<number>(phrases.flatMap((p) => [p.start, p.end]));
  const tokens: { text: string; start: number; end: number; word: boolean }[] = [];
  const pushGap = (from: number, to: number) => {
    let s = from;
    for (let k = from + 1; k < to; k++) if (cuts.has(k)) (tokens.push({ text: text.slice(s, k), start: s, end: k, word: false }), (s = k));
    if (to > s) tokens.push({ text: text.slice(s, to), start: s, end: to, word: false });
  };
  let last = 0;
  for (const m of text.matchAll(WORD)) {
    const start = m.index!;
    const end = start + m[0].length;
    for (let k = start + 1; k < end; k++) if (cuts.has(k)) fail(`a phrase starts or ends inside the word "${m[0]}"`);
    pushGap(last, start);
    tokens.push({ text: m[0], start, end, word: true });
    last = end;
  }
  pushGap(last, text.length);

  const out: Token[] = [];
  for (const t of tokens) {
    const mark = t.word ? marks.find((m) => m.end === t.end) : undefined;
    const phrase = phrases.find((p) => t.start >= p.start && t.end <= p.end);
    const token: Token = [t.text, mark ? mark.key : null];
    if (phrase || mark?.why) token.push(phrase ? phrase.key : null);
    if (mark?.why) token.push(mark.why);
    out.push(token);
  }
  for (const m of marks) if (!tokens.some((t) => t.word && t.end === m.end)) fail(`{${m.key}} is not attached to a whole word`);
  return out;
}

export const countWords = (tokens: Token[]) => tokens.filter((t) => /[\p{L}\p{N}]/u.test(t[0])).length;

/**
 * A phrase key may occur more than once in a paragraph (Dom Casmurro ... Dom Casmurro), but each run must be
 * separated from the last run of the same key by at least one word outside the phrase. Two runs with only
 * spaces or punctuation between them are one phrase marked in two halves. Returns the offending keys.
 */
export function splitPhrases(tokens: Token[]): string[] {
  const bad: string[] = [];
  const wordSince = new Map<string, boolean>(); // phrase key -> a word outside it was seen since its last run
  tokens.forEach((t, j) => {
    const ph = t[2] ?? null;
    if (ph && tokens[j - 1]?.[2] !== ph && wordSince.get(ph) === false) bad.push(ph);
    if (ph) wordSince.set(ph, false);
    if (/[\p{L}\p{N}]/u.test(t[0])) for (const k of wordSince.keys()) if (k !== ph) wordSince.set(k, true);
  });
  return bad;
}

// ---------------------------------------------------------------------------------------------
// Chapter source
// ---------------------------------------------------------------------------------------------

export interface SourceChapter {
  label: string;
  title: string;
  titleEn: string;
  paragraphs: { md: string; en: string; line: number }[];
  why: Record<string, string>;
  grammar: { id: string; here: string[][]; line: number }[];
}

/**
 * Parse a chapter source:
 *   label: / title: / titleEn: lines; then paragraphs (Portuguese lines, then "> " English lines, a blank
 *   line between paragraphs); then "why:" with "id: text" lines; then "grammar:" with "id:" lines each
 *   followed by "- old | today | note" rows.
 */
export function parseChapterSource(text: string, file: string): SourceChapter {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: SourceChapter = { label: "", title: "", titleEn: "", paragraphs: [], why: {}, grammar: [] };
  const err = (n: number, msg: string): never => {
    throw new MarkupError(`${file}:${n + 1}: ${msg}`);
  };
  let section: "head" | "text" | "why" | "grammar" = "head";
  let pt: string[] = [];
  let en: string[] = [];
  let start = 0;
  const flush = () => {
    if (!pt.length && !en.length) return;
    if (!pt.length) err(start, "English with no Portuguese above it");
    if (!en.length) err(start, "paragraph has no English (> line)");
    out.paragraphs.push({ md: pt.join(" "), en: en.join(" "), line: start + 1 });
    pt = [];
    en = [];
  };
  lines.forEach((raw, n) => {
    const line = raw.trimEnd();
    if (line === "why:") return flush(), void (section = "why");
    if (line === "grammar:") return flush(), void (section = "grammar");
    if (section === "head") {
      const m = /^(label|title|titleEn):\s*(.+)$/.exec(line);
      if (m) return void (out[m[1] as "label" | "title" | "titleEn"] = m[2].trim());
      if (line === "") return;
      section = "text";
    }
    if (section === "text") {
      if (line === "") return flush();
      if (line.startsWith(">")) {
        en.push(line.replace(/^>\s?/, "").trim());
        return;
      }
      if (en.length) err(n, "Portuguese after the English: leave a blank line between paragraphs");
      if (!pt.length) start = n;
      pt.push(line.trim());
      return;
    }
    if (line === "" || line.startsWith("//")) return;
    if (section === "why") {
      const m = /^(\S+):\s+(.+)$/.exec(line);
      if (!m) err(n, 'a why line is "id: text"');
      if (out.why[m![1]] !== undefined) err(n, `why "${m![1]}" given twice`);
      out.why[m![1]] = m![2].trim();
      return;
    }
    const id = /^([a-z0-9-]+):$/.exec(line);
    if (id) return void out.grammar.push({ id: id[1], here: [], line: n + 1 });
    if (line.startsWith("- ")) {
      if (!out.grammar.length) err(n, "a grammar row before any grammar id");
      out.grammar[out.grammar.length - 1].here.push(line.slice(2).split(" | ").map((s) => s.trim()));
      return;
    }
    err(n, `unexpected line in grammar: "${line}"`);
  });
  flush();
  for (const f of ["label", "title", "titleEn"] as const) if (!out[f]) err(0, `missing "${f}:" line`);
  return out;
}

// ---------------------------------------------------------------------------------------------
// The whole build
// ---------------------------------------------------------------------------------------------

export function buildContent(inp: Inputs): { outputs: Outputs; errors: string[] } {
  const errors: string[] = [];
  const book = readBook(inp.book);
  const chapters: Record<number, Chapter> = {};
  const occurrences: Record<string, [number, number][]> = {};

  if (book.length !== inp.pageMap.length) errors.push(`book.txt has ${book.length} chapters, page_map.json ${inp.pageMap.length}`);
  book.forEach((c, i) => {
    const pm = inp.pageMap[i];
    if (pm && pm.length !== c.paragraphs.length + 1)
      errors.push(`page_map.json chapter ${i + 1}: ${pm.length} pages for a heading + ${c.paragraphs.length} paragraphs`);
  });

  for (const [name, text] of Object.entries(inp.raw ?? {}))
    for (const k of duplicateTopLevelKeys(text ?? "")) errors.push(`${name}.json: "${k}" appears twice (only the last one would be kept)`);

  const nums = Object.keys(inp.chapters).map(Number).sort((a, b) => a - b);
  for (const n of nums) {
    const file = `${String(n).padStart(3, "0")}.md`;
    const bc = book[n - 1];
    const pm = inp.pageMap[n - 1];
    if (!bc || !pm) {
      errors.push(`${file}: the book has no chapter ${n}`);
      continue;
    }
    let src: SourceChapter;
    try {
      src = parseChapterSource(inp.chapters[n], file);
    } catch (e) {
      errors.push((e as Error).message);
      continue;
    }
    const [label, title] = splitHeading(bc.heading);
    if (src.label !== label) errors.push(`${file}: label "${src.label}" but book.txt has "${label}"`);
    if (src.title.toLocaleUpperCase("pt-BR") !== title) errors.push(`${file}: title "${src.title}" but book.txt has "${title}"`);
    if (src.paragraphs.length > bc.paragraphs.length)
      errors.push(`${file}: ${src.paragraphs.length} paragraphs but chapter ${n} of book.txt has ${bc.paragraphs.length}`);

    const usedWhy = new Set<string>();
    const paragraphs: Paragraph[] = [];
    src.paragraphs.forEach((p, i) => {
      const at = `${file}:${p.line} (¶${i + 1})`;
      let tokens: Token[];
      try {
        tokens = tokenize(p.md, at);
      } catch (e) {
        errors.push((e as Error).message);
        return;
      }
      const plain = tokens.map((t) => t[0]).join("");
      const want = bc.paragraphs[i];
      if (want !== undefined && plain !== want) {
        let k = 0;
        while (k < plain.length && plain[k] === want[k]) k++;
        errors.push(`${at}: text differs from book.txt at character ${k}: "${plain.slice(k, k + 30)}" vs "${want.slice(k, k + 30)}"`);
      }
      if (/\bTODO\b|\?\?\?/.test(p.en)) errors.push(`${at}: English still says TODO`);
      for (const k of splitPhrases(tokens)) errors.push(`${at}: phrase ${k} is split in two with no word between the halves`);
      for (const [text, entry, phrase, why] of tokens) {
        for (const k of [entry, phrase]) {
          if (!k) continue;
          if (!Object.prototype.hasOwnProperty.call(inp.dictionary, k)) errors.push(`${at}: "${text}" points at ${k}, which is not in dictionary.json`);
          const list = (occurrences[k] ??= []);
          const prev = list[list.length - 1];
          if (!prev || prev[0] !== n || prev[1] !== i) list.push([n, i]);
        }
        const isVerb = !!entry && inp.dictionary[entry]?.kind === "verb";
        if (isVerb && !why) errors.push(`${at}: verb "${text}" has no why ({key|why-id})`);
        if (why && !isVerb) errors.push(`${at}: "${text}" has a why but is not a verb`);
        if (why) {
          usedWhy.add(why);
          if (src.why[why] === undefined) errors.push(`${at}: why "${why}" has no line in the why: block`);
          else if (isVerb && !WHY_SHAPE.test(src.why[why]))
            errors.push(`${at}: why "${why}" must start with the form (Presente, Pretérito perfeito, Infinitive…) and a colon`);
        }
      }
      paragraphs.push({ tokens, en: p.en, page: pm[i + 1], words: countWords(tokens) });
    });
    for (const w of Object.keys(src.why)) if (!usedWhy.has(w)) errors.push(`${file}: why "${w}" is never used`);
    for (const g of src.grammar) {
      if (!Object.prototype.hasOwnProperty.call(inp.grammar, g.id)) errors.push(`${file}:${g.line}: grammar "${g.id}" is not in grammar.json`);
      if (!g.here.length) errors.push(`${file}:${g.line}: grammar "${g.id}" has no rows`);
      for (const r of g.here) if (r.length !== 3) errors.push(`${file}:${g.line}: grammar "${g.id}" row needs three parts "old | today | note": ${r.join(" | ")}`);
    }
    chapters[n] = {
      n,
      label: src.label,
      title: src.title,
      titleEn: src.titleEn,
      pages: [pm[0], pm[pm.length - 1]],
      paragraphs,
      why: src.why,
      grammar: src.grammar.map((g) => ({ id: g.id, here: g.here as [string, string, string][] })),
    };
  }

  const dictionary: Record<string, Record<string, Entry>> = {};
  for (const key of Object.keys(inp.dictionary).sort((a, b) => a.localeCompare(b, "pt"))) {
    if (!KEY.test(key)) errors.push(`dictionary.json: key "${key}" is not lemma#sense`);
    const e = inp.dictionary[key] as SourceEntry & { key?: string };
    if (e.key !== undefined && e.key !== key) errors.push(`dictionary.json: ${key} has key "${e.key}"`);
    const { key: _drop, ...rest } = e;
    (dictionary[dictionaryChunk(key)] ??= {})[key] = { key, ...rest };
  }
  for (const [from, to] of Object.entries(inp.aliases)) {
    if (!Object.prototype.hasOwnProperty.call(inp.dictionary, to)) errors.push(`aliases.json: ${from} -> ${to}, which is not in dictionary.json`);
    if (Object.prototype.hasOwnProperty.call(inp.dictionary, from)) errors.push(`aliases.json: ${from} is also a live key`);
  }

  const sortKeys = <T,>(o: Record<string, T>) =>
    Object.fromEntries(Object.keys(o).sort((a, b) => a.localeCompare(b, "pt")).map((k) => [k, o[k]]));
  return {
    errors,
    outputs: {
      chapters,
      dictionary,
      grammar: inp.grammar,
      occurrences: sortKeys(occurrences),
      aliases: sortKeys(inp.aliases),
      book: { chapters: inp.pageMap.length, pages: Math.max(...inp.pageMap.flat()), annotated: nums },
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------

const readJson = <T,>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

export function loadInputs(dir = HERE): Inputs {
  const chapterDir = resolve(dir, "src/chapters");
  const chapters: Record<number, string> = {};
  for (const f of readdirSync(chapterDir)) {
    const m = /^(\d{3})\.md$/.exec(f);
    if (m) chapters[Number(m[1])] = readFileSync(resolve(chapterDir, f), "utf8");
  }
  const raw = {
    dictionary: readFileSync(resolve(dir, "src/dictionary.json"), "utf8"),
    grammar: readFileSync(resolve(dir, "src/grammar.json"), "utf8"),
    aliases: readFileSync(resolve(dir, "src/aliases.json"), "utf8"),
    splits: readFileSync(resolve(dir, "src/splits.json"), "utf8"),
  };
  return {
    book: readFileSync(resolve(dir, "book.txt"), "utf8"),
    pageMap: readJson(resolve(dir, "page_map.json")),
    chapters,
    dictionary: JSON.parse(raw.dictionary),
    grammar: JSON.parse(raw.grammar),
    aliases: JSON.parse(raw.aliases),
    splits: JSON.parse(raw.splits),
    raw,
  };
}

/** JSON with arrays of plain values (tokens, examples, rows) kept on one line, everything else indented. */
export function formatJson(v: unknown, indent = ""): string {
  const inner = indent + "  ";
  if (Array.isArray(v)) {
    if (v.every((x) => x === null || typeof x !== "object")) return JSON.stringify(v);
    return `[\n${v.map((x) => inner + formatJson(x, inner)).join(",\n")}\n${indent}]`;
  }
  if (v && typeof v === "object") {
    const entries = Object.entries(v);
    if (!entries.length) return "{}";
    return `{\n${entries.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${formatJson(x, inner)}`).join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(v);
}

export function writeOutputs(o: Outputs, out = OUT): void {
  const write = (path: string, v: unknown) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, formatJson(v) + "\n");
  };
  const clear = (dir: string, keep: Set<string>) => {
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir)) if (f.endsWith(".json") && !keep.has(f)) unlinkSync(resolve(dir, f));
  };
  const chapterNames = new Set(Object.keys(o.chapters).map((n) => `${String(n).padStart(3, "0")}.json`));
  const dictNames = new Set(Object.keys(o.dictionary).map((c) => `${c}.json`));
  clear(resolve(out, "chapters"), chapterNames);
  clear(resolve(out, "dictionary"), dictNames);
  for (const [n, c] of Object.entries(o.chapters)) write(resolve(out, "chapters", `${String(n).padStart(3, "0")}.json`), c);
  for (const [chunk, d] of Object.entries(o.dictionary)) write(resolve(out, "dictionary", `${chunk}.json`), d);
  write(resolve(out, "grammar.json"), o.grammar);
  write(resolve(out, "occurrences.json"), o.occurrences);
  write(resolve(out, "aliases.json"), o.aliases);
  write(resolve(out, "book.json"), o.book);
}

function main() {
  const { outputs, errors } = buildContent(loadInputs());
  if (errors.length) {
    console.error(`pt:build: ${errors.length} problem${errors.length === 1 ? "" : "s"}, nothing written:\n- ${errors.join("\n- ")}`);
    process.exit(1);
  }
  writeOutputs(outputs);
  const entries = Object.values(outputs.dictionary).reduce((s, d) => s + Object.keys(d).length, 0);
  console.log(
    `pt:build: chapters ${outputs.book.annotated.join(", ") || "none"} · ${entries} entries · ${Object.keys(outputs.grammar).length} grammar points · ${Object.keys(outputs.aliases).length} aliases → ${OUT}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
