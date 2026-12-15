import { useEffect, useRef, useState } from "react";

/** How long after the last key a field saves by itself (as the shot list's fields). */
export const SAVE_AFTER_MS = 700;

/**
 * Typed freely; saved shortly after typing stops, on leaving the field, and when it closes (never
 * lose what she typed). The saved value changing beside it (another device, a re-render) is followed
 * unless she is typing. `multiline`: a textarea.
 */
export function AutoField({
  value, label, save, max, multiline = false, rows = 3, placeholder, className, onEnter, autoFocus, onEscape, list, type = "text",
}: {
  value: string;
  label: string;
  save: (v: string) => Promise<void> | void;
  max?: number;
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  className?: string;
  /** Enter in a one-line field: saves now, then this. */
  onEnter?: () => void;
  onEscape?: () => void;
  autoFocus?: boolean;
  /** A datalist's id (suggestions, e.g. her projects). */
  list?: string;
  type?: "text" | "date";
}) {
  const [draft, setDraft] = useState(value);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ draft, save });
  latest.current = { draft, save };
  /** What was last saved from here: its stored (trimmed) echo never rewrites the field (review 1). */
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (dirty.current) return;
    const mine = sent.current;
    if (mine !== null && (value === mine || value === mine.trim() || value === mine.trimEnd())) return;
    setDraft(value);
  }, [value]);
  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current) return;
    dirty.current = false;
    sent.current = latest.current.draft;
    void latest.current.save(latest.current.draft);
  };
  useEffect(() => flush, []);
  const common = {
    "aria-label": label,
    className,
    maxLength: max,
    placeholder,
    value: draft,
    autoFocus,
    onBlur: flush,
    onChange: (e: { target: { value: string } }) => {
      setDraft(e.target.value);
      dirty.current = true;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_AFTER_MS);
    },
  };
  if (multiline) return <textarea rows={rows} {...common} />;
  return (
    <input
      type={type}
      list={list}
      {...common}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          flush();
          onEnter?.();
        } else if (e.key === "Escape") {
          onEscape?.();
        }
      }}
    />
  );
}
