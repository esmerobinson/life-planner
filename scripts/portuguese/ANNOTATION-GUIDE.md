# Annotation guide: Dom Casmurro for Esme

How to annotate a chapter of *Dom Casmurro* (1899) for the Portuguese reader in Esme World. Esme is a **B1 learner of Brazilian Portuguese**. Every rule here comes from her feedback on the approved sample (spec section 6: `docs/superpowers/specs/2026-12-03-portuguese-reader-design.md`). They are binding.

## 1. Before you start

- **Read first:** this guide, spec section 6, the approved chapter 2 source (`src/chapters/002.md`), and the current `src/dictionary.json` and `src/grammar.json`.
- **Gold standard:** the chapter 2 entries Esme approved (`põem`, `vexa`, `de propósito`, the pronoun cards). Match their tone, depth and structure. The worked examples quoted in this guide are copied word for word from her approved sample and are the authoritative copy. The sample page itself (`.superpowers/sdd/2026-12-08-portuguese-annotate-ch1-20/Sample.dc.html`) is not in git and may be missing: you don't need it.
- **Never edit the text of approved chapter 2 entries.** Esme approved them. Reuse them as they are. If one is wrong for your occurrence, make a new sense (section 4).
- **The text is fixed:** `book.txt` is the corrected 1899 text. Never change a word, accent or comma in a chapter source; the build fails if the source text differs from `book.txt`. If you find a slip in the text, stop and report it: it needs a `fixes.md` row, a rebuilt PDF and a rebuilt page map (see `README.md`).
- **Keep the book's spelling:** *tecto*, *idéia*, *cousa* stay as printed. Teach the change in a then-and-now note or the `spelling-1899` grammar card instead.
- **One chapter at a time:** write `src/chapters/NNN.md`, add new entries and cards, then build and validate (section 12).

## 2. Files

- **`src/chapters/NNN.md`:** one chapter: heading, paragraphs with markup, English, whys, grammar rows. `NNN` = the chapter number, three digits (`001.md` … `020.md`).
- **`src/dictionary.json`:** every entry in the book, once, keyed `lemma#sense`. Do not write a `key` field: the build adds it.
- **`src/grammar.json`:** every grammar card, once, keyed by its id.
- **`src/aliases.json`:** old key → new key. A saved card keeps its key forever, so an entry that moves leaves an alias behind.
- **`src/splits.json`:** lemmas with more than one sense, confirmed by a person (section 5).
- **`sources.md`:** where each grammar fact comes from.
- **Generated, never edited by hand:** everything in `hub/src/portuguese/content/`. The validator fails if those files differ from a fresh build.

## 3. Chapter source format

- **Head:** three lines, `label:`, `title:`, `titleEn:`. The label and title must match the book's heading (`CAPÍTULO II/ DO LIVRO` → `label: CAPÍTULO II`, `title: Do livro`). Chapter 1's label is `CAPÍTULO PRIMEIRO`, as printed.
- **Paragraphs:** in book order, a blank line between them. Paragraph 1 of the source is paragraph 1 of the book, and so on. Write all of a chapter's paragraphs: only chapters on the validator's `PARTIAL_OK` list may stop early.
- **Portuguese lines:** the paragraph's text with markup. You may wrap a long paragraph over several lines: each line break counts as one space.
- **English line:** each paragraph's translation goes on its own line starting `> `, right after the Portuguese.
- **`why:` block:** one `id: text` line per "why this form here" (section 7). Ids are yours to choose; use the word as printed (`põem`), and add a suffix when one word needs different whys (`é-própria`, `é-pacata`).
- **`grammar:` block:** a card id on its own line ending `:`, then one `- old | today | note` row per example from this chapter (section 9).
- **Comments:** a line starting `//` inside the `why:` and `grammar:` blocks is ignored.

### Markup

- **`word{key}`:** the word's entry. No space between the word and `{`. `fi-la{fazer#have-done}` marks the whole hyphenated word.
- **`word{key|why-id}`:** a verb with its why. Every verb needs one; only verbs get one.
- **`[[phrase text|key]]`:** a turn of phrase. Everything inside, spaces and punctuation included, belongs to the phrase. A phrase must start and end on whole words.
- **The same phrase twice in a paragraph:** fine (*Dom Casmurro … Dom Casmurro*), as long as at least one word outside the phrase stands between the two. Two halves of one phrase with only spaces or punctuation between them fail the build: mark it once.
- **A word inside a phrase:** can also carry its own entry: `[[vá{ir#go|vá} lá|vá-lá#phrase]]`. Only do this when the word needs teaching on its own.
- **Punctuation, spaces and dashes:** written as plain text. The build splits them off by itself.
- **Every word gets a key.** Common words (o, de, que…) too: they are tappable, just not underlined. The validator fails on any word without an entry or a phrase.

### Full mini-example

```
label: CAPÍTULO II
title: Do livro
titleEn: About the book

Agora{agora#now} que{que#that} expliquei{explicar#explain|expliquei} o{o#the} título{título#title},
passo{passar#move-on|passo} a{passar-a#move-on} escrever{escrever#write|escrever} o{o#the} livro{livro#book}.
Antes{antes#before} disso{disso#of-that}, porém{porém#however}, digamos{dizer#say|digamos} os{os#the}
motivos{motivo#reason} que{que#that} me{me#me} põem{pôr#put|põem} [[a pena
na mão|a-pena-na-mão#phrase]].
> Now that I have explained the title, I'll move on to writing the book. Before that, though, let me say what reasons put the pen in my hand.

why:
expliquei: Pretérito perfeito, eu: one finished action. He explained the title in chapter 1, and it's done.
passo: Presente, eu: the narrator is telling you what he does next, as he writes.
escrever: Infinitive, after 'passo a': the second verb in a pair stays in its base form.
digamos: Presente do subjuntivo, nós: Portuguese uses the subjunctive for 'let's…'. The narrator invites you in: 'let's say what reasons…'.
põem: Presente, 3rd person plural ('they'): the subject is 'os motivos', the reasons, not people. 'The reasons that put the pen in my hand.'

grammar:
lets-subjunctive:
- digamos os motivos | vamos dizer os motivos | Let's say what the reasons are.
```

- **What the build makes of it:** `["põem","pôr#put",null,"põem"]` for the verb, `["a",null,"a-pena-na-mão#phrase"]`, `[" ",null,"a-pena-na-mão#phrase"]` … for the phrase (the line break inside it becomes a space), `[".",null]` for the full stop.

## 4. Keys

- **Shape:** `lemma#sense`, e.g. `pôr#put`, `criado#servant`, `de-propósito#phrase`. Lower case; spaces become `-`; accents stay.
- **Lemma = the dictionary form:**
  - verbs: the infinitive (`põem` → `pôr`, `fi-la` → `fazer`, `me criei` → `criar`);
  - nouns: the singular (`janelas` → `janela`);
  - adjectives: the masculine singular (`antigas` → `antigo`);
  - spelling: today's spelling, as she would look it up (`tecto` → `teto#ceiling`);
  - names: lower case (`césar#julius-caesar`).
- **Small words keep their own form:** articles, contractions and personal pronouns are looked up as written (`as#the`, `do#of-the`, `lhes#to-them`, `um#a`, `umas#some`).
- **Phrases:** the phrase in its base form plus `#phrase` (`mais-ou-menos#phrase`). A phrase with a second, genuinely different sense gets `#<that sense>` (`de-propósito#on-purpose`).
- **Constructions on a small word:** the `a` of `passo a escrever` is `passar-a#move-on`.
- **Sense:** a short English label of the meaning, lower case with hyphens, no "to" and no articles (`#put`, `#move-on`, `#have-done`, `#little-garden`).
- **A key is permanent.** Never rename, delete or reuse one: Esme's saved cards point at it. If an entry must move (a sense is split, a lemma corrected), add the old key to `src/aliases.json` → new key. An alias never points at another alias, and never shadows a live key.

### One sense or two?

- **Split only when the meaning really differs:** *criado* = servant vs *criado* = raised; *de* = of vs *de* = by (after a passive); *fazer* = to make vs *fazer* + infinitive = to have something done; *antigo* = former vs ancient; *há* = there is vs *há* + time = ago.
- **Same sense, different form:** one entry. *é* and *era* are both `ser#be`; *pintura* and *pinturas* are both `pintura#painting`.
- **When you split:** add the lemma and all its keys to `src/splits.json`. The validator fails on any lemma with two senses that is not listed there, so a person (the reviewer) confirms each split.
- **Reuse before you write.** The rule on `info`, the same as in section 6:
  - **never edit approved chapter 2 entries' text** (Esme approved it);
  - **an existing `info` that begins "Here:"** describes where the entry is first met; it is fine to reuse the entry as it is;
  - **a new `info`** is written to stay true wherever the entry is reused; detail that only fits one occurrence goes in that occurrence's why (verbs) or is left out;
  - **a genuinely different meaning = a new sense** (a new key).

## 5. Find and reuse existing entries

- **Search first, every time:** `cd hub && npm run pt:find -- vexa` (or a lemma, a gloss, an English word: case and accents ignored). It lists matching entries with their kind, gloss, the chapters that use them, aliases, and grammar cards that mention the term.
- **Search the lemma too:** for *pôs*, search `pôr`; for *antigas*, search `antigo`.
- **Grammar cards:** search by topic (`pronoun`, `subjunctive`, `spelling`). Add this chapter's examples to an existing card's `here` rows instead of writing a second card about the same idea.
- **Raw search:** `grep -n '"pôr#' scripts/portuguese/src/dictionary.json`.

## 6. Entries: fields per kind

- **Every entry:** `kind`, `lemma` (as shown to her: `pôr`, `das = de + as`, `fazer + infinitive`), `gloss`.
- **`kind`:**
  - `verb`: any verb form, participles and gerunds included;
  - `word`: nouns, adjectives, adverbs;
  - `common`: articles, prepositions, contractions, pronouns, conjunctions, numbers, very frequent adverbs (tappable, not underlined);
  - `name`: a one-word name of a person, place or book (`César`, `Mata-cavalos`). A name of two or more words (*Dom Casmurro*, *Engenho Novo*, *José Dias*) is marked as a phrase, `[[Engenho Novo|engenho-novo#phrase]]`, with kind `phrase`;
  - `phrase`: turns of phrase, only used inside `[[…]]`.
- **`gloss`:** the meaning **in this context first**, then the other common meanings: `specially · deliberately`. Nouns singular, adjectives as in English. Verbs start with "to": `to put`, `to come · (here) to date from`.
- **`info` (optional):** one or two plain sentences: what it means, what to notice. The rule on `info`, the same as in section 4:
  - **never edit approved chapter 2 entries' text** (Esme approved it);
  - **an existing `info` that begins "Here:"** describes where the entry is first met; it is fine to reuse the entry as it is;
  - **a new `info`** is written to stay true wherever the entry is reused; detail that only fits one occurrence goes in that occurrence's why (verbs) or is left out;
  - **a genuinely different meaning = a new sense** (a new key).
- **`note` (optional):** the short then-and-now line: `Today: 'década'.` Add it whenever usage has changed.
- **`verb` (required for verbs):** `form`, `use`, `ex` (section 7).
- **`modern` (optional, when usage has changed):** `line`, `how`, `ex`, `left`, all four (section 8).

### Worked example: meaning in context (*de propósito*, approved)

```json
"de-propósito#phrase": {
  "kind": "phrase",
  "lemma": "de propósito",
  "gloss": "specially · deliberately",
  "info": "Here: he had the house built specially, as a deliberate plan to copy the house he grew up in (a purpose-built house). The everyday meaning is 'on purpose': Fiz de propósito = I did it on purpose; Não foi de propósito = It wasn't on purpose.",
  "note": "Both meanings are alive today. For this sense Brazilians might also say 'especialmente' or 'sob medida' (made to measure)."
}
```

- **Why it works:** the gloss leads with the sense in this sentence ("specially"), not the textbook one ("on purpose"); the info says what it means *here*, then gives the everyday meaning with two short examples.

## 7. Verbs

- **`gloss`:** the infinitive's meaning in context: `to put`.
- **`verb.form`:** the verb's pattern, true for every occurrence: regular or irregular, and the forms that look unlike the infinitive. `Irregular: ponho, põe, pomos, põem; past pus, pôs.`
- **Why this form here (the chapter's `why:` line), every verb occurrence:**
  - starts with the **form**, tense then person, then a colon: `Presente, 3rd person plural ('they'):`, `Pretérito perfeito, eu:`, `Infinitive, after 'passo a':`, `Past participle, feminine singular:`. The form and person names are listed in section 10, and the build fails a why that doesn't start with one;
  - then **why this form**: who the subject is and why this tense (*põem* is "they" because its subject is *os motivos*);
  - joined pronouns are explained here: `fiz + a → fi-la: the z drops and 'a' becomes 'la'`;
  - one why per occurrence: reuse a why id only if every word of it is true for both places.
- **`verb.use`: how the verb is used:** the forms she'll actually meet and when (*puser* = future subjunctive after *se / quando*), the everyday alternatives (*colocar* for *pôr*), common patterns.
- **`verb.ex`: 2–3 examples** `[Portuguese, English]`: a mix of 1899-style and everyday Brazilian, short, each with a clear English. Mark the point of an example in brackets when it isn't obvious: `(puser: future subjunctive after 'se')`.

### Worked example: *põem* (approved)

The approved sample's text, word for word:

- **Form:** presente · eles/elas. Pôr is irregular: ponho, põe, pomos, põem.
- **Why this form here:** Presente, 3rd person plural ('they'): the subject is 'os motivos', the reasons, not people. 'The reasons that put the pen in my hand.'
- **How it's used:** Pôr is very irregular, and its forms look unlike the infinitive, so you see pôr itself less than its forms: põe (puts), pôs (put, past), punha (used to put), pusesse (if… put), and puser: future subjunctive, used after se / quando / assim que for something that may happen ('se eu puser' = if I put). Brazilians often say 'colocar' instead of pôr in speech.
- **Examples:** Onde você pôs a chave? = Where did you put the key? · Se você puser sal demais, estraga. = If you put in too much salt, it'll be ruined. (puser: future subjunctive after 'se') · Ela põe a mesa todo dia. = She sets the table every day.

With lemma keys, the tense and person moved to the start of the why, and `form` keeps the part that is true for every occurrence:

```json
"pôr#put": {
  "kind": "verb",
  "lemma": "pôr",
  "gloss": "to put",
  "verb": {
    "form": "Irregular: ponho, põe, pomos, põem; past pus, pôs.",
    "use": "Pôr is very irregular, and its forms look unlike the infinitive, so you see pôr itself less than its forms: põe (puts), pôs (put, past), punha (used to put), pusesse (if… put), and puser: future subjunctive, used after se / quando / assim que for something that may happen ('se eu puser' = if I put). Brazilians often say 'colocar' instead of pôr in speech.",
    "ex": [
      ["Onde você pôs a chave?", "Where did you put the key?"],
      ["Se você puser sal demais, estraga.", "If you put in too much salt, it'll be ruined. (puser: future subjunctive after 'se')"],
      ["Ela põe a mesa todo dia.", "She sets the table every day."]
    ]
  }
}
```

```
põem{pôr#put|põem}
why:
põem: Presente, 3rd person plural ('they'): the subject is 'os motivos', the reasons, not people. 'The reasons that put the pen in my hand.'
```

## 8. Then and now

- **When:** the word, form or construction is no longer how a Brazilian says it, or means something else today. Add a short `note` always; add the full `modern` block when there is something to teach.
- **The four parts, all required:**
  - **`line`: how this line would be said today**, in everyday Brazilian Portuguese. Quote the stretch of the sentence where the entry is first met, short enough to stand alone (`…um desejo tão particular que tenho vergonha de…`);
  - **`how`: how the modern expression works**: the pattern(s) she can reuse (*ter vergonha de*, *me dá vergonha*, *ficar com vergonha*);
  - **`ex`: examples**, at least two, everyday Brazilian;
  - **`left`: where the old word survives**: set phrases, regions, formal writing (*passar vexame*; *vexado* = in a hurry in the Northeast).
- **Check regional and usage claims** in a dictionary (Houaiss, Aulete, Michaelis) and note the source in `sources.md` when it is not common knowledge.

### Worked example: *vexa* (approved)

The approved text, word for word:

- **Then and now (note):** Rare today. People say 'me dá vergonha' or 'tenho vergonha de…'.
- **This line in Brazilian Portuguese today:** …um desejo tão particular que tenho vergonha de colocar isso no papel. (or: …que me dá vergonha contar.)
- **How it works:** Today you use the noun vergonha (embarrassment, shame) in fixed patterns: ter vergonha de + verb/noun = to be embarrassed to / ashamed of. Me dá vergonha + verb = it embarrasses me to… (lit. 'it gives me shame'). Ficar com vergonha = to get embarrassed. Que vergonha! = how embarrassing! / shame on you! The verb envergonhar (me envergonha) exists but sounds formal.
- **Examples:** Tenho vergonha de cantar. = I'm embarrassed to sing. · Me dá vergonha falar em público. = Speaking in public embarrasses me. · Ela ficou com vergonha. = She got embarrassed. · Não tenha vergonha! = Don't be shy!
- **Where the old word survives:** Vexar itself is gone from speech, but its family lives on: vexame (an embarrassing scene) is everyday Brazilian, especially 'passar vexame' = to embarrass yourself ('Passei o maior vexame na festa'). In the Northeast, 'vexado' means 'in a hurry'.

In `src/dictionary.json` this is `vexar#embarrass`, with `"modern": { "line": …, "how": …, "ex": […], "left": … }` holding exactly the text above.

## 9. Grammar cards

- **One idea per card.** Never list forms without saying how they differ. *o / a* vs *lhe* (which pronoun) and where the pronoun goes are two cards.
- **Fixed template, always in this order** (the JSON keys, in this order):
  1. `title`: the idea in a few words: `Which pronoun? o / a vs lhe`;
  2. `short` (**In one line**): one to three bullets;
  3. `what` (**What it is**);
  4. `build` (**How to build it**): `intro` plus a two-column table of `rows`;
  5. the chapter's `here` rows (**In this chapter**): `old | today | note`, written in the chapter source, not in the card;
  6. `today` (**How Brazilians say it today**);
  7. `ex` (**Examples**): at least two `[Portuguese, English]`;
  8. `watch` (**Watch out**).
- **Bullets, never prose.** Every text section is a list of `[bold lead, rest]`. The lead is never empty: `"lhe"`, `"Quick test:"`, `"Ask 'to whom?'"`. Old → modern pairs go in the bold lead or in the table.
- **`here` rows:** the old form exactly as in the book, today's Brazilian version, and a short note saying what to notice (`a = the house: direct (I had IT built). -la because fiz ends in z.`).
- **Research the facts.** Spelling reforms (1943, 2009), which words pull a pronoun in front of the verb, regional usage: check them in a grammar or dictionary and add the source to `sources.md` under the card's id.

### Worked example: the pronoun card (approved)

```json
"pronoun-which": {
  "id": "pronoun-which",
  "title": "Which pronoun? o / a vs lhe",
  "short": [
    ["o / a", " = him, her, it: the thing the verb acts on directly."],
    ["lhe", " = TO him, TO her, TO it: the person something is given or said to."],
    ["-lo, -la, -no, -na", " are just o / a with a different spelling after some verb endings."]
  ],
  "what": [
    ["Direct object:", " the verb acts straight on it. I saw HER, I built IT → o / a / os / as."],
    ["Indirect object:", " something goes TO it. I gave a book TO HER → lhe / lhes."],
    ["me, te, nos", " do both jobs: me = me or to me."]
  ],
  "build": {
    "intro": "The full set:",
    "rows": [
      ["me", "me · to me"], ["te", "you · to you"], ["o / a", "him, it / her, it (direct)"],
      ["os / as", "them (direct)"], ["lhe", "to him, her, it, you (indirect)"], ["lhes", "to them (indirect)"],
      ["nos", "us · to us"],
      ["-lo / -la", "o / a after -r, -s, -z (the letter drops): fazer + o → fazê-lo, fiz + a → fi-la"],
      ["-no / -na", "o / a after a nasal ending: põem + o → põem-no"]
    ]
  },
  "today": [
    ["Him / her / it:", " ele / ela, or nothing at all. Vi ela. Comprei."],
    ["To him / to her:", " pra ele / pra ela. Dei pra ela."],
    ["lhe for 'you':", " in some regions. Eu lhe ajudo = I'll help you."],
    ["Writing:", " o / a / lhe are all still used."]
  ],
  "ex": [
    ["Eu a vi ontem. / Vi ela ontem.", "I saw her yesterday (written / spoken). Direct."],
    ["Eu lhe dei o livro. / Dei o livro pra ela.", "I gave her the book (written / spoken). Indirect."],
    ["Vou comprá-lo.", "I'm going to buy it (comprar + o)."],
    ["Eles me ligaram.", "They called me."]
  ],
  "watch": [
    ["Ask 'to whom?'", " If that question fits, use lhe. If not, use o / a."],
    ["Quick test:", " could you say 'a ele' (to him)? → lhe. Just 'ele'? → o."],
    ["nos has two meanings:", " 'us', or em + os = 'in the'."]
  ]
}
```

And its rows in chapter 2's source:

```
pronoun-which:
- fi-la construir | mandei construir (ela) | a = the house: direct (I had IT built). -la because fiz ends in z.
- imprimi-lo | colocar isso no papel | o = the wish: direct (to print IT). -lo because imprimir ends in r.
- dando-lhe o mesmo aspecto | dando a ela o mesmo aspecto | lhe = TO the new house: indirect (giving the look TO it).
- as indicações que lhes fiz | que dei pra eles | lhes = TO the builder and painter: indirect.
- pássaros que as tomam | que seguram elas | as = the garlands: direct (they hold THEM).
```

- **Note the rest strings start with a space** (`" = him, her, it…"`): the lead and the rest are shown run together.

## 10. Wording

- **Never "Machado does X".** Write "the book (1899)" or "1890s Portuguese": `In 1899 Portuguese, 'de' could mean 'by'…`. Name the author only as **"Machado de Assis (the author)"**. The validator fails any other "Machado" in our English.
- **No cross-reference chatter.** Not "appears two sentences later", "see the last paragraph", "as we saw". Each note stands on its own. (The "Appears in" list is generated; never write it by hand.)
- **Plain English for a B1 learner.** Short sentences, everyday words.
- **Define a grammar term the first time an entry or card uses it**, in brackets or after a colon: `Gerúndio (-ndo = '-ing')`, `particípio (past participle)`, `Indirect object: something goes TO it`.
- **Form names, always these, spelled exactly so:** Presente · Pretérito perfeito · Imperfeito · Mais-que-perfeito · Futuro · Futuro do pretérito (conditional) · Presente do subjuntivo · Imperfeito do subjuntivo · Futuro do subjuntivo · Imperativo · Infinitive · Personal infinitive · Gerúndio · Past participle. A verb's why must start with one of them (the build checks): `Presente`, never `Present`.
- **Person labels, in the approved whys' style, always these:**
  - **eu** and **nós** for the 1st person: `Presente, eu:`, `Presente do subjuntivo, nós:`;
  - **3rd person singular** for você / ele / ela / it, and **3rd person plural** for vocês / eles / elas, adding the English pronoun in brackets when it helps: `Presente, 3rd person plural ('they'):`;
  - **tu / vós** (rare in the book): `2nd person singular ('tu')`, `2nd person plural ('vós')`;
  - participles name gender and number instead: `Past participle, feminine singular:`.
- **No placeholders.** `TODO`, `TBD`, `???` fail the build or the validator.

## 11. Paragraph English

- **A careful, natural literary translation** of the whole paragraph, in good modern English: faithful to the meaning and tone, not word for word (`fi-la construir de propósito` → "I had it built specially").
- **Keep names and places** as in the text (Engenho Novo, Rua de Mata-cavalos). Keep the narrator's irony and asides.
- **Dialogue:** the book's `--` dashes become quotation marks in English.
- **Consistent with the entries:** if the gloss says "specially", the English should not say "on purpose".

## 12. Build, validate, hand over

- **Build:** `cd hub && npm run pt:build`. It prints every problem with file and line, and writes nothing until there are none.
- **Validate:** `cd hub && npx vitest run src/portuguese src/ui/portuguese`. `src/portuguese/content.validate.test.ts` checks:
  - the generated files are exactly a fresh build;
  - chapter number, Roman label and title against `book.txt`; `book.json` `annotated` against `EXPECTED_ANNOTATED` (extend it when you add chapters);
  - every paragraph's tokens rebuild the book's text exactly, with the page map's page;
  - every annotated chapter is complete (except chapters on `PARTIAL_OK`) and every word has an entry;
  - every key, why, grammar id and alias resolves; every verb occurrence has a why starting with its form;
  - lemmas with two senses are confirmed in `splits.json`;
  - required fields: verbs (`form`, `use`, ≥2 examples), then-and-now (all four parts, ≥2 examples), grammar cards (every section, bold leads);
  - wording lint (author name, cross-reference chatter, placeholders).
- **Partial chapters:** `PARTIAL_OK` in the validator lists chapters allowed to stop early. It holds `[2]` only until chapter 2 is finished (Task 3), then it must be empty.
- **Checklist before the reviewer:**
  - searched `pt:find` for every new entry's word and lemma;
  - every new sense split added to `splits.json`, every moved key to `aliases.json`;
  - each why names the form and says why *here*;
  - each then-and-now has all four parts and its claims checked;
  - each new grammar card follows the template and its facts are in `sources.md`;
  - read the chapter's English aloud: natural, faithful, consistent with the glosses;
  - build and validator pass.
