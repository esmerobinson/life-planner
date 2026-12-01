import { useCallback, useEffect, useRef, useState } from "react";
import { forgetUnsaved, stashUnsaved, type UnsavedKind } from "../data/unsaved";

/** Every mounted useHiddenFlush callback, so the Mac app can flush before a reload (bug #39). */
const hiddenFlushes = new Set<() => unknown>();

/** Runs every mounted save-on-hide now, as if the page were hidden; returns what they return. */
export function runHiddenFlushes(): unknown[] {
  const results: unknown[] = [];
  for (const run of [...hiddenFlushes]) {
    try {
      results.push(run());
    } catch (e) {
      results.push(Promise.reject(e));
    }
  }
  return results;
}

/**
 * Calls `flush` when the page is hidden (app switched away, phone locked) or being unloaded:
 * a backgrounded phone app may be ended without any blur or unmount.
 */
export function useHiddenFlush(flush: () => void): void {
  const ref = useRef(flush);
  ref.current = flush;
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") ref.current();
    };
    const onPageHide = () => ref.current();
    const run = () => ref.current() as unknown;
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    hiddenFlushes.add(run);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
      hiddenFlushes.delete(run);
    };
  }, []);
}

/** Autosave pause for typed text (round-3 brief: "debounced ~800ms"; a save delay, not motion). */
export const AUTOSAVE_MS = 800;

/**
 * A text field that saves itself: on `flush()` (blur), after a pause in typing when
 * `debounceMs` is given, and when the field goes away (panel closed or swapped), so
 * nothing typed is lost. While nothing is unsaved, a new stored value (e.g. from sync)
 * replaces the draft.
 */
export function useDraft(
  stored: string,
  /** `shown`: the text the field last loaded or saved, the base this edit was made on (re-review RI1). */
  save: (text: string, shown: string) => Promise<unknown>,
  debounceMs?: number,
  /**
   * A to-do's or goal's text (never the journal's): when the page is hidden or closed with words
   * not yet stored, a rescue copy is kept at once and saved at the next start if this save never
   * lands (data/unsaved.ts: the last second of typing survives a closed browser tab).
   */
  rescue?: { kind: UnsavedKind; id: string },
) {
  const [value, setValue] = useState(stored);
  const latest = useRef(stored);
  const saved = useRef(stored);
  /** The text known to be stored (saved.current is set as a save starts, this once it lands). */
  const landed = useRef(stored);
  const saveRef = useRef(save);
  saveRef.current = save;
  const rescueRef = useRef(rescue);
  rescueRef.current = rescue;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Take in a new stored value only while nothing typed is waiting.
  useEffect(() => {
    if (latest.current === saved.current && stored !== saved.current) {
      latest.current = stored;
      saved.current = stored;
      landed.current = stored;
      setValue(stored);
    }
  }, [stored]);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const text = latest.current;
    const before = saved.current;
    if (text === before) return;
    saved.current = text;
    void saveRef.current(text, before).then(
      () => {
        landed.current = text;
        const r = rescueRef.current;
        if (r) forgetUnsaved(r.kind, r.id, text);
      },
      () => {
        // Still unsaved, so the next flush tries again (the caller shows its save message).
        if (saved.current === text) saved.current = before;
      },
    );
  }, []);

  const set = useCallback(
    (text: string) => {
      latest.current = text;
      setValue(text);
      if (debounceMs === undefined) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, debounceMs);
    },
    [debounceMs, flush],
  );

  /** Puts the field back to what is stored (no save). */
  const reset = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    latest.current = saved.current;
    setValue(saved.current);
  }, []);

  // Closing or swapping the panel unmounts the field: save what was typed.
  useEffect(() => () => flush(), [flush]);
  // The app going to the background (a phone may end it there without a blur or unmount), or the
  // tab closing: words not stored yet also leave a rescue copy first, kept at once (data/unsaved.ts).
  useHiddenFlush(() => {
    const r = rescueRef.current;
    if (r && latest.current !== landed.current) stashUnsaved({ ...r, text: latest.current, shown: landed.current });
    flush();
  });

  return { value, set, flush, reset };
}
