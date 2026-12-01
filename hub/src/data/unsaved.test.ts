import { db } from "./db";
import { createGoal, createItem } from "./repo";
import { forgetUnsaved, readUnsaved, replayUnsaved, stashUnsaved, UNSAVED_KEY } from "./unsaved";

// The last second of typing survives a closed browser tab (housekeeping 1 Dec). Made-up words only.
const TODAY = "2026-12-01";
beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.pending.clear(), db.syncMeta.clear()]);
  localStorage.clear();
});

describe("rescue copies of words not yet stored", () => {
  it("kept at once; forgotten when their own save lands, never newer words", () => {
    stashUnsaved({ kind: "item-notes", id: "t1", text: "Pretend a", shown: "" });
    stashUnsaved({ kind: "item-notes", id: "t1", text: "Pretend ab", shown: "" });
    expect(readUnsaved()).toEqual([{ kind: "item-notes", id: "t1", text: "Pretend ab", shown: "" }]);
    forgetUnsaved("item-notes", "t1", "Pretend a"); // an older save landing
    expect(readUnsaved()).toHaveLength(1);
    forgetUnsaved("item-notes", "t1", "Pretend ab");
    expect(localStorage.getItem(UNSAVED_KEY)).toBeNull();
  });

  it("at the next start: a to-do's notes and title, and a goal's notes, are saved; then forgotten", async () => {
    const t = await createItem({ kind: "task", title: "Pretend title", areaId: "writing", priority: 2, notes: "Pretend notes" }, TODAY);
    const g = await createGoal({ title: "Pretend goal", areaId: "writing", kind: "practice" }, TODAY);
    stashUnsaved({ kind: "item-notes", id: t.id, text: "Pretend notes and the last second", shown: "Pretend notes" });
    stashUnsaved({ kind: "item-title", id: t.id, text: " Pretend better title ", shown: "Pretend title" });
    stashUnsaved({ kind: "goal-notes", id: g.id, text: "Pretend goal notes", shown: "" });
    expect(await replayUnsaved(TODAY)).toBe(3);
    expect(await db.items.get(t.id)).toMatchObject({ title: "Pretend better title", notes: "Pretend notes and the last second" });
    expect((await db.goals.get(g.id))?.notes).toBe("Pretend goal notes");
    // Saved like any edit: marked to sync.
    expect(await db.pending.get(["items", t.id])).toBeTruthy();
    expect(readUnsaved()).toEqual([]);
  });

  it("words already stored, a blank title, or a to-do that is gone: nothing saved, the copy forgotten", async () => {
    const t = await createItem({ kind: "task", title: "Pretend title", areaId: "writing", priority: 2, notes: "Pretend stored" }, TODAY);
    const before = (await db.items.get(t.id))!.updatedAt;
    stashUnsaved({ kind: "item-notes", id: t.id, text: "Pretend stored", shown: "" });
    stashUnsaved({ kind: "item-title", id: t.id, text: "   ", shown: "Pretend title" });
    stashUnsaved({ kind: "item-notes", id: "gone", text: "Pretend lost cause", shown: "" });
    expect(await replayUnsaved(TODAY)).toBe(0);
    expect((await db.items.get(t.id))!.updatedAt).toBe(before);
    expect(readUnsaved()).toEqual([]);
  });

  it("a save that fails keeps its copy for the next start", async () => {
    const g = await createGoal({ title: "Pretend goal", areaId: "writing", kind: "practice" }, TODAY);
    stashUnsaved({ kind: "goal-notes", id: g.id, text: "x".repeat(1_000_000), shown: "" }); // past the notes limit
    expect(await replayUnsaved(TODAY)).toBe(0);
    expect(readUnsaved()).toHaveLength(1);
  });

  it("an unreadable store is ignored, never fatal", async () => {
    localStorage.setItem(UNSAVED_KEY, "{not json");
    expect(readUnsaved()).toEqual([]);
    expect(await replayUnsaved(TODAY)).toBe(0);
  });
});
