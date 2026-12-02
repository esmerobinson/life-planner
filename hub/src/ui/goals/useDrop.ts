// Goals v2: content drops, text never shrinks (design 5.1), measured on the real layout (fix round 3:
// the estimated heights didn't hold in a real browser). After each render, if what is shown doesn't
// fit, the next part in the design's drop order goes; when the element's size changes, it starts
// again from nothing dropped. Without layout (tests, first paint) nothing is measured or dropped.

import { useLayoutEffect, useRef, useState } from "react";

/**
 * `overflows(el)` says whether `el`'s content doesn't fit at the current level. Returns the ref for
 * the element and the level (0: nothing dropped … max: everything droppable dropped).
 */
export function useDropLevel<T extends HTMLElement>(
  max: number,
  overflows: (el: T) => boolean,
  start = 0,
  /** The element whose size change starts over (default: the element itself). Must not change size with the level. */
  watch: (el: T) => Element | null = (el) => el,
): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [level, setLevel] = useState(start);
  const size = useRef("");
  const startRef = useRef(start);
  startRef.current = start;
  // After every render: one more step while it still doesn't fit (React re-renders before paint).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || el.clientHeight === 0) return;
    if (level < max && overflows(el)) setLevel((l) => Math.min(max, l + 1));
  });
  // A new size starts over (it may fit with less dropped now).
  useLayoutEffect(() => {
    const el = ref.current;
    const target = el && watch(el);
    if (!el || !target || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const now = `${target.clientWidth}x${target.clientHeight}`;
      if (now === size.current) return;
      const first = size.current === "";
      size.current = now;
      if (!first) setLevel(startRef.current);
    });
    ro.observe(target);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [ref, Math.max(level, start)];
}

/** "d1 d2 d3" for level 3: every step up to it, so CSS can drop part n with `.dn`. */
export const dropClasses = (level: number): string => Array.from({ length: level }, (_, i) => ` d${i + 1}`).join("");

/** An element's content runs past its box (1px slack). */
export const spills = (el: Element | null): boolean => !!el && el.scrollHeight > el.clientHeight + 1;

/** `inner` is cut off by `outer` (or has no height while it should show). */
export function cutBy(inner: Element, outer: Element): boolean {
  const a = inner.getBoundingClientRect();
  const b = outer.getBoundingClientRect();
  return a.height === 0 || a.top < b.top - 0.5 || a.bottom > b.bottom + 0.5;
}
