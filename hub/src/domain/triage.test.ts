import { describe, it, expect } from "vitest";
import { addedTodayPriorityOne, pickToday, CAPACITY, DUE_HORIZON, tickedOffToday, todayFill, todayList, withTickedOff } from "./triage";
import type { Item, Goal } from "./types";

let n = 0;
function item(o: Partial<Item> = {}): Item {
  n += 1;
  return {
    id: `i${n}`,
    kind: "task",
    title: `task ${n}`,
    links: [],
    areaId: "writing",
    priority: 3,
    status: "open",
    createdAt: "2026-01-01",
    touchedAt: "2026-01-01",
    ...o,
  };
}
function goal(o: Partial<Goal> = {}): Goal {
  return {
    id: "g1",
    title: "goal",
    areaId: "writing",
    kind: "practice",
    milestones: [],
    createdAt: "2026-01-01",
    ...o,
  };
}
const ids = (xs: Item[]) => xs.map((x) => x.id);

// 2026-10-27 is a Tuesday; 2026-10-25 is a Sunday.
const TUE = "2026-10-27";
const WED = "2026-10-28";
const SUN = "2026-10-25";

describe("constants", () => {
  it("has the spec values", () => {
    expect(CAPACITY).toBe(4);
    expect(DUE_HORIZON).toBe(3);
  });
});

describe("pickToday", () => {
  it("recurring item appears only on its weekdays", () => {
    const r = item({ id: "r", recur: ["tue", "thu"] });
    expect(ids(pickToday([r], [], TUE, {}).rhythm)).toEqual(["r"]);
    expect(pickToday([r], [], WED, {}).rhythm).toEqual([]);
    expect(pickToday([r], [], TUE, {}).picks).toEqual([]);
  });

  it("recurring item on a non-matching day is in no list, even if p1 or due", () => {
    const p1 = item({ id: "r1", priority: 1, recur: ["thu"] });
    const dueR = item({ id: "r2", due: TUE, recur: ["thu"] });
    const out = pickToday([p1, dueR], [], TUE, {});
    expect(out).toEqual({ rhythm: [], picks: [], alsoDue: [] });
  });

  it("overdue and due within 3 days are picked first; shown by priority, then deadline", () => {
    const far = item({ id: "far", due: "2026-11-30", priority: 1 });
    const a = item({ id: "a", due: "2026-10-30", priority: 1 });
    const b = item({ id: "b", due: "2026-10-25", priority: 3 });
    const c = item({ id: "c", due: "2026-10-25", priority: 1 });
    const out = pickToday([far, a, b, c], [], TUE, {});
    // Picked: c, b, a (due), then far by priority. Shown: priority 1s by deadline, then b
    // (Esme, 2026-11-23: "in order of priority/deadlines").
    expect(ids(out.picks)).toEqual(["c", "a", "far", "b"]);
  });

  it("fills to 4 with p1 then rotates p2 by date", () => {
    const due = item({ id: "d", due: TUE });
    const p1 = item({ id: "p1", priority: 1 });
    const p2s = [1, 2, 3, 4].map((k) => item({ id: `q${k}`, priority: 2 }));
    const items = [due, p1, ...p2s];
    const day1 = pickToday(items, [], TUE, {});
    const day2 = pickToday(items, [], WED, {});
    expect(day1.picks).toHaveLength(CAPACITY);
    // Shown by priority: p1, the two priority 2s of the day, then d (priority 3, due today).
    expect(ids(day1.picks)[0]).toBe("p1");
    expect(ids(day1.picks)[3]).toBe("d");
    expect(ids(day1.picks).slice(1, 3)).not.toEqual(ids(day2.picks).slice(1, 3));
  });

  it("seven overdue items: all seven on the list, never in the dropdown (Esme, 2026-11-06)", () => {
    const items = [1, 2, 3, 4, 5, 6, 7].map((k) => item({ id: `o${k}`, due: `2026-10-0${k}` }));
    const out = pickToday(items, [], TUE, {});
    expect(out.picks).toHaveLength(7);
    expect(out.alsoDue).toEqual([]);
  });

  it("due in the next few days fills the room left; the rest waits in the dropdown, none lost", () => {
    const soon = [1, 2, 3, 4, 5, 6].map((k) => item({ id: `s${k}`, due: k <= 3 ? "2026-10-28" : "2026-10-30" }));
    const out = pickToday(soon, [], TUE, {});
    expect(out.picks).toHaveLength(CAPACITY);
    expect(out.alsoDue).toHaveLength(2);
    expect(new Set([...ids(out.picks), ...ids(out.alsoDue)]).size).toBe(6);
  });

  it("a to-do added with today's due date is on the list even when it is already full (Esme, 2026-11-06)", () => {
    const pins = [1, 2, 3, 4].map((k) => item({ id: `pin${k}`, pinnedDate: TUE }));
    const added = item({ id: "added-today", due: TUE, priority: 3 });
    const out = pickToday([...pins, added], [], TUE, {});
    expect(ids(out.picks)).toContain("added-today");
    expect(out.alsoDue).toEqual([]);
  });

  it("pinned item is always included and counts toward the cap for things due later", () => {
    const pin = item({ id: "pin", pinnedDate: TUE, priority: 3 });
    const dues = [1, 2, 3, 4].map((k) => item({ id: `d${k}`, due: "2026-10-29" }));
    const out = pickToday([...dues, pin], [], TUE, {});
    expect(ids(out.picks)).toContain("pin");
    expect(out.picks).toHaveLength(4);
    expect(out.alsoDue).toHaveLength(1);
  });

  it("hiddenOn today removes an item, hiddenOn yesterday does not", () => {
    const h = item({ id: "h", due: TUE, hiddenOn: TUE });
    const y = item({ id: "y", due: TUE, hiddenOn: "2026-10-26" });
    expect(ids(pickToday([h, y], [], TUE, {}).picks)).toEqual(["y"]);
  });

  it("inbox items are picked only by their own day or deadline (bug #8)", () => {
    const items = [
      item({ id: "inbox-p1", areaId: "inbox", priority: 1 }),
      item({ id: "inbox-p2", areaId: "inbox", priority: 2 }),
      item({ id: "inbox-recur", areaId: "inbox", recur: ["tue"] }),
      item({ id: "inbox-due", areaId: "inbox", due: TUE }),
      item({ id: "inbox-pin", areaId: "inbox", pinnedDate: TUE }),
    ];
    const out = pickToday(items, [], TUE, {});
    expect(ids([...out.picks, ...out.alsoDue, ...out.rhythm])).toEqual(["inbox-due", "inbox-pin"]);
  });

  it("undated inbox, ideas, done and archived items never picked", () => {
    const items = [
      item({ id: "inbox", areaId: "inbox", priority: 1 }),
      item({ id: "idea", kind: "idea", due: TUE }),
      item({ id: "done", status: "done", due: TUE }),
      item({ id: "arch", status: "archived", due: TUE }),
      item({ id: "ok", due: TUE }),
    ];
    const out = pickToday(items, [], TUE, {});
    expect(ids([...out.picks, ...out.alsoDue, ...out.rhythm])).toEqual(["ok"]);
  });

  it("sunday is light, but overdue and due-today things still show", () => {
    const pin = item({ id: "pin", pinnedDate: SUN });
    const dues = [1, 2, 3].map((k) => item({ id: `d${k}`, due: `2026-10-0${k}` }));
    const soon = [1, 2, 3].map((k) => item({ id: `s${k}`, due: "2026-10-27" }));
    const p1 = item({ id: "p1", priority: 1 });
    const out = pickToday([pin, ...dues, ...soon, p1], [], SUN, {});
    expect(ids(out.picks)).toEqual(["d1", "d2", "d3", "pin"]); // all priority 3: deadline first
    expect(ids(out.alsoDue)).toEqual(["s1", "s2", "s3"]);
    const light = pickToday([pin, ...soon, p1], [], SUN, {});
    expect(ids(light.picks)).toEqual(["s1", "s2", "pin"]);
    expect(ids(light.alsoDue)).toEqual(["s3"]);
  });

  it("empty input returns empty lists", () => {
    expect(pickToday([], [], TUE, {})).toEqual({ rhythm: [], picks: [], alsoDue: [] });
  });

  it("tie-break (goals v2): a to-do whose goal is A bit behind this month sorts first among equals", () => {
    const g1 = goal({ id: "ahead" });
    const g2 = goal({ id: "behind" });
    const weekdays: Item["recur"] = ["mon", "tue", "wed", "thu", "fri"];
    const october = Array.from({ length: 28 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
    const h1 = item({ id: "h1", goalId: "ahead", recur: weekdays, createdAt: "2026-10-01", doneDates: october });
    const h2 = item({ id: "h2", goalId: "behind", recur: weekdays, createdAt: "2026-10-01" });
    const a = item({ id: "a", priority: 1, goalId: "ahead" });
    const b = item({ id: "b", priority: 1, goalId: "behind" });
    const out = pickToday([a, b, h1, h2], [g1, g2], WED, {});
    expect(ids(out.picks)).toEqual(["b", "a"]);
    // The old monthly target no longer decides it.
    const old = pickToday([a, b], [goal({ id: "ahead" }), goal({ id: "behind", monthlyTarget: 4 })], WED, { behind: 0 });
    expect(ids(old.picks)).toEqual(["a", "b"]);
  });

  it("item pinned to tomorrow is not picked today, even if overdue", () => {
    const moved = item({ id: "moved", due: "2026-10-20", priority: 1, pinnedDate: WED });
    const p2 = item({ id: "p2later", priority: 2, pinnedDate: WED });
    const out = pickToday([moved, p2], [], TUE, {});
    expect(out.picks).toEqual([]);
    // and on the day it is pinned to, it is a pick
    expect(ids(pickToday([moved], [], WED, {}).picks)).toEqual(["moved"]);
  });

  it("item pinned to tomorrow is not in alsoDue", () => {
    const dues = [1, 2, 3, 4].map((k) => item({ id: `d${k}`, due: `2026-10-1${k}` }));
    const moved = item({ id: "moved", due: "2026-10-10", pinnedDate: WED });
    const out = pickToday([...dues, moved], [], TUE, {});
    expect(ids(out.picks)).toEqual(["d1", "d2", "d3", "d4"]);
    expect(out.alsoDue).toEqual([]);
  });
});

describe("Today keeps what was ticked off today (withTickedOff)", () => {
  const today = (items: Item[], day = TUE) => withTickedOff(pickToday(items, [], day, {}), items, day);

  it("a to-do completed today leaves the Today list and goes to doneToday; tomorrow it is gone", () => {
    const a = item({ id: "a", pinnedDate: TUE });
    const b = item({ id: "b", pinnedDate: TUE, status: "done", completedAt: TUE });
    const c = item({ id: "c", pinnedDate: TUE });
    const old = item({ id: "old", status: "done", completedAt: "2026-10-26" });
    const inbox = item({ id: "inbox", areaId: "inbox", status: "done", completedAt: TUE });
    const out = today([a, b, c, old, inbox]);
    expect(ids(out.picks)).toEqual(["a", "c"]);
    expect(ids(out.doneToday)).toEqual(["b"]);
    expect(today([a, b, c], WED).doneToday).toEqual([]);
  });

  it("a project finished today (status done) goes to doneToday too", () => {
    const p = item({ id: "p", status: "done", completedAt: TUE, sessions: [{ id: "s1", doneOn: TUE }] });
    const out = today([p]);
    expect(ids(out.picks)).toEqual([]);
    expect(ids(out.doneToday)).toEqual(["p"]);
  });

  it("a project with a session ticked today (not finished) stays in the picks, crossed off", () => {
    const p = item({ id: "p", sessions: [{ id: "s1", doneOn: TUE }, { id: "s2" }] });
    const out = today([p]);
    expect(ids(out.picks)).toEqual(["p"]);
    expect(out.doneToday).toEqual([]);
  });

  it("a habit done today never goes to doneToday", () => {
    const h = item({ id: "h", recur: ["tue"], doneDates: [TUE] });
    const out = today([h]);
    expect(ids(out.rhythm)).toEqual(["h"]);
    expect(out.doneToday).toEqual([]);
  });

  it("a habit done today stays in the rhythm, ticked ones last; tomorrow it is fresh", () => {
    const h1 = item({ id: "h1", recur: ["tue", "wed"], doneDates: [TUE] });
    const h2 = item({ id: "h2", recur: ["tue", "wed"] });
    expect(ids(today([h1, h2]).rhythm)).toEqual(["h2", "h1"]);
    expect(tickedOffToday(h1, TUE)).toBe(true);
    expect(ids(today([h1, h2], WED).rhythm)).toEqual(["h1", "h2"]);
    expect(tickedOffToday(h1, WED)).toBe(false);
  });

  it("a habit ticked on a day it is not planned for still shows, crossed off", () => {
    const h = item({ id: "h", recur: ["mon"], doneDates: [TUE] });
    expect(ids(today([h]).rhythm)).toEqual(["h"]);
    expect(ids(today([item({ id: "h0", recur: ["mon"] })]).rhythm)).toEqual([]);
  });
});

describe("project to-dos on Today", () => {
  const MON = "2026-11-02";
  const ids = (l: Item[]) => l.map((i) => i.id);
  const pick = (items: Item[]) => withTickedOff(pickToday(items, [], MON, {}), items, MON);

  it("shows when a session is planned for today", () => {
    const p = item({ id: "p", priority: 3, sessions: [{ id: "a", plannedFor: MON }, { id: "b" }] });
    expect(ids(pick([p]).picks)).toEqual(["p"]);
  });

  it("shows when the deadline is within the due horizon", () => {
    const p = item({ id: "p", priority: 3, due: "2026-11-05", sessions: [{ id: "a" }] });
    expect(ids(pick([p]).picks)).toEqual(["p"]);
  });

  it("does not fill Today by priority alone", () => {
    const p1 = item({ id: "p1", priority: 1, due: "2026-11-20", sessions: [{ id: "a" }] });
    const p2 = item({ id: "p2", priority: 2, sessions: [{ id: "a", plannedFor: "2026-11-04" }] });
    expect(ids(pick([p1, p2]).picks)).toEqual([]);
  });

  it("a session ticked today keeps it on Today, crossed out", () => {
    const p = item({ id: "p", priority: 3, due: "2026-11-20", sessions: [{ id: "a", doneOn: MON }, { id: "b" }] });
    expect(ids(pick([p]).picks)).toEqual(["p"]);
    expect(tickedOffToday(p, MON)).toBe(true);
    expect(tickedOffToday(p, "2026-11-03")).toBe(false);
  });

  it("not crossed out while another session is still planned for today (its box logs that one)", () => {
    const p = item({ id: "p", sessions: [{ id: "a", doneOn: MON }, { id: "b", plannedFor: MON }, { id: "c" }] });
    expect(tickedOffToday(p, MON)).toBe(false);
    expect(ids(pick([p]).picks)).toEqual(["p"]);
  });
});

describe("Today stops refilling (Esme, 2026-11-06: a removed task was 'constantly replaced')", () => {
  // The morning's picks, kept for the day (domain/todayFill.ts), then the list as Home shows it.
  const morning = (items: Item[], day = TUE) => todayFill(items, [], day);
  const shown = (items: Item[], frozen: ReturnType<typeof todayFill>, day = TUE) => {
    const out = todayList(items, [], day, frozen);
    return { picks: ids(out.picks), alsoDue: ids(out.alsoDue), doneToday: ids(out.doneToday) };
  };
  const pool = () => [
    item({ id: "a1", priority: 1 }),
    item({ id: "a2", priority: 1 }),
    ...[1, 2, 3, 4, 5, 6].map((k) => item({ id: `b${k}`, priority: 2 })),
  ];
  const off = (xs: Item[], id: string, o: Partial<Item>) => xs.map((x) => (x.id === id ? { ...x, ...o } : x));

  it("todayFill: the picks that filled the list and how many places there were (pins and due-today are not fill)", () => {
    const items = [item({ id: "pin", pinnedDate: TUE }), item({ id: "now", due: TUE }), ...pool()];
    const f = morning(items);
    expect(f.room).toBe(2);
    expect(f.ids).toHaveLength(2);
    expect(f.ids).not.toContain("pin");
    expect(f.ids).not.toContain("now");
    expect(f.ids.slice(0, 2)).toEqual(["a1", "a2"]);
  });

  it("with no frozen picks the list is worked out as before", () => {
    const items = pool();
    expect(ids(todayList(items, [], TUE).picks)).toEqual(ids(todayList(items, [], TUE, undefined).picks));
  });

  it("removed from today: nothing replaces it, the list just gets shorter", () => {
    const items = pool();
    const f = morning(items);
    const before = shown(items, f).picks;
    expect(before).toHaveLength(CAPACITY);
    const gone = off(items, before[0]!, { hiddenOn: TUE });
    expect(shown(gone, f).picks).toEqual(before.slice(1));
    // Removing another: still nothing new.
    const twice = off(gone, before[1]!, { hiddenOn: TUE });
    expect(shown(twice, f).picks).toEqual(before.slice(2));
  });

  it("removing a priority 2 pick doesn't reshuffle the others", () => {
    const items = pool();
    const f = morning(items);
    const before = shown(items, f).picks;
    const p2 = before.filter((x) => x.startsWith("b"));
    const gone = off(items, p2[0]!, { hiddenOn: TUE });
    expect(shown(gone, f).picks).toEqual(before.filter((x) => x !== p2[0]));
  });

  it("moved to tomorrow, to This week, archived, deleted or made an idea: never replaced", () => {
    const items = pool();
    const f = morning(items);
    const before = shown(items, f).picks;
    const [x0, x1, x2, x3] = before as [string, string, string, string];
    let after = off(items, x0, { pinnedDate: WED });
    after = off(after, x1, { status: "archived" });
    after = off(after, x2, { status: "deleted", deletedAt: TUE });
    after = off(after, x3, { kind: "idea" });
    expect(shown(after, f).picks).toEqual([]);
  });

  it("ticked off: it goes to Done today and nothing takes its place; unticked, it comes back", () => {
    const items = pool();
    const f = morning(items);
    const before = shown(items, f).picks;
    const done = off(items, before[0]!, { status: "done", completedAt: TUE });
    expect(shown(done, f)).toMatchObject({ picks: before.slice(1), doneToday: [before[0]] });
    expect(shown(items, f).picks).toEqual(before);
  });

  it("due today or overdue always shows, however full the frozen list is", () => {
    const items = pool();
    const f = morning(items);
    const later = [...items, item({ id: "late", due: "2026-10-20" }), item({ id: "now", due: TUE })];
    const out = shown(later, f).picks;
    expect(out).toContain("late");
    expect(out).toContain("now");
    expect(out).toHaveLength(CAPACITY + 2);
  });

  it("she can still add to Today herself: a pin shows and pushes nothing off", () => {
    const items = pool();
    const f = morning(items);
    const before = shown(items, f).picks;
    const added = [...items, item({ id: "mine", pinnedDate: TUE })];
    expect(shown(added, f).picks).toContain("mine");
    expect(shown(added, f).picks.filter((id) => id !== "mine")).toEqual(before);
  });

  it("removing a pin or a due-today item: nothing replaces it either", () => {
    const items = [item({ id: "pin", pinnedDate: TUE }), item({ id: "now", due: TUE }), ...pool()];
    const f = morning(items);
    const before = shown(items, f).picks;
    let after = off(items, "pin", { pinnedDate: undefined, hiddenOn: TUE });
    after = off(after, "now", { hiddenOn: TUE });
    expect(shown(after, f).picks).toEqual(before.filter((x) => x !== "pin" && x !== "now"));
  });

  it("a new priority 1 to-do never pushes a pick off; it waits when the list was full", () => {
    const items = pool();
    const f = morning(items);
    const before = shown(items, f).picks;
    const more = [...items, item({ id: "new-p1", priority: 1 })];
    expect(shown(more, f).picks).toEqual(before);
  });

  it("a place that was never filled (too few to-dos that morning) can still take a new one", () => {
    const items = [item({ id: "only", priority: 1 })];
    const f = morning(items);
    expect(f).toEqual({ ids: ["only"], room: CAPACITY });
    const more = [...items, item({ id: "n1", priority: 1 }), item({ id: "n2", priority: 2 })];
    expect(shown(more, f).picks).toEqual(["only", "n1", "n2"]);
    // Once shown, they are kept too (Home records them), so removing one is never refilled.
    const f2 = todayFill(more, [], TUE, f);
    expect(f2).toEqual({ ids: ["only", "n1", "n2"], room: CAPACITY });
    const fuller = [...more, item({ id: "n3", priority: 2 }), item({ id: "n4", priority: 2 })];
    expect(shown(fuller, f2).picks).toHaveLength(CAPACITY);
    const f3 = todayFill(fuller, [], TUE, f2);
    const removed = off(off(fuller, "only", { hiddenOn: TUE }), "n1", { hiddenOn: TUE });
    expect(shown(removed, f3).picks).toEqual(f3.ids.filter((x) => x !== "only" && x !== "n1"));
    // Nothing new to record: the same ids come back.
    expect(todayFill(removed, [], TUE, f3)).toEqual(f3);
  });

  it("something due in a few days that wasn't picked waits in the dropdown, none lost", () => {
    const items = pool();
    const f = morning(items);
    const later = [...items, item({ id: "soon", due: "2026-10-29" })];
    const out = shown(later, f);
    expect(out.picks).not.toContain("soon");
    expect(out.alsoDue).toEqual(["soon"]);
  });

  it("Sunday keeps its light list the same way", () => {
    const soon = [1, 2, 3].map((k) => item({ id: `s${k}`, due: "2026-10-27" }));
    const f = morning(soon, SUN);
    expect(f).toEqual({ ids: ["s1", "s2"], room: 2, dues: { s1: "2026-10-27", s2: "2026-10-27" } });
    const gone = off(soon, "s1", { hiddenOn: SUN });
    expect(shown(gone, f, SUN)).toMatchObject({ picks: ["s2"], alsoDue: ["s3"] });
  });
});

describe("Today stops refilling, fix round 1", () => {
  const off = (xs: Item[], id: string, o: Partial<Item>) => xs.map((x) => (x.id === id ? { ...x, ...o } : x));
  const shownIds = (items: Item[], f: ReturnType<typeof todayFill>, day = TUE) => ids(todayList(items, [], day, f).picks);

  it("I1: a day already full of things due keeps an empty record, so ticking one off pulls nothing in", () => {
    const late = [1, 2, 3, 4].map((k) => item({ id: `late${k}`, due: "2026-10-20" }));
    const items = [...late, item({ id: "p1a", priority: 1 }), item({ id: "p1b", priority: 1 })];
    const f = todayFill(items, [], TUE);
    expect(f).toEqual({ ids: [], room: 0 });
    const ticked = off(items, "late1", { status: "done", completedAt: TUE });
    expect(shownIds(ticked, f)).toEqual(["late2", "late3", "late4"]);
    const removed = off(ticked, "late2", { hiddenOn: TUE });
    expect(shownIds(removed, f)).toEqual(["late3", "late4"]);
  });

  it("M1: a pick whose deadline she pushes out goes off Today, and nothing replaces it", () => {
    const items = [item({ id: "soon", due: "2026-10-28" }), item({ id: "p1a", priority: 1 }), item({ id: "p1b", priority: 1 })];
    const f = todayFill(items, [], TUE);
    expect(f.dues).toEqual({ soon: "2026-10-28" });
    expect(shownIds(items, f)).toContain("soon");
    const pushed = off(items, "soon", { due: "2026-11-30" });
    expect(shownIds(pushed, f)).toEqual(["p1a", "p1b"]);
    const cleared = off(items, "soon", { due: undefined });
    expect(shownIds(cleared, f)).toEqual(["p1a", "p1b"]);
    // Brought forward (still due soon, or now due today) it stays.
    expect(shownIds(off(items, "soon", { due: TUE }), f)).toContain("soon");
  });

  it("M2: never more picks shown from the record than places it had", () => {
    const items = [1, 2, 3, 4, 5, 6].map((k) => item({ id: `q${k}`, priority: 1 }));
    expect(shownIds(items, { ids: ["q1", "q2"], room: 2 })).toEqual(["q1", "q2"]);
  });
});

// Esme, 2026-11-23: "To dos appear above habits, and in order of priority/deadlines". Only the
// order changes: what shows is as before.
describe("Today's to-dos in order of priority, then deadline", () => {
  const order = (picks: Item[]) => picks.map((i) => i.id);

  it("priority 1 first; within a priority the earliest deadline (overdue first), none last; else as picked", () => {
    const items = [
      item({ id: "p3-due-today", priority: 3, due: TUE }),
      item({ id: "p2-pinned", priority: 2, pinnedDate: TUE }),
      item({ id: "p2-overdue", priority: 2, due: "2026-10-20" }),
      item({ id: "p1-pinned", priority: 1, pinnedDate: TUE }),
      item({ id: "p2-due-today", priority: 2, due: TUE }),
      item({ id: "p2-pinned-b", priority: 2, pinnedDate: TUE }),
      item({ id: "p1-overdue", priority: 1, due: "2026-10-26" }),
    ];
    expect(order(pickToday(items, [], TUE, {}).picks)).toEqual([
      "p1-overdue",
      "p1-pinned",
      "p2-overdue",
      "p2-due-today",
      "p2-pinned",
      "p2-pinned-b",
      "p3-due-today",
    ]);
  });

  it("the same order on Home's list (todayList), with a frozen day too; what shows is unchanged", () => {
    const a = item({ id: "a", priority: 3, due: TUE });
    const b = item({ id: "b", priority: 2 });
    const c = item({ id: "c", priority: 1 });
    const d = item({ id: "d", priority: 2, due: "2026-10-29" });
    const items = [a, b, c, d];
    const shown = (f?: Parameters<typeof todayList>[3]) => todayList(items, [], TUE, f).picks;
    expect(order(shown())).toEqual(["c", "d", "b", "a"]);
    expect(new Set(order(shown()))).toEqual(new Set(order(pickToday(items, [], TUE, {}).picks)));
    expect(order(shown({ ids: ["b", "d", "c"], room: 4 }))).toEqual(["c", "d", "b", "a"]);
  });

  it("project sessions take their place among the to-dos; a ticked-off one still goes to the bottom", () => {
    const todo = item({ id: "todo-p2", priority: 2, pinnedDate: TUE });
    const project = item({ id: "proj-p1", priority: 1, sessions: [{ id: "a", plannedFor: TUE }, { id: "b" }] });
    const late = item({ id: "proj-p3", priority: 3, due: TUE, sessions: [{ id: "a" }] });
    expect(order(todayList([late, todo, project], [], TUE).picks)).toEqual(["proj-p1", "todo-p2", "proj-p3"]);
    const other = item({ id: "todo-p3", priority: 3, pinnedDate: TUE });
    const ticked = item({ id: "proj-ticked", priority: 1, sessions: [{ id: "a", doneOn: TUE }, { id: "b" }] });
    expect(order(todayList([ticked, todo, other], [], TUE).picks)).toEqual(["todo-p2", "todo-p3", "proj-ticked"]);
  });

  it("habits keep their own order", () => {
    const h1 = item({ id: "h1", priority: 3, recur: ["tue"] });
    const h2 = item({ id: "h2", priority: 1, recur: ["tue"] });
    expect(order(pickToday([h1, h2], [], TUE, {}).rhythm)).toEqual(["h1", "h2"]);
  });
});

// URGENT, 29 Nov 2026: a new priority 1 she added today waited until tomorrow, because the day's
// kept picks had no places left (today-fill room 0, full of overdue to-dos) and Today never refills.
describe("a to-do added today with priority 1 joins Today straight away (29 Nov 2026)", () => {
  const off = (xs: Item[], id: string, o: Partial<Item>) => xs.map((x) => (x.id === id ? { ...x, ...o } : x));
  const shownIds = (items: Item[], f: ReturnType<typeof todayFill> | undefined, day = TUE) =>
    ids(todayList(items, [], day, f).picks);
  const late = () => [1, 2, 3, 4].map((k) => item({ id: `late${k}`, due: "2026-10-20" }));
  const added = (o: Partial<Item> = {}) => item({ id: "new", priority: 1, createdAt: TUE, ...o });

  it("regression: the day's picks are full (room 0) and a new priority 1 still shows, beyond the room", () => {
    const before = [...late(), item({ id: "old1", priority: 1 })];
    const f = todayFill(before, [], TUE);
    expect(f).toEqual({ ids: [], room: 0 });
    const now = [...before, added()];
    expect(shownIds(now, f)).toEqual(expect.arrayContaining(["late1", "late2", "late3", "late4", "new"]));
    expect(shownIds(now, f)).toHaveLength(5);
    // An older priority 1 still waits: only a new one joins (no refill).
    expect(shownIds(now, f)).not.toContain("old1");
  });

  it("never displaces a kept pick, and is never written into the day's kept picks beyond its places", () => {
    const pool = [item({ id: "a1", priority: 1 }), item({ id: "a2", priority: 1 }), ...[1, 2].map((k) => item({ id: `b${k}`, priority: 2 }))];
    const f = todayFill(pool, [], TUE);
    expect(f.room).toBe(CAPACITY);
    expect(f.ids).toHaveLength(CAPACITY);
    const now = [...pool, added()];
    expect(shownIds(now, f)).toEqual(expect.arrayContaining([...f.ids, "new"]));
    expect(shownIds(now, f)).toHaveLength(CAPACITY + 1);
    // What Home would record: the same kept picks (the shared row is unchanged, so it stays valid).
    expect(todayFill(now, [], TUE, f)).toEqual(f);
  });

  it("with a place never filled it takes that place, recorded like any pick (never past the places)", () => {
    const pool = [item({ id: "a1", priority: 1 })];
    const f = todayFill(pool, [], TUE);
    expect(f).toEqual({ ids: ["a1"], room: CAPACITY });
    const now = [...pool, added(), item({ id: "q1", priority: 2, createdAt: "2026-10-01" })];
    // q1 is a priority 2 that existed before: it could take a place never filled too (as ever).
    const next = todayFill(now, [], TUE, f);
    expect(next.ids).toContain("new");
    expect(next.ids.length).toBeLessThanOrEqual(next.room);
    expect(shownIds(now, next)).toContain("new");
  });

  it("other devices see it too: it comes from the to-do itself, whichever device kept the day's row", () => {
    const before = late();
    const rowFromOtherDevice = todayFill(before, [], TUE); // { ids: [], room: 0 }
    const synced = [...before, added()];
    expect(shownIds(synced, rowFromOtherDevice)).toContain("new");
    expect(shownIds(synced, undefined)).toContain("new"); // a device yet to keep the day's picks
  });

  it("removing it from Today or ticking it off brings nothing in", () => {
    const before = [...late(), item({ id: "old1", priority: 1 })];
    const f = todayFill(before, [], TUE);
    const now = [...before, added()];
    expect(shownIds(off(now, "new", { hiddenOn: TUE }), f)).toEqual(["late1", "late2", "late3", "late4"]);
    const ticked = todayList(off(now, "new", { status: "done", completedAt: TUE }), [], TUE, f);
    expect(ids(ticked.picks)).toEqual(["late1", "late2", "late3", "late4"]);
    expect(ids(ticked.doneToday)).toEqual(["new"]);
  });

  it("moved to tomorrow, it waits for tomorrow", () => {
    const f = todayFill(late(), [], TUE);
    expect(shownIds([...late(), added({ pinnedDate: WED })], f)).not.toContain("new");
  });

  it("one left in the Inbox with priority 1 joins too (and stays in Done today when ticked)", () => {
    const f = todayFill(late(), [], TUE);
    const now = [...late(), added({ areaId: "inbox" })];
    expect(shownIds(now, f)).toContain("new");
    const ticked = todayList(off(now, "new", { status: "done", completedAt: TUE }), [], TUE, f);
    expect(ids(ticked.doneToday)).toEqual(["new"]);
    // An Inbox to-do without priority 1 stays unsorted, off Today (as before).
    expect(shownIds([...late(), added({ areaId: "inbox", priority: 2 })], f)).not.toContain("new");
  });

  it("only her own new priority 1 to-dos: not yesterday's, not priority 2, not imports, projects or repeating ones", () => {
    const base = { priority: 1 as const, createdAt: TUE };
    expect(addedTodayPriorityOne(item(base), TUE)).toBe(true);
    expect(addedTodayPriorityOne(item({ ...base, createdAt: "2026-10-26" }), TUE)).toBe(false);
    expect(addedTodayPriorityOne(item({ ...base, priority: 2 }), TUE)).toBe(false);
    expect(addedTodayPriorityOne(item({ ...base, source: { kind: "backlog", key: "k" } }), TUE)).toBe(false);
    expect(addedTodayPriorityOne(item({ ...base, sessions: [{ id: "s1" }] as Item["sessions"] }), TUE)).toBe(false);
    expect(addedTodayPriorityOne(item({ ...base, recur: ["wed"] }), TUE)).toBe(false);
    expect(addedTodayPriorityOne(item({ ...base, kind: "idea" }), TUE)).toBe(false);
  });

  it("tomorrow it is an ordinary priority 1: it waits for a place like any other", () => {
    const f = todayFill(late(), [], WED);
    expect(shownIds([...late(), added()], f, WED)).not.toContain("new");
  });

  it("on a Sunday too (only things due fill a Sunday, but a new priority 1 joins)", () => {
    const f = todayFill(late(), [], SUN);
    expect(shownIds([...late(), added({ createdAt: SUN })], f, SUN)).toContain("new");
  });

  it("pinned to today with the Today chip: shows beyond a full day as well (already so; verified)", () => {
    const f = todayFill(late(), [], TUE);
    expect(f.room).toBe(0);
    for (const priority of [1, 2, 3] as const) {
      const pinned = item({ id: `pin${priority}`, priority, areaId: "inbox", createdAt: TUE, pinnedDate: TUE });
      expect(shownIds([...late(), pinned], f)).toContain(`pin${priority}`);
      expect(todayFill([...late(), pinned], [], TUE, f)).toEqual(f);
    }
  });
});

describe("N times a week, any day, on Today", () => {
  // Week of Monday 2026-11-23 to Sunday 2026-11-29; Monday 2026-11-30 starts the next.
  const ALL = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as Item["recur"];
  const list = (items: Item[], day: string) => todayList(items, [], day);

  it("shows every day until the week's sessions are done", () => {
    const h = item({ id: "art", recur: ALL, perWeek: 1, priority: 1 });
    for (const d of ["2026-11-23", "2026-11-26", "2026-11-29"]) expect(ids(list([h], d).rhythm)).toEqual(["art"]);
    // A habit, never a pick, whatever its priority.
    expect(list([h], "2026-11-25").picks).toEqual([]);
  });

  it("ticked: crossed off for the rest of the day; then off Today until next Monday", () => {
    const h = item({ id: "art", recur: ALL, perWeek: 1, doneDates: ["2026-11-25"] });
    expect(ids(list([h], "2026-11-25").rhythm)).toEqual(["art"]);
    expect(tickedOffToday(h, "2026-11-25")).toBe(true);
    expect(list([h], "2026-11-26").rhythm).toEqual([]);
    expect(list([h], "2026-11-29").rhythm).toEqual([]);
    expect(ids(list([h], "2026-11-30").rhythm)).toEqual(["art"]);
  });

  it("twice a week: one session done, it is still on; an extra tick after the week is met still shows, crossed", () => {
    const h = item({ id: "h", recur: ALL, perWeek: 2, doneDates: ["2026-11-23"] });
    expect(ids(list([h], "2026-11-24").rhythm)).toEqual(["h"]);
    const met = item({ id: "m", recur: ALL, perWeek: 1, doneDates: ["2026-11-23", "2026-11-26"] });
    expect(ids(list([met], "2026-11-26").rhythm)).toEqual(["m"]);
    expect(tickedOffToday(met, "2026-11-26")).toBe(true);
  });

  it("its days (kept for older versions) are not used: Saturday-only days still show on a Wednesday", () => {
    const h = item({ id: "h", recur: ["sat"], perWeek: 1 });
    expect(ids(list([h], "2026-11-25").rhythm)).toEqual(["h"]);
  });

  it("the day's fill rules never take it (a habit is never a pick)", () => {
    const h = item({ id: "h", recur: ALL, perWeek: 1, priority: 1, due: "2026-11-25" });
    expect(todayFill([h], [], "2026-11-25").ids).toEqual([]);
  });
});

// Esme, 30 Nov 2026: a habit in Today's routine shows there instead of Home's lists.
describe("habits shown in Today's routine instead", () => {
  const WED = "2026-11-18";
  it("are left out of the rhythm, ticked or not; everything else is unchanged", () => {
    const inRoutine = item({ id: "h-r", recur: ["wed"], areaId: "body" });
    const ticked = item({ id: "h-t", recur: ["wed"], areaId: "body", doneDates: [WED] });
    const plain = item({ id: "h-p", recur: ["wed"], areaId: "body" });
    const pinned = item({ id: "p", pinnedDate: WED });
    const all = [inRoutine, ticked, plain, pinned];
    const before = todayList(all, [], WED);
    expect(before.rhythm.map((i) => i.id).sort()).toEqual(["h-p", "h-r", "h-t"]);
    const after = todayList(all, [], WED, undefined, new Set(["h-r", "h-t"]));
    expect(after.rhythm.map((i) => i.id)).toEqual(["h-p"]);
    expect(after.picks).toEqual(before.picks);
    expect(after.alsoDue).toEqual(before.alsoDue);
    expect(after.doneToday).toEqual(before.doneToday);
    // Ticked on a day it isn't planned (withTickedOff's extra habits): still left out.
    const offDay = item({ id: "h-o", recur: ["mon"], areaId: "body", doneDates: [WED] });
    expect(todayList([offDay], [], WED, undefined, new Set(["h-o"])).rhythm).toEqual([]);
    expect(todayList([offDay], [], WED).rhythm.map((i) => i.id)).toEqual(["h-o"]);
  });
});
