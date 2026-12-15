import { useCallback, useEffect, useRef, useState } from "react";
import { fetchReels, reelLabStatus } from "./bridge";
import type { MacReels } from "./reels";

export type MacReelsState =
  | { phase: "loading" }
  /** Not the Mac app: the Library is text only (from the synced row). */
  | { phase: "not-mac" }
  | { phase: "old-mac" }
  | { phase: "error" }
  /** On the Mac, but the folder or its reels.json is missing (or unreadable): text only, with a way to choose the folder. */
  | { phase: "missing"; root: string | null }
  | { phase: "ready"; file: MacReels };

/**
 * reels.json from the Mac app, loaded once per session and kept in memory (never IndexedDB, never
 * synced); fetched again only when the Mac app says it changed (checked when the window regains focus).
 */
let cache: { exportedAt: string | null; file: MacReels } | null = null;

/** Test hook: forget the session's copy. */
export function forgetMacReels(): void {
  cache = null;
}

export function useMacReels(): { state: MacReelsState; reload: () => void } {
  const [state, setState] = useState<MacReelsState>(cache ? { phase: "ready", file: cache.file } : { phase: "loading" });
  const latest = useRef(0);

  const load = useCallback(async () => {
    const id = ++latest.current;
    const place = await reelLabStatus();
    if (id !== latest.current) return;
    if (place.kind !== "mac") return setState({ phase: place.kind });
    if (!place.found) return setState({ phase: "missing", root: place.root });
    if (cache && cache.exportedAt === place.exportedAt) return setState({ phase: "ready", file: cache.file });
    const parsed = await fetchReels();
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

  const reload = useCallback(() => void load(), [load]);
  return { state, reload };
}
