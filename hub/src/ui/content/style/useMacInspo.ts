import { useCallback, useEffect, useRef, useState } from "react";
import { reelLabStatus } from "../reelLab/bridge";
import { fetchInspo, type MacInspo } from "./inspo";

export type MacInspoState =
  | { phase: "loading" }
  /** Not the Mac app: no pictures here. */
  | { phase: "not-mac" }
  | { phase: "old-mac" }
  | { phase: "error" }
  /** On the Mac, but inspo.json is missing or unreadable (an older exporter or Mac build, or no folder). */
  | { phase: "missing"; root: string | null }
  | { phase: "ready"; file: MacInspo };

/**
 * inspo.json from the Mac app, loaded once per session and kept in memory (never IndexedDB, never
 * synced), like reels.json (reelLab/useMacReels.ts). The exporter writes both on every run, so
 * the Mac's export stamp says when to fetch it again (checked when the window regains focus).
 */
let cache: { exportedAt: string | null; file: MacInspo } | null = null;

/** Test hook: forget the session's copy. */
export function forgetMacInspo(): void {
  cache = null;
}

export function useMacInspo(): { state: MacInspoState; reload: () => void } {
  const [state, setState] = useState<MacInspoState>(cache ? { phase: "ready", file: cache.file } : { phase: "loading" });
  const latest = useRef(0);

  const load = useCallback(async () => {
    const id = ++latest.current;
    const place = await reelLabStatus();
    if (id !== latest.current) return;
    if (place.kind !== "mac") return setState({ phase: place.kind });
    if (cache && place.exportedAt && cache.exportedAt === place.exportedAt) return setState({ phase: "ready", file: cache.file });
    const parsed = await fetchInspo();
    if (id !== latest.current) return;
    if (!parsed.ok) return setState({ phase: "missing", root: place.root });
    cache = { exportedAt: place.exportedAt, file: parsed.file };
    setState({ phase: "ready", file: parsed.file });
  }, []);

  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      latest.current++;
    };
  }, [load]);

  return { state, reload: () => void load() };
}
