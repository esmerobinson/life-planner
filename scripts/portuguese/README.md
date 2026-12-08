# Portuguese reader source

- `book.txt`: corrected text (`H|` heading, `P|` paragraph). `fixes.md` logs every change.
- `extract.py`: EPUB to a first-draft book.txt (needs the unzipped EPUB folder).
- `typeset_map.swift` + `build.sh`: typeset the PDF and write `page_map.json`.
  Run `scripts/portuguese/build.sh /path/out.pdf`; the cover is extracted from the EPUB in ~/Downloads on the fly (not committed).
