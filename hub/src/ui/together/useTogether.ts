import { liveQuery } from "dexie";
import { useEffect, useState, useSyncExternalStore } from "react";
import { db } from "../../data/db";
import { readAuth, readSent, type TogetherAuth, type TogetherSent } from "../../together/store";
import { readTodoRecord, type TogetherTodos } from "../../together/todos";
import { readTicks, type PendingTicks } from "../../data/togetherTicks";
import { togetherRunner, type TogetherRunner } from "../../together/runner";

export interface TogetherView {
  auth: TogetherAuth | undefined;
  sent: TogetherSent | undefined;
  /** Oliver's to-dos (together/todos.ts). */
  todos?: TogetherTodos | undefined;
  /** Her ticks of his to-dos waiting on this device (data/togetherTicks.ts). */
  ticks?: PendingTicks;
}

/** The Together settings on this device, kept current (across tabs too). */
export function useTogetherMeta(): TogetherView | null {
  const [v, setV] = useState<TogetherView | null>(null);
  useEffect(() => {
    const sub = liveQuery(async () => ({ auth: await readAuth(db), sent: await readSent(db), todos: await readTodoRecord(db), ticks: await readTicks() })).subscribe({
      next: setV,
      error: () => undefined,
    });
    return () => sub.unsubscribe();
  }, []);
  return v;
}

export function useRunner(runner: TogetherRunner = togetherRunner) {
  return useSyncExternalStore(runner.subscribe, runner.getState);
}
