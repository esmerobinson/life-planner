// When the exercise backup saves (saver.ts): after each sync run that finishes in this session
// with a newer "last synced", never on opening (a private tick from another device may still be on
// its way). One run at a time; a trigger during a run asks for one more.

import type { SyncWatch } from "../inbox/runner";
import { runBackup, type BackupOutcome } from "./saver";

export class BackupRunner {
  private last: BackupOutcome | null = null;
  private readonly listeners = new Set<() => void>();
  private running: Promise<void> | null = null;
  private again = false;

  constructor(private readonly runOnce: () => Promise<BackupOutcome>) {}

  getState = (): BackupOutcome | null => this.last;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  start(sync: SyncWatch): () => void {
    let seen = sync.getState().lastSyncedAt;
    return sync.subscribe(() => {
      const s = sync.getState();
      if (s.status === "syncing" || s.lastSyncedAt === null || s.lastSyncedAt === seen) return;
      seen = s.lastSyncedAt;
      void this.run();
    });
  }

  run(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    const p = (async () => {
      do {
        this.again = false;
        try {
          this.last = await this.runOnce();
        } catch {
          this.last = { kind: "unavailable" };
        }
        for (const fn of this.listeners) fn();
      } while (this.again);
    })().finally(() => {
      this.running = null;
    });
    this.running = p;
    return p;
  }
}

/** The app's one runner, on the browser's fetch. */
export const backupRunner = new BackupRunner(() => runBackup({ fetch: (input, init) => fetch(input, init) }));
