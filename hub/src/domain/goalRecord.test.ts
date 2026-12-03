import { describe, expect, it } from "vitest";
import { goalRecord } from "./goalRecord";
import type { Item } from "./types";

const item = (id: string, extra: Partial<Item>): Item => ({
  id, kind: "task", title: `Pretend ${id}`, links: [], areaId: "art", priority: 2, status: "open", createdAt: "2026-10-01", touchedAt: "2026-10-01", goalId: "g", ...extra,
});

describe("a goal's What I did record", () => {
  it("done to-dos with their notes, project sessions, habits once per month; newest month first", () => {
    const rec = goalRecord([
      item("todo", { status: "done", completedAt: "2026-11-20", did: [{ id: "e", on: "2026-11-20", note: "Pretend note", files: [{ name: "a.png", folder: "~/Desktop" }] }] }),
      item("plain", { status: "done", completedAt: "2026-10-03" }),
      item("open", {}),
      item("proj", { sessions: [{ id: "s1", doneOn: "2026-11-02", title: "Sketch" }, { id: "s2" }], did: [{ id: "x", on: "2026-11-02", session: "s1", note: "Session note" }] }),
      item("habit", { recur: ["mon"], doneDates: ["2026-10-05", "2026-11-02", "2026-11-09"] }),
    ]);
    expect(rec.map((m) => m.month)).toEqual(["2026-11", "2026-10"]);
    expect(rec[0]!.entries.map((e) => [e.title, e.note])).toEqual([
      ["Pretend todo", "Pretend note"],
      ["Pretend proj · Session 1: Sketch", "Session note"],
    ]);
    expect(rec[0]!.entries[0]!.files).toEqual([{ name: "a.png", folder: "~/Desktop" }]);
    expect(rec[0]!.habits).toEqual([{ itemId: "habit", title: "Pretend habit", times: 2 }]);
    expect(rec[1]!.entries.map((e) => e.title)).toEqual(["Pretend plain"]);
  });
});
