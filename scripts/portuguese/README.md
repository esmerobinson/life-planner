# Portuguese reader source

- `book.txt`: corrected text (`H|` heading, `P|` paragraph). `fixes.md` logs every change. The file starts with a stray `P|Machado de Assis` line before the first heading; `typeset_map` skips it, so the page map does not count it.
- `extract.py`: EPUB to a first-draft book.txt (needs the unzipped EPUB folder).
- `typeset_map.swift` + `build.sh`: typeset the PDF and write `page_map.json`.
  Run `scripts/portuguese/build.sh /path/out.pdf`; the cover is extracted from the EPUB in ~/Downloads on the fly (not committed).

## Annotations

- `ANNOTATION-GUIDE.md`: how to annotate a chapter (rules, source format, keys, worked examples). Read it first.
- `src/`: the annotation sources: `chapters/NNN.md`, `dictionary.json`, `grammar.json`, `aliases.json`, `splits.json`.
- `sources.md`: where the grammar facts come from.
- `build.ts`: sources + `book.txt` + `page_map.json` → `hub/src/portuguese/content/` (generated; never edit those by hand). Run `cd hub && npm run pt:build`.
- `find.ts`: search the dictionary and grammar cards before writing a new entry: `cd hub && npm run pt:find -- vexa`.
- `test/phase1-fixture.json`: the phase 1 hand-made fixture (chapter 2 ¶1–5), frozen before the key migration; the validator uses it to prove old keys still resolve.
- Validator: `cd hub && npx vitest run src/portuguese` (`hub/src/portuguese/content.validate.test.ts`).
