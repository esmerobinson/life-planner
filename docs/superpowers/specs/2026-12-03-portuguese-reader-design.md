# Portuguese: Dom Casmurro, one chapter a day: design

Date: 2026-12-03 · Session: "Life Planner - Portuguese Reader" · Branch: `portuguese-reader` (from `publish-1203c`)
Design canvas (approved look + working sample): https://claude.ai/artifact/CVXgbb6MT15CWxAq37zLGo#artboard-Sample ("★ THE DESIGN")

## 1. Intent and why

Esme is B1 in Brazilian Portuguese and wants fluency for spending 2–3 months a year in Brazil (goal-setting-2026-11). She wants to read fluently, build vocabulary, and understand how Portuguese has changed since 1899 and how a Brazilian would say things today: "an intellectual exercise as well as an opportunity to learn".

A new **Portuguese** section in Esme World: one chapter of *Dom Casmurro* (Machado de Assis, 1899, public domain) per day. Every word is tappable for its meaning in context. Verbs explain their form and why it's used. Turns of phrase are marked, and any phrase can be highlighted. Grammar points are explained. What she saves goes into a folder of Vocab (with Turns of phrase), Grammar and Conjugations, reviewed with spaced repetition. **The daily task is: read today's chapter, then do the due cards.** That ticks her existing "Portuguese" recurring task on Home, with streak bars and "N of 22 this month".

## 2. Goals, non-goals, anti-goals

Goals
- Daily habit loop: chapter → cards → Home task ticks itself.
- Teaching quality (her explicit rules, section 6) in every annotation.
- Works offline (she'll use it in Brazil and on planes), on Mac and the iPhone PWA.
- Saves never lost (her top rule: [never lose answers]).

Non-goals (now)
- Other books (structure should allow a second book later, but nothing is built for it).
- Live AI lookups, audio and pronunciation, speaking practice.
- European Portuguese teaching beyond noting "sounds European".

Anti-goals (failure even if it works)
- Guilt: no red overdue counts and no "you missed 3 days". Missed days don't pile up chapters.
- Notes that don't teach: vague, jargon, lumping forms together, cross-reference chatter.
- Repeating the same explanation in every chapter (each item is written once and linked).
- Spoilers: later appearances are counted, not shown, until that chapter is read.

## 3. Approaches considered

Where the annotations come from:
1. **Pre-annotate the whole book with Claude and bundle it with the app (chosen).** Works offline, instant, free, quality-checked before she sees it. Cost: about 3–4 hours of annotation, done in stages ahead of her.
2. Annotate the next chapter each night with a scheduled Claude job. Rejected: depends on the Mac being on; a missed night means no chapter.
3. Live AI lookups through the sync Worker. Rejected: API key and cost, slow on mobile data, no offline use, uneven quality.

Esme picked 1 ("sure if it's possible").

Layout: four mockups (A tabs, B book-first, C app folder, D guided journey). **Esme picked B**, with the Esme World sidebar kept, the Portuguese folder column collapsible, and the streak visible at the top.

## 4. What she sees (decided with her)

The canvas board "★ THE DESIGN" is the reference. Left to right:
1. **Esme World sidebar** (unchanged), with a new **Portuguese** row in group 2, after Mind. The current-page row fills with the section colour (existing "you are here" rule).
2. **Portuguese folder column:** Read · ch N, Vocab (count), Turns of phrase (indented under Vocab, count), Grammar (count), Conjugations (count). A « button collapses it to a 64px strip of one-letter buttons (R V G C); » expands it. Collapsed or expanded is remembered per device (localStorage, like Content's last tab).
3. **Main column:**
   - **Top strip:** "Portuguese · 12 of 22 this month" with a progress bar, plus the seven-day streak bars and "N days in a row" (the existing `Streak` design).
   - **Steps row:** ① Read today's chapter → ② N cards due; "Chapter N of 148" on the right.
   - **Reader:** chapter label, title, paragraphs.
     - Every word is tappable: dotted underline for words, red underline (`#bf6564`, 2px) for turns of phrase. Common words (o, de, que…) are tappable but not underlined.
     - "English for this paragraph ▾" under each paragraph.
   - **Details panel** (right of the reader; bottom sheet on the phone):
     - The selected item, with Save / "Conjugation is hard" buttons and an "Appears in" list.
     - With nothing selected: "Grammar in this chapter" cards, each with Save to Grammar.

Colour: **ipê pink `#d9a6d9`**, new to the app. Esme asked Claude to choose a colour the app doesn't have yet; navy text on it passes 4.5:1. Record it in VISUAL-LANGUAGE.md as "chosen by Claude at her request, 2026-12-03".

Phone (my call, offered to her; not yet seen as a mockup): Portuguese is an app on the phone grid. It opens full-screen with the streak strip on top, the folder as a row of tabs, and the details panel as a bottom sheet (reuse `JournalSheet`).

## 5. Behaviour

### Daily chapter
- Today's chapter = the lowest chapter not yet finished. Once shown it stays today's chapter all day. A missed day skips nothing (same rule as `planExercise`). She can't open chapters beyond today's; finished chapters stay readable from Read.
- **Finished** = she presses "Finished chapter" at the end of the chapter, which appears once she has scrolled to the end. My call: a button, so a quick scroll can't count.
- If she finishes early, nothing more unlocks until tomorrow (one a day, as she asked). "Read ahead" is an open question for her (section 10).

### Saving
- From the details panel:
  - Save to Vocab (words),
  - Save to Turns of phrase (phrases, a section of Vocab),
  - Save to Grammar (grammar cards),
  - Conjugation is hard (verbs → Conjugations).
- Tapping again unsaves.
- **Highlight any phrase:** select text in the reader and a "Translate" pill appears (reusing Highlights' selection pill and anchor maths, `journal/highlights.ts`). It shows:
  - the matching pre-annotated phrase if the selection overlaps one,
  - otherwise the word-by-word meanings plus that paragraph's English,
  - and "Save to Turns of phrase" (saved with its sentence).
- "Ask Claude about this phrase" is phase 2 (section 8).

### Spaced repetition (one daily review)
- All saved items go into one queue. Card types:
  - **Vocab:** front = the sentence from the book with the word in bold; back = meaning, dictionary form, then-and-now teaching, chapter.
  - **Turns of phrase:** the same, with the modern Brazilian version on the back.
  - **Grammar:** the summary plus a practice prompt built from that point's chapter examples, e.g. "rewrite as a Brazilian would say it today".
  - **Conjugation:** "*fazer*, pretérito perfeito, eu" → she types it. Accent-forgiving, but missed accents are pointed out. The tenses the verb appeared in come first, then the rest of the table.
- Grades: Again / Hard / Good / Easy. Scheduling: SM-2 style (Anki's classic algorithm). Builder's call on exact constants. New cards enter the day after they're saved.
- **Due today** = cards scheduled on or before today. After time away, show at most 30 per day, oldest first. The rest roll over quietly with no red count. My call, from the no-guilt rule.
- Free practice: each folder tab has "Practise" for an unscheduled run that doesn't change scheduling.

### The daily task and streak
- **Day done** = today's chapter finished **and** that day's due cards all reviewed (or none were due).
- Her existing recurring task "Portuguese" (a habit item; probably "5 times a week, any day", since round(5×31/7) = 22) is **linked**, the same way Today's routine links habits (`dailyRoutine.ts`, `dailyRoutineRepo.ts`):
  - A prefs row `pt:link {habitId}` is suggested once by title match ("Portuguese"), and she can change it.
  - When the day is done, the app calls `tickItem(habitId, today)`. If the day becomes un-done (she unfinishes the chapter), it calls `untickItem`.
  - The habit stays a normal habit: she can still tick it by hand anywhere. My call (builder check).
  - The reader records each tick **it** made in `pt:day:<date>` (`tickedByReader: true`). It only ever unticks a tick it made itself, so a tick she or another device made is never removed (never-lose-answers rule). If she ticked it by hand already, the reader leaves it alone.
- Because the tick writes the habit's own `doneDates`, all of these keep working with no new code:
  - the Home row,
  - "N of 22 this month" (`HABIT_WORDS.session`, `plannedBetween`),
  - the Mind / Habits boxes,
  - goals linked to the habit,
  - the game's habit counters.
- The top strip and the streak read the linked habit's `doneDates` through `rowStatus`.
- No linked habit: the section still works, and the strip shows days done this month from its own day log.

### Rewards
- Rio is shelved (2026-12-03); rewards are moving to a `/stickers` page on another branch.
- For now, habit ticks already earn the habit-session counters.
- A Portuguese-specific sticker is an open question (section 10).

## 6. Annotation: content rules (from her feedback on the sample)

Every word, verb, turn of phrase and grammar point is written **once**, in a book-wide dictionary. Every occurrence points to it. A new sense gets its own entry only when the meaning really differs, e.g. *criado* = servant vs raised.

- **Every entry:** meaning **in this context first** (*de propósito* here = "specially", not "on purpose"), dictionary form, part of speech.
- **Verbs:**
  - the form (tense · person),
  - **why this form here** (*põem* is "they" because its subject is *os motivos*),
  - **how the verb is used:** the forms she'll actually meet, e.g. *puser* = future subjunctive after *se / quando*,
  - 2–3 example sentences with English (1899-style and everyday Brazilian).
- **Then and now** (when usage has changed):
  - how **this line** would be said today,
  - **how the modern expression works** (*ter vergonha de*, *me dá vergonha*, *ficar com vergonha*),
  - examples,
  - **where the old word survives** (*passar vexame*; *vexado* = in a hurry in the Northeast).
- **Grammar points:**
  - One idea per card. Never list forms without saying how they differ (*o / a* vs *lhe* got its own card, separate from placement).
  - Fixed template, always in this order: In one line · What it is · How to build it (table) · In this chapter (old → modern, with a note) · How Brazilians say it today · Examples · Watch out.
  - Every text section is short bullet points, each starting with a **bold** lead ("**lhe** = TO him…", "**Quick test:** …"), never a block of prose. Old → modern pairs in bold.
  - Research facts (spelling reforms of 1943 / 2009, which words pull pronouns forward), and cite sources in the annotation notes file.
- **Appears in:**
  - each entry lists every occurrence in chapters she has unlocked (chapter ¶ links);
  - later ones are only counted ("…and 19 more times later in the book");
  - grammar points list "Seen so far".
- **Wording:**
  - Say "the book (1899)" or "1890s Portuguese", never "Machado does X". Name the author only as "Machado de Assis (the author)".
  - No cross-reference chatter ("appears two sentences later").
  - Plain English for a B1 learner, defining any grammar term the first time it's used.
- **Paragraph English:** a careful, natural literary translation, hidden behind its toggle.
- **Source text:**
  - From the EPUB in her Downloads (146 headings found; 148 chapters).
  - Fix scan slips, each listed in a fixes file: "Um dia. há" → "Um dia, há"; "nos blocos" → "nos bicos".
  - Restore the two missing chapter headings (LXXXIX, CXII) and repair misnumbered headings (VI → XVI, XIXI → XXXIII, LX → LXXII, CII → CI) against a reliable public-domain edition (e.g. Domínio Público / Wikisource).
  - Modern spelling is not imposed on the text. The book's spelling stays, with spelling then-and-now notes.

## 7. Data and storage (builder-facing)

### Content (bundled, read-only)
- Generated files under `hub/src/portuguese/content/`:
  - `chapters/NNN.json`: paragraphs as token lists (`[text, entryKey|null, phraseKey|null]`), plus paragraph English;
  - the **dictionary**, split into chunks well under 2 MB each, e.g. by first letter;
  - `grammar.json`;
  - `occurrences.json`: entry → [chapter, paragraph] list, generated by a script, never by hand.
- Loaded with a non-eager `import.meta.glob`, so each chapter is its own hashed JS chunk that the existing service worker precaches. This works offline, keeps every file under the 2 MB test, and means unchanged chapters keep their hash. **Never eager-glob all chapters** (main bundle limit). `public/` JSON is not allowed (`globIgnores **/*.json`, no runtime caching: `pwa.test.ts`).
- Estimated 7–22 MB for the whole book, so ship in stages: the first 20 chapters with the feature, the rest in later releases ahead of her pace.
- **Who annotates:** Claude Code sessions (Claude plus helper agents) write the annotation files by hand against section 6, in batches. No API key, no unattended job. The "pipeline" is a written annotation guide plus scripts.
- **Stable keys:** every dictionary entry has a permanent id (`lemma#sense`, e.g. `criado#servant`). If a later batch splits a sense, the old id stays as an alias in `aliases.json`, so saved cards never break. The validator checks every alias resolves. My call (builder check).
- **Appears-in counts** cover the chapters annotated so far and grow with each batch. No whole-book pass is needed before the first release. My call (builder check).
- **Annotation pipeline** (`scripts/portuguese/`):
  - extract and clean the text → Claude annotates in batches against the rules in section 6, reusing existing dictionary entries → a script builds the token files and occurrences;
  - **validator:** every token resolves, every key exists, every grammar key exists, chapter count and order, no two entries for the same lemma+sense;
  - a fixes file for source corrections, and a sources file for grammar facts.

### Her data (synced, plain)
- Uses the generic `prefs` table with a `pt:` prefix. No Dexie version bump; the Worker already accepts any prefs id.
  - Add a `pt:` branch to `validPrefs` (`reminders/duePrefs.ts`) and `PrefsRow` members.
  - Older builds quarantine these rows, which is harmless.
- Rows:
  - `pt:progress`: today's chapter, the date it was set, last finished chapter.
  - `pt:day:<date>`: chapter finished? cards reviewed? done?
  - `pt:card:<id>`: one per saved item (kind, entry key or phrase anchor, saved date, SRS state).
  - `pt:link`: the habit link.
  - `pt:ui:*`: device-only preferences stay in localStorage, not prefs.
- If the builder finds prefs unsuitable, e.g. sync volume for 1,000+ cards, a dedicated `portuguese` table follows the content-table recipe (db.ts v11, `SYNC_TABLES`, validators, Worker `TABLES`, backup, upgrade test). That's a builder decision, to be flagged before changing.
- Saves use the existing autosave and flush patterns (`useDraft`, `useHiddenFlush`), and backup includes `pt:` rows. The never-lose-answers checks apply.

## 8. Phases

1. **Reader + daily chapter + saving + Home task link + streak strip.** First 20 chapters annotated. Folder tabs list saved items.
2. **Spaced-repetition review + Grammar practice + Conjugation drills.**
3. **Rest of the book annotated**, in batches, always ≥20 chapters ahead of her.
4. **Ask Claude about this phrase.** There's no app→Claude channel today: the Claude inbox is one-way.
   - Proposed: the app writes a `pt:ask:<id>` prefs row; a Mac script with the sync token picks it up for a Claude session; the answer comes back as a `pt:answer:<id>` row (precedent: Mac-written `suggestions` / `meetsrc`).
   - Needs its own short spec.

## 9. Constraints and integration points

- **Navigation:** standalone path `/portuguese`, **not** a new `AREA_IDS` entry. Adding an area id makes older builds quarantine items and goals and adds unearnable game sources.
  - Add a NAV entry (group 2, after Mind).
  - Update the tests that pin counts: `ui/areas.test.ts` (fourteen → fifteen), `ui/Sidebar.test.tsx`, `e2e/phone.spec.ts:204` (13 → 14); check `farm.spec`, `app-queue.spec`, `home-today.spec`.
- **Icon:** a new `portuguese.svg` in the area-icon style. Until Esme approves artwork it's a **magenta placeholder** (art direction rule).
- **Type, easing, timing:** follow VISUAL-LANGUAGE.md; system font (type undecided).
- **Verification:**
  - Before telling her anything is done, run `/life-planner-verify`: unit tests, build, the full Playwright run on own ports, a new `e2e/portuguese.spec.ts` at 390px and 1280px with reload-survives-save, the storage, two-tabs and testing-journal-airtight specs (saving), and a screenshot read.
  - An independent verify agent must also confirm.
  - Core merges and deploys.

## 10. Still open (Esme's to decide)

- Read ahead: may she open tomorrow's chapter early on a keen day (it would count as tomorrow's)?
- A Portuguese sticker on the new stickers page, and what earns it.
- The Portuguese icon artwork.

## 11. Left to the builder

SM-2 constants; card front/back layout details within the approved look; exact dictionary chunking; the prefs-vs-table decision (flag it first); phone layout details within section 4; the e2e fixtures (fictional words only, per test conventions).
