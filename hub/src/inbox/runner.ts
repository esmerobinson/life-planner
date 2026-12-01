// When the Claude inbox runs (filer.ts): once when the app opens (filing only: no key is made
// before this session's first sync has pulled any key another device made), and after each sync run that
// finishes with a newer "last synced" (so drops are filed soon after they arrive, and a filed
// drop is reported once the sync after it has sent her words). One run at a time; a trigger
// during a run asks for one more. Holds the latest outcome for the Mental health exercise tab.

import { runInbox, type InboxOutcome } from "./filer";

/** The parts of the sync controller the runner watches. */
export interface SyncWatch {
  getState(): { status: string; lastSyncedAt: number | null };
  subscribe(fn: () => void): () => void;
}

export class InboxRunner {
  private last: InboxOutcome | null = null;
  private readonly listeners = new Set<() => void>();
  private running: Promise<void> | null = null;
  private again = false;

  /** A sync run finished in this session (then, and only then, a run may make the inbox key). */
  private synced = false;

  constructor(private readonly runOnce: (opts: { mayMakeKey: boolean }) => Promise<InboxOutcome>) {}

  getState = (): InboxOutcome | null => this.last;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  start(sync: SyncWatch): () => void {
    let seen = sync.getState().lastSyncedAt;
    const off = sync.subscribe(() => {
      const s = sync.getState();
      if (s.status === "syncing" || s.lastSyncedAt === null || s.lastSyncedAt === seen) return;
      seen = s.lastSyncedAt;
      this.synced = true;
      void this.run();
    });
    void this.run(); // the app opening
    return off;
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
          this.last = await this.runOnce({ mayMakeKey: this.synced });
        } catch {
          this.last = { kind: "unavailable" };
        }
        for (const fn of this.listeners) fn();
      } while (this.again);
    })();
    this.running = p;
    void p.finally(() => {
      if (this.running === p) this.running = null;
    });
    return p;
  }
}

/** The app's one runner, on the browser's fetch. */
export const inboxRunner = new InboxRunner(({ mayMakeKey }) => runInbox({ fetch: (input, init) => fetch(input, init), mayMakeKey }));
