import { InboxRunner, type SyncWatch } from "./runner";
import type { InboxOutcome } from "./filer";

// When the inbox runs: on opening, then after each finished sync run with a newer "last synced";
// never during a sync; a trigger during a run asks for exactly one more.

function fakeSync() {
  let state = { status: "idle", lastSyncedAt: null as number | null };
  const listeners = new Set<() => void>();
  const watch: SyncWatch = { getState: () => state, subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)) };
  return { watch, set: (s: Partial<typeof state>) => ((state = { ...state, ...s }), listeners.forEach((fn) => fn())) };
}

it("runs on opening and after each finished sync, never during one; overlapping triggers make one more run", async () => {
  let runs = 0;
  const allowed: boolean[] = [];
  let release: () => void = () => undefined;
  const runner = new InboxRunner(async ({ mayMakeKey }) => {
    runs++;
    allowed.push(mayMakeKey);
    await new Promise<void>((r) => (release = r));
    return { kind: "off" } satisfies InboxOutcome;
  });
  const sync = fakeSync();
  const stop = runner.start(sync.watch);
  expect(runs).toBe(1); // opening
  sync.set({ status: "syncing" });
  sync.set({ status: "idle", lastSyncedAt: 1 }); // during the first run: one more asked for
  sync.set({ status: "idle", lastSyncedAt: 2 });
  release();
  await new Promise((r) => setTimeout(r, 0));
  expect(runs).toBe(2);
  release();
  await new Promise((r) => setTimeout(r, 0));
  expect(runs).toBe(2);
  expect(runner.getState()).toEqual({ kind: "off" });
  // The opening run may not make the inbox key; a run after this session's sync may (review 1).
  expect(allowed).toEqual([false, true]);
  sync.set({ status: "idle", lastSyncedAt: 2 }); // same "last synced": nothing
  expect(runs).toBe(2);
  stop();
  sync.set({ status: "idle", lastSyncedAt: 3 });
  expect(runs).toBe(2);
});
