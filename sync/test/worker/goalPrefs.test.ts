import { describe, expect, it } from "vitest";
import { BAD_GOALS_PREFS, GOOD_GOALS_PREFS } from "../../shared/goalPrefsRows";
import { validGoalsPrefsRow } from "../../src/goalPrefs";
import { call, change, DEVICE_A, errorOf, pullAll, storedRows, sync, T0 } from "./helpers";

// Goals v2's settings rows in `prefs` (the Worker deploys before the app that writes them).
describe("goals v2 settings rows", () => {
  it.each(GOOD_GOALS_PREFS.map((r) => [JSON.stringify(r), r] as const))("accepts %s", (_name, row) => {
    expect(validGoalsPrefsRow(row, String(row.id))).toBe(true);
  });

  it.each(BAD_GOALS_PREFS.map((r) => [JSON.stringify(r), r] as const))("refuses %s", (_name, row) => {
    expect(validGoalsPrefsRow(row, String(row.id))).toBe(false);
  });

  it("refuses a row whose own id isn't the change's id", () => {
    expect(validGoalsPrefsRow({ id: "goals-v2:start", month: "2026-12" }, "goals-v2:setup")).toBe(false);
  });

  it("the Worker takes one and hands it to another device as it was", async () => {
    const row = { id: "goals-v2:start", month: "2026-12" };
    const res = await sync(DEVICE_A, 0, [change("goals-v2:start", T0 - 1, row, "prefs")]);
    expect(res.status).toBe(200);
    expect(await storedRows()).toHaveLength(1);
    const { changes } = await pullAll("device-bbbb");
    expect(changes).toEqual([{ table: "prefs", id: "goals-v2:start", updatedAt: T0 - 1, data: row }]);
  });

  it("a malformed one is refused (400 bad_change) and nothing in the request is applied", async () => {
    const res = await call("/v1/sync", {
      method: "POST",
      body: { deviceId: DEVICE_A, cursor: 0, changes: [change("ok", 1), change("goals-v2:start", 2, { id: "goals-v2:start", month: "soon" }, "prefs")] },
    });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe("bad_change");
    expect(await storedRows()).toEqual([]);
  });

  it("other prefs rows are untouched by the rule (a routine row still syncs)", async () => {
    const res = await sync(DEVICE_A, 0, [change("routine:steps", T0 - 1, { id: "routine:steps", anything: 1 }, "prefs")]);
    expect(res.status).toBe(200);
  });

  it("dreams and goals v2 fields on goal rows pass as any goal row does (the Worker doesn't read goals)", async () => {
    const dream = { id: "d1", kind: "dream", title: "Pretend dream", areaId: "mind", milestones: [], createdAt: "2026-11-30" };
    const goal = { id: "g1", title: "Pretend", areaId: "writing", kind: "practice", milestones: [], createdAt: "2026-11-30", focus: 1, dreamId: "d1", ifThen: [{ id: "p", if: "a", then: "b" }] };
    const res = await sync(DEVICE_A, 0, [change("d1", T0 - 2, dream, "goals"), change("g1", T0 - 1, goal, "goals")]);
    expect(res.status).toBe(200);
    expect(await storedRows()).toHaveLength(2);
  });
});
