import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { useSearchParams } from "react-router-dom";
import { finishChapter } from "../../data/portugueseRepo";
import { BOOK, loadEntry, type Chapter, type EntryKind } from "../../portuguese/content";
import { nextChapter } from "../../portuguese/daily";
import { JournalSheet } from "../journal/JournalSheet";
import { DATA_ERROR, useSaveError } from "../messages";
import { useShellToday } from "../shellContext";
import { usePhone } from "../usePhone";
import { DetailsPanel } from "./DetailsPanel";
import { FolderColumn, readCollapsed, TAB_KIND, TAB_LABEL, tabOf, writeCollapsed } from "./FolderColumn";
import { Reader, type Pick } from "./Reader";
import { SavedList } from "./SavedList";
import { SelectionTranslate, type TranslateResult } from "./SelectionTranslate";
import { TopStrip } from "./TopStrip";
import { TranslationCard } from "./TranslationCard";
import { usePortuguese } from "./usePortuguese";

/** Entry key -> kind for a chapter's words, so common words get no underline. */
function useKinds(chapter: Chapter | null): Record<string, EntryKind> {
  const [kinds, setKinds] = useState<Record<string, EntryKind>>({});
  useEffect(() => {
    if (!chapter) return;
    let live = true;
    const keys = [...new Set(chapter.paragraphs.flatMap((p) => p.tokens.map((t) => t[1]).filter((k): k is string => !!k)))];
    void Promise.all(keys.map(async (k) => [k, (await loadEntry(k).catch(() => null))?.kind] as const)).then((pairs) => {
      if (!live) return;
      const out: Record<string, EntryKind> = {};
      for (const [k, kind] of pairs) if (kind) out[k] = kind;
      setKinds(out);
    });
    return () => {
      live = false;
    };
  }, [chapter]);
  return kinds;
}

/**
 * The least width .pt-body needs to keep the reader and the panel side by side, read from
 * portuguese.css: .pt-reading flex-basis 440 + .pt-body gap 20 + .pt-details flex-basis 300.
 * Narrower and the panel would wrap below the whole chapter, so it opens in the sheet instead.
 */
export const BODY_MIN_SIDE_BY_SIDE = 440 + 20 + 300;

/** True when the observed element is narrower than `min`. False where ResizeObserver is missing (jsdom). */
function useNarrow(el: HTMLElement | null, min: number): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") {
      setNarrow(false);
      return;
    }
    const ro = new ResizeObserver((entries) => {
      const w = entries[entries.length - 1]?.contentRect.width ?? el.clientWidth;
      setNarrow(w < min);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, min]);
  return narrow;
}

/** The shortest the reading row gets; on a shorter window the page scrolls as before. */
export const FIT_MIN = 320;

/**
 * Esme, 2026-12-09: "only the chapter text scrolls so we dont lose the rest of the features".
 * The height left for the reading row: from its top to the bottom of the window, less the app
 * content's own bottom padding (the room it keeps for the floating + button). Null where
 * ResizeObserver is missing (jsdom), so the page just flows.
 */
function useFitHeight(el: HTMLElement | null): number | null {
  const [fit, setFit] = useState<number | null>(null);
  useEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") {
      setFit(null);
      return;
    }
    const measure = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      // the padding under the row: the main column's own, then the app content's
      const padOf = (sel: string) => {
        const box = el.closest(sel);
        return box ? parseFloat(getComputedStyle(box).paddingBottom) || 0 : 0;
      };
      const pad = padOf(".pt-main") + padOf(".app-content");
      setFit(Math.max(FIT_MIN, Math.floor(window.innerHeight - top - pad)));
    };
    measure();
    // what sits above the row (strip, folder tabs, steps, an update notice) can change height
    const ro = new ResizeObserver(measure);
    if (el.parentElement) ro.observe(el.parentElement);
    const content = el.closest(".app-content");
    if (content) ro.observe(content);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [el]);
  return fit;
}

/**
 * The Portuguese page (spec section 4, layout B of Sample.dc.html): the folder column, then the
 * streak strip, the steps row, the reader and the details panel. On the phone the folder is a
 * row of tabs and the details open in a sheet.
 */
export function PortuguesePage() {
  const today = useShellToday();
  const phone = usePhone();
  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
  const narrow = useNarrow(bodyEl, BODY_MIN_SIDE_BY_SIDE);
  const fit = useFitHeight(bodyEl);
  /** The details live in the sheet on the phone, and wherever they can't sit beside the reader. */
  const inSheet = phone || narrow;
  const { pt, chapter, loading, error, n, goTo, habits } = usePortuguese();
  const [params] = useSearchParams();
  const tab = tabOf(params.get("tab"));
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [pick, setPick] = useState<Pick | null>(null);
  const [translation, setTranslation] = useState<TranslateResult | null>(null);
  const [sheet, setSheet] = useState(false);
  const readerRoot = useRef<HTMLDivElement>(null);
  const kinds = useKinds(chapter);
  const { attempt, saveError } = useSaveError();

  const toggle = useCallback(() => {
    setCollapsed((c) => {
      writeCollapsed(!c);
      return !c;
    });
  }, []);

  // a new chapter starts with nothing picked
  useEffect(() => {
    setPick(null);
    setTranslation(null);
    setSheet(false);
  }, [n]);

  // the sheet is only ever open while it is in use: switching between inline and sheet starts it closed
  useEffect(() => {
    setSheet(false);
  }, [inSheet]);

  const cards = pt?.cards ?? [];
  const finished = n !== null && !!pt?.done.some((d) => d.n === n && !d.removed);
  const notYet = n !== null && !loading && !chapter && !BOOK.annotated.includes(n);

  /** Back to "Grammar in this chapter" (the sheet, on the phone, stays open). */
  function backToGrammar() {
    setPick(null);
    setTranslation(null);
  }
  function closeSheet() {
    backToGrammar();
    setSheet(false);
  }

  const panel = chapter && (
    translation ? (
      <TranslationCard result={translation} chapter={chapter.n} cards={cards} onClear={backToGrammar} />
    ) : (
      <DetailsPanel
        pick={pick}
        chapter={chapter}
        unlockedUpTo={nextChapter(pt?.progress)}
        cards={cards}
        onClear={backToGrammar}
        onPick={setPick}
      />
    )
  );

  let body;
  if (error) {
    body = <p className="form-message">{DATA_ERROR}</p>;
  } else if (tab !== "read") {
    body = <SavedList key={tab} kind={TAB_KIND[tab]} label={TAB_LABEL[tab]} cards={cards} />;
  } else if (notYet) {
    body = (
      <div className="pt-reader">
        <p>
          Chapter {n} is on its way. It'll be ready soon.
        </p>
      </div>
    );
  } else if (chapter) {
    body = (
      <div
        className={fit ? "pt-body is-fit" : "pt-body"}
        ref={setBodyEl}
        style={fit ? ({ "--pt-fit": `${fit}px` } as CSSProperties) : undefined}
      >
        <div className="pt-reading" ref={readerRoot}>
          <Reader
            key={chapter.n}
            chapter={chapter}
            selected={translation ? null : (pick?.key ?? null)}
            onPick={(p) => {
              setTranslation(null);
              setPick(p);
              setSheet(inSheet);
            }}
            onFinished={() => void attempt(() => finishChapter(chapter.n))}
            finished={finished}
            kinds={kinds}
          />
          <SelectionTranslate
            root={readerRoot}
            chapter={chapter}
            onShow={(r) => {
              setPick(null);
              setTranslation(r);
              setSheet(inSheet);
            }}
          />
          {saveError && <p className="form-message">{saveError}</p>}
          {finished && chapter.n < BOOK.chapters && (
            <button type="button" onClick={() => goTo(chapter.n + 1)}>
              Go on to chapter {chapter.n + 1} →
            </button>
          )}
          {inSheet && (
            <button type="button" className="pt-link pt-muted" onClick={() => {
                backToGrammar();
                setSheet(true);
              }}>
              Grammar in this chapter
            </button>
          )}
        </div>
        {!inSheet && panel}
      </div>
    );
  } else {
    body = null; // loading
  }

  const steps = n !== null && (
    <div className="pt-steps">
      <span className="pt-step pt-step-now">① Read today's chapter</span>
      <span aria-hidden="true">→</span>
      <span className="pt-step">② No cards due yet</span>
      <span className="pt-steps-n">
        Chapter {n} of {BOOK.chapters}
      </span>
    </div>
  );

  const folder = <FolderColumn tab={tab} n={n} cards={cards} collapsed={collapsed} onToggle={toggle} phone={phone} />;

  return (
    <div className={phone ? "pt-page is-phone-pt" : "pt-page"}>
      {(phone || collapsed) && <h1 className="visually-hidden">Portuguese</h1>}
      {!phone && folder}
      <div className="pt-main">
        {pt && <TopStrip link={pt.link} habits={habits} today={today} />}
        {phone && folder}
        {tab === "read" && !error && steps}
        {body}
      </div>
      {inSheet && sheet && panel && (
        <JournalSheet title={translation ? "Translation" : pick ? pick.text : "Grammar in this chapter"} onClose={closeSheet} className="pt-sheet">
          {panel}
        </JournalSheet>
      )}
    </div>
  );
}
