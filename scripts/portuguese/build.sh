#!/bin/zsh
# Rebuild Esme's PDF and page_map.json from book.txt.
# Usage: scripts/portuguese/build.sh [out.pdf]   (default: a temp file; copy it to ~/Downloads yourself)
# The cover is read straight out of the EPUB in ~/Downloads and is never committed.
set -e
here="${0:A:h}"
epub=(~/Downloads/*Dom\ Casmurro*libgen.li.epub(N))
[[ -n "$epub" ]] || { echo "EPUB not found in ~/Downloads" >&2; exit 1; }
work=$(mktemp -d)
unzip -p "$epub[1]" cover.jpeg > "$work/cover.jpeg"
swiftc -O "$here/typeset_map.swift" -o "$work/typeset_map"
"$work/typeset_map" "$here/book.txt" "$work/cover.jpeg" "${1:-$work/book.pdf}" "$here/page_map.json"
