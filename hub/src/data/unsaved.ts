// The last second of typing survives a closed browser tab (housekeeping 1 Dec; Testing 5 Nov: "a
// plain browser tab closed <0.8 s after the last key loses those keys").
//
// When the page is hidden or unloaded, every autosaved field still saves (ui/useDraft.ts), but
// that save is a database write that a closing tab may never finish. So, at that moment, a field
// with words not yet stored also leaves a rescue copy here, in localStorage, written at once (it
// survives the tab closing). The copy goes as soon as its save lands. One still here at the next
// start is saved then (replayUnsaved), the same way the field would have saved it.
//
// Only to-do and goal text (titles and notes). Journal words never go here: the journal's text is
// only ever stored sealed (data/journalRepo.ts), never as plain text on the device.

import { db } from "./db";
import { saveGoalNotes, saveItemNotes, updateItem } from "./repo";
import type { ISODate } from "../domain/types";

export const UNSAVED_KEY = "esmeworld-unsaved";

export type UnsavedKind = "item-title" | "item-notes" | "goal-notes";
const KINDS: readonly UnsavedKind[] = ["item-title", "item-notes", "goal-notes"];

/** A field's words not yet stored when the page went away. */
export interface Unsaved {
  kind: UnsavedKind;
  id: string;
  text: string;
  /** The text the field last loaded or saved: the base this edit was made on (as useDraft's `shown`). */
  shown: string;
}

const keyOf = (u: Pick<Unsaved, "kind" | "id">) => `${u.kind}:${u.id}`;

function valid(u: unknown): u is Unsaved {
  const r = u as Partial<Unsaved> | null;
  return !!r && typeof r === "object" && KINDS.includes(r.kind as UnsavedKind) && typeof r.id === "string" && typeof r.text === "string" && typeof r.shown === "string";
}

function readAll(): Record<string, Unsaved> {
  try {
    const raw = localStorage.getItem(UNSAVED_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    return Object.fromEntries(Object.entries(all ?? {}).filter((e): e is [string, Unsaved] => valid(e[1])));
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, Unsaved>): void {
  try {
    if (Object.keys(all).length === 0) localStorage.removeItem(UNSAVED_KEY);
    else localStorage.setItem(UNSAVED_KEY, JSON.stringify(all));
  } catch {
    // Storage blocked or full: the field's own save is all there is (as before).
  }
}

/** Keeps a rescue copy of a field's words, at once (the page may be closing). */
export function stashUnsaved(u: Unsaved): void {
  const all = readAll();
  all[keyOf(u)] = u;
  writeAll(all);
}

/** Its save landed: the rescue copy goes (only if it still holds those words, not newer ones). */
export function forgetUnsaved(kind: UnsavedKind, id: string, text: string): void {
  const all = readAll();
  const k = keyOf({ kind, id });
  if (all[k]?.text !== text) return;
  delete all[k];
  writeAll(all);
}

/** The rescue copies still here (tests, and the start). */
export function readUnsaved(): Unsaved[] {
  return Object.values(readAll());
}

/**
 * At start: saves every rescue copy left by a page that went away before its save landed, then
 * forgets it. Words already stored are just forgotten; a to-do or goal that is gone (emptied from
 * the Bin) takes nothing. A save that fails keeps its copy for the next start. Returns how many were saved.
 */
export async function replayUnsaved(today: ISODate): Promise<number> {
  let saved = 0;
  for (const u of readUnsaved()) {
    try {
      if (await replayOne(u, today)) saved++;
      forgetUnsaved(u.kind, u.id, u.text);
    } catch {
      // Kept: tried again at the next start.
    }
  }
  return saved;
}

async function replayOne(u: Unsaved, today: ISODate): Promise<boolean> {
  if (u.kind === "goal-notes") {
    const goal = await db.goals.get(u.id);
    if (!goal || goal.status !== undefined || (goal.notes ?? "") === u.text) return false;
    await saveGoalNotes(u.id, u.text, u.shown);
    return true;
  }
  const item = await db.items.get(u.id);
  if (!item || item.status === "purged") return false;
  if (u.kind === "item-notes") {
    if ((item.notes ?? "") === u.text) return false;
    await saveItemNotes(u.id, u.text, today, u.shown);
    return true;
  }
  const title = u.text.trim();
  if (!title || item.title === title) return false; // a blank title is never saved (ItemPanel)
  await updateItem(u.id, { title }, today);
  return true;
}
