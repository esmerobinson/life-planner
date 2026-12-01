// Goals v2 writes (made-up goals only).
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "./db";
import {
  addCheckpoint, addIfThen, createDream, createGoal, createGoalV2, createItem, deleteDream, linkItem, listDreams, listGoals, logMeasure,
  makeGoalActive, makeGoalInactive, markGoalDone, migrateGoalsV2, notDoneYet, putInFocus, readGoalsStart, removeIfThen, setAfter,
  setFocusOrder, setGoalDeadline, setGoalDream, setJournalLinks, setMeasure, takeOutOfFocus, undoGoalClose, updateIfThen,
  relinkItems, undoLinkMoves, setMeasureHidden, setupReadiness, setSetupOffered, setSetupDone, readSetupDone, readSetupOffered,
  addEarned, readEarned, startStamp, updateItem,
} from "./repo";
import { restoreBackup } from "./backup";
import { MAX_EARNED_CHARS, unionEarned } from "../domain/goalPrefs";
import { validGoal } from "./validate";
import type { Goal } from "../domain/types";

const TODAY = "2026-11-30";
beforeEach(async () => {
  await Promise.all([db.goals.clear(), db.items.clear(), db.prefs.clear(), db.syncMeta.clear(), db.pending.clear()]);
});
const stored = async (id: string) => (await db.goals.get(id))!;
const goal = (extra: Partial<Goal> = {}) => createGoal({ title: "Pretend goal", areaId: "writing", kind: "practice", ...extra }, TODAY);
const habit = (goalId?: string) =>
  createItem({ kind: "task", title: "Pretend habit", areaId: "writing", priority: 2, recur: ["mon"], ...(goalId ? { goalId } : {}) }, TODAY);

describe("dreams", () => {
  it("live in the goals table but never in listGoals", async () => {
    const d = await createDream({ title: " A pretend dream ", why: "Pretend lines" }, TODAY);
    await goal();
    expect((await listGoals()).map((g) => g.title)).toEqual(["Pretend goal"]);
    expect((await listDreams()).map((x) => [x.title, x.areaId, x.why])).toEqual([["A pretend dream", "mind", "Pretend lines"]]);
    expect(validGoal(await stored(d.id))).toBe(true);
    await deleteDream(d.id, TODAY);
    expect(await listDreams()).toEqual([]);
  });

  it("a goal's dream is set and cleared; a missing dream is refused", async () => {
    const d = await createDream({ title: "Dream" }, TODAY);
    const g = await goal();
    await setGoalDream(g.id, d.id);
    expect((await stored(g.id)).dreamId).toBe(d.id);
    await setGoalDream(g.id, undefined);
    expect("dreamId" in (await stored(g.id))).toBe(false);
    await expect(setGoalDream(g.id, "nope")).rejects.toThrow();
  });
});

describe("focus", () => {
  it("slots 1..n in order; others lose theirs; at most four; inactive refused", async () => {
    const gs = await Promise.all([1, 2, 3, 4, 5].map(() => goal()));
    await setFocusOrder([gs[2]!.id, gs[0]!.id]);
    expect((await stored(gs[2]!.id)).focus).toBe(1);
    expect((await stored(gs[0]!.id)).focus).toBe(2);
    await setFocusOrder([gs[0]!.id]);
    expect("focus" in (await stored(gs[2]!.id))).toBe(false);
    await expect(setFocusOrder(gs.map((g) => g.id))).rejects.toThrow();
    for (const g of gs.slice(1, 4)) expect(await putInFocus(g.id)).toBe(true);
    expect(await putInFocus(gs[4]!.id)).toBe(false);
    await takeOutOfFocus(gs[0]!.id);
    expect(await putInFocus(gs[4]!.id)).toBe(true);
    const off = await goal({ active: false });
    await expect(setFocusOrder([off.id])).rejects.toThrow();
  });
});

describe("Done, inactive, active", () => {
  it("Done sets the day, inactive, out of focus; habits keep going unless asked; Undo puts it all back", async () => {
    const g = await goal();
    const h = await habit(g.id);
    await setFocusOrder([g.id]);
    const u = await markGoalDone(g.id, TODAY, true);
    const row = await stored(g.id);
    expect(row).toMatchObject({ doneOn: TODAY, active: false });
    expect("focus" in row).toBe(false);
    expect((await db.items.get(h.id))!.recur).toBeUndefined();
    await undoGoalClose(u, TODAY);
    expect(await stored(g.id)).toMatchObject({ focus: 1 });
    expect("doneOn" in (await stored(g.id))).toBe(false);
    expect((await db.items.get(h.id))!.recur).toEqual(["mon"]);
  });

  it("Make inactive keeps habits by default; Not done yet leaves it inactive", async () => {
    const g = await goal();
    const h = await habit(g.id);
    await makeGoalInactive(g.id, TODAY);
    expect((await stored(g.id)).active).toBe(false);
    expect((await db.items.get(h.id))!.recur).toEqual(["mon"]);
    await markGoalDone(g.id, TODAY);
    await notDoneYet(g.id);
    expect(await stored(g.id)).toMatchObject({ active: false });
    expect("doneOn" in (await stored(g.id))).toBe(false);
  });

  it("Make active needs a next step", async () => {
    const g = await goal({ active: false });
    expect(await makeGoalActive(g.id)).toBe(false);
    expect((await stored(g.id)).active).toBe(false);
    const h = await habit();
    await linkItem(h.id, g.id, TODAY);
    expect(await makeGoalActive(g.id)).toBe(true);
    expect("active" in (await stored(g.id))).toBe(false);
  });
});

describe("linking", () => {
  it("one parent: moving returns where it was; unlinking removes it; the area never changes", async () => {
    const a = await goal();
    const b = await goal({ areaId: "art" });
    const h = await habit(a.id);
    expect(await linkItem(h.id, b.id, TODAY)).toBe(a.id);
    expect(await db.items.get(h.id)).toMatchObject({ goalId: b.id, areaId: "writing" });
    expect(await linkItem(h.id, undefined, TODAY)).toBe(b.id);
    expect("goalId" in (await db.items.get(h.id))!).toBe(false);
  });

  it("After I… is stored without the words", async () => {
    const h = await habit();
    await setAfter(h.id, "After I feed the pretend cat…", TODAY);
    expect((await db.items.get(h.id))!.after).toBe("feed the pretend cat");
    await setAfter(h.id, " ", TODAY);
    expect("after" in (await db.items.get(h.id))!).toBe(false);
  });
});

describe("the goal's own fields", () => {
  it("if-then plans, checkpoints, a measure and its updates, deadline, journal links", async () => {
    const g = await goal();
    const p = await addIfThen(g.id, { if: " it rains ", then: "read" });
    await updateIfThen(g.id, p, { if: "it pours", then: "read more" });
    await expect(addIfThen(g.id, { if: "", then: "x" })).rejects.toThrow();
    await addCheckpoint(g.id, { by: "2026-12-31", target: 2000 });
    await setMeasure(g.id, { unit: "jars", target: 600 });
    await logMeasure(g.id, 90, "2026-11-29");
    await logMeasure(g.id, 100, TODAY);
    await logMeasure(g.id, 140, TODAY);
    await setGoalDeadline(g.id, "2028-04-19");
    await setJournalLinks(g.id, [{ source: "together", perWeek: 3 }], TODAY);
    const row = await stored(g.id);
    expect(row.ifThen).toEqual([{ id: p, if: "it pours", then: "read more" }]);
    expect(row.measure).toEqual({ unit: "jars", target: 600, log: [{ on: "2026-11-29", value: 90 }, { on: TODAY, value: 140 }] });
    expect(row).toMatchObject({ kind: "finite", deadline: "2028-04-19" });
    expect(row.journalLinks).toEqual([{ id: expect.any(String), source: "together", perWeek: 3, since: TODAY }]);
    expect(validGoal(row)).toBe(true);
    await removeIfThen(g.id, p);
    await setJournalLinks(g.id, [], TODAY);
    expect("ifThen" in (await stored(g.id))).toBe(false);
    expect((await stored(g.id)).journalLinks).toEqual([]);
  });
});

describe("New goal", () => {
  it("with nothing to do it is saved inactive; with a link it is active and can go in focus", async () => {
    const empty = await createGoalV2({ title: "Pretend A", areaId: "art", focus: true }, TODAY);
    expect(empty.active).toBe(false);
    expect(empty.goal).toMatchObject({ active: false });
    const h = await habit();
    const d = await createDream({ title: "Dream" }, TODAY);
    const made = await createGoalV2({ title: "Pretend B", areaId: "art", dreamId: d.id, deadline: "2027-01-31", link: [h.id], focus: true, ifThen: { if: "x", then: "y" } }, TODAY);
    expect(made.active).toBe(true);
    expect(made.goal).toMatchObject({ focus: 1, dreamId: d.id, kind: "finite", ifThen: [{ if: "x", then: "y" }] });
  });
});

describe("migration", () => {
  it("writes the start month once and adds Journal links from countsFrom, once, with old stamps", async () => {
    const g = await goal({ countsFrom: ["journal", "exercise"] });
    const plain = await goal();
    const before = (await stored(g.id)).updatedAt!;
    expect(await migrateGoalsV2(TODAY)).toBe(2);
    expect(await readGoalsStart()).toBe("2026-11");
    const row = await stored(g.id);
    expect(row.journalLinks!.map((l) => l.source)).toEqual(["morning", "checkin", "exercise"]);
    expect(row.countsFrom).toEqual(["journal", "exercise"]);
    expect(row.updatedAt).toBeLessThanOrEqual(Math.max(before, Date.parse(row.createdAt)) + 1);
    expect("journalLinks" in (await stored(plain.id))).toBe(false);
    expect(await migrateGoalsV2("2026-12-05")).toBe(0);
    expect(await readGoalsStart()).toBe("2026-11");
    await setJournalLinks(g.id, [], TODAY);
    expect(await migrateGoalsV2(TODAY)).toBe(0);
  });

  it("waits for the first full pull while sync is on", async () => {
    await db.syncMeta.put({ key: "token", value: "t" });
    expect(await migrateGoalsV2(TODAY)).toBe(0);
    expect(await readGoalsStart()).toBeUndefined();
    await db.syncMeta.put({ key: "firstPullDone", value: true });
    expect(await migrateGoalsV2(TODAY)).toBe(1);
  });
});

describe("fix round 1", () => {
  it("C1: a move notes the goal it left (up to today); Undo puts it back and leaves no trace", async () => {
    const old = await goal();
    const fresh = await goal({ areaId: "art" });
    const h = await habit(old.id);
    const moves = await relinkItems([{ itemId: h.id, to: fresh.id }], TODAY);
    expect(moves).toEqual([{ itemId: h.id, from: old.id, to: fresh.id }]);
    expect(await db.items.get(h.id)).toMatchObject({ goalId: fresh.id, formerGoals: [{ goalId: old.id, until: TODAY }] });
    // Nothing to do: no move recorded.
    expect(await relinkItems([{ itemId: h.id, to: fresh.id }], TODAY)).toEqual([]);
    await undoLinkMoves(moves, TODAY);
    const back = (await db.items.get(h.id))!;
    expect(back.goalId).toBe(old.id);
    expect(back.formerGoals).toBeUndefined();
  });

  it("I5: taking the number away hides it and keeps every update; showing it again brings them back", async () => {
    const g = await goal();
    await setMeasure(g.id, { unit: "jars", target: 600 });
    await logMeasure(g.id, 90, TODAY);
    await setMeasure(g.id, undefined);
    expect((await stored(g.id)).measure).toEqual({ unit: "jars", target: 600, log: [{ on: TODAY, value: 90 }], hidden: true });
    await setMeasureHidden(g.id, false);
    await setMeasure(g.id, { unit: "pots", target: 700 });
    expect((await stored(g.id)).measure).toEqual({ unit: "pots", target: 700, log: [{ on: TODAY, value: 90 }] });
  });

  it("I3: setup waits for her goals file, then (with sync on) for this session's full sync", async () => {
    const started = Date.now();
    expect(await setupReadiness(db, started)).toBe("no-file");
    await db.prefs.put({ id: "goals-v2:presets" } as never);
    expect(await setupReadiness(db, started)).toBe("ready");
    await db.syncMeta.put({ key: "token", value: "t" });
    expect(await setupReadiness(db, started)).toBe("syncing");
    await db.syncMeta.put({ key: "lastFullSyncAt", value: started - 1 });
    expect(await setupReadiness(db, started)).toBe("syncing");
    await db.syncMeta.put({ key: "lastFullSyncAt", value: started + 1 });
    expect(await setupReadiness(db, started)).toBe("ready");
  });

  it("I4: offered and done are kept side by side in one synced row", async () => {
    await setSetupOffered(TODAY);
    expect(await readSetupOffered()).toBe(TODAY);
    expect(await readSetupDone()).toBeUndefined();
    await setSetupDone("2026-12-01");
    expect(await readSetupOffered()).toBe(TODAY);
    expect(await readSetupDone()).toBe("2026-12-01");
  });

  it("I1: the earned record only grows", async () => {
    expect(await addEarned(["a|2026-11"], ["w"])).toBe(true);
    expect(await addEarned(["a|2026-11"], [])).toBe(false);
    await addEarned(["b|2026-10"], []);
    const e = await readEarned();
    expect([...e.hits].sort()).toEqual(["a|2026-11", "b|2026-10"]);
    expect([...e.whole]).toEqual(["w"]);
  });

  it("I2: the start row carries a stamp that is larger for an earlier month", async () => {
    expect(startStamp("2026-11")).toBeGreaterThan(startStamp("2026-12"));
    expect(startStamp("2026-12")).toBeGreaterThan(startStamp("2027-01"));
    await migrateGoalsV2(TODAY);
    expect((await db.prefs.get("goals-v2:start"))!.updatedAt).toBe(startStamp("2026-11"));
  });
});

describe("fix round 2", () => {
  it("N3: changing a goal in the item's Edit form notes the goal it left", async () => {
    const a = await goal();
    const b = await goal({ areaId: "art" });
    const h = await habit(a.id);
    await updateItem(h.id, { goalId: b.id }, TODAY);
    expect(await db.items.get(h.id)).toMatchObject({ goalId: b.id, formerGoals: [{ goalId: a.id, until: TODAY }] });
    await updateItem(h.id, { title: "Renamed" }, TODAY);
    expect((await db.items.get(h.id))!.formerGoals).toHaveLength(1);
  });

  it("N5: a key the validator would refuse is left out, so the record keeps saving", async () => {
    expect(await addEarned(["odd|id|2026-11", `${"x".repeat(200)}|2026-11`, "ok|2026-11"], [""])).toBe(true);
    expect([...(await readEarned()).hits]).toEqual(["ok|2026-11"]);
  });

  it("N4: the record stays under its size cap, dropping the oldest months first", () => {
    const many = Array.from({ length: 12000 }, (_, i) => `${"g".repeat(120)}${i}|20${String(10 + (i % 80)).padStart(2, "0")}-01`.slice(-136));
    const u = unionEarned({ hits: many, whole: [] }, undefined);
    expect(JSON.stringify(u).length).toBeLessThanOrEqual(MAX_EARNED_CHARS);
    expect(u.hits.length).toBeGreaterThan(0);
  });

  it("N7: Merge joins a backup's earned record with the one here", async () => {
    await addEarned(["here|2026-11"], []);
    const file = { app: "life-hub", schema: 1, exportedOn: TODAY, items: [], goals: [], prefs: [{ id: "goals-v2:earned", hits: ["there|2026-10"], whole: ["w"] }] };
    await restoreBackup(file, "merge");
    const e = await readEarned();
    expect([...e.hits].sort()).toEqual(["here|2026-11", "there|2026-10"]);
    expect([...e.whole]).toEqual(["w"]);
  });
});
