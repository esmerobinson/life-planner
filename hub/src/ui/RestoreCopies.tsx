// Bug #50: an "Older copy from your backup" (data/restoreCopies.ts), shown like the journal's
// "Earlier version" lines: read-only, under a plain line saying what it is, so nothing she wrote
// is out of reach. Use this copy / Remove this copy. In a to-do's or goal's panel (its own
// copies) and on the Backup page (every copy, the only place a copy of an emptied to-do shows).
// PLACEHOLDER look (CLAUDE.md art direction): magenta dashed outline, system font
// (styles/restoreCopies.css). Wording is provisional too (Esme's call).

import Dexie from "dexie";
import { useCallback, useEffect, useState } from "react";
import { COPY_LABEL, listRestoreCopies, removeRestoreCopy, applyRestoreCopy, type HeldTable, type RestoreCopy } from "../data/restoreCopies";
import { whenWritten } from "./journal/ResponseView";

export const USE_COPY = "Use this copy";
export const REMOVE_COPY = "Remove this copy";
export const COPY_NOT_SAVED = "That copy could not be used. Nothing was changed.";
/** Over the Backup page's list. */
export const COPIES_HEADING = "Older copies from your backup";

const STATUS_WORDS: Record<string, string> = {
  open: "Open", done: "Done", archived: "Archived", deleted: "In the Bin", purged: "Emptied from the Bin",
};

/** Every copy (or one row's), re-read whenever anything is stored. */
function useCopies(only?: { table: HeldTable; id: string }) {
  const [copies, setCopies] = useState<RestoreCopy[]>([]);
  const table = only?.table;
  const id = only?.id;
  const load = useCallback(async () => {
    const all = await listRestoreCopies();
    return table ? all.filter((c) => c.table === table && c.id === id) : all;
  }, [table, id]);
  useEffect(() => {
    let live = true;
    const read = () => void load().then((c) => live && setCopies(c), () => undefined);
    read();
    Dexie.on.storagemutated.subscribe(read);
    return () => {
      live = false;
      Dexie.on.storagemutated.unsubscribe(read);
    };
  }, [load]);
  return copies;
}

/** The copies of one to-do or goal, under its page. Nothing when there are none. */
export function RestoreCopiesOf({ table, id, onChanged }: { table: HeldTable; id: string; onChanged?: () => Promise<void> | void }) {
  const copies = useCopies({ table, id });
  if (copies.length === 0) return null;
  return (
    <section className="restore-copies">
      {copies.map((c) => (
        <CopyView key={c.key} copy={c} onChanged={onChanged} />
      ))}
    </section>
  );
}

/** Every copy, for the Backup page. Nothing when there are none. */
export function RestoreCopiesList({ onChanged }: { onChanged?: () => Promise<void> | void }) {
  const copies = useCopies();
  if (copies.length === 0) return null;
  return (
    <section className="restore-copies">
      <h2>{COPIES_HEADING}</h2>
      {copies.map((c) => (
        <CopyView key={c.key} copy={c} onChanged={onChanged} withTitle />
      ))}
    </section>
  );
}

function CopyView({ copy, onChanged, withTitle }: { copy: RestoreCopy; onChanged?: () => Promise<void> | void; withTitle?: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const row = copy.row as { title?: string; status?: string; why?: string; notes?: string; did?: { note?: string }[] };
  const label = `${COPY_LABEL[copy.from]} · ${whenWritten(copy.keptAt)}`;
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      await onChanged?.();
    } catch {
      setError(COPY_NOT_SAVED);
    } finally {
      setBusy(false);
    }
  }
  const did = (row.did ?? []).map((d) => d.note).filter((n): n is string => typeof n === "string" && n.trim() !== "");
  return (
    <div className="restore-copy" role="group" aria-label={label}>
      <p className="restore-copy-label">{label}</p>
      {(withTitle || row.title) && <p className="restore-copy-title">{row.title || "(no title)"}</p>}
      {row.status && STATUS_WORDS[row.status] && <p>{STATUS_WORDS[row.status]}</p>}
      {row.why && <p className="restore-copy-text">{row.why}</p>}
      {row.notes && <p className="restore-copy-text">{row.notes}</p>}
      {did.map((n, i) => (
        <p key={i} className="restore-copy-text">{`What I did: ${n}`}</p>
      ))}
      <div className="form-actions">
        <button type="button" disabled={busy} onClick={() => void act(() => applyRestoreCopy(copy.key))}>
          {USE_COPY}
        </button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => void act(() => removeRestoreCopy(copy.key))}>
          {REMOVE_COPY}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
