import { describe, expect, it } from "vitest";
import { doneToday, HABIT_WORDS, habitGroups, isHabit, MAX_DONE_DATES, sessions, withDoneDate, withoutDoneDate } from "./habits";
import { addDays } from "./dates";
import type { Item } from "./types";

const habit = (o: Partial<Item> = {}): Item => ({
  id: "h", kind: "task", title: "Pretend stretch", links: [], areaId: "body", priority: 2,
  status: "open", recur: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
  createdAt: "2026-01-01", touchedAt: "2026-01-01", ...o,
});

describe("habits", () => {
  it("a habit is a recurring to-do; an idea or a one-off is not", () => {
    expect(isHabit(habit())).toBe(true);
    expect(isHabit(habit({ recur: [] }))).toBe(false);
    expect(isHabit(habit({ recur: undefined }))).toBe(false);
    expect(isHabit(habit({ kind: "idea" }))).toBe(false);
  });

  it("done today is derived from the date: tomorrow it is unticked again", () => {
    const h = habit({ doneDates: ["2026-10-28"] });
    expect(doneToday(h, "2026-10-28")).toBe(true);
    expect(doneToday(h, "2026-10-29")).toBe(false);
  });

  it("the done log stays sorted with no repeats and keeps the most recent 400", () => {
    expect(withDoneDate(["2026-10-02", "2026-10-01"], "2026-10-02")).toEqual(["2026-10-01", "2026-10-02"]);
    const many = Array.from({ length: 450 }, (_, i) => addDays("2025-01-01", i));
    const log = withDoneDate(many, "2026-10-28");
    expect(log).toHaveLength(MAX_DONE_DATES);
    expect(log[log.length - 1]).toBe("2026-10-28");
    expect(log[0]).toBe(addDays("2025-01-01", 51)); // the oldest are dropped
    expect(withoutDoneDate(["2026-10-28"], "2026-10-28")).toBeUndefined();
    expect(withoutDoneDate(["2026-10-27", "2026-10-28"], "2026-10-28")).toEqual(["2026-10-27"]);
  });

  it("session numbers: planned days this month by weekday, done days this month only", () => {
    // October 2026: 31 days, Sundays on the 4th, 11th, 18th, 25th.
    const h = habit({
      recur: ["mon", "tue", "wed", "thu", "fri", "sat"],
      doneDates: ["2026-09-30", "2026-10-01", "2026-10-02", "2026-10-28"],
    });
    expect(sessions(h, "2026-10-28")).toEqual({ done: 3, planned: 27 });
    expect(sessions(habit({ recur: ["mon"] }), "2026-10-28").planned).toBe(4);
  });

  it("session numbers at month boundaries: the last day counts in its month, the 1st starts afresh", () => {
    const h = habit({ doneDates: ["2026-10-30", "2026-10-31"] });
    expect(sessions(h, "2026-10-31")).toEqual({ done: 2, planned: 31 });
    expect(sessions(h, "2026-11-01")).toEqual({ done: 0, planned: 30 });
    expect(sessions(habit({ doneDates: ["2026-12-31"] }), "2027-01-01")).toEqual({ done: 0, planned: 31 });
    // February in a leap year.
    expect(sessions(habit(), "2028-02-15").planned).toBe(29);
  });

  it("the schedule line", () => {
    expect(HABIT_WORDS.schedule(["mon", "tue", "wed", "thu", "fri", "sat", "sun"])).toBe("every day");
    expect(HABIT_WORDS.schedule(["mon", "tue", "wed", "thu", "fri", "sat"])).toBe("every day but Sunday");
    expect(HABIT_WORDS.schedule(["mon"])).toBe("Mondays");
    expect(HABIT_WORDS.schedule(["thu", "mon"])).toBe("Mondays and Thursdays");
    expect(HABIT_WORDS.schedule(["mon", "wed", "fri"])).toBe("Mondays, Wednesdays and Fridays");
  });

  it("the session wording", () => {
    expect(HABIT_WORDS.session("2026-10-28", 20, 28)).toBe("20 of 28 this month");
  });
});

describe("habitGroups (Home's Habits tab)", () => {
  // Wednesday 25 November 2026.
  const WED = "2026-11-25";
  const h = (id: string, o: Partial<Item> = {}) => habit({ id, title: `Pretend ${id}`, ...o });

  it("today's habits, then the ones for other days this week, in the order given", () => {
    const items = [
      h("daily"),
      h("tue-thu", { recur: ["tue", "thu"] }),
      h("wed", { recur: ["wed"] }),
      h("weekend", { recur: ["sat", "sun"] }),
    ];
    const g = habitGroups(items, WED);
    expect(g.today.map((i) => i.id)).toEqual(["daily", "wed"]);
    expect(g.otherDays.map((i) => i.id)).toEqual(["tue-thu", "weekend"]);
    expect(g.flexible).toEqual([]);
  });

  it("one ticked today on a day it isn't planned for is with today's (as on Today)", () => {
    const g = habitGroups([h("fri", { recur: ["fri"], doneDates: [WED] })], WED);
    expect(g.today.map((i) => i.id)).toEqual(["fri"]);
    expect(g.otherDays).toEqual([]);
  });

  it("only active habits: not one-offs, ideas, archived, Bin or Inbox ones", () => {
    const items = [
      h("one-off", { recur: undefined }),
      h("idea", { kind: "idea" }),
      h("archived", { status: "archived" }),
      h("binned", { status: "deleted" }),
      h("inbox", { areaId: "inbox" }),
      h("kept"),
    ];
    const g = habitGroups(items, WED);
    expect([...g.today, ...g.otherDays].map((i) => i.id)).toEqual(["kept"]);
  });

  // Housekeeping 1 Dec: "N times a week, any day" habits keep all seven days in `recur` (for older
  // versions), so they used to land under Today and "Any day this week" stayed empty.
  it("N a week: under Any day this week until the week is met, never under Today for its days", () => {
    const items = [
      h("daily"),
      h("twice", { perWeek: 2 }),
      h("once-ticked-mon", { perWeek: 1, doneDates: ["2026-11-23"] }), // met on Monday
      h("twice-one-done", { perWeek: 2, doneDates: ["2026-11-23"] }),
    ];
    const g = habitGroups(items, WED);
    expect(g.today.map((i) => i.id)).toEqual(["daily"]);
    expect(g.flexible.map((i) => i.id)).toEqual(["twice", "twice-one-done"]);
    // Met on an earlier day: off Today until Monday, so with the other days.
    expect(g.otherDays.map((i) => i.id)).toEqual(["once-ticked-mon"]);
  });

  it("N a week ticked today stays under Any day this week, even when that meets the week", () => {
    const g = habitGroups([h("once", { perWeek: 1, doneDates: [WED] }), h("twice", { perWeek: 2, doneDates: ["2026-11-24", WED] })], WED);
    expect(g.flexible.map((i) => i.id)).toEqual(["once", "twice"]);
    expect([...g.today, ...g.otherDays]).toEqual([]);
  });

  it("last week's ticks don't count: a new week puts it back under Any day this week", () => {
    const g = habitGroups([h("once", { perWeek: 1, doneDates: ["2026-11-20"] })], WED);
    expect(g.flexible.map((i) => i.id)).toEqual(["once"]);
  });
});
