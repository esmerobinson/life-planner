// Goals v2 in Backup and Restore: dreams, the new fields and the goals-v2 settings rows (made-up data).
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "./db";
import { exportBackup, parseBackup, restoreBackup } from "./backup";
import { addIfThen, createDream, createGoal, listDreams, readGoalsStart, readPresets, readSetupDone, setFocusOrder, setSetupDone } from "./repo";

const TODAY = "2026-11-30";
beforeEach(async () => {
  await Promise.all([db.goals.clear(), db.items.clear(), db.prefs.clear(), db.syncMeta.clear(), db.quarantine.clear(), db.pending.clear()]);
});

describe("goals v2 in backups", () => {
  it("export, then Replace, brings back dreams, every new field and the settings rows", async () => {
    const d = await createDream({ title: "Pretend dream", why: "x" }, TODAY);
    const g = await createGoal({ title: "Pretend", areaId: "art", kind: "practice", dreamId: d.id }, TODAY);
    await addIfThen(g.id, { if: "a", then: "b" });
    await setFocusOrder([g.id]);
    await db.prefs.put({ id: "goals-v2:start", month: "2026-11" });
    await setSetupDone(TODAY);
    await db.prefs.put({ id: "due", on: false } as never);
    const file = JSON.parse(JSON.stringify(await exportBackup(TODAY)));
    expect(file.prefs.map((r: { id: string }) => r.id).sort()).toEqual(["goals-v2:setup", "goals-v2:start"]);
    await Promise.all([db.goals.clear(), db.prefs.clear()]);
    await restoreBackup(file, "replace");
    expect((await listDreams()).map((x) => x.title)).toEqual(["Pretend dream"]);
    expect(await db.goals.get(g.id)).toMatchObject({ dreamId: d.id, focus: 1, ifThen: [{ if: "a", then: "b" }] });
    expect(await readGoalsStart()).toBe("2026-11");
    expect(await readSetupDone()).toBe(TODAY);
  });

  it("Merge adds missing settings rows only (one here stays as it is)", async () => {
    await db.prefs.put({ id: "goals-v2:start", month: "2026-10" });
    const file = {
      app: "life-hub", schema: 1, exportedOn: TODAY, items: [], goals: [],
      prefs: [{ id: "goals-v2:start", month: "2026-12" }, { id: "goals-v2:presets", bin: ["Pretend"] }],
    };
    await restoreBackup(file, "merge");
    expect(await readGoalsStart()).toBe("2026-10");
    expect((await readPresets())!.bin).toEqual(["Pretend"]);
  });

  it("a settings row only a later version reads waits in quarantine; a non-goals row is refused as not a backup", async () => {
    const later = { app: "life-hub", schema: 1, exportedOn: TODAY, items: [], goals: [], prefs: [{ id: "goals-v2:later", x: 1 }] };
    await restoreBackup(later, "merge");
    expect(await db.prefs.get("goals-v2:later")).toBeUndefined();
    expect(await db.quarantine.get(["prefs", "goals-v2:later"])).toBeDefined();
    expect(() => parseBackup({ ...later, prefs: [{ id: "due", on: true }] })).toThrow();
  });

  it("an older backup (no prefs key) still restores", async () => {
    await restoreBackup({ app: "life-hub", schema: 1, exportedOn: TODAY, items: [], goals: [] }, "merge");
    expect(await readGoalsStart()).toBeUndefined();
  });
});
