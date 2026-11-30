import { describe, expect, it } from "vitest";
import { itemRows, weekDays, weekOf, type WeekRow } from "./week";
import type { Item } from "./types";

// Wednesday 25 November 2026; its week runs Monday 23 to Sunday 29. All data is made up.
const TODAY = "2026-11-25";
const MON = "2026-11-23";
const EVERY = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

const item = (o: Partial<Item> & { id: string }): Item => ({
  kind: "task", title: `Pretend ${o.id}`, links: [], areaId: "art", priority: 2, status: "open",
  createdAt: "2026-11-01", touchedAt: "2026-11-01", ...o,
});

/** The keys of each day's rows, Monday first. */
const keys = (items: Item[], monday = MON) =>
  weekDays(itemRows(items, monday, TODAY), monday, TODAY).map((d) => d.rows.map((r) => r.key));
const fromBefore = (items: Item[]) => weekDays(itemRows(items, MON, TODAY), MON, TODAY)[2].fromBefore.map((r) => r.key);
const rowOf = (items: Item[], key: string): WeekRow => {
  const all = weekDays(itemRows(items, MON, TODAY), MON, TODAY).flatMap((d) => [...d.rows, ...d.fromBefore]);
  const r = all.find((x) => x.key === key);
  if (!r) throw new Error(`no row ${key}`);
  return r;
};

describe("weekOf", () => {
  it("is the Monday of the date's week, and seven days Monday to Sunday", () => {
    expect(weekOf(TODAY)).toBe(MON);
    expect(weekOf("2026-11-29")).toBe(MON); // Sunday belongs to the week before it
    const days = weekDays([], MON, TODAY);
    expect(days.map((d) => d.date)).toEqual([
      "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29",
    ]);
    expect(days.map((d) => d.weekday)).toEqual([...EVERY]);
    expect(days.map((d) => d.isToday)).toEqual([false, false, true, false, false, false, false]);
    expect(days.map((d) => d.past)).toEqual([true, true, false, false, false, false, false]);
  });
});

describe("the week's to-dos", () => {
  it("a to-do shows on the day it is planned for (Do it on), else its deadline day", () => {
    const items = [
      item({ id: "pinned", pinnedDate: "2026-11-27" }),
      item({ id: "due", due: "2026-11-28" }),
      item({ id: "both", pinnedDate: "2026-11-26", due: "2026-11-29" }),
      item({ id: "undated" }),
      item({ id: "next-week", due: "2026-12-01" }),
    ];
    expect(keys(items)).toEqual([[], [], [], ["item:both"], ["item:pinned"], ["item:due"], []]);
  });

  it("an open to-do from an earlier day goes in From before on today, not on its day", () => {
    const items = [
      item({ id: "late", due: "2026-11-24" }),
      item({ id: "planned-monday", pinnedDate: "2026-11-23" }),
      item({ id: "last-week", due: "2026-11-18" }),
    ];
    expect(keys(items)).toEqual([[], [], [], [], [], [], []]);
    expect(fromBefore(items)).toEqual(["item:last-week", "item:planned-monday", "item:late"]); // oldest first
    expect(rowOf(items, "item:late")).toMatchObject({ fromDay: "2026-11-24", done: false, tickable: true });
  });

  it("a done to-do shows, done, on the day it was ticked off (days past show what's done)", () => {
    const items = [
      item({ id: "done-monday", status: "done", due: "2026-11-26", completedAt: "2026-11-23" }),
      item({ id: "done-today", status: "done", pinnedDate: "2026-11-27", completedAt: TODAY }),
      item({ id: "done-last-week", status: "done", completedAt: "2026-11-20" }),
    ];
    expect(keys(items)).toEqual([["item:done-monday"], [], ["item:done-today"], [], [], [], []]);
    expect(rowOf(items, "item:done-monday")).toMatchObject({ done: true, tickable: false });
    // Done today: its box can be unticked, as on Today.
    expect(rowOf(items, "item:done-today")).toMatchObject({ done: true, tickable: true });
  });

  it("ideas, the Bin, archived and undated Inbox items never show; a dated Inbox item does", () => {
    const items = [
      item({ id: "idea", kind: "idea", due: TODAY }),
      item({ id: "binned", status: "deleted", due: TODAY }),
      item({ id: "archived", status: "archived", due: TODAY }),
      item({ id: "inbox-undated", areaId: "inbox" }),
      item({ id: "inbox-dated", areaId: "inbox", pinnedDate: TODAY }),
    ];
    expect(keys(items)[2]).toEqual(["item:inbox-dated"]);
  });

  it("one removed from today's list (hidden today) is not on today or in From before", () => {
    const items = [item({ id: "hidden", due: TODAY, hiddenOn: TODAY }), item({ id: "hidden-late", due: "2026-11-20", hiddenOn: TODAY })];
    expect(keys(items)[2]).toEqual([]);
    expect(fromBefore(items)).toEqual([]);
  });

  it("today's and later to-dos can be ticked; nothing on a day past can", () => {
    const items = [item({ id: "today", due: TODAY }), item({ id: "friday", pinnedDate: "2026-11-27" })];
    expect(rowOf(items, "item:today").tickable).toBe(true);
    expect(rowOf(items, "item:friday").tickable).toBe(true);
  });
});

describe("timed to-dos (meetings and appointments)", () => {
  it("come first in their day, by time, and carry the time", () => {
    const items = [
      item({ id: "untimed-p1", pinnedDate: "2026-11-26", priority: 1 }),
      item({ id: "afternoon", pinnedDate: "2026-11-26", time: "14:30" }),
      item({ id: "morning", due: "2026-11-26", time: "09:05" }),
      item({ id: "untimed-p3", pinnedDate: "2026-11-26", priority: 3 }),
    ];
    expect(keys(items)[3]).toEqual(["item:morning", "item:afternoon", "item:untimed-p1", "item:untimed-p3"]);
    expect(rowOf(items, "item:afternoon").time).toBe("14:30");
    expect(rowOf(items, "item:untimed-p1").time).toBeUndefined();
  });
});

describe("N times a week, any day (flexible habits)", () => {
  // Wednesday 25 Nov; the week is Monday 23 to Sunday 29.
  const flex = (o: Partial<Item> = {}) => item({ id: "stretch", recur: [...EVERY], perWeek: 2, ...o });
  const habitDays = (it: Item, monday = MON) =>
    weekDays(itemRows([it], monday, TODAY), monday, TODAY).map((d) => d.rows.filter((r) => r.kind === "habit").map((r) => (r.done ? "done" : "open")));

  it("not met yet: open on today and every day after it", () => {
    expect(habitDays(flex({ doneDates: ["2026-11-23"] }))).toEqual([["done"], [], ["open"], ["open"], ["open"], ["open"], ["open"]]);
  });

  it("met today: today ticked, and gone for the rest of the week (back next Monday)", () => {
    const met = flex({ doneDates: ["2026-11-23", TODAY] });
    expect(habitDays(met)).toEqual([["done"], [], ["done"], [], [], [], []]);
    expect(habitDays(met, "2026-11-30")).toEqual([["open"], ["open"], ["open"], ["open"], ["open"], ["open"], ["open"]]);
  });

  it("met before today: only its done days", () => {
    expect(habitDays(flex({ doneDates: ["2026-11-23", "2026-11-24"] }))).toEqual([["done"], ["done"], [], [], [], [], []]);
  });

  it("a habit on set days is as before", () => {
    expect(habitDays(item({ id: "yoga", recur: ["wed", "sun"] }))).toEqual([[], [], ["open"], [], [], [], ["open"]]);
  });
});

describe("project sessions", () => {
  const project = (o: Partial<Item> = {}) =>
    item({
      id: "film", title: "Pretend short film", due: "2026-12-10",
      sessions: [{ id: "s1", plannedFor: "2026-11-26" }, { id: "s2", title: "Edit", plannedFor: "2026-11-28" }, { id: "s3" }],
      ...o,
    });

  it("each planned session shows on its day, named", () => {
    const days = weekDays(itemRows([project()], MON, TODAY), MON, TODAY);
    expect(days[3].rows).toMatchObject([{ key: "session:film:s1", kind: "session", itemId: "film", title: "Pretend short film", detail: "Session 1 of 3" }]);
    expect(days[5].rows).toMatchObject([{ key: "session:film:s2", detail: "Session 2 of 3 · Edit" }]);
  });

  it("a session ticked shows done on the day it was ticked; one planned earlier and not done goes to From before", () => {
    const p = project({
      sessions: [
        { id: "s1", plannedFor: "2026-11-23", doneOn: "2026-11-24" },
        { id: "s2", plannedFor: "2026-11-24" },
        { id: "s3", plannedFor: "2026-11-29" },
      ],
    });
    expect(keys([p])).toEqual([[], ["session:film:s1"], [], [], [], [], ["session:film:s3"]]);
    expect(rowOf([p], "session:film:s1").done).toBe(true);
    expect(fromBefore([p])).toEqual(["session:film:s2"]);
  });

  it("a session planned today ticks; one on a later day doesn't (a tick logs today's session)", () => {
    const p = project({ sessions: [{ id: "s1", plannedFor: TODAY }, { id: "s2", plannedFor: "2026-11-27" }] });
    expect(rowOf([p], "session:film:s1").tickable).toBe(true);
    expect(rowOf([p], "session:film:s2").tickable).toBe(false);
  });

  it("a project past its deadline is in From before once, even with a session from before too", () => {
    const p = project({ due: "2026-11-24", sessions: [{ id: "s1", plannedFor: "2026-11-23" }, { id: "s2" }] });
    expect(fromBefore([p])).toEqual(["session:film:s1"]);
    expect(fromBefore([project({ due: "2026-11-24", sessions: [{ id: "s1" }] })])).toEqual(["item:film"]);
    // A session planned today says it already: not in From before as well.
    expect(fromBefore([project({ due: "2026-11-24", sessions: [{ id: "s1", plannedFor: "2026-11-25" }] })])).toEqual([]);
  });

  it("the project's deadline day shows it as a to-do (not twice when a session is that day too)", () => {
    const due = project({ due: "2026-11-27", sessions: [{ id: "s1" }] });
    expect(keys([due])[4]).toEqual(["item:film"]);
    const both = project({ due: "2026-11-26", sessions: [{ id: "s1", plannedFor: "2026-11-26" }] });
    expect(keys([both])[3]).toEqual(["session:film:s1"]);
  });

  // Review fix (30 Nov 2026): a tick logs one session (the first planned today, else the first
  // not done), so only that session's row may have a tick box, or ticking one row logs another.
  it("only the session a tick would log has a tick box (an undated earlier one is logged first)", () => {
    const p = project({ sessions: [{ id: "s1" }, { id: "s2", plannedFor: "2026-11-23" }, { id: "s3", plannedFor: "2026-11-24" }] });
    expect(fromBefore([p])).toEqual(["session:film:s2", "session:film:s3"]);
    expect(rowOf([p], "session:film:s2").tickable).toBe(false);
    expect(rowOf([p], "session:film:s3").tickable).toBe(false);
    const q = project({ sessions: [{ id: "s1", doneOn: "2026-11-20" }, { id: "s2", plannedFor: "2026-11-23" }, { id: "s3", plannedFor: "2026-11-24" }] });
    expect(rowOf([q], "session:film:s2").tickable).toBe(true);
    expect(rowOf([q], "session:film:s3").tickable).toBe(false);
    // One planned today is the one a tick logs: rows from before have no box then.
    const r = project({ sessions: [{ id: "s1", plannedFor: "2026-11-23" }, { id: "s2", plannedFor: TODAY }] });
    expect(rowOf([r], "session:film:s1").tickable).toBe(false);
    expect(rowOf([r], "session:film:s2").tickable).toBe(true);
  });

  it("once a session is logged today: no session row ticks, and the project's own row is crossed (unticks it)", () => {
    const logged = project({ sessions: [{ id: "s1", doneOn: TODAY }, { id: "s2", plannedFor: "2026-11-23" }, { id: "s3", plannedFor: TODAY }] });
    expect(rowOf([logged], "session:film:s2").tickable).toBe(false);
    expect(rowOf([logged], "session:film:s3").tickable).toBe(false);
    const late = project({ due: "2026-11-24", sessions: [{ id: "s1", doneOn: TODAY }, { id: "s2" }] });
    expect(fromBefore([late])).toEqual(["item:film"]);
    expect(rowOf([late], "item:film")).toMatchObject({ done: true, tickable: true });
    const dueToday = project({ due: TODAY, sessions: [{ id: "s1", doneOn: TODAY }, { id: "s2" }] });
    expect(rowOf([dueToday], "item:film")).toMatchObject({ done: true, tickable: true });
    expect(rowOf([project({ due: TODAY, sessions: [{ id: "s1" }] })], "item:film").done).toBe(false);
  });
});

describe("habits (repeating to-dos)", () => {
  it("show on each of their days from today on; on days past only when done", () => {
    const h = item({ id: "stretch", recur: ["mon", "wed", "fri"], doneDates: ["2026-11-23"] });
    const t = item({ id: "tue", recur: ["tue"] });
    expect(keys([h, t])).toEqual([["habit:stretch"], [], ["habit:stretch"], [], ["habit:stretch"], [], []]);
    expect(rowOf([h], "habit:stretch")).toMatchObject({ kind: "habit", done: true, tickable: false });
  });

  it("today's can be ticked (and unticked once done); later days' can't", () => {
    const h = item({ id: "walk", recur: [...EVERY], doneDates: [TODAY] });
    const days = weekDays(itemRows([h], MON, TODAY), MON, TODAY);
    expect(days[2].rows[0]).toMatchObject({ done: true, tickable: true });
    expect(days[3].rows[0]).toMatchObject({ done: false, tickable: false });
  });

  it("one done on a day it isn't planned for still shows on that day, done", () => {
    const h = item({ id: "extra", recur: ["fri"], doneDates: ["2026-11-24"] });
    expect(keys([h])).toEqual([[], ["habit:extra"], [], [], ["habit:extra"], [], []]);
  });

  it("come after the to-dos of their day; Inbox and stopped habits never show", () => {
    const items = [
      item({ id: "h", recur: ["thu"] }),
      item({ id: "todo", due: "2026-11-26" }),
      item({ id: "inbox-habit", areaId: "inbox", recur: ["thu"] }),
      item({ id: "archived-habit", status: "archived", recur: ["thu"] }),
    ];
    expect(keys(items)[3]).toEqual(["item:todo", "habit:h"]);
  });
});

describe("other weeks", () => {
  it("a week past shows only what was done; From before stays with today", () => {
    const last = "2026-11-16";
    const items = [
      item({ id: "done", status: "done", completedAt: "2026-11-18" }),
      item({ id: "open-late", due: "2026-11-18" }),
      item({ id: "h", recur: [...EVERY], doneDates: ["2026-11-20"] }),
    ];
    const days = weekDays(itemRows(items, last, TODAY), last, TODAY);
    expect(days.map((d) => d.rows.map((r) => r.key))).toEqual([[], [], ["item:done"], [], ["habit:h"], [], []]);
    expect(days.every((d) => d.past && d.fromBefore.length === 0)).toBe(true);
  });

  it("next week shows what's planned, and nothing ticks except to-dos", () => {
    const next = "2026-11-30";
    const items = [item({ id: "todo", pinnedDate: "2026-12-02" }), item({ id: "h", recur: ["mon"] })];
    const days = weekDays(itemRows(items, next, TODAY), next, TODAY);
    expect(days.map((d) => d.rows.map((r) => r.key))).toEqual([["habit:h"], [], ["item:todo"], [], [], [], []]);
    expect(days[2].rows[0].tickable).toBe(true);
    expect(days[0].rows[0].tickable).toBe(false);
  });
});

describe("other sources (a future calendar)", () => {
  it("rows from any source sit in their day by time, with no item behind them", () => {
    const meeting: WeekRow = { key: "meeting:x", kind: "meeting", date: "2026-11-26", time: "10:00", title: "Pretend call", done: false, tickable: false };
    const items = [item({ id: "early", pinnedDate: "2026-11-26", time: "08:00" }), item({ id: "todo", due: "2026-11-26" })];
    const days = weekDays([...itemRows(items, MON, TODAY), meeting], MON, TODAY);
    expect(days[3].rows.map((r) => r.key)).toEqual(["item:early", "meeting:x", "item:todo"]);
  });
});

describe("a habit in Today's routine (merge, 30 Nov 2026)", () => {
  it("has no row on the days it shows in the routine; on other days it is as before; to-dos unchanged", () => {
    const h = item({ id: "h", recur: [...EVERY] });
    const t = item({ id: "t", due: TODAY });
    const inRoutine = (it: Item, date: string) => it.id === "h" && date !== "2026-11-27";
    const days = weekDays(itemRows([h, t], MON, TODAY, inRoutine), MON, TODAY).map((d) => d.rows.map((r) => r.key));
    expect(days[2]).toEqual(["item:t"]);
    expect(days[4]).toEqual(["habit:h"]); // Friday: the step isn't on then
    expect(days[3]).toEqual([]);
  });
});
