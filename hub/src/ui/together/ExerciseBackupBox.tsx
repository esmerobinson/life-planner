import { useEffect, useState, useSyncExternalStore } from "react";
import { backupRunner, type BackupRunner } from "../../backup/runner";
import { readBackupState, switchBackup, type BackupEnv, type BackupState } from "../../backup/saver";
import { PrivateDays } from "./TogetherBox";
import { EXERCISE_BACKUP_WORDS as W } from "./wording";
import "./together.css";

const browser: BackupEnv = { fetch: (input, init) => fetch(input, init) };

/**
 * PLACEHOLDER look (magenta, system font, no easing): the Design session decides it. The exercise
 * backup on the Sync page (backup/saver.ts): what Oliver can see, when it was last saved, on or off.
 * Shown only once the server has answered (nothing for a device without sync, or an older server).
 */
export function ExerciseBackupBox({ runner = backupRunner, env = browser }: { runner?: BackupRunner; env?: BackupEnv }) {
  const outcome = useSyncExternalStore(runner.subscribe, runner.getState);
  const [state, setState] = useState<BackupState | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);

  // Again after each run: a save (here) or the switch (on another device) may have changed it.
  useEffect(() => {
    let gone = false;
    void readBackupState(env).then((s) => !gone && s && setState(s)).catch(() => undefined);
    return () => void (gone = true);
  }, [env, outcome]);

  async function turn(on: boolean) {
    setBusy(true);
    setProblem(false);
    try {
      const s = await switchBackup(env, on);
      if (!s) return setProblem(true);
      setState(s);
      if (on) void runner.run();
    } catch {
      setProblem(true);
    } finally {
      setBusy(false);
    }
  }

  if (!state) return null;
  return (
    <section className="together-placeholder" aria-labelledby="exercise-backup-heading">
      <h2 id="exercise-backup-heading">{W.heading}</h2>
      <p>{W.what}</p>
      <p>{W.privacy}</p>
      <p role="status">{!state.on ? W.off : state.savedAt ? W.lastSaved(new Date(state.savedAt).toLocaleString()) : W.notSaved}</p>
      {!state.on && <p className="together-warning">{W.before}</p>}
      <div className="form-actions">
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => void turn(!state.on)}>
          {state.on ? W.turnOff : W.turnOn}
        </button>
      </div>
      {problem && <p role="alert">{W.problem}</p>}
      {/* Here whether or not this device is signed in to Together, and before the backup is ever on. */}
      <PrivateDays exerciseOnly />
    </section>
  );
}
