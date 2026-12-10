import { useEffect, useMemo, useRef, useState } from "react";
import { BOOK, type Chapter, type EntryKind, type Token } from "../../portuguese/content";
import { minutesLeft } from "../../portuguese/daily";

export interface Pick {
  key: string;
  phrase: boolean;
  text: string;
  para: number;
  why?: string;
  /** A word with its own entry inside a turn of phrase: the phrase it belongs to, so the panel can open it. */
  inPhrase?: { key: string; text: string };
}

export interface ReaderProps {
  chapter: Chapter;
  selected: string | null;
  onPick: (sel: Pick) => void;
  onFinished: () => void;
  finished: boolean;
  /** entry key -> kind; tokens alone can't say a word is "common", so the page passes what it knows */
  kinds?: Record<string, EntryKind>;
}

type Piece = {
  text: string;
  key: string | null;
  phrase: boolean;
  why?: string;
  inPhrase?: { key: string; text: string };
  /** What the panel shows when this is picked (the whole phrase), if not the button's text */
  pickText?: string;
};

/** The whole text of the phrase run token i belongs to (consecutive tokens with the same phrase key). */
function phraseText(tokens: Token[], i: number): string {
  const key = tokens[i][2];
  let a = i;
  let b = i;
  while (a > 0 && tokens[a - 1][2] === key) a--;
  while (b < tokens.length - 1 && tokens[b + 1][2] === key) b++;
  return tokens
    .slice(a, b + 1)
    .map((t) => t[0])
    .join("")
    .trim();
}

/**
 * Consecutive tokens of one turn of phrase (same phrase key, spaces included) become one piece.
 * A word with its own entry inside a phrase stays its own piece and remembers the phrase.
 * Spaces at either end of a phrase run are plain text (a button hides its leading and trailing spaces).
 */
function pieces(tokens: Token[]): Piece[] {
  const out: Piece[] = [];
  let i = 0;
  while (i < tokens.length) {
    const [text, entry, phrase, why] = tokens[i];
    if (phrase && !entry) {
      let joined = text;
      let j = i + 1;
      while (j < tokens.length && tokens[j][2] === phrase && !tokens[j][1]) joined += tokens[j++][0];
      // spaces at either end of a button would not show: keep them as plain text around it
      const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(joined)!;
      if (lead) out.push({ text: lead, key: null, phrase: false });
      // the panel names the whole phrase, even when only part of it is this button
      if (core) out.push({ text: core, key: phrase, phrase: true, pickText: phraseText(tokens, i) });
      if (trail) out.push({ text: trail, key: null, phrase: false });
      i = j;
    } else {
      const inPhrase = entry && phrase ? { key: phrase, text: phraseText(tokens, i) } : undefined;
      out.push({ text, key: entry, phrase: false, why, ...(inPhrase ? { inPhrase } : {}) });
      i++;
    }
  }
  return out;
}

const posKey = (n: number) => `esmeworld.pt.pos.${n}`;

function savedPos(chapter: Chapter): number {
  try {
    const v = Number(localStorage.getItem(posKey(chapter.n)));
    return Number.isInteger(v) && v >= 0 && v < chapter.paragraphs.length ? v : 0;
  } catch {
    return 0;
  }
}

export function Reader({ chapter, selected, onPick, onFinished, finished, kinds }: ReaderProps) {
  const paras = chapter.paragraphs;
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [current, setCurrent] = useState(() => savedPos(chapter));
  const [lastInView, setLastInView] = useState(false);
  const visible = useRef(new Set<number>());
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  /** Read the paragraphs on screen into the place and the Finished button. While the place is
   * being restored (until the timer below ends it), the layout can still move under the text
   * (the page fitting the window): the place only follows reports that show the saved paragraph,
   * so a passing glimpse of paragraph 1 never overwrites where she was. */
  const sync = useRef(() => {});
  sync.current = () => {
    setLastInView(visible.current.has(paras.length - 1));
    if (settling.current && !visible.current.has(savedPos(chapter))) return;
    if (visible.current.size > 0) setCurrent(Math.min(...visible.current));
  };
  // true until the restore scroll has landed: early observer reports (paragraph 0) must not overwrite the saved spot
  const settling = useRef(savedPos(chapter) > 0);
  const noObserver = typeof IntersectionObserver === "undefined";

  const built = useMemo(() => paras.map((p) => pieces(p.tokens)), [paras]);

  // restore the saved paragraph once. When the page fits the window only .pt-scroll scrolls, and
  // it gets its height a moment after this first runs: go to the paragraph again each time the
  // box changes size until the place has landed, scrolling the box itself, not the page.
  useEffect(() => {
    const start = savedPos(chapter);
    const go = () => {
      const target = refs.current[start];
      const box = scrollRef.current;
      if (!target) return;
      if (box && box.scrollHeight > box.clientHeight) {
        box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top;
        // an earlier try (before the box had its height) may have scrolled the page itself
        if (window.scrollY) window.scrollTo(0, 0);
      } else {
        target.scrollIntoView?.();
      }
    };
    if (start > 0) go();
    let ro: ResizeObserver | undefined;
    if (start > 0 && scrollRef.current && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => settling.current && go());
      ro.observe(scrollRef.current);
    }
    // the layout has settled (or the saved paragraph never reports): stop waiting, and take
    // what is on screen now, since no new report may come until she scrolls
    const t = setTimeout(() => {
      settling.current = false;
      sync.current();
    }, 2500);
    return () => {
      clearTimeout(t);
      ro?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter.n]);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    visible.current = new Set();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const i = Number((e.target as HTMLElement).dataset.para);
        if (e.isIntersecting) visible.current.add(i);
        else visible.current.delete(i);
      }
      sync.current();
    });
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, [paras.length, chapter.n]);

  useEffect(() => {
    try {
      localStorage.setItem(posKey(chapter.n), String(current));
    } catch {
      /* storage unavailable: position just isn't kept */
    }
  }, [chapter.n, current]);

  const page = paras[current]?.page ?? chapter.pages[0];
  const pctNum = paras.length ? Math.round(((current + 1) / paras.length) * 100) : 0;
  const pct = `${pctNum}%`;
  const showFinish = finished || noObserver || lastInView;

  return (
    <article className="pt-reader">
      <div className="pt-kicker">{chapter.label.toUpperCase()}</div>
      <h1 className="pt-title">
        {chapter.title} <span className="pt-title-en">· {chapter.titleEn}</span>
      </h1>
      <div className="pt-progress">
        <span>
          <b className="pt-page">Page {page}</b> of {BOOK.pages} · this chapter: pages {chapter.pages[0]}–{chapter.pages[1]}
        </span>
        <span className="pt-bar" role="progressbar" aria-label="Chapter progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pctNum}>
          <span className="pt-bar-fill" style={{ width: pct }} />
        </span>
        <span>
          Paragraph {current + 1} of {paras.length} · about {minutesLeft(chapter, current)} min left
        </span>
      </div>
      {/* only this part scrolls when the page fits the window (portuguese.css .is-fit) */}
      <div className="pt-scroll" ref={scrollRef}>
      {paras.map((p, i) => (
        <div className="pt-para" key={i} data-para={i} ref={(el) => (refs.current[i] = el)}>
          {(i === 0 || p.page !== paras[i - 1].page) && <div className="pt-pagemark">— p. {p.page} —</div>}
          <p className="pt-text">
            {built[i].map((pc, k) => {
              if (!pc.key) return <span key={k}>{pc.text}</span>;
              const cls = pc.phrase ? "pt-phrase" : kinds?.[pc.key] === "common" ? "pt-common" : "pt-word";
              return (
                <button
                  key={k}
                  type="button"
                  className={`${cls}${selected === pc.key ? " sel" : ""}`}
                  aria-pressed={selected === pc.key}
                  onClick={() =>
                    onPick({
                      key: pc.key!,
                      phrase: pc.phrase,
                      text: pc.pickText ?? pc.text,
                      para: i,
                      ...(pc.why ? { why: pc.why } : {}),
                      ...(pc.inPhrase ? { inPhrase: pc.inPhrase } : {}),
                    })
                  }
                >
                  {pc.text}
                </button>
              );
            })}
          </p>
          <button type="button" className="pt-en-toggle" onClick={() => setOpen((o) => ({ ...o, [i]: !o[i] }))}>
            {open[i] ? "Hide English" : "English for this paragraph ▾"}
          </button>
          {open[i] && <p className="pt-en">{p.en}</p>}
        </div>
      ))}
      {showFinish && (
        <button type="button" className="pt-finish" disabled={finished} onClick={onFinished}>
          {finished ? "Finished ✓" : "Finished chapter"}
        </button>
      )}
      </div>
    </article>
  );
}
