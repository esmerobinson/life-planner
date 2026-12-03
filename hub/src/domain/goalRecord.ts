// Goals v2 "What I did" record on a goal (design 5.6): built from what is already stored, nothing
// new saved. Every linked to-do ticked done (with its note, photos and files), every project
// session ticked (with its note), and each habit as one line per month (never every tick). It
// follows CURRENT links, so it never disagrees with What feeds it. Grouped by month, newest first.

import { monthOf } from "./dates";
import { isHabit, stoppedRepeat } from "./habits";
import { isProject } from "./projects";
import { didEntries } from "./whatIDid";
import type { DidFile, ISODate, Item } from "./types";

export interface RecordEntry {
  key: string;
  itemId: string;
  on: ISODate;
  /** The to-do, or "Project · Session 2: Inking". */
  title: string;
  note?: string;
  files: DidFile[];
  photos: string[];
}

export interface RecordMonth {
  month: string;
  entries: RecordEntry[];
  habits: { itemId: string; title: string; times: number }[];
}

export function goalRecord(linked: readonly Item[]): RecordMonth[] {
  const months = new Map<string, RecordMonth>();
  const at = (m: string) => {
    let r = months.get(m);
    if (!r) months.set(m, (r = { month: m, entries: [], habits: [] }));
    return r;
  };
  for (const it of linked) {
    if (it.status === "deleted" || it.status === "purged" || it.kind !== "task") continue;
    const notes = didEntries(it);
    if (isHabit(it) || stoppedRepeat(it)) {
      const per = new Map<string, number>();
      for (const d of new Set(it.doneDates ?? [])) per.set(monthOf(d), (per.get(monthOf(d)) ?? 0) + 1);
      for (const [m, times] of per) at(m).habits.push({ itemId: it.id, title: it.title, times });
      continue;
    }
    if (isProject(it)) {
      (it.sessions ?? []).forEach((s, i) => {
        if (!s.doneOn) return;
        const e = notes.find((n) => n.session === s.id);
        at(monthOf(s.doneOn)).entries.push({
          key: `${it.id}:${s.id}`, itemId: it.id, on: s.doneOn,
          title: `${it.title} · Session ${i + 1}${s.title ? `: ${s.title}` : ""}`,
          ...(e?.note ? { note: e.note } : {}), files: e?.files ?? [], photos: e?.photos ?? [],
        });
      });
      continue;
    }
    if (it.status !== "done" || !it.completedAt) continue;
    const e = notes.find((n) => !n.session);
    at(monthOf(it.completedAt)).entries.push({
      key: it.id, itemId: it.id, on: it.completedAt, title: it.title,
      ...(e?.note ? { note: e.note } : {}), files: e?.files ?? [], photos: e?.photos ?? [],
    });
  }
  const out = [...months.values()].sort((a, b) => b.month.localeCompare(a.month));
  for (const m of out) m.entries.sort((a, b) => b.on.localeCompare(a.on) || a.title.localeCompare(b.title));
  return out;
}
