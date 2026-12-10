import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { loadEntry, type Chapter } from "../../portuguese/content";
// The "Translate" pill is the journal Highlights pill (.hl-action), so it brings that file's styles.
import "../journal/highlights.css";

export interface TranslateResult {
  phraseKey?: string;
  words: { text: string; gloss: string }[];
  en: string;
  quote: string;
  para: number;
}

export interface SelectionTranslateProps {
  root: RefObject<HTMLElement>;
  chapter: Chapter;
  onShow: (r: TranslateResult) => void;
}

interface Picked {
  para: number;
  start: number;
  end: number;
  quote: string;
}

const elementOf = (n: Node): Element | null => (n instanceof Element ? n : n.parentElement);

/**
 * Where a selection is in its paragraph's text, or null when it is empty, outside the reader,
 * or runs over more than one paragraph. (journal/highlights.ts's describeAnchor/locateAnchor are
 * tied to the journal's card fields, so offsets are worked out here from the DOM directly.)
 */
function pickedFrom(range: Range, root: HTMLElement): Picked | null {
  const a = elementOf(range.startContainer)?.closest<HTMLElement>("[data-para]");
  const b = elementOf(range.endContainer)?.closest<HTMLElement>("[data-para]");
  if (!a || a !== b || !root.contains(a)) return null;
  const text = a.querySelector(".pt-text");
  if (!text || !text.contains(range.startContainer) || !text.contains(range.endContainer)) return null;
  const upTo = (node: Node, offset: number) => {
    const r = document.createRange();
    r.selectNodeContents(text);
    r.setEnd(node, offset);
    return r.toString().length;
  };
  const whole = text.textContent ?? "";
  let start = upTo(range.startContainer, range.startOffset);
  let end = upTo(range.endContainer, range.endOffset);
  while (start < end && /\s/.test(whole[start]!)) start++;
  while (end > start && /\s/.test(whole[end - 1]!)) end--;
  if (end <= start) return null;
  return { para: Number(a.dataset.para), start, end, quote: whole.slice(start, end) };
}

/** What the picked stretch of a paragraph holds: a phrase it touches, and each word's gloss. */
async function translate(chapter: Chapter, p: Picked): Promise<TranslateResult | null> {
  const para = chapter.paragraphs[p.para];
  if (!para) return null;
  let at = 0;
  let phraseKey: string | undefined;
  const keys: { text: string; key: string }[] = [];
  for (const [text, entry, phrase] of para.tokens) {
    const from = at;
    at += text.length;
    if (at <= p.start || from >= p.end || !text.trim()) continue;
    if (phrase && !phraseKey) phraseKey = phrase;
    if (entry && !keys.some((k) => k.key === entry)) keys.push({ text, key: entry });
  }
  const words: TranslateResult["words"] = [];
  for (const k of keys) {
    const e = await loadEntry(k.key).catch(() => null);
    if (e) words.push({ text: k.text, gloss: e.gloss });
  }
  return { ...(phraseKey ? { phraseKey } : {}), words, en: para.en, quote: p.quote, para: p.para };
}

/**
 * The "Translate" pill, 6px under the words while some words of one paragraph are selected. A tap
 * on it works on what was selected when the pill showed (a phone may clear the selection as the
 * finger lands), then clears the selection.
 */
export function SelectionTranslate({ root, chapter, onShow }: SelectionTranslateProps) {
  const [state, setState] = useState<{ pick: Picked; top: number; left: number } | null>(null);
  const pressing = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const read = () => {
      const sel = document.getSelection();
      const host = root.current;
      if (!host || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        if (!pressing.current) setState(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const pick = pickedFrom(range, host);
      if (!pick) return setState(null);
      // (A test browser without layout has no boxes: the pill still shows.)
      const rects = typeof range.getClientRects === "function" ? range.getClientRects() : [];
      const box = rects.length ? rects[rects.length - 1]! : typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : { bottom: 0, left: 0 };
      // only the chapter text scrolls (.pt-scroll): once the selection has scrolled out of that
      // box the pill would float over the title or the strip, so it hides until she scrolls back
      const start = range.startContainer;
      const scroller = (start instanceof Element ? start : start.parentElement)?.closest(".pt-scroll");
      if (scroller && rects.length && !pressing.current) {
        const frame = scroller.getBoundingClientRect();
        if (frame.height > 0 && (box.bottom < frame.top || box.bottom > frame.bottom)) return setState(null);
      }
      const top = box.bottom + 6;
      const left = Math.max(8, Math.min(box.left, window.innerWidth - 140));
      setState((s) => (s && s.top === top && s.left === left && s.pick.para === pick.para && s.pick.start === pick.start && s.pick.end === pick.end ? s : { pick, top, left }));
    };
    document.addEventListener("selectionchange", read);
    window.addEventListener("scroll", read, true);
    window.addEventListener("resize", read);
    return () => {
      document.removeEventListener("selectionchange", read);
      window.removeEventListener("scroll", read, true);
      window.removeEventListener("resize", read);
    };
  }, [root]);
  if (!state) return null;
  const letGo = () => {
    pressing.current = false;
  };
  return createPortal(
    <button
      type="button"
      className="hl-action"
      style={{ top: state.top, left: state.left }}
      onPointerDown={() => {
        pressing.current = true;
      }}
      onMouseDown={(e) => e.preventDefault() /* a mouse: keeps the selection where it is */}
      onPointerCancel={letGo}
      onPointerLeave={letGo}
      onClick={async () => {
        letGo();
        const { pick } = state;
        setState(null);
        document.getSelection()?.removeAllRanges();
        const r = await translate(chapter, pick);
        if (r && mounted.current) onShow(r);
      }}
    >
      Translate
    </button>,
    document.body,
  );
}
