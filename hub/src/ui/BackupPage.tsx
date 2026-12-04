import { Link } from "react-router-dom";
import { useContext, useEffect, useRef, useState } from "react";
import { exportBackup, FOREIGN_JOURNAL_BACKUP, INVALID_BACKUP, NEWER_BACKUP, RESTORE_FAILED, restoreBackup } from "../data/backup";
import { backupParts, NotJsonError, readBackupJson } from "../data/backupParts";
import { requestPersistence, type PersistenceStatus } from "../data/storage";
import type { ISODate } from "../domain/types";
import { ImportPanel } from "./ImportPanel";
import { RestoreCopiesList } from "./RestoreCopies";
import { ShellContext } from "./shellContext";
import { syncController, useSyncState } from "../sync";
import { mergeBlocked, REPLACE_OFF_WHILE_SYNCING, replaceBlocked, WAITING_FIRST_SYNC } from "../data/syncGate";

/** Simple sign-in, fix round 3 (placeholder wording): where Replace is turned back on. */
export const REPLACE_HOW = "To use Replace, sign out on the Sync page first (Sign out without locking my journal is enough).";

/**
 * Cleanup delay before the temporary download link is released (a technical wait,
 * not an animation timing). Releasing it straight after click() can cancel the
 * download in Safari.
 */
const REVOKE_AFTER_MS = 60000;

const PERSISTENCE_TEXT: Record<PersistenceStatus, string> = {
  persisted: "Your browser has agreed to keep this data.",
  "not-persisted": "Your browser has not promised to keep this data. Download backups regularly.",
  unsupported: "This browser cannot promise to keep data.",
};

export function BackupPage({ today }: { today: ISODate }) {
  const shell = useContext(ShellContext);
  const [ownStatus, setOwnStatus] = useState<PersistenceStatus | null>(null);
  const persistence = shell?.persistence ?? ownStatus;
  /** The chosen file, read (`data` is null when it is not JSON: restoring it says it is damaged). */
  const [chosen, setChosen] = useState<{ data: unknown } | null>(null);
  const [fileName, setFileName] = useState("");
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const sync = useSyncState();
  const mergeOff = mergeBlocked(sync);
  const replaceOff = replaceBlocked(sync);

  useEffect(() => {
    void syncController.reload();
  }, []);

  // Replace is not offered while sync is on; fall back to Merge if it was picked.
  useEffect(() => {
    if (replaceOff) setMode("merge");
  }, [replaceOff]);

  // Inside the shell the status comes from its single start-up request.
  const inShell = shell !== null;
  useEffect(() => {
    if (inShell) return;
    let live = true;
    void requestPersistence().then((s) => live && setOwnStatus(s));
    return () => {
      live = false;
    };
  }, [inShell]);

  async function download() {
    setError("");
    try {
      const file = await exportBackup(today);
      // In pieces, never one string: a browser cannot make a string as long as many photos.
      const blob = new Blob(backupParts(file), { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `life-hub-backup-${file.exportedOn}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
      setMessage("Backup file made.");
    } catch {
      setMessage("");
      setError("The backup could not be made. Try again.");
    }
  }

  function changeMode(m: "merge" | "replace") {
    setMode(m);
    setConfirmed(false);
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setMessage("");
    setError("");
    setConfirmed(false);
    if (!file) return;
    try {
      // Read in pieces for the same reason (one row at a time); a broken file is kept as
      // "not JSON" so Restore says it is damaged, as before.
      const data = await readBackupJson(file).catch((e: unknown) => {
        if (e instanceof NotJsonError) return null;
        throw e;
      });
      setChosen({ data });
      setFileName(file.name);
    } catch {
      setChosen(null);
      setFileName("");
      setError("That file could not be read.");
    }
  }

  async function restore() {
    if (inFlight.current || chosen === null) return;
    if (mode === "replace" && !confirmed) return;
    inFlight.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    let done = false;
    try {
      const r = await restoreBackup(chosen.data, mode);
      done = true;
      setMessage(
        `Added ${r.addedItems} ${r.addedItems === 1 ? "task" : "tasks"} and ${r.addedGoals} ${
          r.addedGoals === 1 ? "goal" : "goals"
        }. ${r.skipped} already here.`,
      );
      setConfirmed(false);
    } catch (err) {
      const known = [INVALID_BACKUP, NEWER_BACKUP, WAITING_FIRST_SYNC, REPLACE_OFF_WHILE_SYNCING, FOREIGN_JOURNAL_BACKUP];
      setError(err instanceof Error && known.includes(err.message) ? err.message : RESTORE_FAILED);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
    // Outside the try: a refresh problem must never read as a failed restore.
    if (done) {
      try {
        await shell?.refresh();
      } catch {
        /* the data is saved; views re-read on the next visit */
      }
    }
  }

  const replacing = mode === "replace";

  return (
    <section className="backup-page">
      <h1>Backup</h1>
      <p>Your tasks are saved in this browser only.</p>
      {persistence && <p>{PERSISTENCE_TEXT[persistence]}</p>}

      <p>
        If you used localhost:5173 before, that is a different address with its own saved data. Open it, download a
        backup there, then restore it here with Merge.
      </p>

      <h2>Download a backup</h2>
      <div className="form-actions">
        <button type="button" onClick={() => void download()}>
          Download backup
        </button>
      </div>

      <h2>Restore from a backup</h2>
      <label className="form-field">
        <span className="form-label">Backup file</span>
        <input type="file" accept=".json,application/json" onChange={(e) => void onFile(e)} />
      </label>
      {fileName && <p>{`Chosen: ${fileName}`}</p>}
      <fieldset>
        <legend>How to restore</legend>
        <label className="form-check">
          <input type="radio" name="restore-mode" checked={!replacing} onChange={() => changeMode("merge")} />
          Merge (add what is missing)
        </label>
        <label className="form-check">
          <input
            type="radio"
            name="restore-mode"
            checked={replacing}
            disabled={replaceOff}
            onChange={() => changeMode("replace")}
          />
          Replace everything
        </label>
      </fieldset>
      {replaceOff && (
        <p>
          {REPLACE_OFF_WHILE_SYNCING} {REPLACE_HOW}{" "}
          <Link to="/sync">Sync</Link>
        </p>
      )}

      {!replacing && (
        <div className="form-actions">
          <button type="button" disabled={busy || chosen === null || mergeOff} onClick={() => void restore()}>
            Merge
          </button>
        </div>
      )}
      {!replacing && mergeOff && <p>{WAITING_FIRST_SYNC}</p>}
      {replacing && (
        <div>
          <p>Download a backup first.</p>
          <div className="form-actions">
            <button type="button" className="btn-secondary" onClick={() => void download()}>
              Download backup
            </button>
          </div>
          <p>Replace removes everything here and puts the file's tasks and goals in its place.</p>
          <label className="form-check">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            I understand replace removes what is here now
          </label>
          <div className="form-actions">
            <button type="button" disabled={busy || chosen === null || !confirmed} onClick={() => void restore()}>
              Replace
            </button>
          </div>
        </div>
      )}

      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}

      <RestoreCopiesList today={today} onChanged={() => void shell?.refresh()} />

      <details>
        <summary>Import from a file</summary>
        <ImportPanel today={today} onImported={() => void shell?.refresh()} />
      </details>
    </section>
  );
}
