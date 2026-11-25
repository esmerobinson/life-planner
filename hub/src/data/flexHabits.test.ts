import { beforeEach, describe, expect, it } from "vitest";
import { db } from "./db";
import { validItem } from "./validate";
import { createItem, repeatAgain, setRepeat, stopRepeating, tickItem, untickItem } from "./repo";
import { habitOnDay, isFlexible, isHabit, weekProgress } from "../domain/habits";
import type { Item } from "../domain/types";

// "N times a week, any day" in the database: the field, changing how a habit repeats (history
// kept), ticking, Stop repeating, and older app versions. Pretend data only.
const TODAY = "2026-11-25"; // a Wednesday
const ALL = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as Item["recur"];
const base = { kind: "task" as const, priority: 2 as const, areaId: "art" as const };
const row = (o: Record<string, unknown> = {}) => ({
  id: "i1", kind: "task", title: "Pretend", links: [], areaId: "art", priority: 2,
  status: "open", createdAt: "2026-10-01", touchedAt: "2026-10-01", ...o,
});

beforeEach(async () => {
  await db.items.clear();
  await db.pending.clear();
});

describe("the field", () => {
  it("perWeek is an optional whole number from 1 to 7", () => {
    expect(validItem(row({ recur: ALL, perWeek: 1 }))).toBe(true);
    expect(validItem(row({ recur: ALL, perWeek: 7 }))).toBe(true);
    for (const bad of [0, 8, 2.5, "1", null]) expect(validItem(row({ recur: ALL, perWeek: bad }))).toBe(false);
    // Kept on a stopped habit (its days put away): still valid.
    expect(validItem(row({ perWeek: 2, stash: { task: { recur: ALL } } }))).toBe(true);
  });
});

describe("setRepeat: changing how a habit repeats keeps its history", () => {
  it("on these days -> N times a week: the days stay (for older versions), the done days stay", async () => {
    const h = await createItem({ ...base, title: "Pretend art", recur: ["sat"], doneDates: ["2026-11-14", "2026-11-21"] }, "2026-10-01");
    await setRepeat(h.id, { perWeek: 1 }, TODAY);
    const got = (await db.items.get(h.id))!;
    expect(got).toMatchObject({ recur: ["sat"], perWeek: 1, doneDates: ["2026-11-14", "2026-11-21"], touchedAt: TODAY });
    expect(isFlexible(got)).toBe(true);
    expect(validItem(got)).toBe(true);
  });

  it("N times a week -> on these days: perWeek goes, the chosen days are set in week order, history kept", async () => {
    const h = await createItem({ ...base, title: "Pretend art", recur: ALL, perWeek: 2, doneDates: ["2026-11-24"] }, "2026-10-01");
    await setRepeat(h.id, { days: ["sat", "mon"] }, TODAY);
    const got = (await db.items.get(h.id))!;
    expect(got.perWeek).toBeUndefined();
    expect("perWeek" in got).toBe(false);
    expect(got).toMatchObject({ recur: ["mon", "sat"], doneDates: ["2026-11-24"] });
    expect(isFlexible(got)).toBe(false);
  });

  it("changes N, and refuses no days, a bad N, or something that is not an open habit", async () => {
    const h = await createItem({ ...base, title: "Pretend art", recur: ALL, perWeek: 1 }, "2026-10-01");
    await setRepeat(h.id, { perWeek: 3 }, TODAY);
    expect((await db.items.get(h.id))!.perWeek).toBe(3);
    await expect(setRepeat(h.id, { days: [] }, TODAY)).rejects.toThrow();
    await expect(setRepeat(h.id, { perWeek: 0 }, TODAY)).rejects.toThrow();
    await expect(setRepeat(h.id, { perWeek: 8 }, TODAY)).rejects.toThrow();
    const todo = await createItem({ ...base, title: "Pretend one-off" }, "2026-10-01");
    await setRepeat(todo.id, { perWeek: 1 }, TODAY);
    expect((await db.items.get(todo.id))!.perWeek).toBeUndefined();
  });
});

describe("ticking and unticking", () => {
  it("a tick logs today; the week is met; untick takes it back", async () => {
    const h = await createItem({ ...base, title: "Pretend art", recur: ALL, perWeek: 1 }, "2026-10-01");
    await tickItem(h.id, TODAY);
    let got = (await db.items.get(h.id))!;
    expect(got.status).toBe("open");
    expect(weekProgress(got, TODAY)).toMatchObject({ done: 1, goal: 1, met: true });
    expect(habitOnDay(got, "2026-11-26")).toBe(false);
    // An extra session the next day still ticks.
    await tickItem(h.id, "2026-11-26");
    expect(weekProgress((await db.items.get(h.id))!, "2026-11-26")).toMatchObject({ done: 2, met: true });
    await untickItem(h.id, "2026-11-26");
    await untickItem(h.id, TODAY);
    got = (await db.items.get(h.id))!;
    expect(weekProgress(got, TODAY)).toMatchObject({ done: 0, met: false });
    expect(got.doneDates).toBeUndefined();
  });
});

describe("Stop repeating and Repeat again", () => {
  it("perWeek stays on the row (never in the stash, which an older validator checks key by key); Repeat again brings it back", async () => {
    const h = await createItem({ ...base, title: "Pretend art", recur: ALL, perWeek: 1, doneDates: ["2026-11-23"] }, "2026-10-01");
    await stopRepeating(h.id, TODAY);
    let got = (await db.items.get(h.id))!;
    expect(isHabit(got)).toBe(false);
    expect(got.stash).toEqual({ task: { recur: ALL } });
    expect(got.perWeek).toBe(1);
    expect(validItem(got)).toBe(true);
    await repeatAgain(h.id, TODAY);
    got = (await db.items.get(h.id))!;
    expect(isFlexible(got)).toBe(true);
    expect(got.doneDates).toEqual(["2026-11-23"]);
  });
});

describe("older app versions (they don't know perWeek)", () => {
  /** What an older version's validator checks: today's, minus perWeek (it ignores unknown fields). */
  const olderValid = (r: Item) => {
    const { perWeek: _p, ...rest } = r;
    return validItem(rest);
  };

  it("a new N-a-week habit reads there as a habit on every day, with its history", async () => {
    const h = await createItem({ ...base, title: "Pretend art", recur: ALL, perWeek: 1, doneDates: ["2026-11-24"] }, TODAY);
    const got = (await db.items.get(h.id))!;
    expect(olderValid(got)).toBe(true);
    expect(got.recur).toEqual(ALL); // an older version's isHabit: days, so it is still a habit there
    expect(Object.keys(got.stash?.task ?? {})).not.toContain("perWeek");
  });

  it("its writes keep perWeek: a tick (one field) and a whole-row write (rows are spread)", async () => {
    const h = await createItem({ ...base, title: "Pretend art", recur: ALL, perWeek: 2 }, "2026-10-01");
    await db.items.update(h.id, { doneDates: [TODAY], touchedAt: TODAY }); // an older tick
    const r = (await db.items.get(h.id))!;
    await db.items.put({ ...r, title: "Pretend art, renamed" }); // an older edit
    const got = (await db.items.get(h.id))!;
    expect(got).toMatchObject({ perWeek: 2, doneDates: [TODAY], title: "Pretend art, renamed" });
    expect(isFlexible(got)).toBe(true);
  });

  it("its Stop repeating and Repeat again keep perWeek (they only move the days)", async () => {
    // As an older version writes them: the days to the stash, every other field spread.
    const h = await createItem({ ...base, title: "Pretend art", recur: ALL, perWeek: 1 }, "2026-10-01");
    const r = (await db.items.get(h.id))!;
    const { recur, ...rest } = r;
    await db.items.put({ ...rest, stash: { task: { recur } }, touchedAt: TODAY });
    const stopped = (await db.items.get(h.id))!;
    expect(stopped.perWeek).toBe(1);
    expect(validItem(stopped)).toBe(true);
    const { stash: _s, ...back } = stopped;
    await db.items.put({ ...back, recur: stopped.stash!.task!.recur });
    expect(isFlexible((await db.items.get(h.id))!)).toBe(true);
  });

  it("a row from an older version without perWeek is a habit on its days, history intact", () => {
    const r = row({ recur: ["sat"], doneDates: ["2026-11-21"] }) as Item;
    expect(isFlexible(r)).toBe(false);
    expect(habitOnDay(r, "2026-11-28")).toBe(true);
    expect(weekProgress(r, "2026-11-21")).toMatchObject({ done: 1, goal: 1 });
  });
});
