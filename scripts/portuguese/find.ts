// Search the annotation sources before writing a new entry or grammar card.
//
//   cd hub && npm run pt:find -- vexa          (word, lemma, key, gloss or English: accents and case ignored)
//   cd hub && npm run pt:find -- "de propósito"
//
// Shows matching dictionary entries (key, kind, lemma, gloss, where they are used so far), aliases that
// point at them, and grammar cards whose title or bullets mention the term.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { GrammarPoint } from "../../hub/src/portuguese/content";
import type { SourceEntry } from "./build";

const HERE = dirname(fileURLToPath(import.meta.url));
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const term = fold(process.argv.slice(2).join(" ").trim());
if (!term) {
  console.error('usage: npm run pt:find -- <word or phrase>');
  process.exit(2);
}

const dict = JSON.parse(readFileSync(resolve(HERE, "src/dictionary.json"), "utf8")) as Record<string, SourceEntry>;
const aliases = JSON.parse(readFileSync(resolve(HERE, "src/aliases.json"), "utf8")) as Record<string, string>;
const grammar = JSON.parse(readFileSync(resolve(HERE, "src/grammar.json"), "utf8")) as Record<string, GrammarPoint>;

// where each key is used: chapter source files, by key text
const uses: Record<string, string[]> = {};
const chapterDir = resolve(HERE, "src/chapters");
for (const f of readdirSync(chapterDir).filter((f) => f.endsWith(".md")).sort()) {
  const text = readFileSync(resolve(chapterDir, f), "utf8");
  for (const m of text.matchAll(/[{|]([^\s{}[\]|]+#[a-z0-9-]+)[}|\]]/g)) (uses[m[1]] ??= []).includes(f) || uses[m[1]].push(f);
}

const words = (s: string) => fold(s).split(/[^\p{L}\p{N}-]+/u);
const hit = (s: string | undefined) => !!s && (fold(s).includes(term) || words(s).includes(term));

let found = 0;
for (const [key, e] of Object.entries(dict)) {
  const pointing = Object.entries(aliases).filter(([, to]) => to === key).map(([from]) => from);
  if (![key, e.lemma, e.gloss, e.info, e.note, ...pointing].some(hit)) continue;
  found++;
  console.log(`${key}  [${e.kind}]  ${e.lemma}: ${e.gloss}`);
  if (e.info) console.log(`    info: ${e.info}`);
  if (e.verb) console.log(`    verb: ${e.verb.form}`);
  if (e.modern) console.log(`    then and now: ${e.modern.line}`);
  console.log(`    used in: ${uses[key]?.join(", ") ?? "nothing yet"}${pointing.length ? `   aliases: ${pointing.join(", ")}` : ""}`);
}
for (const [id, g] of Object.entries(grammar)) {
  const bullets = [...g.short, ...g.what, ...g.today, ...g.watch].map((b) => b.join(""));
  if (![id, g.title, ...bullets].some(hit)) continue;
  found++;
  console.log(`grammar ${id}: ${g.title}`);
}
if (!found) console.log(`nothing for "${term}": a new entry is fine (check the lemma too, e.g. the infinitive of a verb).`);
