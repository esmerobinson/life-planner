// Her ticks and unticks of Oliver's to-dos made on THIS device (review C1/I4, 3 Dec 2026): the
// only thing the Together link ever sends to one of his to-dos (together/todos.ts). Written by
// tickItem / untickItem in the same transaction as the tick, and only while this device is signed
// in to Together: a difference found later (another device, a restore, a first sign-in) is never
// taken for her edit. One per to-do (the latest wins: an untick replaces a tick waiting to go),
// with the moment she made it, so the link drops it if Together changed after it.
//
// Kept in `syncMeta` (this device only: never synced, never in a backup).

import { db } from "./db";
import type { Item } from "../domain/types";
import { TOGETHER_META } from "../together/store";

export const TOGETHER_TICKS_META = "togetherTicks";

export interface PendingTick {
  /** Ticked (true) or unticked (false). */
  to: boolean;
  /** Epoch ms she did it (this device's clock). */
  at: number;
  /** Together refused it (its code): tried again on Send now or a new tick. */
  refused?: string;
  /**
   * Its `done_at` went; only the done event is left to settle, as long as Together's row is
   * still exactly as that write left it (`ours`: its `updated_at` then).
   */
  phase?: "event";
  ours?: string;
}

/** By Together to-do id. */
export type PendingTicks = Record<string, PendingTick>;

export async function readTicks(): Promise<PendingTicks> {
  return (((await db.syncMeta.get(TOGETHER_TICKS_META))?.value as PendingTicks | undefined) ?? {});
}

/**
 * Notes her tick (or untick) of one of Oliver's to-dos. Call inside a transaction that includes
 * `syncMeta`. Does nothing for any other to-do, or on a device not signed in to Together.
 */
export async function noteTogetherTick(item: Item, to: boolean): Promise<void> {
  if (!item.together) return;
  if (!(await db.syncMeta.get(TOGETHER_META))) return;
  const ticks = await readTicks();
  ticks[item.together.id] = { to, at: Date.now() };
  await db.syncMeta.put({ key: TOGETHER_TICKS_META, value: ticks });
}

/**
 * Replaces (or with null, removes) one to-do's pending tick, only if it is still the one made at
 * `at`: a newer tick she made meanwhile is never lost.
 */
export async function settleTick(id: string, at: number, next: PendingTick | null): Promise<void> {
  await db.transaction("rw", db.syncMeta, async () => {
    const ticks = await readTicks();
    if (ticks[id]?.at !== at) return;
    if (next) ticks[id] = next;
    else delete ticks[id];
    await db.syncMeta.put({ key: TOGETHER_TICKS_META, value: ticks });
  });
}

/** Forgets every pending tick (after a Replace: Together's state wins). */
export async function clearTicks(): Promise<void> {
  await db.syncMeta.delete(TOGETHER_TICKS_META);
}
