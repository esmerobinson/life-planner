// Her ticks and unticks of Oliver's to-dos (review C1/I4, 3 Dec 2026; coordinator, 3 Dec: "ticks
// made on ANY of her devices must reach Together"): the only thing the Together link ever sends to
// one of his to-dos (together/todos.ts).
//
// - The action itself is SYNCED, on the to-do: `Item.togetherTick = { done, at, device }`, set by
//   tickItem / untickItem in the same write as the tick, on any device. One per to-do (the latest
//   wins: an untick replaces a tick waiting to go). The device signed in to Together sends it,
//   drops it if Together changed after `at`, and then clears it. A difference that isn't such an
//   action (a restore, an old copy, a first sign-in) is never sent.
// - How the sending device is getting on with it (Together refused it; only its done event is left)
//   is kept in `syncMeta` (this device only: never synced, never in a backup), by to-do, for the
//   action made at `at`.

import { db } from "./db";
import type { Item, TogetherTick } from "../domain/types";
import { DEVICE_ID_META } from "./deviceIds";
import { keepOwnStamps } from "./changeTracking";

export const TOGETHER_TICKS_META = "togetherTicks";

/** The sending device's progress with one to-do's action (the one made at `at`). */
export interface TickState {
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
export type TickStates = Record<string, TickState>;

/**
 * The fields a tick (or untick) of `item` adds to its write: her action for Together, if it is one
 * of Oliver's to-dos. Call inside a transaction that includes `syncMeta` (for the device id).
 */
export async function tickFields(item: Item, done: boolean): Promise<Pick<Item, "togetherTick">> {
  if (!item.together) return {};
  const device = (await db.syncMeta.get(DEVICE_ID_META))?.value;
  // The row version she was looking at: Together changing after it makes the action out of date
  // (judged by version, never by comparing her clock with Together's; fix round 5).
  const tick: TogetherTick = {
    done, at: Date.now(), ...(typeof device === "string" ? { device } : {}), ...(item.together.v ? { seen: item.together.v } : {}),
  };
  return { togetherTick: tick };
}

export async function readTicks(): Promise<TickStates> {
  return (((await db.syncMeta.get(TOGETHER_TICKS_META))?.value as TickStates | undefined) ?? {});
}

/** Sets one to-do's sending state (replacing any for an older action), or with null removes it if it is for `at`. */
export async function saveTickState(id: string, at: number, next: TickState | null): Promise<void> {
  await db.transaction("rw", db.syncMeta, async () => {
    const all = await readTicks();
    if (next) all[id] = next;
    else if (all[id]?.at === at) delete all[id];
    else return;
    await db.syncMeta.put({ key: TOGETHER_TICKS_META, value: all });
  });
}

/** Forgets every sending state on this device. */
export async function clearTicks(): Promise<void> {
  await db.syncMeta.delete(TOGETHER_TICKS_META);
}

/** The to-do without its action, if the action is still the one made at `at` (null: nothing to clear). */
export function withoutTick(item: Item, at: number): Item | null {
  if (item.togetherTick?.at !== at) return null;
  const { togetherTick: _t, ...rest } = item;
  return rest;
}

/**
 * Clears the action made at `at` from a to-do (a newer one she made meanwhile is kept). Written
 * with the row's own stamp + 1, never "now" (re-review RI2): an edit she made meanwhile on another
 * device, not synced here yet, always wins over it. A copy that still carries the action is
 * harmless: it is settled again (already so, or older than Together's last change).
 */
export async function clearItemTick(itemId: string, at: number, v?: string): Promise<void> {
  await db.transaction("rw", db.items, async () => {
    keepOwnStamps();
    const item = await db.items.get(itemId);
    const next = item && withoutTick(item, at);
    if (!next) return;
    // With `v`: the row version our send made, so her next action is judged against it.
    const together = v && next.together ? { ...next.together, v } : next.together;
    await db.items.put({ ...next, ...(together ? { together } : {}), updatedAt: (item.updatedAt ?? 0) + 1 });
  });
}
