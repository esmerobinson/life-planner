// Bug #50: an "Older copy from your backup" (data/restoreCopies.ts), shown like the journal's
// "Earlier version" lines: read-only, under a plain line saying what it is and when it was kept,
// so nothing she wrote is out of reach. In a to-do's or goal's panel (its own copies) and on the
// Backup page (every copy, the only place a copy of an emptied to-do shows).
// Fix round 1 (review I3): each copy says what the to-do or goal is like NOW. In the Bin: no Use,
// "Restore from Bin first" instead. Emptied: no Use. Changed since the copy was kept: said. A
// picture emptied since shows as "no longer available". Rows waiting for an app update (their
// synced copy can't be read yet) are shown too, as a note only: they settle when the app updates
// (fix round 2: nothing can send them meanwhile). Every copy is kept; past 3 for a row, the
// older ones fold away (shown on opening), never dropped.
// PLACEHOLDER look (CLAUDE.md art direction): magenta dashed outline, system font
// (styles/restoreCopies.css). Wording is provisional too (Esme's call).

import Dexie from "dexie";
import { Fragment, useCallback, useEffect, useState } from "react";
import { db } from "../data/db";
import { restoreFromBin, restoreGoalFromBin } from "../data/repo";
import {
  applyRestoreCopy, COPY_LABEL, listRestoreCopies, picturesOf, removeRestoreCopy, waitingForUpdate,
  type HeldTable, type RestoreCopy,
} from "../data/restoreCopies";
import { pictureIds } from "../domain/page";
import type { FileRow, ISODate } from "../domain/types";
import { whenWritten } from "./journal/ResponseView";

export const USE_COPY = "Use this copy";
export const REMOVE_COPY = "Remove this copy";
export const RESTORE_FIRST = "Restore from Bin first";
/** Past this many copies of one row, the older ones fold away (never dropped). */
export const SHOWN_COPIES = 3;
export const moreCopies = (n: number) => `${n} older ${n === 1 ? "copy" : "copies"}`;
export const COPY_NOT_SAVED = "That copy could not be used. Nothing was changed.";
/** Over the Backup page's list. */
export const COPIES_HEADING = "Older copies from your backup";
export const WAITING_HEADING = "Waiting for an app update";
export const PICTURE_SHOWN = "[Picture]";
export const PICTURE_GONE = "[Picture no longer available]";

const noun = (t: HeldTable) => (t === "items" ? "to-do" : "goal");
export const inBinLine = (t: HeldTable) => `This ${noun(t)} is in the Bin. Restore it from the Bin before using this copy.`;
export const emptiedLine = (t: HeldTable) => `This ${noun(t)} was emptied from the Bin, so this copy can't be used. You can still read it.`;
export const changedLine = (t: HeldTable) => `This ${noun(t)} has changed since this copy was kept.`;
export const waitingLine = (t: HeldTable) =>
  `This ${noun(t)} isn't syncing yet: its synced version comes from a newer version of the app. Your changes here are kept, and are sorted out when this app updates.`;

const STATUS_WORDS: Record<string, string> = {
  open: "Open", done: "Done", archived: "Archived", deleted: "In the Bin", purged: "Emptied from the Bin",
};

interface Live {
  copies: RestoreCopy[];
  /** The to-do or goal as it is now, per copy key. */
  now: Map<string, { status?: string; updatedAt?: number; title?: string } | undefined>;
  /** Picture ids the copies show that are gone (emptied, or not on this device). */
  gone: Set<string>;
  waiting: { table: HeldTable; id: string; title?: string }[];
}

/** Every copy (or one row's), and the rows waiting for an update, re-read whenever anything is stored. */
function useLive(only?: { table: HeldTable; id: string }): Live {
  const [live, setLive] = useState<Live>({ copies: [], now: new Map(), gone: new Set(), waiting: [] });
  const table = only?.table;
  const id = only?.id;
  const load = useCallback(async (): Promise<Live> => {
    const all = await listRestoreCopies();
    const copies = table ? all.filter((c) => c.table === table && c.id === id) : all;
    const now = new Map<string, { status?: string; updatedAt?: number } | undefined>();
    const gone = new Set<string>();
    for (const c of copies) {
      now.set(c.key, (await db.table(c.table).get(c.id)) as { status?: string; updatedAt?: number } | undefined);
      for (const p of picturesOf(c)) {
        const f = (await db.files.get(p)) as FileRow | undefined;
        if (!f || f.status === "purged" || f.data === "") gone.add(p);
      }
    }
    const waiting = [];
    for (const w of await waitingForUpdate()) {
      if (table && (w.table !== table || w.id !== id)) continue;
      waiting.push({ ...w, title: ((await db.table(w.table).get(w.id)) as { title?: string } | undefined)?.title });
    }
    return { copies, now, gone, waiting };
  }, [table, id]);
  useEffect(() => {
    let on = true;
    const read = () => void load().then((l) => on && setLive(l), () => undefined);
    read();
    Dexie.on.storagemutated.subscribe(read);
    return () => {
      on = false;
      Dexie.on.storagemutated.unsubscribe(read);
    };
  }, [load]);
  return live;
}

interface Props {
  today: ISODate;
  onChanged?: () => Promise<void> | void;
}

/** The copies of one to-do or goal (and a waiting note), under its page. Nothing when there are none. */
export function RestoreCopiesOf({ table, id, today, onChanged }: Props & { table: HeldTable; id: string }) {
  const live = useLive({ table, id });
  if (live.copies.length === 0 && live.waiting.length === 0) return null;
  return (
    <section className="restore-copies">
      {live.waiting.map((w) => (
        <WaitingView key={w.id} table={w.table} />
      ))}
      <Folded copies={live.copies} render={(c) => <CopyView key={c.key} copy={c} live={live} today={today} onChanged={onChanged} />} />
    </section>
  );
}

/** Every copy and every waiting row, for the Backup page. Nothing when there are none. */
export function RestoreCopiesList({ today, onChanged }: Props) {
  const live = useLive();
  return (
    <>
      {live.waiting.length > 0 && (
        <section className="restore-copies">
          <h2>{WAITING_HEADING}</h2>
          {live.waiting.map((w) => (
            <WaitingView key={`${w.table}:${w.id}`} table={w.table} title={w.title ?? ""} />
          ))}
        </section>
      )}
      {live.copies.length > 0 && (
        <section className="restore-copies">
          <h2>{COPIES_HEADING}</h2>
          <Folded copies={live.copies} render={(c) => <CopyView key={c.key} copy={c} live={live} today={today} onChanged={onChanged} withTitle />} />
        </section>
      )}
    </>
  );
}

/**
 * Each row's copies, newest first: the newest SHOWN_COPIES shown, the older ones folded under
 * "N older copies" (all there on opening; nothing is ever dropped).
 */
function Folded({ copies, render }: { copies: RestoreCopy[]; render: (c: RestoreCopy) => JSX.Element }) {
  const rows = new Map<string, RestoreCopy[]>();
  for (const c of copies) {
    const k = `${c.table}\u0000${c.id}`;
    rows.set(k, [c, ...(rows.get(k) ?? [])]);
  }
  return (
    <>
      {[...rows].map(([k, list]) => (
        <Fragment key={k}>
          {list.slice(0, SHOWN_COPIES).map(render)}
          {list.length > SHOWN_COPIES && (
            <details className="restore-copies-more">
              <summary>{moreCopies(list.length - SHOWN_COPIES)}</summary>
              {list.slice(SHOWN_COPIES).map(render)}
            </details>
          )}
        </Fragment>
      ))}
    </>
  );
}

function WaitingView({ table, title }: { table: HeldTable; title?: string }) {
  return (
    <div className="restore-copy" role="group" aria-label={WAITING_HEADING}>
      <p className="restore-copy-label">{WAITING_HEADING}</p>
      {title !== undefined && <p className="restore-copy-title">{title || "(no title)"}</p>}
      <p>{waitingLine(table)}</p>
    </div>
  );
}

/** Her notes as text, each picture line as "[Picture]" or "[Picture no longer available]". */
function NotesText({ notes, gone }: { notes: string; gone: ReadonlySet<string> }) {
  const lines = notes.split("\n");
  return (
    <p className="restore-copy-text">
      {lines.map((line, i) => {
        const ids = pictureIds(line);
        const text = ids.length ? ids.map((p) => (gone.has(p) ? PICTURE_GONE : PICTURE_SHOWN)).join(" ") : line;
        return (
          <Fragment key={i}>
            {i > 0 && "\n"}
            {text}
          </Fragment>
        );
      })}
    </p>
  );
}

function CopyView({ copy, live, today, onChanged, withTitle }: Props & { copy: RestoreCopy; live: Live; withTitle?: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const row = copy.row as { title?: string; status?: string; why?: string; notes?: string; did?: { note?: string }[] };
  const now = live.now.get(copy.key);
  const label = `${COPY_LABEL[copy.from]} · kept ${whenWritten(copy.keptAt)}`;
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
  const inBin = now?.status === "deleted";
  const emptied = now?.status === "purged";
  const changed = !inBin && !emptied && typeof now?.updatedAt === "number" && now.updatedAt > copy.keptAt;
  return (
    <div className="restore-copy" role="group" aria-label={label}>
      <p className="restore-copy-label">{label}</p>
      {inBin && <p>{inBinLine(copy.table)}</p>}
      {emptied && <p>{emptiedLine(copy.table)}</p>}
      {changed && <p>{changedLine(copy.table)}</p>}
      {(withTitle || row.title) && <p className="restore-copy-title">{row.title || "(no title)"}</p>}
      {row.status && STATUS_WORDS[row.status] && <p>{STATUS_WORDS[row.status]}</p>}
      {row.why && <p className="restore-copy-text">{row.why}</p>}
      {row.notes && <NotesText notes={row.notes} gone={live.gone} />}
      {did.map((n, i) => (
        <p key={i} className="restore-copy-text">{`What I did: ${n}`}</p>
      ))}
      <div className="form-actions">
        {inBin && (
          <button type="button" disabled={busy} onClick={() => void act(() =>
            copy.table === "items" ? restoreFromBin(copy.id, today) : restoreGoalFromBin(copy.id, today))}>
            {RESTORE_FIRST}
          </button>
        )}
        {!inBin && !emptied && (
          <button type="button" disabled={busy} onClick={() => void act(() => applyRestoreCopy(copy.key))}>
            {USE_COPY}
          </button>
        )}
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => void act(() => removeRestoreCopy(copy.key))}>
          {REMOVE_COPY}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
