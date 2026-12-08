# Portuguese reader: annotate chapters 1–20, Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Chapters I–XX of *Dom Casmurro* fully annotated in the reader, each following Esme's annotation rules, with correct text and page numbers. Ready for her spot-check before Core merges `portuguese-reader`.

**Architecture:**
- Annotators write a human-friendly **source** per chapter. A build script turns those sources into the app's content files: tokens, dictionary chunks, occurrences, page numbers.
- A validator (a vitest test) blocks anything broken.
- An independent reviewer agent checks each batch against the annotation guide before it counts as done.

**Tech Stack:** Node scripts (TS via `tsx` if already a dev dependency, else plain `.mjs`), vitest, the existing Swift typesetter for the PDF and page map.

**Spec:** `docs/superpowers/specs/2026-12-03-portuguese-reader-design.md`. Section 6 has the annotation rules, section 7 the pipeline and keys. The phase 1 plan (`2026-12-03-portuguese-reader-phase1.md`) defines the content types in `hub/src/portuguese/content.ts`. Those types are fixed: the app must not need code changes.

## Global Constraints

- **Rules:** every rule in spec section 6, applied to every entry. The guide (Task 2) restates them with worked examples from the approved sample.
- **Each thing once:** every word, verb, turn of phrase and grammar point is written once, book-wide. Later chapters reuse existing entries, and a new entry is made only for a genuinely different sense.
- **Keys:**
  - Keys are `lemma#sense`, e.g. `pôr#put` or `criado#servant`.
  - The phase 1 fixture used surface-form keys (`põem#put`). Each of those moves to a lemma key, and the old key goes into `aliases.json` so cards already saved never break. The validator checks that every alias resolves.
- **Fixed content shape:** the content types in `hub/src/portuguese/content.ts` don't change. If one must, stop and report it.
- **Text accuracy:** the book's text keeps its own 1899 spelling. Each correction against a reliable edition is listed in `scripts/portuguese/fixes.md`, with its source.
- **Page numbers:** page numbers must match the PDF in her Downloads. If corrections change the text, rebuild the PDF and the page map together. Keep her previous PDF as `Dom Casmurro - Machado de Assis (old).pdf`.
- **Size:** every generated JS chunk stays under 2 MB (`pwa.test.ts`).
- **Wording:**
  - Never "Machado does X". Write "the book (1899)" or "1890s Portuguese".
  - No cross-reference chatter.
  - Meaning in context first.
  - Plain English for a B1 learner.
- **Grammar cards:**
  - fixed template;
  - bullets with a bold lead;
  - one idea per card;
  - facts researched, with sources cited in `scripts/portuguese/sources.md`.

## Review Focus

1. **The same word in two senses:** the build must never silently merge them. The validator flags any lemma that has more than one sense, so a human can confirm the split.
2. **Saved cards from the phase 1 fixture keys:** after the key migration, every old key still resolves (test).
3. **Tokens must rebuild the paragraph text exactly:** the tokens of every paragraph, joined together, must equal the source paragraph, including spacing and punctuation (test).
4. **Phrase spans:** a phrase span crossing punctuation or a line break builds correctly (test).
5. **Chapter numbering:** chapters 1–20 are numbered 1–20, with the right Roman label and title, and `book.json` `annotated` is `[1..20]` (test).

---

### Task 1: Source text and page map for chapters 1–20

**Files:**
- Create:
  - `scripts/portuguese/extract.py`, `scripts/portuguese/typeset_map.swift` (moved from the job scratch folder `/Users/esme/.claude/jobs/54f16217/tmp/scripts/`);
  - `scripts/portuguese/book.txt` (the corrected text, `H|` / `P|` lines);
  - `scripts/portuguese/fixes.md`;
  - `scripts/portuguese/page_map.json`.
- Modify: her PDF in `~/Downloads` (rebuilt; the old one kept as `(old)`).

- [ ] Check every heading and paragraph of chapters I–XX against Wikisource (pt) *Dom Casmurro*, with Domínio Público as the fallback. Fix:
  - the heading `VI / O ADMINISTRADOR INTERINO` → `XVI`;
  - `E TEMPO` → `É TEMPO` (if the edition confirms it);
  - "Um dia. há" → "Um dia, há";
  - "nos blocos" → "nos bicos";
  - any other slip.
  Log each fix with its source URL. Spelling differences between editions are not slips; keep the EPUB's 1899 spelling.
- [ ] Rebuild the PDF and `page_map.json` with `typeset_map`. Then check:
  - the chapter count is still 146 + 2 missing headings (148 after LXXXIX and CXII are restored, so do them now from the edition);
  - chapter 2 is on pages 5–7.
- [ ] Commit `content(portuguese): corrected source text, fixes log, page map`.

### Task 2: Annotation guide, source format, build script, validator, key migration

**Files:**
- Create:
  - `scripts/portuguese/ANNOTATION-GUIDE.md`;
  - `scripts/portuguese/build.mjs` (or `.ts`);
  - `scripts/portuguese/src/chapters/NNN.md`, the per-chapter source;
  - `scripts/portuguese/src/dictionary.json`;
  - `scripts/portuguese/src/grammar.json`;
  - `hub/src/portuguese/content.validate.test.ts`.
- Modify: `hub/src/portuguese/content/**` (generated), `hub/package.json` (script `pt:build`).

**Source format (decided):**
- Each chapter source holds:
  - its heading;
  - paragraphs written as text with inline markup, `word{key}` and `[[phrase text|key]]`, with `{key|why}` for a per-occurrence "why this form here" (the why text lives in the chapter's `why:` block);
  - each paragraph's English on its own `> ` line;
  - a `grammar:` block listing `id` plus its `here` rows.
- Unmarked words are plain text.
- Entries live in one `dictionary.json` keyed by `lemma#sense`. The build splits it into the app's per-letter chunks.

**Build:**
- Tokenises the markup into `Token[]`, exactly as the reader expects. Phrase tokens are `[text, null, phraseKey]`.
- Fills `page` from `page_map.json` and `words` from the text.
- Writes `occurrences.json`.
- Sets `book.json.annotated`.

**Validator (vitest):**
- Review Focus 1–5.
- Every key, why, grammar and alias resolves.
- Required fields per kind:
  - a verb needs `form`, `use`, and `ex` with ≥2 examples;
  - `modern` needs `line`, `how`, `ex` and `left`;
  - a grammar point needs every template section, and each bullet needs a non-empty bold lead.
- Lint: no "Machado" unless it appears as "Machado de Assis (the author)".

- [ ] Write the guide from spec section 6, with worked examples copied from the approved sample's entries (põem, vexa, de propósito, the pronoun card).
- [ ] Convert the current fixture into the source format with lemma keys. Add old fixture keys → new keys to `aliases.json`. The build output must render chapter 2 paragraphs 1–5 exactly as before (snapshot the token text).
- [ ] Write the validator and the build, then run `npm run pt:build && npx vitest run src/portuguese`. Expected: PASS.
- [ ] Commit `tools(portuguese): annotation guide, source format, build and validator`.

### Tasks 3–6: Annotate in batches

| Task | Chapters |
|---|---|
| 3 | I, II (finish ¶6–9), III, IV, V |
| 4 | VI–X |
| 5 | XI–XV |
| 6 | XVI–XX |

For each batch:
- [ ] The annotator reads `ANNOTATION-GUIDE.md` and the current `dictionary.json` and `grammar.json`, then writes the chapter sources. Existing entries are reused, and new entries and grammar cards are added. Every paragraph gets a careful English translation.
- [ ] Run `npm run pt:build && npx vitest run src/portuguese`. Expected: PASS.
- [ ] The independent reviewer (a separate agent) checks the batch against the guide and spot-checks the English and the facts. Fix until approved.
- [ ] Commit `content(portuguese): annotate chapters X–Y`.

### Task 7: Check it like Esme would, then hand it over

- [ ] Run the full `npm test` and `npm run build`. Check the chapter chunks stay under 2 MB.
- [ ] Drive it in Chrome on a local dev server with test data. Read chapters 1, 8 and 18 (the longest), tap a verb, a then-and-now word and a phrase, and open a grammar card. Look at it at laptop and phone width.
- [ ] Push the branch. Give Esme a local link to spot-check, plus a short list of what to look at.
