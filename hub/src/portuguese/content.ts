// Content format and loader for the Portuguese section (one annotated chapter of Dom Casmurro a day).
// Chapters and dictionary letters are separate JSON chunks, loaded on demand (non-eager glob), so the
// app shell never carries the book. The small files (grammar, occurrences, aliases, book) are bundled.
import aliasesJson from "./content/aliases.json";
import bookJson from "./content/book.json";
import grammarJson from "./content/grammar.json";
import occurrencesJson from "./content/occurrences.json";

export type EntryKind = "verb" | "word" | "common" | "name" | "phrase";
export type Bullet = [bold: string, rest: string];
export type Example = [pt: string, en: string];

export interface Entry {
  key: string; // "lemma#sense", stable
  kind: EntryKind;
  lemma: string;
  gloss: string;
  info?: string;
  /** then vs now: how the word reads today */
  note?: string;
  verb?: { form: string; use: string; ex: Example[] };
  modern?: { line: string; how: string; ex: Example[]; left?: string };
}

/** [text, entry key | null, phrase entry key | null (words inside a turn of phrase), why key into Chapter.why] */
export type Token = [text: string, entry: string | null, phrase?: string | null, why?: string];

export interface Paragraph {
  tokens: Token[];
  en: string;
  page: number;
  words: number;
}

export interface Chapter {
  n: number;
  label: string;
  title: string;
  titleEn: string;
  pages: [number, number];
  paragraphs: Paragraph[];
  /** "Why this form here", per occurrence; referenced by a token's 4th slot */
  why: Record<string, string>;
  grammar: { id: string; here: [old: string, now: string, note: string][] }[];
}

export interface GrammarPoint {
  id: string;
  title: string;
  short: Bullet[];
  what: Bullet[];
  build: { intro: string; rows: [string, string][] };
  today: Bullet[];
  ex: Example[];
  watch: Bullet[];
}

export interface Book {
  chapters: number;
  pages: number;
  annotated: number[];
}

export const BOOK: Book = bookJson;

const chapterFiles = import.meta.glob<Chapter>("./content/chapters/*.json", { import: "default" });
const dictionaryFiles = import.meta.glob<Record<string, Entry>>("./content/dictionary/*.json", { import: "default" });

const chapterCache = new Map<number, Promise<Chapter | null>>();
const dictionaryCache = new Map<string, Promise<Record<string, Entry> | null>>();

/** Cache a load by key; a rejected load is dropped so the next attempt retries. */
export function cachedLoad<K, V>(cache: Map<K, Promise<V>>, key: K, load: () => Promise<V>): Promise<V> {
  let hit = cache.get(key);
  if (!hit) {
    hit = load();
    cache.set(key, hit);
    hit.catch(() => cache.delete(key));
  }
  return hit;
}

export function loadChapter(n: number): Promise<Chapter | null> {
  const load = chapterFiles[`./content/chapters/${String(n).padStart(3, "0")}.json`];
  return cachedLoad(chapterCache, n, () => (load ? load() : Promise.resolve(null)));
}

/** Dictionary chunk of a key: its first letter, lower-cased, accents stripped; anything else is common. */
export function dictionaryChunk(key: string): string {
  const first = key.charAt(0).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  return /^[a-z]$/.test(first) ? first : "common";
}

function loadDictionary(chunk: string): Promise<Record<string, Entry> | null> {
  const load = dictionaryFiles[`./content/dictionary/${chunk}.json`];
  return cachedLoad(dictionaryCache, chunk, () => (load ? load() : Promise.resolve(null)));
}

const aliases = aliasesJson as Record<string, string>;

/** The live key for a key that may be an old one (aliases.json), e.g. a card saved under "põem#put" → "pôr#put". */
export function resolveKey(key: string): string {
  return Object.prototype.hasOwnProperty.call(aliases, key) ? aliases[key] : key;
}

export async function loadEntry(key: string): Promise<Entry | null> {
  const real = resolveKey(key);
  const dict = await loadDictionary(dictionaryChunk(real));
  return dict && Object.prototype.hasOwnProperty.call(dict, real) ? dict[real] : null;
}

export async function loadGrammar(): Promise<Record<string, GrammarPoint>> {
  return grammarJson as unknown as Record<string, GrammarPoint>;
}

/** Where an entry appears: [chapter, paragraph index (0-based)] */
export async function occurrencesOf(key: string): Promise<[chapter: number, para: number][]> {
  const occ = occurrencesJson as unknown as Record<string, [number, number][]>;
  return Object.prototype.hasOwnProperty.call(occ, key) ? occ[key] : [];
}
