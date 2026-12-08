import { useCallback, useEffect, useRef, useState } from "react";
import { readPt, suggestHabitLink } from "../../data/portugueseRepo";
import { listItems } from "../../data/repo";
import { isLinkableHabit } from "../../domain/dailyRoutine";
import type { Item } from "../../domain/types";
import { loadChapter, type Chapter } from "../../portuguese/content";
import { nextChapter } from "../../portuguese/daily";
import { useDbChanges } from "../journal/useJournalKey";

export type PtData = Awaited<ReturnType<typeof readPt>>;

export interface PortugueseView {
  /** Everything the reader has stored; null until the first read. */
  pt: PtData | null;
  /** The open chapter, or null while loading or when it isn't annotated yet. */
  chapter: Chapter | null;
  loading: boolean;
  /** A read failed (the page shows DATA_ERROR). */
  error: boolean;
  /** The open chapter's number (null until the first read). */
  n: number | null;
  /** Opens another chapter (Go on to the next one). */
  goTo: (n: number) => void;
  /** Live habits she can link (isLinkableHabit). */
  habits: Item[];
}

/**
 * The Portuguese page's data: her pt: rows and the linkable habits, re-read on every database
 * change (a sync, another tab, her own saves). The open chapter is today's (nextChapter) at the
 * first read and then stays put, so finishing it shows "Go on" rather than jumping away.
 * The one-time habit suggestion runs before the first read.
 */
export function usePortuguese(): PortugueseView {
  const [data, setData] = useState<{ pt: PtData; habits: Item[] } | null>(null);
  const [error, setError] = useState(false);
  const [chapterFailed, setChapterFailed] = useState(false);
  const [n, setN] = useState<number | null>(null);
  const [loaded, setLoaded] = useState<{ n: number; chapter: Chapter | null } | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  const ready = useRef(false);

  const read = useCallback(async () => {
    const gen = ++generation.current;
    try {
      const [pt, items] = await Promise.all([readPt(), listItems()]);
      if (!mounted.current || gen !== generation.current) return;
      setData({ pt, habits: items.filter(isLinkableHabit) });
      setN((prev) => prev ?? nextChapter(pt.progress));
      setError(false);
    } catch (e) {
      console.warn("[portuguese] could not read", e);
      if (mounted.current && gen === generation.current) setError(true);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void (async () => {
      await suggestHabitLink().catch((e: unknown) => console.warn("[portuguese] habit suggestion did not run", e));
      ready.current = true;
      await read();
    })();
    return () => {
      mounted.current = false;
    };
  }, [read]);

  useDbChanges(() => {
    if (ready.current) void read();
  });

  useEffect(() => {
    if (n === null) return;
    let live = true;
    loadChapter(n).then(
      (chapter) => {
        if (!live) return;
        setLoaded({ n, chapter });
        setChapterFailed(false);
      },
      (e: unknown) => {
        console.warn("[portuguese] could not load chapter", n, e);
        if (live) setChapterFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [n]);

  const goTo = useCallback((to: number) => setN(to), []);
  const chapter = loaded && loaded.n === n ? loaded.chapter : null;
  const loading = data === null || n === null || loaded?.n !== n;
  return { pt: data?.pt ?? null, chapter, loading, error: error || chapterFailed, n, goTo, habits: data?.habits ?? [] };
}
