import { Link } from "react-router-dom";
import type { PtCardKind, PtCardRow } from "../../portuguese/rows";

/** The folder's tabs, in order; `?tab=` carries all but Read. */
export const PT_TABS = ["read", "vocab", "phrases", "grammar", "conjugations"] as const;
export type PtTab = (typeof PT_TABS)[number];

/** Which saved cards each tab lists. */
export const TAB_KIND: Record<Exclude<PtTab, "read">, PtCardKind> = {
  vocab: "vocab",
  phrases: "phrase",
  grammar: "grammar",
  conjugations: "conjugation",
};

export const TAB_LABEL: Record<PtTab, string> = {
  read: "Read",
  vocab: "Vocab",
  phrases: "Turns of phrase",
  grammar: "Grammar",
  conjugations: "Conjugations",
};

export const tabOf = (v: string | null): PtTab => ((PT_TABS as readonly string[]).includes(v ?? "") ? (v as PtTab) : "read");

/** Saved cards per tab, never counting removed ones. */
export function tabCounts(cards: PtCardRow[]): Record<Exclude<PtTab, "read">, number> {
  const live = cards.filter((c) => !c.removed);
  const count = (k: PtCardKind) => live.filter((c) => c.kind === k).length;
  return { vocab: count("vocab"), phrases: count("phrase"), grammar: count("grammar"), conjugations: count("conjugation") };
}

const FOLDER_KEY = "esmeworld.pt.folder";

/** Collapsed or open, per device (like Content's last tab). */
export function readCollapsed(): boolean {
  try {
    return localStorage.getItem(FOLDER_KEY) === "collapsed";
  } catch {
    return false;
  }
}

export function writeCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(FOLDER_KEY, collapsed ? "collapsed" : "open");
  } catch {
    /* storage unavailable: it just isn't remembered */
  }
}

const hrefOf = (t: PtTab) => ({ search: t === "read" ? "" : `?tab=${t}` });

export interface FolderColumnProps {
  tab: PtTab;
  /** The open chapter, for "Read · ch N". */
  n: number | null;
  cards: PtCardRow[];
  collapsed: boolean;
  onToggle: () => void;
  /** Phone: a row of tabs, no collapsing. */
  phone?: boolean;
}

/**
 * The Portuguese folder (Sample.dc.html, layout B): Read · ch N, Vocab, Turns of phrase (under
 * Vocab), Grammar, Conjugations with their saved counts. « collapses it to R / V / G / C, » opens
 * it again. On the phone it is a row of tabs (spec section 4).
 */
export function FolderColumn({ tab, n, cards, collapsed, onToggle, phone }: FolderColumnProps) {
  const counts = tabCounts(cards);
  const readLabel = n === null ? TAB_LABEL.read : `Read · ch ${n}`;
  const current = (t: PtTab) => (tab === t ? ({ "aria-current": "page" } as const) : {});

  if (phone) {
    return (
      <nav aria-label="Portuguese folder" className="pt-tabs">
        {PT_TABS.map((t) => (
          <Link key={t} to={hrefOf(t)} className={tab === t ? "pt-f-link is-on" : "pt-f-link"} {...current(t)}>
            {t === "read" ? (
              readLabel
            ) : (
              <>
                <span>{TAB_LABEL[t]}</span>
                <span>{counts[t]}</span>
              </>
            )}
          </Link>
        ))}
      </nav>
    );
  }

  if (collapsed) {
    const small: Exclude<PtTab, "phrases">[] = ["read", "vocab", "grammar", "conjugations"];
    return (
      <nav aria-label="Portuguese folder (collapsed)" className="pt-folder pt-folder-closed">
        <button type="button" className="pt-f-toggle" aria-label="Expand the Portuguese folder" aria-expanded="false" onClick={onToggle}>
          »
        </button>
        {small.map((t) => (
          <Link
            key={t}
            to={hrefOf(t)}
            className={tab === t ? "pt-f-letter is-on" : "pt-f-letter"}
            aria-label={t === "read" ? TAB_LABEL.read : `${TAB_LABEL[t]}, ${counts[t]}`}
            {...current(t)}
          >
            {TAB_LABEL[t].charAt(0)}
          </Link>
        ))}
      </nav>
    );
  }

  return (
    <nav aria-label="Portuguese folder" className="pt-folder">
      <div className="pt-f-head">
        <span className="pt-f-tile" aria-hidden="true" />
        <h1 className="pt-f-title">Portuguese</h1>
        <button type="button" className="pt-f-toggle" aria-label="Collapse the Portuguese folder" aria-expanded="true" onClick={onToggle}>
          «
        </button>
      </div>
      {PT_TABS.map((t) => {
        const cls = `pt-f-link${t === "phrases" ? " pt-f-sub" : ""}${tab === t ? " is-on" : ""}`;
        return (
          <Link key={t} to={hrefOf(t)} className={cls} {...current(t)}>
            {t === "read" ? (
              readLabel
            ) : (
              <>
                <span>{TAB_LABEL[t]}</span>
                <span>{counts[t]}</span>
              </>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
