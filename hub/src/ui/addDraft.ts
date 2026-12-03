import { DEFAULT_SESSIONS } from "../domain/projects";
import type { AddDraft } from "./QuickAdd";

/**
 * Where the full Add form's half-typed new to-do (or goal, project, book) is kept on this device:
 * written as she types, so the Mac app updating itself, the phone's automatic update or any other
 * reload loses nothing (housekeeping 1 Dec; it used to live only in the page). The quick box keeps
 * its own (QuickCapture.tsx, QUICK_DRAFT_KEY).
 */
export const ADD_DRAFT_KEY = "esmeworld-add-draft";

const isStr = (v: unknown): v is string => typeof v === "string";

/** The kept draft, or null (none, unreadable, or storage blocked). */
export function readAddDraft(): AddDraft | null {
  try {
    const raw = localStorage.getItem(ADD_DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<AddDraft> | null;
    // Only the shape the form reads; a field missing here falls back to the form's default there.
    if (!d || typeof d !== "object" || !isStr(d.title) || !isStr(d.type) || !isStr(d.areaId)) return null;
    if (d.notes !== undefined && !isStr(d.notes)) return null;
    if (d.recur !== undefined && !(Array.isArray(d.recur) && d.recur.every(isStr))) return null;
    return { goalId: "", priority: 2, due: "", recur: [], notes: "", goalKind: "finite", deadline: "", target: "", sessionCount: String(DEFAULT_SESSIONS), ...d } as AddDraft;
  } catch {
    return null;
  }
}

/** Keeps the draft (null forgets it). False when it could not be kept (storage blocked or full). */
export function writeAddDraft(d: AddDraft | null): boolean {
  try {
    if (d) localStorage.setItem(ADD_DRAFT_KEY, JSON.stringify(d));
    else localStorage.removeItem(ADD_DRAFT_KEY);
    return true;
  } catch {
    return false;
  }
}
