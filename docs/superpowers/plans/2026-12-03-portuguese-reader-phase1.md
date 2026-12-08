# Portuguese reader: Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `/portuguese` section in Esme World where one annotated *Dom Casmurro* chapter a day is read with tappable words, a details panel, saving, page numbers and progress. Finishing the day ticks her linked "Portuguese" habit.

**Architecture:** Annotated chapters are bundled JSON, loaded per chapter through a non-eager `import.meta.glob` (each one is its own precached chunk). Her data lives in the synced `prefs` table under a `pt:` prefix (no Dexie bump). Pure rules go in `hub/src/portuguese/` (domain), reads and writes in `hub/src/data/portugueseRepo.ts`, and UI in `hub/src/ui/portuguese/`. Phase 1 ships the code with Capítulo II as the content fixture. Annotating chapters 1–20 is a separate plan (the annotation pipeline).

**Tech Stack:** React 18, TypeScript, Vite, Dexie (fake-indexeddb in tests), vitest + Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-03-portuguese-reader-design.md` (read sections 4–7 and 9 before starting). Visual reference: the canvas board "★ THE DESIGN" (https://claude.ai/artifact/CVXgbb6MT15CWxAq37zLGo#artboard-Sample). Its `Sample.dc.html` holds the exact Capítulo II paragraphs 1–5, entries, verb and modern teaching, and grammar cards used as the fixture in Task 1. Ask the controller for the file; it lives in the job scratch folder.

## Global Constraints

- Route `/portuguese`, label "Portuguese", NAV group 2 right after Mind; **not** an `AREA_IDS` entry.
- Section colour ipê pink `#d9a6d9`, text on it `#2d3f83`; phrase underline `#bf6564` 2px; everything else from VISUAL-LANGUAGE.md Ipanema values. System font.
- Icon: `hub/src/assets/icons/portuguese.svg` = a **magenta placeholder** square until Esme approves the ipê flower drawing.
- Prefs row ids start `pt:`; device-only UI state goes in localStorage keys starting `esmeworld.pt.`.
- Never untick a habit tick the reader did not make. Never lose a saved item (saves are immediate `db.prefs.put`, no debounce).
- No eager import of all chapters; every generated JS chunk under 2 MB (`pwa.test.ts`).
- e2e text uses the fixture chapter only (public domain), with fictional habit names.
- Copy: no guilt wording, no red counts.

## Review Focus

1. **Midnight while the page is open:** "today" is computed per action (`todayISO()` at the moment of the write), never cached from page load. A chapter finished at 00:05 counts for the new day. Test in Task 3.
2. **Two devices:** device A finishes ch 3 while B still says ch 2. Merging keeps the highest `lastFinished`, never lower. Test in Task 4.
3. **A chapter not annotated yet** (beyond the shipped files): the page shows "This chapter is on its way" with the chapter number, never a crash or blank. Test in Task 6.
4. **Linked habit deleted, binned or archived:** tick sync silently does nothing, and the link shows "Link your Portuguese habit" again. Test in Task 4.
5. **Hand tick then un-finish:** she ticked the habit herself, then the reader's day becomes un-done; the hand tick stays. Test in Task 4.

---

### Task 1: Content types, fixture chapter and loader

**Files:**
- Create: `hub/src/portuguese/content.ts`, `hub/src/portuguese/content/chapters/002.json`, `hub/src/portuguese/content/dictionary/c.json` (+ other letters the fixture needs), `hub/src/portuguese/content/grammar.json`, `hub/src/portuguese/content/occurrences.json`, `hub/src/portuguese/content/aliases.json`, `hub/src/portuguese/content/book.json`
- Test: `hub/src/portuguese/content.test.ts`

**Interfaces:**
- Produces (in `content.ts`):
  - `type EntryKind = "verb" | "word" | "common" | "name" | "phrase"`
  - `type Bullet = [bold: string, rest: string]`; `type Example = [pt: string, en: string]`
  - `interface Entry { key: string; kind: EntryKind; lemma: string; gloss: string; info?: string; note?: string; verb?: { form: string; use: string; ex: Example[] }; modern?: { line: string; how: string; ex: Example[]; left?: string } }`
  - `type Token = [text: string, entry: string | null, phrase?: string | null, why?: string]`. `why` is a key into `Chapter.why` (the per-occurrence "Why this form here").
  - `interface Paragraph { tokens: Token[]; en: string; page: number; words: number }`
  - `interface Chapter { n: number; label: string; title: string; titleEn: string; pages: [number, number]; paragraphs: Paragraph[]; why: Record<string, string>; grammar: { id: string; here: [old: string, now: string, note: string][] }[] }`
  - `interface GrammarPoint { id: string; title: string; short: Bullet[]; what: Bullet[]; build: { intro: string; rows: [string, string][] }; today: Bullet[]; ex: Example[]; watch: Bullet[] }`
  - `interface Book { chapters: number; pages: number; annotated: number[] }` (`book.json`: `{ chapters: 148, pages: 308, annotated: [2] }`)
  - `loadChapter(n: number): Promise<Chapter | null>` (null when not annotated)
  - `loadEntry(key: string): Promise<Entry | null>` (resolves aliases first; dictionary chunk = first letter of the key, lower-cased, accents stripped; `_` keys in `common.json`)
  - `loadGrammar(): Promise<Record<string, GrammarPoint>>`
  - `occurrencesOf(key: string): Promise<[chapter: number, para: number][]>`
  - `BOOK: Book`

- [ ] **Step 1: Write the fixture.** Convert the sample's Capítulo II paragraphs 1–5 into `002.json`, the entries into the dictionary files (keys `lemma#sense`, e.g. `criado#servant`, `pôr#put`), the five grammar cards into `grammar.json`, and occurrences for ch 2. The text, translations, verb and modern teaching are copied exactly from `Sample.dc.html`; nothing new is written. Pages `[5, 7]`, paragraph pages all 5, words `[23, 119, 34, 16, 58]`.
- [ ] **Step 2: Write the failing tests** in `content.test.ts`:
  - `loadChapter(2)` → `label === "CAPÍTULO II"`, `paragraphs.length === 5`, `pages` deep-equals `[5, 7]`.
  - `loadChapter(3)` → `null`.
  - **validator:** every token's entry key resolves through `loadEntry`; every phrase key resolves; every `why` key exists in `chapter.why`; every `grammar[].id` exists in `loadGrammar()`.
  - `loadEntry("põem#put").verb.form` contains `"eles/elas"`.
  - an alias in `aliases.json` (`"old#x": "pôr#put"`) resolves.
- [ ] **Step 3: Run** `cd hub && npx vitest run src/portuguese/content.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 4: Implement `content.ts`** with `import.meta.glob("./content/chapters/*.json")` and `import.meta.glob("./content/dictionary/*.json")`, both **non-eager**, and with module-level caches.
- [ ] **Step 5: Run the test.** Expected: PASS. Then run `npm run build` and `npx vitest run src/pwa.test.ts`. Expected: PASS, and chapter 2 is its own chunk.
- [ ] **Step 6: Commit** `feat(portuguese): content format, Capítulo II fixture and loader`.

### Task 2: `pt:` prefs rows

**Files:**
- Create: `hub/src/portuguese/rows.ts`
- Modify: `hub/src/reminders/duePrefs.ts:112-120` (union + `validPrefs` branch)
- Test: `hub/src/portuguese/rows.test.ts`

**Interfaces:**
- Produces:
  - `PT_PREFIX = "pt:"`
  - `PtProgressRow { id: "pt:progress"; lastFinished: number; updatedAt?: number }`
  - `PtDayRow { id: \`pt:day:${ISODate}\`; date: ISODate; finished: number[]; cardsDone: boolean; tickedByReader: boolean; updatedAt?: number }`
  - `PtCardRow { id: \`pt:card:${string}\`; kind: "vocab" | "phrase" | "grammar" | "conjugation"; ref: string; chapter: number; para: number; quote?: string; savedAt: number; removed?: boolean; srs?: unknown; updatedAt?: number }` (`ref` = entry key, grammar id, or phrase anchor text)
  - `PtLinkRow { id: "pt:link"; habitId: string | null; suggested?: boolean; updatedAt?: number }`
  - `PtFlagRow { id: \`pt:flag:${string}\`; ref: string; chapter: number; para: number; note: string; at: number; updatedAt?: number }`
  - `type PtRow`, `isPtRowId(id: unknown): boolean`, `validPtRow(r: unknown): r is PtRow`
  - `cardId(kind, ref): string` = `pt:card:${kind}:${ref}` (deterministic, so saving twice is one row)

- [ ] **Step 1: Write the failing tests:**
  - each row shape validates;
  - `pt:day:2026-13-40` is rejected;
  - a `PtCardRow` with `kind: "other"` is rejected;
  - a `quote` over 500 chars is rejected; a `note` over 1000 chars is rejected;
  - `validPrefs({ id: "pt:progress", lastFinished: 2 })` → true;
  - `validPrefs({ id: "pt:nope" })` → false;
  - `cardId("vocab", "criado#servant")` → `"pt:card:vocab:criado#servant"`.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement** `rows.ts`, and add `if (isObj(r) && isPtRowId(r.id)) return validPtRow(r);` plus `PtRow` to the `PrefsRow` union in `duePrefs.ts`.
- [ ] **Step 4: Run** `npx vitest run src/portuguese src/reminders`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(portuguese): synced pt: prefs rows`.

### Task 3: Daily rules (pure)

**Files:**
- Create: `hub/src/portuguese/daily.ts`
- Test: `hub/src/portuguese/daily.test.ts`

**Interfaces:**
- Consumes: Task 2 row types.
- Produces:
  - `nextChapter(progress: PtProgressRow | undefined): number` (= `lastFinished + 1`, min 1, max 148)
  - `canOpen(n: number, progress): boolean` (n ≤ nextChapter; read ahead is just finishing and moving on)
  - `dayDone(day: PtDayRow | undefined, dueCount: number): boolean` (≥1 chapter in `finished` **and** (`cardsDone` or `dueCount === 0`))
  - `readerDoneDays(days: PtDayRow[]): Set<ISODate>`
  - `minutesLeft(chapter: Chapter, fromPara: number): number` (= max(1, round(words from `fromPara` to the end / 120)))

- [ ] **Step 1: Write the failing tests:**
  - `nextChapter(undefined) === 1`; `nextChapter({ lastFinished: 148 }) === 148`.
  - `dayDone({ finished: [3], cardsDone: false }, 0)` → true; `(…, 4)` → false; `({ finished: [], cardsDone: true }, 0)` → false.
  - Reading three chapters in one day gives one done day (`readerDoneDays` size 1).
  - **Review Focus 1:** a row dated `2026-12-04` written at 00:05 is a separate day from `2026-12-03`.
  - `minutesLeft(fixtureCh2, 0) === 2` (250 words / 120 → 2).
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(portuguese): daily chapter and day-done rules`.

### Task 4: Repo: progress, saving, flags, habit link and tick

**Files:**
- Create: `hub/src/data/portugueseRepo.ts`
- Test: `hub/src/data/portugueseRepo.test.ts`

**Interfaces:**
- Consumes: `tickItem` / `untickItem(id, ISODate)` (`data/repo.ts:227,248`), `isHabit` (`domain/habits.ts`), `todayISO()` (`domain/dates.ts`), Task 2 and Task 3.
- Produces:
  - `readPt(): Promise<{ progress?: PtProgressRow; days: PtDayRow[]; cards: PtCardRow[]; link?: PtLinkRow }>`
  - `finishChapter(n: number, today = todayISO()): Promise<void>`: sets `lastFinished = max(old, n)` (newest row read inside one transaction), adds n to that day's `finished`, then calls `syncHabitTick(today)`
  - `unfinishChapter(n: number, today = todayISO()): Promise<void>`
  - `saveCard(kind, ref, chapter, para, quote?)` and `unsaveCard(kind, ref)`, which sets `removed: true` (never deletes)
  - `flagEntry(ref, chapter, para, note)`
  - `suggestHabitLink(): Promise<void>`: only when there's no link row; picks the one live habit whose title matches `/portugu[eê]s/i`; writes `suggested: true`
  - `setHabitLink(habitId: string | null)`
  - `syncHabitTick(today: ISODate): Promise<void>`: if `dayDone` and the habit isn't ticked today → `tickItem` + set `tickedByReader: true`. If not done and `tickedByReader` → `untickItem` + set it false. Otherwise no change.

- [ ] **Step 1: Write the failing tests** (fake-indexeddb; seed a habit item "Portuguese" with `perWeek: 5`):
  - `finishChapter(1)` → `lastFinished === 1`, and the habit's `doneDates` include today.
  - Saving the same card twice → one row; `unsaveCard` → `removed: true`, and the row still exists.
  - **Review Focus 2:** with `lastFinished: 3` stored, `finishChapter(2)` leaves it at 3.
  - **Review Focus 5:** hand-tick the habit, then `finishChapter(1)` + `unfinishChapter(1)` → the hand tick is still there.
  - Reader tick then `unfinishChapter` → the tick is removed.
  - **Review Focus 4:** link to a binned habit → `syncHabitTick` doesn't throw and changes nothing.
  - `suggestHabitLink` with two matching habits → no link (ambiguous); with one → linked, `suggested: true`; with an existing link row → unchanged.
- [ ] **Step 2: Run** `npx vitest run src/data/portugueseRepo.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, following `dailyRoutineRepo.ts`: read the newest row and change only your own fields inside a `db.transaction("rw", db.prefs, db.items, …)`.
- [ ] **Step 4: Run the tests.** Expected: PASS. Also run `npx vitest run src/data` (no regressions).
- [ ] **Step 5: Commit** `feat(portuguese): repo for progress, saved cards, flags and the linked habit`.

### Task 5: Reader component

**Files:**
- Create: `hub/src/ui/portuguese/Reader.tsx`, `hub/src/styles/portuguese.css`
- Test: `hub/src/ui/portuguese/Reader.test.tsx`

**Interfaces:**
- Consumes: `Chapter`, `minutesLeft`.
- Produces: `<Reader chapter={Chapter} selected={string | null} onPick={(sel: { key: string; phrase: boolean; text: string; para: number; why?: string }) => void} onFinished={() => void} finished={boolean} />`.

- [ ] **Step 1: Write the failing tests:**
  - Every token with an entry renders as a `button` whose name is its text; tokens without an entry render as plain text.
  - Phrase tokens have class `pt-phrase`; common words have `pt-common` (no underline).
  - Clicking "fi-la" calls `onPick` with its fixture entry key and the 0-based index of the paragraph it's in.
  - "English for this paragraph" toggles the `en` text.
  - The header shows "Page 5 of 308 · this chapter: pages 5–7" and "Paragraph 1 of 5 · about 2 min left".
  - A "— p. N —" marker appears only where a paragraph's page differs from the previous one (fixture: one marker, before ¶1).
  - "Finished chapter" appears once the last paragraph is in view (mock IntersectionObserver) and calls `onFinished`; when `finished` it reads "Finished ✓".
  - Scroll position is saved to `localStorage["esmeworld.pt.pos.2"]` as a paragraph index and restored on mount.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement.** The current paragraph = the topmost paragraph intersecting the viewport (IntersectionObserver). Styles in `portuguese.css`, values from Global Constraints.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(portuguese): tappable reader with page numbers and progress`.

### Task 6: Details panel and grammar cards

**Files:**
- Create: `hub/src/ui/portuguese/DetailsPanel.tsx`, `hub/src/ui/portuguese/GrammarCard.tsx`
- Test: `hub/src/ui/portuguese/DetailsPanel.test.tsx`

**Interfaces:**
- Consumes: `loadEntry`, `loadGrammar`, `occurrencesOf`, `BOOK`, `PtCardRow`, repo `saveCard` / `unsaveCard` / `flagEntry`.
- Produces: `<DetailsPanel pick={Pick | null} chapter={Chapter} unlockedUpTo={number} cards={PtCardRow[]} onClear={() => void} />`. With `pick` null it shows "Grammar in this chapter" (one `GrammarCard` per `chapter.grammar`).

- [ ] **Step 1: Write the failing tests:**
  - **verb (põem):** headings "Why this form here" (text from `chapter.why`), "How it's used", "Examples" with 3 items; a "Conjugation is hard" button → `saveCard("conjugation", key, …)`.
  - **modern (vexa):** "This line in Brazilian Portuguese today", "How it works", "Where the old word survives".
  - **Appears in:** lists occurrences in chapters ≤ `unlockedUpTo` as "ch 2 ¶2", and counts later ones as "…and N more times later in the book". With none later, no line.
  - **Save:** "Save to Vocab" toggles to "Saved ✓" (phrases: "Save to Turns of phrase").
  - **"This looks wrong":** opens a note box; saving calls `flagEntry`.
  - **GrammarCard:** the title and the "In one line" bullets show with bold leads. "Learn more" reveals What it is / How to build it (table rows) / In this chapter (old → new in bold) / How Brazilians say it today / Examples / Watch out. "Save to Grammar" → `saveCard("grammar", id, …)`.
  - **Review Focus 3:** `pick` whose entry fails to load → "We couldn't load this word. It's been noted." and no crash.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement**, matching the canvas look.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(portuguese): details panel, verb and modern teaching, grammar cards`.

### Task 7: Highlight-to-translate

**Files:**
- Create: `hub/src/ui/portuguese/SelectionTranslate.tsx`
- Modify: reuse anchor helpers from `hub/src/journal/highlights.ts` (`describeAnchor`, `locateAnchor`): import them, don't fork.
- Test: `hub/src/ui/portuguese/SelectionTranslate.test.tsx`

**Interfaces:**
- Produces: `<SelectionTranslate root={RefObject<HTMLElement>} chapter={Chapter} onShow={(r: { phraseKey?: string; words: { text: string; gloss: string }[]; en: string; quote: string; para: number }) => void} />`

- [ ] **Step 1: Write the failing tests:**
  - Selecting "de espaço a espaço" overlaps the phrase → `onShow` gets `phraseKey`.
  - Selecting "grandes pássaros" (no phrase) → `words` with both glosses, plus the paragraph's `en`.
  - The "Translate" pill appears 6px under the selection (existing Highlights pill style) and is hidden for empty or cross-paragraph selections.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement.** The details panel shows the result, with "Save to Turns of phrase" → `saveCard("phrase", quote, chapter, para, quote)`.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(portuguese): highlight any phrase to translate and save it`.

### Task 8: The page: folder, top strip, steps, route and nav

**Files:**
- Create: `hub/src/ui/portuguese/PortuguesePage.tsx`, `hub/src/ui/portuguese/FolderColumn.tsx`, `hub/src/ui/portuguese/TopStrip.tsx`, `hub/src/ui/portuguese/SavedList.tsx`, `hub/src/ui/portuguese/usePortuguese.ts`, `hub/src/assets/icons/portuguese.svg` (magenta placeholder)
- Modify: `hub/src/ui/areas.ts` (NAV entry `{ id: "portuguese", label: "Portuguese", path: "/portuguese", icon, tile: "#d9a6d9", group: 2 }` after Mind), `hub/src/App.tsx` (lazy route), `hub/src/ui/areas.test.ts`, `hub/src/ui/Sidebar.test.tsx`, `hub/e2e/phone.spec.ts:204` (13 → 14)
- Test: `hub/src/ui/portuguese/PortuguesePage.test.tsx`

**Interfaces:**
- Consumes: everything above; `rowStatus` (`journal/rows.ts`), `<Streak week n />`, `sessions(it, today)` and `HABIT_WORDS.session` (`domain/habits.ts`), `useDbChanges` (`ui/journal/useJournalKey.ts`), `JournalSheet` (phone panel).
- Produces: `usePortuguese(): { pt: Awaited<ReturnType<typeof readPt>>; chapter: Chapter | null; loading: boolean }`, which re-reads on `useDbChanges`.

- [ ] **Step 1: Write the failing tests:**
  - **Folder:** Read · ch N, Vocab (n), Turns of phrase (n), Grammar (n), Conjugations (n); counts exclude `removed`.
  - **Collapse:** « collapses the folder to R / V / G / C buttons, saved to `localStorage["esmeworld.pt.folder"]` and restored.
  - **Tabs:** `?tab=vocab` etc. switch to `SavedList` (phase 1: a list of saved items with their sentence, unsave, and a "Practice comes next" note).
  - **Top strip with a linked habit:** "Portuguese · {done} of {planned} this month" from `sessions`, plus `<Streak>` from the habit's `doneDates`.
  - **Top strip with no link:** "Link your Portuguese habit" with a habit picker → `setHabitLink`.
  - **Steps row:** "① Read today's chapter" / "② No cards due yet" (phase 1).
  - **Finished chapter** → `finishChapter(n)`; the next chapter opens ("Go on to chapter N+1 →").
  - **Review Focus 3:** with `lastFinished: 2`, chapter 3 isn't in `BOOK.annotated` → "Chapter 3 is on its way. It'll be ready soon." with no reader.
  - **Phone** (`matchMedia` max-width 600): the folder becomes a tab row and the panel opens in a `JournalSheet`.
  - The `areas.test.ts` count goes up by one, with the Portuguese entry after Mind.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement.** Call `suggestHabitLink()` once on mount.
- [ ] **Step 4: Run** `npx vitest run`. Expected: full suite PASS.
- [ ] **Step 5: Commit** `feat(portuguese): Portuguese page, folder, streak strip, route and nav`.

### Task 9: Visual language, e2e and verification

**Files:**
- Modify: `VISUAL-LANGUAGE.md` (Said section: Portuguese, 2026-12-03. Layout B, collapsible folder, streak strip, ipê pink `#d9a6d9` "chosen by Claude at her request", page numbers matching her PDF, ipê flower icon pending, placeholder magenta)
- Create: `hub/e2e/portuguese.spec.ts`

- [ ] **Step 1: Write the e2e spec**, at 390px and 1280px:
  - Seed a habit "Portuguese" (perWeek 5) via `page.evaluate`, set `lastFinished: 1`, open `/portuguese`.
  - Tap "põem" → the panel shows "Why this form here".
  - Save "vexa" → the Vocab count shows 1.
  - Collapse the folder.
  - **`page.reload()`:** the Vocab count is still 1, the folder is still collapsed, and the reading position is restored.
  - Scroll to the end → Finished chapter → the habit is ticked on Home (its tick box is checked).
  - `SHOTS_DIR` screenshots at both widths.
- [ ] **Step 2: Run** `cd hub && E2E_DEV_PORT=5183 E2E_PREVIEW_PORT=4183 npx playwright test e2e/portuguese.spec.ts`. Expected: PASS.
- [ ] **Step 3: Run the verify skill** (`/life-planner-verify`):
  - `npm test`, `npm run build`, the full Playwright run on 5183 / 4183;
  - storage, two-tabs and testing-journal-airtight specs (saves);
  - read the 390px screenshot;
  - dispatch the `verify` agent with Esme's ask.
- [ ] **Step 4: Commit** `docs+e2e(portuguese): visual language entry and end-to-end test`, then push the branch (`git push -u origin portuguese-reader`).
