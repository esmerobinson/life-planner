// Goals v2 must never take a farm or Rio count away (design section 8): the counters on a
// real-shaped (made-up) data set, before the change and after setup tidies the old goals.
import { describe, expect, it } from "vitest";
import { counters, goalEarningsOf, type EarningInput, type JournalFacts } from "./earning";
import { rioCounts } from "../rio/progress";
import type { Goal, Item } from "../domain/types";

const START = "2026-10-01";
const TODAY = "2026-11-30";
const g = (id: string, extra: Partial<Goal> = {}): Goal => ({
  id, title: `Pretend ${id}`, areaId: "writing", kind: "practice", milestones: [], createdAt: "2026-09-01", ...extra,
});
const item = (id: string, extra: Partial<Item> = {}): Item => ({
  id, kind: "task", title: id, links: [], areaId: "writing", priority: 2, status: "open", createdAt: "2026-09-01", touchedAt: "2026-09-01", ...extra,
});
const days = (month: string, n: number) => Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);

const journal: JournalFacts = {
  morning: new Set(days("2026-11", 20)), shortPages: new Set(), checkins: new Set(days("2026-11", 25)),
  exercise: days("2026-11", 22).map((date) => ({ date, card: `c-${date}` })), reviews: new Set(),
  chapters: [], workbooks: { dbt: null, bpd: null },
};

const before: Goal[] = [
  // Month goals hit in October and November.
  g("count", { monthGoals: [
    { id: "a", month: "2026-10", kind: "count", title: "x", target: 2, log: ["2026-10-02", "2026-10-03"] },
    { id: "b", month: "2026-11", kind: "step", title: "y", done: true },
  ] }),
  // An older monthly target hit by linked ticks.
  g("target", { monthlyTarget: 2 }),
  // A daily journal goal that counts itself.
  g("daily", { rhythm: "daily", countsFrom: ["journal"], monthGoals: [{ id: "c", month: "2026-11", kind: "count", title: "days", target: 20 }] }),
  // A finished finite goal (every step done after the start).
  g("finite", { kind: "finite", deadline: "2026-12-31" }),
];
const items: Item[] = [
  item("t1", { goalId: "target", status: "done", completedAt: "2026-10-05" }),
  item("t2", { goalId: "target", status: "done", completedAt: "2026-10-06" }),
  item("h", { goalId: "target", recur: ["mon", "tue", "wed", "thu", "fri"], doneDates: days("2026-11", 28) }),
  item("f1", { goalId: "finite", status: "done", completedAt: "2026-11-10" }),
];

describe("farm and Rio counters after goals v2", () => {
  const base = counters({ start: START, today: TODAY, items, goals: before, todayDone: [], journal });

  it("tidying old goals (inactive, one to the Bin, one Done, Journal links added) takes nothing away", () => {
    const after: Goal[] = [
      { ...before[0]!, active: false },
      { ...before[1]!, active: false },
      { ...before[3]!, active: false, doneOn: "2026-11-30" },
    ];
    const binned: Goal[] = [{ ...before[2]!, status: "deleted", deletedAt: TODAY, journalLinks: [{ id: "j", source: "morning" }] }];
    const now = counters({ start: START, today: TODAY, items, goals: after, binnedGoals: binned, goalsStart: "2026-11", todayDone: [], journal });
    expect(now.get("monthly-goals")!).toBeGreaterThanOrEqual(base.get("monthly-goals")!);
    expect(now.get("whole-goals")!).toBeGreaterThanOrEqual(base.get("whole-goals")!);
    expect(rioCounts(now).monthlyGoals).toBeGreaterThanOrEqual(rioCounts(base).monthlyGoals);
    expect(rioCounts(now).wholeGoals).toBeGreaterThanOrEqual(rioCounts(base).wholeGoals);
  });

  it("new goals add hits the new way from the start month; a Done goal counts once as a whole goal", () => {
    const gardener = g("gardener", { areaId: "mind", createdAt: "2026-11-01", journalLinks: [{ id: "j", source: "checkin", since: "2026-11-01" }] });
    const done = g("done", { doneOn: "2026-11-20", active: false, kind: "finite", deadline: "2026-11-30" });
    const was = counters({ start: START, today: TODAY, items, goals: before, goalsStart: "2026-11", todayDone: [], journal });
    const now = counters({ start: START, today: TODAY, items, goals: [...before, gardener, done], goalsStart: "2026-11", todayDone: [], journal });
    expect(now.get("monthly-goals")!).toBe(was.get("monthly-goals")! + 1);
    expect(now.get("whole-goals")!).toBe(was.get("whole-goals")! + 1);
  });

  it("a dream is never counted", () => {
    const dream = { id: "d", kind: "dream", title: "x", areaId: "mind", milestones: [], createdAt: "2026-09-01" } as unknown as Goal;
    const now = counters({ start: START, today: TODAY, items, goals: [...before, dream], goalsStart: "2026-11", todayDone: [], journal });
    expect(now.get("monthly-goals")).toBe(counters({ start: START, today: TODAY, items, goals: before, goalsStart: "2026-11", todayDone: [], journal }).get("monthly-goals"));
  });

  it("review C1: moving a habit from an old goal to a new one (setup step 2) takes nothing away", () => {
    // Before: the habit feeds the older goal with a monthly target.
    const moved = items.map((i) => (i.id === "h" ? { ...i, goalId: "new", formerGoals: [{ goalId: "target", until: TODAY }] } : i));
    const fresh = g("new", { createdAt: TODAY });
    const was = counters({ start: START, today: TODAY, items, goals: before, goalsStart: "2026-11", todayDone: [], journal });
    const now = counters({ start: START, today: TODAY, items: moved, goals: [...before, fresh], goalsStart: "2026-11", todayDone: [], journal });
    expect(now.get("monthly-goals")!).toBeGreaterThanOrEqual(was.get("monthly-goals")!);
    expect(rioCounts(now).monthlyGoals).toBeGreaterThanOrEqual(rioCounts(was).monthlyGoals);
    // The note on the item is what keeps it: without it the count would drop.
    const bare = items.map((i) => (i.id === "h" ? { ...i, goalId: undefined } : i));
    expect(counters({ start: START, today: TODAY, items: bare, goals: before, goalsStart: "2026-11", todayDone: [], journal }).get("monthly-goals")!)
      .toBeLessThan(was.get("monthly-goals")!);
    // Unlinked altogether (no new goal): the old goal still keeps its months.
    const unlinked = items.map((i) => (i.id === "h" ? { ...i, goalId: undefined, formerGoals: [{ goalId: "target", until: TODAY }] } : i));
    const none = counters({ start: START, today: TODAY, items: unlinked, goals: before, goalsStart: "2026-11", todayDone: [], journal });
    expect(none.get("monthly-goals")!).toBeGreaterThanOrEqual(was.get("monthly-goals")!);
  });

  it("review I1: emptying the Bin takes nothing away (the earned record keeps the counts)", () => {
    const input: EarningInput = { start: START, today: TODAY, items, goals: before.slice(0, 2), binnedGoals: [{ ...before[2]!, status: "deleted" }, { ...before[3]!, status: "deleted" }], goalsStart: "2026-11", todayDone: [], journal };
    const earned = goalEarningsOf(input);
    const binned = counters({ ...input, earned });
    // Emptied: the goals are content-free tombstones (not counted), their ticks' to-dos still there.
    const purged = counters({ ...input, binnedGoals: [], earned });
    expect(purged.get("monthly-goals")).toBe(binned.get("monthly-goals"));
    expect(purged.get("whole-goals")).toBe(binned.get("whole-goals"));
    // Without the record it would have dropped (the reason it exists).
    expect(counters({ ...input, binnedGoals: [] }).get("monthly-goals")!).toBeLessThan(binned.get("monthly-goals")!);
  });

  it("the earned record only counts months since the farm's start", () => {
    const earned = { hits: new Set(["old|2026-08", "x|2026-11"]), whole: new Set<string>() };
    const base2 = counters({ start: START, today: TODAY, items: [], goals: [], todayDone: [], journal, earned });
    expect(base2.get("monthly-goals")).toBe(1);
  });
});
