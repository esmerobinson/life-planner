// Goals v2 maths (design sections 6.1–6.6), made-up goals only.
import { describe, expect, it } from "vitest";
import {
  checkpointViews, focusGoals, goalMonth, habitMonth, hasNextStep, linkMonth, liveActions, monthHitV2, monthHistory, mostDays,
  newMonthHit, nextCheckpoint, ON_TRACK_SHARE, overallOf, projectMonth, shelfGoals, todoMonth, type GoalContext, type GoalJournal,
} from "./goalsV2";
import { NO_SOURCES } from "./goalCounts";
import type { Goal, Item } from "./types";

const goal = (extra: Partial<Goal> = {}): Goal => ({
  id: "g", title: "Pretend goal", areaId: "writing", kind: "practice", milestones: [], createdAt: "2026-10-01", ...extra,
});
let n = 0;
const item = (extra: Partial<Item> = {}): Item => ({
  id: `i${++n}`, kind: "task", title: "Pretend", links: [], areaId: "writing", priority: 2, status: "open",
  createdAt: "2026-10-01", touchedAt: "2026-10-01", goalId: "g", ...extra,
});
const weekdays: Item["recur"] = ["mon", "tue", "wed", "thu", "fri"];
/** n distinct November weekdays from the 2nd (a Monday). */
const novWeekdays = (count: number) => {
  const out: string[] = [];
  for (let d = 2; out.length < count; d++) {
    const iso = `2026-11-${String(d).padStart(2, "0")}`;
    const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
    if (dow >= 1 && dow <= 5) out.push(iso);
  }
  return out;
};
const ctx = (items: Item[], journal: GoalJournal | null = null, start = "2026-11"): GoalContext => ({ items, journal, start });
const journal = (p: Partial<GoalJournal> = {}): GoalJournal => ({
  exercise: new Set(), checkin: new Set(), morning: new Set(), workbooks: { "workbook-bpd": null, "workbook-dbt": null }, ...p,
});

describe("on track is most (about 80%), Esme's answer", () => {
  it("the share is 0.8", () => expect(ON_TRACK_SHARE).toBe(0.8));
});

describe("the design's worked example (Wed 25 Nov), at 80%", () => {
  const habit = item({ recur: weekdays, doneDates: novWeekdays(11) });
  const outline = item({ sessions: [{ id: "s1", plannedFor: "2026-11-18", doneOn: "2026-11-18" }], due: "2026-11-30" });
  const todo = item({ due: "2026-11-28" });
  const c = ctx([habit, outline, todo]);
  const today = "2026-11-25";

  it("habit: 21 planned in November, 18 so far, 11 done", () => {
    expect(habitMonth(habit, "2026-11", today)).toEqual({ P: 21, p: 18, d: 11 });
  });
  it("project and to-do", () => {
    expect(projectMonth(outline, "2026-11", today)).toEqual({ P: 1, p: 1, d: 1 });
    expect(todoMonth(todo, "2026-11", today)).toEqual({ P: 1, p: 0, d: 0 });
  });
  it("D 12 of Pp 19 is under 80%: A bit behind; the bar reads 12 of 23, line at 19", () => {
    const m = goalMonth(goal(), c, today);
    expect(m).toMatchObject({ status: "behind", done: 12, planned: 23, plannedSoFar: 19, counted: 12 });
  });
  it("16 of 19 is On track", () => {
    const more = item({ recur: weekdays, doneDates: novWeekdays(15) });
    expect(goalMonth(goal(), ctx([more, outline, todo]), today).status).toBe("on-track");
  });
  it("habit line: 'most days' at half of planned so far (design 6.2; 80% is only for the goal)", () => {
    expect(mostDays(habitMonth(habit, "2026-11", today))).toBe(true); // 11 of 18
    expect(mostDays({ P: 21, p: 18, d: 8 })).toBe(false);
    expect(mostDays({ P: 21, p: 1, d: 1 })).toBe(false);
  });
});

describe("planning from createdAt, month edges, unplanned ticks", () => {
  it("a habit made on the 20th isn't planned for the 1st–19th", () => {
    const h = item({ recur: weekdays, createdAt: "2026-11-20" });
    expect(habitMonth(h, "2026-11", "2026-11-25")).toEqual({ P: 7, p: 4, d: 0 });
  });
  it("ticks on unplanned days count (15 of 13 is fine), capped for the status", () => {
    const h = item({ recur: ["sat"], doneDates: novWeekdays(6) });
    const m = habitMonth(h, "2026-11", "2026-11-30");
    expect(m).toEqual({ P: 4, p: 4, d: 6 });
    const g = goalMonth(goal(), ctx([h]), "2026-11-30");
    expect(g.done).toBe(6);
    expect(g.counted).toBe(4);
    expect(g.status).toBe("on-track");
  });
  it("a month the habit didn't exist in plans nothing", () => {
    expect(habitMonth(item({ recur: weekdays, createdAt: "2026-12-01" }), "2026-11", "2026-11-30")).toEqual({ P: 0, p: 0, d: 0 });
  });
  it("February's last day", () => {
    const h = item({ recur: ["sun"], createdAt: "2027-01-01" });
    expect(habitMonth(h, "2027-02", "2027-02-28").P).toBe(4);
  });
});

describe("N a week: never behind for a week still running", () => {
  const flex = (doneDates: string[]) => item({ recur: ["mon"], perWeek: 3, doneDates });
  it("whole weeks over count their share; this week counts only what was done", () => {
    // Wed 25 Nov: weeks of 2, 9, 16 Nov are over (3 each; 1 Nov is a Sunday: round(3/7)=0); this week 1 done.
    const m = habitMonth(flex(["2026-11-24"]), "2026-11", "2026-11-25");
    expect(m.p).toBe(9 + 1);
    expect(m.d).toBe(1);
    expect(m.P).toBe(Math.round((3 * 30) / 7));
  });
  it("a week with none done yet adds nothing", () => {
    expect(habitMonth(flex([]), "2026-11", "2026-11-23").p).toBe(9);
  });
});

describe("projects and to-dos", () => {
  it("unplanned open sessions count once the due date has passed", () => {
    const p = item({ due: "2026-11-20", sessions: [{ id: "a" }, { id: "b", doneOn: "2026-11-05" }] });
    expect(projectMonth(p, "2026-11", "2026-11-19")).toEqual({ P: 2, p: 1, d: 1 });
    expect(projectMonth(p, "2026-11", "2026-11-21")).toEqual({ P: 2, p: 2, d: 1 });
  });
  it("a project due next month plans only its dated sessions here", () => {
    const p = item({ due: "2026-12-20", sessions: [{ id: "a" }, { id: "b", plannedFor: "2026-11-10" }] });
    expect(projectMonth(p, "2026-11", "2026-11-30")).toEqual({ P: 1, p: 1, d: 0 });
  });
  it("a to-do done this month with no date counts on its done day; one done last month doesn't", () => {
    expect(todoMonth(item({ status: "done", completedAt: "2026-11-03" }), "2026-11", "2026-11-25")).toEqual({ P: 1, p: 1, d: 1 });
    expect(todoMonth(item({ status: "done", completedAt: "2026-10-30", due: "2026-11-04" }), "2026-11", "2026-11-25")).toEqual({ P: 0, p: 0, d: 0 });
  });
});

describe("Journal links", () => {
  const gardener = (links: Goal["journalLinks"]) => goal({ id: "s", areaId: "mind", journalLinks: links });
  it("every day, from when it was added", () => {
    const g = gardener([{ id: "j", source: "checkin", since: "2026-11-21" }]);
    const j = journal({ checkin: new Set(["2026-11-21", "2026-11-22", "2026-11-25"]) });
    expect(linkMonth(g, g.journalLinks![0]!, "2026-11", "2026-11-25", j)).toEqual({ P: 10, p: 5, d: 3 });
  });
  it("together = an exercise or a check-in, 3 a week", () => {
    const g = gardener([{ id: "j", source: "together", perWeek: 3, since: "2026-11-02" }]);
    const j = journal({ exercise: new Set(["2026-11-02", "2026-11-03"]), checkin: new Set(["2026-11-03", "2026-11-04"]) });
    expect(linkMonth(g, g.journalLinks![0]!, "2026-11", "2026-11-04", j)).toMatchObject({ p: 3, d: 3 });
  });
  it("locked: the link is left out; with nothing else the status is unknown (—)", () => {
    const g = gardener([{ id: "j", source: "exercise" }]);
    expect(linkMonth(g, g.journalLinks![0]!, "2026-11", "2026-11-25", null)).toBeNull();
    expect(goalMonth(g, ctx([]), "2026-11-25").status).toBe("unknown");
  });
  it("locked with a habit too: the habit alone decides", () => {
    const g = gardener([{ id: "j", source: "exercise" }]);
    const h = item({ goalId: "s", recur: weekdays, doneDates: novWeekdays(18) });
    const m = goalMonth(g, ctx([h]), "2026-11-25");
    expect(m.status).toBe("on-track");
    expect(m.partial).toBe(true);
  });
  it("workbook links never count this month, and the Overall reads cards", () => {
    const g = gardener([{ id: "w", source: "workbook-bpd" }]);
    const j = journal({ workbooks: { "workbook-bpd": 60, "workbook-dbt": null } });
    expect(goalMonth(g, ctx([], j), "2026-11-25")).toMatchObject({ planned: 0, status: "on-track" });
    expect(overallOf(goal({ ...g, overall: "workbook-bpd" }), ctx([], j))).toEqual({ kind: "workbook-bpd", value: 60, of: 151, unit: "cards" });
    expect(overallOf(goal({ ...g, overall: "workbook-bpd" }), ctx([], null))!.value).toBeNull();
  });
});

describe("needs a next step", () => {
  it("no live action: Needs a next step, even with done history", () => {
    const done = item({ status: "done", completedAt: "2026-11-03" });
    expect(goalMonth(goal(), ctx([done]), "2026-11-25").status).toBe("needs-step");
    expect(hasNextStep(goal(), [done])).toBe(false);
  });
  it("a project with every session done isn't live; an open to-do is", () => {
    const finished = item({ sessions: [{ id: "a", doneOn: "2026-11-02" }] });
    expect(liveActions(goal(), [finished])).toEqual([]);
    const open = item({});
    expect(liveActions(goal(), [finished, open])).toEqual([open]);
  });
  it("less than 2 planned so far: too early to judge, On track", () => {
    expect(goalMonth(goal(), ctx([item({ due: "2026-11-30" })]), "2026-11-25").status).toBe("on-track");
  });
});

describe("Overall and checkpoints", () => {
  it("a measure: latest value of the target", () => {
    const g = goal({ measure: { unit: "jars", target: 600, log: [{ on: "2026-11-01", value: 90 }, { on: "2026-11-20", value: 140 }] } });
    expect(overallOf(g, ctx([]))).toEqual({ kind: "measure", value: 140, of: 600, unit: "jars" });
  });
  it("steps: project sessions plus flagged to-dos (else every to-do)", () => {
    const p = item({ sessions: [{ id: "a", doneOn: "2026-11-02" }, { id: "b" }] });
    const t1 = item({ status: "done", completedAt: "2026-11-04" });
    const t2 = item({});
    expect(overallOf(goal(), ctx([p, t1, t2]))).toMatchObject({ kind: "steps", value: 2, of: 4 });
    const flagged = item({ milestone: true });
    expect(overallOf(goal(), ctx([p, t1, t2, flagged]))).toMatchObject({ value: 1, of: 3 });
  });
  it("none: no Overall (Ongoing)", () => {
    expect(overallOf(goal(), ctx([item({ recur: weekdays })]))).toBeNull();
  });
  it("checkpoints: next with what's to go, reached, passed at its value", () => {
    const g = goal({
      measure: { unit: "jars", target: 600, log: [{ on: "2026-11-10", value: 150 }, { on: "2026-12-20", value: 210 }] },
      checkpoints: [
        { id: "a", by: "2026-11-30", target: 100 },
        { id: "b", by: "2026-12-15", target: 200 },
        { id: "c", by: "2027-03-14", target: 500 },
      ],
    });
    const v = checkpointViews(g, ctx([]), "2026-12-21");
    expect(v[0]).toEqual({ cp: g.checkpoints![0], state: "reached", on: "2026-11-10" });
    expect(v[1]).toEqual({ cp: g.checkpoints![1], state: "passed", at: 150 });
    expect(v[2]).toEqual({ cp: g.checkpoints![2], state: "next", toGo: 290 });
    expect(nextCheckpoint(g, ctx([]), "2026-12-21")!.cp.id).toBe("b");
  });
});

describe("month history: nothing earned is ever lost", () => {
  it("before the start month the older rule stands; from it, either rule counts", () => {
    const g = goal({ monthGoals: [{ id: "m", month: "2026-10", kind: "step", title: "x", done: true }] });
    const c = ctx([], null, "2026-11");
    expect(monthHitV2(g, c, "2026-10", NO_SOURCES)).toBe(true);
    expect(monthHitV2(goal(), c, "2026-10", NO_SOURCES)).toBeNull();
  });
  it("a new month hit: most of the whole month's plan done", () => {
    const h = item({ recur: ["sat"], doneDates: ["2026-11-07", "2026-11-14", "2026-11-21", "2026-11-28"] });
    expect(newMonthHit(goal(), ctx([h]), "2026-11")).toBe(true);
    const h2 = item({ recur: ["sat"], doneDates: ["2026-11-07"] });
    expect(newMonthHit(goal(), ctx([h2]), "2026-11")).toBe(false);
    expect(newMonthHit(goal(), ctx([]), "2026-11")).toBe(false);
  });
  it("an old hit in the start month still counts even if the new rule says no", () => {
    const g = goal({ monthGoals: [{ id: "m", month: "2026-11", kind: "step", title: "x", done: true }] });
    expect(monthHitV2(g, ctx([], null, "2026-11"), "2026-11", NO_SOURCES)).toBe(true);
  });
  it("On track in N of the last 6 months", () => {
    const h = item({ recur: ["sat"], createdAt: "2026-09-01", doneDates: ["2026-10-03", "2026-10-10", "2026-10-17", "2026-10-24", "2026-10-31", "2026-11-07"] });
    const out = monthHistory(goal(), ctx([h], null, "2026-10"), "2026-11-10", NO_SOURCES);
    expect(out.dots.map((d) => d.month)).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(out.onTrack).toBe(1);
  });
});

describe("focus and shelves", () => {
  it("up to four by slot (ties: newest change first); a fifth stays on the shelf", () => {
    const gs = [1, 2, 3, 4].map((f) => goal({ id: `f${f}`, focus: f, updatedAt: 10 }));
    const extra = goal({ id: "x", focus: 2, updatedAt: 99 });
    const inactive = goal({ id: "i", focus: 1, active: false });
    const plain = goal({ id: "p" });
    const all = [...gs, extra, inactive, plain];
    expect(focusGoals(all).map((g) => g.id)).toEqual(["f1", "x", "f2", "f3"]);
    expect(shelfGoals(all).map((g) => g.id)).toEqual(["f4", "p"]);
  });
  it("a Done goal is never in focus or on a shelf", () => {
    expect(focusGoals([goal({ focus: 1, doneOn: "2026-11-30" })])).toEqual([]);
  });
});
