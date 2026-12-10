// Validator for the Portuguese reader content (Dom Casmurro). Two halves:
//  1. unit tests of the build (scripts/portuguese/build.ts) on tiny in-memory fixtures, broken on purpose;
//  2. checks of the real generated files in ./content against the sources in scripts/portuguese/.
// Run after `npm run pt:build`. The rules come from the spec (section 6) and the annotation guide
// (scripts/portuguese/ANNOTATION-GUIDE.md); Review Focus 1-5 of the annotate-ch1-20 plan are marked RF1-RF5.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildContent,
  dictionaryChunk as buildChunk,
  duplicateTopLevelKeys,
  loadInputs,
  parseChapterSource,
  readBook,
  roman,
  splitPhrases,
  tokenize,
  WHY_SHAPE,
  type Inputs,
} from "../../../scripts/portuguese/build";
import { dictionaryChunk, loadEntry, type Book, type Chapter, type Entry, type GrammarPoint, type Token } from "./content";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../../..");
const OUT = resolve(here, "content");
const SRC = resolve(ROOT, "scripts/portuguese");

/**
 * Chapters allowed to be annotated only in part. Chapter 2 holds paragraphs 1-5 (the phase 1 fixture)
 * until Task 3 of the annotate-ch1-20 plan finishes it: Task 3 must empty this list.
 */
const PARTIAL_OK: number[] = [];
/** What book.json says is annotated. Each batch task extends it; after Task 6 it is [1..20]. */
const EXPECTED_ANNOTATED: number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

const readJson = <T,>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const words = (tokens: Token[]) => tokens.map((t) => t[0]).join("");
const isWord = (text: string) => /[\p{L}\p{N}]/u.test(text);

// ---------------------------------------------------------------------------------------------
// 1. The build, on tiny fixtures
// ---------------------------------------------------------------------------------------------

const BOOK_TXT = [
  "P|Machado de Assis",
  "H|CAPÍTULO PRIMEIRO / DO TESTE",
  "P|Ela vive só, mas enfim, vá lá.",
  "P|-- Fomos ao mar.",
  "H|CAPÍTULO II/ DO OUTRO",
  "P|Nada.",
].join("\n");

const DICT: Record<string, Omit<Entry, "key">> = {
  "ela#she": { kind: "common", lemma: "ela", gloss: "she" },
  "viver#live": {
    kind: "verb",
    lemma: "viver",
    gloss: "to live",
    verb: { form: "Regular -er verb", use: "Viver = to live.", ex: [["Vivo bem.", "I live well."], ["Ela vive aqui.", "She lives here."]] },
  },
  "só#alone": { kind: "word", lemma: "só", gloss: "alone" },
  "mas-enfim#phrase": { kind: "phrase", lemma: "mas enfim", gloss: "but anyway" },
  "vá-lá#phrase": { kind: "phrase", lemma: "vá lá", gloss: "there it is" },
  "ir#go": {
    kind: "verb",
    lemma: "ir",
    gloss: "to go",
    verb: { form: "Irregular", use: "Ir = to go.", ex: [["Fomos.", "We went."], ["Vou.", "I'm going."]] },
  },
  "ao#to-the": { kind: "common", lemma: "ao = a + o", gloss: "to the" },
  "mar#sea": { kind: "word", lemma: "mar", gloss: "sea" },
};

const CH1 = `label: CAPÍTULO PRIMEIRO
title: Do teste
titleEn: About the test

Ela{ela#she} vive{viver#live|vive} só{só#alone}, [[mas
enfim|mas-enfim#phrase]], [[vá lá|vá-lá#phrase]].
> She lives alone, but anyway, there it is.

-- Fomos{ir#go|fomos} ao{ao#to-the} mar{mar#sea}.
> "We went to the sea."

why:
vive: Presente, ela: how she lives now.
fomos: Pretérito perfeito, nós: one finished trip.

grammar:
`;

const PAGE_MAP = [
  [1, 1, 2],
  [3, 3],
];

const inputs = (over: Partial<Inputs> = {}): Inputs => ({
  book: BOOK_TXT,
  pageMap: PAGE_MAP,
  chapters: { 1: CH1 },
  dictionary: DICT,
  grammar: {},
  aliases: {},
  splits: {},
  ...over,
});

describe("build: book.txt and markup", () => {
  it("reads book.txt, skipping the stray line before the first heading", () => {
    const book = readBook(BOOK_TXT);
    expect(book).toHaveLength(2);
    expect(book[0].heading).toBe("CAPÍTULO PRIMEIRO / DO TESTE");
    expect(book[0].paragraphs).toEqual(["Ela vive só, mas enfim, vá lá.", "-- Fomos ao mar."]);
  });

  it("roman numerals", () => {
    expect([1, 4, 9, 14, 19, 20, 40, 90, 148].map(roman)).toEqual(["I", "IV", "IX", "XIV", "XIX", "XX", "XL", "XC", "CXLVIII"]);
  });

  it("splits words from spaces and punctuation; the tokens join back to the text exactly", () => {
    const t = tokenize("Vivo só... Não, -- disse-lhe d'água.", "t");
    expect(t.map((x) => x[0])).toEqual(["Vivo", " ", "só", "... ", "Não", ", -- ", "disse-lhe", " ", "d'água", "."]);
    expect(t.every((x) => x[1] === null && !x[2])).toBe(true);
  });

  it("word{key|why} gives the word its entry and why; unmarked words stay null", () => {
    const t = tokenize("Ela vive{viver#live|vive} só.", "t");
    expect(t).toEqual([["Ela", null], [" ", null], ["vive", "viver#live", null, "vive"], [" ", null], ["só", null], [".", null]]);
  });

  it("RF4: a phrase span crossing punctuation and a line break builds correctly", () => {
    const ch = parseChapterSource(CH1, "001.md");
    expect(ch.paragraphs[0].md).toBe(
      "Ela{ela#she} vive{viver#live|vive} só{só#alone}, [[mas enfim|mas-enfim#phrase]], [[vá lá|vá-lá#phrase]].",
    );
    const t = tokenize("Bom, [[mas,\nenfim|mas-enfim#phrase]]; e [[vá lá|vá-lá#phrase]].", "t");
    expect(words(t)).toBe("Bom, mas, enfim; e vá lá.");
    const inPhrase = t.filter((x) => x[2] === "mas-enfim#phrase").map((x) => x[0]);
    expect(inPhrase).toEqual(["mas", ", ", "enfim"]);
    // the punctuation after the phrase is outside it, even though it touches it
    expect(t.find((x) => x[0] === "; ")).toEqual(["; ", null]);
    expect(t.filter((x) => x[2] === "vá-lá#phrase").map((x) => x[0])).toEqual(["vá", " ", "lá"]);
  });

  it("a word inside a phrase can carry its own entry", () => {
    const t = tokenize("[[vá{ir#go|va} lá|vá-lá#phrase]]", "t");
    expect(t).toEqual([["vá", "ir#go", "vá-lá#phrase", "va"], [" ", null, "vá-lá#phrase"], ["lá", null, "vá-lá#phrase"]]);
  });

  it.each([
    ["a key after a space", "Ela {ela#she} vive."],
    ["an unclosed phrase", "Ela [[vive só."],
    ["a phrase without a key", "Ela [[vive só]]."],
    ["a phrase boundary inside a word", "Ela vi[[ve só|x#phrase]]."],
    ["a nested phrase", "[[a [[b|y#phrase]]|x#phrase]]"],
    ["a stray brace", "Ela } vive."],
    ["an empty key", "Ela{} vive."],
    ["a key that is not lemma#sense", "Ela{ela} vive."],
  ])("rejects %s", (_name, md) => {
    expect(() => tokenize(md, "t")).toThrow();
  });

  it("lets a phrase repeat in a paragraph only with a word between the runs", () => {
    expect(splitPhrases(tokenize("[[Dom Casmurro|dc#phrase]], disse; [[Dom Casmurro|dc#phrase]].", "t"))).toEqual([]);
    expect(splitPhrases(tokenize("[[Dom|dc#phrase]] [[Casmurro|dc#phrase]].", "t"))).toEqual(["dc#phrase"]);
    expect(splitPhrases(tokenize("[[Dom|dc#phrase]], [[Casmurro|dc#phrase]].", "t"))).toEqual(["dc#phrase"]);
    expect(splitPhrases(tokenize("[[a b|x#phrase]] [[c d|y#phrase]] [[a b|x#phrase]]", "t"))).toEqual([]);
  });
});

describe("build: whole chapters", () => {
  it("builds tokens, pages, words, why, occurrences and book.json", () => {
    const { outputs, errors } = buildContent(inputs());
    expect(errors).toEqual([]);
    const ch = outputs.chapters[1];
    expect(ch.label).toBe("CAPÍTULO PRIMEIRO");
    expect(ch.title).toBe("Do teste");
    expect(ch.pages).toEqual([1, 2]);
    expect(ch.paragraphs.map((p) => p.page)).toEqual([1, 2]);
    expect(ch.paragraphs.map((p) => p.words)).toEqual([7, 3]);
    expect(words(ch.paragraphs[0].tokens)).toBe("Ela vive só, mas enfim, vá lá.");
    expect(ch.why.vive).toMatch(/^Presente/);
    expect(outputs.occurrences["viver#live"]).toEqual([[1, 0]]);
    expect(outputs.occurrences["mas-enfim#phrase"]).toEqual([[1, 0]]);
    expect(outputs.book).toEqual({ chapters: 2, pages: 3, annotated: [1] });
    expect(Object.keys(outputs.dictionary).sort()).toEqual(["a", "e", "i", "m", "s", "v"]);
    expect(outputs.dictionary.v["viver#live"].key).toBe("viver#live");
  });

  const broken: [string, Partial<Inputs>, RegExp][] = [
    ["source text that differs from book.txt", { chapters: { 1: CH1.replace("vive{", "mora{") } }, /differs from book\.txt/],
    ["a why id with no why text", { chapters: { 1: CH1.replace("fomos: Pretérito", "fomoz: Pretérito") } }, /why "fomos"/],
    ["a paragraph with no English", { chapters: { 1: CH1.replace('> "We went to the sea."\n', "") } }, /no English/],
    ["English marked TODO", { chapters: { 1: CH1.replace("there it is.", "TODO") } }, /TODO/],
    ["a key missing from the dictionary", { chapters: { 1: CH1.replace("mar#sea", "mar#ocean") } }, /mar#ocean/],
    ["a title that is not the book's", { chapters: { 1: CH1.replace("title: Do teste", "title: Do texto") } }, /title/],
    ["more paragraphs than the book", { chapters: { 1: CH1.replace("why:", "Nada.\n> Nothing.\n\nwhy:") } }, /3 paragraphs but chapter 1/],
    ["a page map that does not fit", { pageMap: [[1, 1], [3, 3]] }, /page_map/],
    ["a grammar id that does not exist", { chapters: { 1: CH1 + "nope:\n- a | b | c\n" } }, /grammar "nope"/],
    ["a grammar row without three parts", { chapters: { 1: CH1 + "nope:\n- a | b\n" }, grammar: { nope: {} as GrammarPoint } }, /three parts/],
    [
      "a key written twice in dictionary.json",
      { raw: { dictionary: '{\n  "mar#sea": {"kind": "word", "lemma": "mar", "gloss": "sea"},\n  "mar#sea": {"kind": "word", "lemma": "mar", "gloss": "ocean"}\n}' } },
      /dictionary\.json: "mar#sea" appears twice/,
    ],
    ["a grammar id written twice in grammar.json", { raw: { grammar: '{"a-card": {"id": "a-card"}, "a-card": {"id": "a-card"}}' } }, /grammar\.json: "a-card" appears twice/],
    ["a verb why that does not start with its form", { chapters: { 1: CH1.replace("vive: Presente, ela:", "vive: She lives now, so:") } }, /why "vive" must start with the form/],
    ["a verb with no why", { chapters: { 1: CH1.replace("vive{viver#live|vive}", "vive{viver#live}").replace("vive: Presente, ela: how she lives now.\n", "") } }, /verb "vive" has no why/],
    ["a why on a word that is not a verb", { chapters: { 1: CH1.replace("só{só#alone}", "só{só#alone|vive}") } }, /"só" has a why but is not a verb/],
  ];

  it("finds repeated top-level keys only, ignoring nested ones and keys inside strings", () => {
    const text = '{\n "a#x": {"k": 1, "k": 2, "note": "\\"a#x\\": no"},\n "b#y": ["a#x"],\n "a#x": {}\n}';
    expect(duplicateTopLevelKeys(text)).toEqual(["a#x"]);
    expect(duplicateTopLevelKeys('{"a": 1, "b": {"a": 2}}')).toEqual([]);
  });

  it("a why starts with a form name from the guide", () => {
    for (const ok of ["Presente, eu: now.", "Infinitive after fazer/mandar: to build.", "Gerúndio (-ndo = '-ing') + lhe (to it): giving.", "Presente do subjuntivo, nós: let's."])
      expect(ok).toMatch(WHY_SHAPE);
    for (const bad of ["Present, eu: now.", "He lives now: so.", "Presentes, eu: x"]) expect(bad).not.toMatch(WHY_SHAPE);
  });
  it.each(broken)("fails the build on %s", (_name, over, message) => {
    const { errors } = buildContent(inputs(over));
    expect(errors.join("\n")).toMatch(message);
  });
});

// ---------------------------------------------------------------------------------------------
// 2. The real content
// ---------------------------------------------------------------------------------------------

const book = readJson<Book>(resolve(OUT, "book.json"));
const grammar = readJson<Record<string, GrammarPoint>>(resolve(OUT, "grammar.json"));
const aliases = readJson<Record<string, string>>(resolve(OUT, "aliases.json"));
const occurrences = readJson<Record<string, [number, number][]>>(resolve(OUT, "occurrences.json"));
const chapterFiles = readdirSync(resolve(OUT, "chapters")).filter((f) => f.endsWith(".json")).sort();
const chapters: Chapter[] = chapterFiles.map((f) => readJson<Chapter>(resolve(OUT, "chapters", f)));
const dictFiles = readdirSync(resolve(OUT, "dictionary")).filter((f) => f.endsWith(".json"));
const dictionary: Record<string, Entry> = {};
for (const f of dictFiles) Object.assign(dictionary, readJson<Record<string, Entry>>(resolve(OUT, "dictionary", f)));
const bookTxt = readBook(readFileSync(resolve(SRC, "book.txt"), "utf8"));
const pageMap = readJson<number[][]>(resolve(SRC, "page_map.json"));
const splits = readJson<Record<string, string[]>>(resolve(SRC, "src/splits.json"));
const phase1 = readJson<{ keys: string[]; chapter2: [string, string | null, string | null][][] }>(
  resolve(SRC, "test/phase1-fixture.json"),
);
const resolveKey = (k: string) => (Object.prototype.hasOwnProperty.call(aliases, k) ? aliases[k] : k);

describe("content: generated files are the build's output", () => {
  it("rebuilding from the sources gives exactly the files on disk (run npm run pt:build)", () => {
    const { outputs, errors } = buildContent(loadInputs());
    expect(errors).toEqual([]);
    for (const c of chapters) expect(outputs.chapters[c.n], `chapter ${c.n}`).toEqual(c);
    expect(Object.keys(outputs.chapters).map(Number).sort((a, b) => a - b)).toEqual(chapters.map((c) => c.n));
    const onDisk: Record<string, Record<string, Entry>> = {};
    for (const f of dictFiles) onDisk[f.replace(/\.json$/, "")] = readJson(resolve(OUT, "dictionary", f));
    expect(outputs.dictionary).toEqual(onDisk);
    expect(outputs.occurrences).toEqual(occurrences);
    expect(outputs.grammar).toEqual(grammar);
    expect(outputs.aliases).toEqual(aliases);
    expect(outputs.book).toEqual(book);
  });

  it("each dictionary entry sits in the chunk the app looks in, under its own key", () => {
    for (const f of dictFiles) {
      const chunk = f.replace(/\.json$/, "");
      for (const [k, e] of Object.entries(readJson<Record<string, Entry>>(resolve(OUT, "dictionary", f)))) {
        expect(dictionaryChunk(k), k).toBe(chunk);
        expect(buildChunk(k), k).toBe(chunk);
        expect(e.key, k).toBe(k);
      }
    }
  });

  it("every file stays well under the 2 MB chunk limit", () => {
    for (const dir of ["chapters", "dictionary"])
      for (const f of readdirSync(resolve(OUT, dir))) expect(statSync(resolve(OUT, dir, f)).size, f).toBeLessThan(1.5 * 1024 * 1024);
  });
});

describe("content: RF5 chapter numbering and book.json", () => {
  it("book.json: 148 chapters, pages from the page map, annotated = the chapter files", () => {
    expect(book.chapters).toBe(148);
    expect(bookTxt).toHaveLength(148);
    expect(pageMap).toHaveLength(148);
    expect(book.pages).toBe(Math.max(...pageMap.flat()));
    expect(book.annotated).toEqual(EXPECTED_ANNOTATED);
    expect(chapters.map((c) => c.n)).toEqual(EXPECTED_ANNOTATED);
  });

  it("each chapter has its number, Roman label and the book's title", () => {
    chapters.forEach((c, i) => {
      expect(chapterFiles[i]).toBe(`${String(c.n).padStart(3, "0")}.json`);
      expect(c.label).toBe(c.n === 1 ? "CAPÍTULO PRIMEIRO" : `CAPÍTULO ${roman(c.n)}`);
      const [label, title] = bookTxt[c.n - 1].heading.split("/").map((s) => s.trim());
      expect(label).toBe(c.label);
      expect(c.title.toLocaleUpperCase("pt-BR")).toBe(title);
      expect(c.titleEn.trim()).not.toBe("");
      expect(c.pages).toEqual([pageMap[c.n - 1][0], pageMap[c.n - 1][pageMap[c.n - 1].length - 1]]);
    });
  });
});

describe("content: RF3 tokens rebuild the book's text exactly", () => {
  it("every paragraph's tokens join to book.txt's paragraph, with the page map's page and a word count", () => {
    for (const c of chapters)
      c.paragraphs.forEach((p, i) => {
        expect(words(p.tokens), `ch ${c.n} ¶${i + 1}`).toBe(bookTxt[c.n - 1].paragraphs[i]);
        expect(p.page, `ch ${c.n} ¶${i + 1} page`).toBe(pageMap[c.n - 1][i + 1]);
        expect(p.words).toBe(p.tokens.filter((t) => isWord(t[0])).length);
      });
  });

  it("chapter 2 ¶1-5 split into the same token texts as the phase 1 fixture", () => {
    const ch2 = chapters.find((c) => c.n === 2)!;
    phase1.chapter2.forEach((old, i) => expect(ch2.paragraphs[i].tokens.map((t) => t[0])).toEqual(old.map((t) => t[0])));
  });

  it("annotated chapters are complete (except the PARTIAL_OK list), every word is tappable, every paragraph has English", () => {
    for (const c of chapters) {
      if (!PARTIAL_OK.includes(c.n)) expect(c.paragraphs.length, `ch ${c.n} paragraphs`).toBe(bookTxt[c.n - 1].paragraphs.length);
      c.paragraphs.forEach((p, i) => {
        expect(p.en.trim(), `ch ${c.n} ¶${i + 1} English`).not.toBe("");
        expect(p.en).not.toMatch(/\bTODO\b|\?\?\?/);
        for (const t of p.tokens) if (isWord(t[0])) expect(t[1] || t[2], `ch ${c.n} ¶${i + 1} "${t[0]}" has no entry`).toBeTruthy();
      });
    }
  });
});

describe("content: RF1 one lemma, several senses", () => {
  it("every lemma with more than one sense is listed in src/splits.json, exactly (a human confirmed the split)", () => {
    const byLemma: Record<string, string[]> = {};
    for (const k of Object.keys(dictionary)) (byLemma[k.split("#")[0]] ??= []).push(k);
    const multi = Object.fromEntries(
      Object.entries(byLemma)
        .filter(([, ks]) => ks.length > 1)
        .map(([l, ks]) => [l, ks.sort()]),
    );
    const confirmed = Object.fromEntries(Object.entries(splits).map(([l, ks]) => [l, [...ks].sort()]));
    expect(multi).toEqual(confirmed);
  });

  it("keys are lemma#sense: lower-case, one #, no spaces", () => {
    for (const k of Object.keys(dictionary)) expect(k, k).toMatch(/^[^\s#A-Z]+#[a-z0-9-]+$/);
  });
});

describe("content: RF2 saved cards from phase 1 keys still resolve", () => {
  it("every phase 1 key loads an entry (directly or through aliases.json)", async () => {
    expect(phase1.keys.length).toBe(166);
    for (const k of phase1.keys) expect(await loadEntry(k), k).not.toBeNull();
  });

  it("each old chapter 2 token key now points to the same token's new key", () => {
    const ch2 = chapters.find((c) => c.n === 2)!;
    phase1.chapter2.forEach((old, i) =>
      old.forEach(([text, entry, phrase], j) => {
        const now = ch2.paragraphs[i].tokens[j];
        if (entry) expect(now[1], `"${text}" ${entry}`).toBe(resolveKey(entry));
        if (phrase) expect(now[2], `"${text}" ${phrase}`).toBe(resolveKey(phrase));
      }),
    );
  });

  it("aliases: every target exists, no alias shadows a live key, no chains", () => {
    for (const [from, to] of Object.entries(aliases)) {
      expect(dictionary[to], `${from} → ${to}`).toBeDefined();
      expect(dictionary[from], `${from} is also a live key`).toBeUndefined();
    }
  });
});

describe("content: every key, why and grammar point resolves", () => {
  it("tokens point at entries of the right kind; verbs carry a why that names the form; whys are all used", () => {
    for (const c of chapters) {
      const used = new Set<string>();
      c.paragraphs.forEach((p, i) => {
        for (const [text, entry, phrase, why] of p.tokens) {
          const at = `ch ${c.n} ¶${i + 1} "${text}"`;
          if (entry) {
            expect(dictionary[entry], `${at} ${entry}`).toBeDefined();
            expect(dictionary[entry].kind, `${at} ${entry}`).not.toBe("phrase");
            if (dictionary[entry].kind === "verb") expect(why, `${at}: a verb needs a why`).toBeTruthy();
          }
          if (phrase) {
            expect(dictionary[phrase], `${at} ${phrase}`).toBeDefined();
            expect(dictionary[phrase].kind, `${at} ${phrase}`).toBe("phrase");
          }
          if (why) {
            expect(entry && dictionary[entry]?.kind, `${at}: why on a non-verb`).toBe("verb");
            expect(c.why[why], `${at} why ${why}`).toBeTypeOf("string");
            expect(c.why[why], `${at} why ${why} must start with its form name, then ": "`).toMatch(WHY_SHAPE);
            used.add(why);
          }
        }
      });
      expect(Object.keys(c.why).filter((w) => !used.has(w)), `ch ${c.n} unused whys`).toEqual([]);
    }
  });

  it("a phrase is one unbroken run of tokens", () => {
    for (const c of chapters)
      for (const p of c.paragraphs) {
        expect(splitPhrases(p.tokens), `ch ${c.n}: phrase split in two (a repeat needs a word between the runs)`).toEqual([]);
        p.tokens.forEach((t, j) => {
          const ph = t[2];
          const starts = ph && p.tokens[j - 1]?.[2] !== ph;
          const ends = ph && p.tokens[j + 1]?.[2] !== ph;
          if (starts || ends) expect(isWord(t[0]), `ch ${c.n}: ${ph} starts and ends on a word, not "${t[0]}"`).toBe(true);
        });
      }
  });

  it("grammar points in chapters exist, with 'In this chapter' rows that are filled in", () => {
    for (const c of chapters)
      for (const g of c.grammar) {
        expect(grammar[g.id], `ch ${c.n} grammar ${g.id}`).toBeDefined();
        expect(g.here.length).toBeGreaterThan(0);
        for (const row of g.here) for (const cell of row) expect(cell.trim(), `${g.id} row ${row[0]}`).not.toBe("");
      }
  });
});

describe("content: required fields per kind", () => {
  const nonEmpty = (s: unknown) => typeof s === "string" && s.trim() !== "";
  const examples = (ex: unknown, min: number) =>
    Array.isArray(ex) && ex.length >= min && ex.every((e) => Array.isArray(e) && e.length === 2 && nonEmpty(e[0]) && nonEmpty(e[1]));

  it("every entry has a kind, a lemma and a gloss", () => {
    for (const [k, e] of Object.entries(dictionary)) {
      expect(["verb", "word", "common", "name", "phrase"], k).toContain(e.kind);
      expect(nonEmpty(e.lemma) && nonEmpty(e.gloss), k).toBe(true);
    }
  });

  it("a verb has form, use, and at least two examples", () => {
    for (const [k, e] of Object.entries(dictionary)) {
      if (e.kind !== "verb") {
        expect(e.verb, `${k}: only verbs have a verb block`).toBeUndefined();
        continue;
      }
      expect(e.verb, k).toBeDefined();
      expect(nonEmpty(e.verb!.form) && nonEmpty(e.verb!.use), k).toBe(true);
      expect(examples(e.verb!.ex, 2), `${k} examples`).toBe(true);
    }
  });

  it("then and now has all four parts: this line today, how it works, examples, where the old word survives", () => {
    for (const [k, e] of Object.entries(dictionary)) {
      if (!e.modern) continue;
      expect(nonEmpty(e.modern.line) && nonEmpty(e.modern.how) && nonEmpty(e.modern.left), k).toBe(true);
      expect(examples(e.modern.ex, 2), `${k} modern examples`).toBe(true);
    }
  });

  it("a grammar point fills every section of the template, each bullet with a bold lead", () => {
    const bullets = (b: unknown) =>
      Array.isArray(b) && b.length > 0 && b.every((x) => Array.isArray(x) && x.length === 2 && nonEmpty(x[0]) && typeof x[1] === "string");
    for (const [id, g] of Object.entries(grammar)) {
      expect(g.id, id).toBe(id);
      expect(Object.keys(g), id).toEqual(["id", "title", "short", "what", "build", "today", "ex", "watch"]);
      expect(nonEmpty(g.title), id).toBe(true);
      for (const s of ["short", "what", "today", "watch"] as const) expect(bullets(g[s]), `${id}.${s}`).toBe(true);
      expect(nonEmpty(g.build.intro), `${id}.build.intro`).toBe(true);
      expect(g.build.rows.length > 0 && g.build.rows.every((r) => r.length === 2 && nonEmpty(r[0]) && nonEmpty(r[1])), `${id}.build`).toBe(true);
      expect(examples(g.ex, 2), `${id}.ex`).toBe(true);
    }
  });
});

describe("content: wording lint", () => {
  // every piece of English we wrote: entries, grammar cards, whys, grammar notes, paragraph English
  const texts: [where: string, text: string][] = [];
  const walk = (where: string, v: unknown) => {
    if (typeof v === "string") texts.push([where, v]);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(`${where}[${i}]`, x));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(`${where}.${k}`, x);
  };
  walk("dictionary", dictionary);
  walk("grammar", grammar);
  for (const c of chapters) {
    walk(`ch${c.n}.titleEn`, c.titleEn);
    walk(`ch${c.n}.why`, c.why);
    walk(`ch${c.n}.grammar`, c.grammar);
    c.paragraphs.forEach((p, i) => walk(`ch${c.n}¶${i + 1}.en`, p.en));
  }

  it('names the author only as "Machado de Assis (the author)"', () => {
    // the Portuguese half of an example ("…escrito por Machado de Assis.") is the language, not our wording
    const english = texts.filter(([where]) => !/\.ex\[\d+\]\[0\]$/.test(where));
    for (const [where, t] of english) expect(t.replaceAll("Machado de Assis (the author)", ""), where).not.toMatch(/Machado/);
  });

  it("has no cross-reference chatter", () => {
    const chatter =
      /\b(?:sentences?|paragraphs?|lines?) (?:later|earlier|before|above|below|ago)\b|\bsee (?:above|below|the (?:last|next|previous|first) paragraph)\b|\b(?:later|earlier) in (?:this )?ch(?:apter|\.)|\bas (?:we|you) saw\b/i;
    for (const [where, t] of texts) expect(t, where).not.toMatch(chatter);
  });

  it("has no leftover placeholders", () => {
    for (const [where, t] of texts) expect(t, where).not.toMatch(/\bTODO\b|\bTBD\b|\bFIXME\b|\?\?\?/);
  });
});
