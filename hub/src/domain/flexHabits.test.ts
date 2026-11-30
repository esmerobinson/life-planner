import { describe, expect, it } from "vitest";
import {
  habitLine, habitOnDay, HABIT_WORDS, isFlexible, perWeek, plannedBetween, scheduleOf, sessions, stoppedRepeatLine, validPerWeek,
  weekProgress,
} from "./habits";
import type { Item } from "./types";

// "N times a week, any day" (Esme, 16 and 25 Nov 2026). Weeks run Monday to Sunday, in app days
// (3am to 3am). November 2026: Monday the 23rd to Sunday the 29th; Monday the 30th starts the next.
const ALL = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as Item["recur"];
const habit = (o: Partial<Item> = {}): Item => ({
  id: "h", kind: "task", title: "Pretend art session", links: [], areaId: "art", priority: 2,
  status: "open", recur: ALL, perWeek: 1, createdAt: "2026-11-01", touchedAt: "2026-11-01", ...o,
});
const fixed = (o: Partial<Item> = {}) => habit({ perWeek: undefined, recur: ["mon", "wed", "fri"], ...o });

describe("perWeek: the field", () => {
  it("is a whole number from 1 to 7", () => {
    for (const n of [1, 2, 7]) expect(validPerWeek(n)).toBe(true);
    for (const v of [0, 8, 1.5, -1, "1", null, NaN]) expect(validPerWeek(v)).toBe(false);
  });

  it("makes a habit flexible only while it repeats", () => {
    expect(perWeek(habit({ perWeek: 3 }))).toBe(3);
    expect(isFlexible(habit())).toBe(true);
    expect(isFlexible(fixed())).toBe(false);
    // Stop repeating puts the days away and keeps perWeek: a one-off to-do, not a flexible habit.
    expect(isFlexible(habit({ recur: undefined }))).toBe(false);
    expect(isFlexible(habit({ kind: "idea" }))).toBe(false);
    // A broken value is ignored: the habit is read by its days.
    expect(isFlexible(habit({ perWeek: 9 }))).toBe(false);
  });
});

describe("weekProgress", () => {
  it("counts this week's sessions, Monday to Sunday", () => {
    const h = habit({ perWeek: 2, doneDates: ["2026-11-22", "2026-11-23", "2026-11-26"] });
    expect(weekProgress(h, "2026-11-25")).toEqual({ done: 2, goal: 2, met: true, monday: "2026-11-23", sunday: "2026-11-29" });
    expect(weekProgress(h, "2026-11-22")).toMatchObject({ done: 1, goal: 2, met: false, monday: "2026-11-16" });
    expect(weekProgress(h, "2026-11-30")).toMatchObject({ done: 0, goal: 2, met: false, monday: "2026-11-30" });
  });

  it("extra sessions count", () => {
    const h = habit({ doneDates: ["2026-11-23", "2026-11-24", "2026-11-25"] });
    expect(weekProgress(h, "2026-11-25")).toMatchObject({ done: 3, goal: 1, met: true });
  });

  it("a habit on set days: its days this week are its goal (for the Habits tab)", () => {
    expect(weekProgress(fixed({ doneDates: ["2026-11-23"] }), "2026-11-25")).toMatchObject({ done: 1, goal: 3, met: false });
  });

  it("nothing for what is not a habit", () => {
    expect(weekProgress(habit({ recur: undefined }), "2026-11-25")).toBeUndefined();
  });
});

describe("habitOnDay: on Today and in the routine", () => {
  it("every day of the week until the week's sessions are done", () => {
    const h = habit({ perWeek: 2, doneDates: ["2026-11-23"] });
    for (const d of ["2026-11-23", "2026-11-24", "2026-11-29"]) expect(habitOnDay(h, d)).toBe(true);
  });

  it("the day it is met it stays (ticked); from the next day it is off for the rest of the week", () => {
    const h = habit({ doneDates: ["2026-11-25"] });
    expect(habitOnDay(h, "2026-11-25")).toBe(true);
    expect(habitOnDay(h, "2026-11-26")).toBe(false);
    expect(habitOnDay(h, "2026-11-29")).toBe(false);
    // Next Monday it is back.
    expect(habitOnDay(h, "2026-11-30")).toBe(true);
  });

  it("a habit on set days: its weekdays", () => {
    expect(habitOnDay(fixed(), "2026-11-25")).toBe(true); // Wednesday
    expect(habitOnDay(fixed(), "2026-11-26")).toBe(false);
  });
});

describe("planned sessions and the month's count", () => {
  it("N a week is N sessions in every 7 days", () => {
    expect(plannedBetween(habit(), "2026-11-01", "2026-11-30")).toBe(4); // 30/7 = 4.3
    expect(plannedBetween(habit({ perWeek: 3 }), "2026-12-01", "2026-12-31")).toBe(13); // 93/7 = 13.3
    expect(plannedBetween(habit(), "2027-02-01", "2027-02-28")).toBe(4);
    expect(plannedBetween(habit({ perWeek: 2 }), "2026-11-23", "2026-11-29")).toBe(2);
    expect(plannedBetween(habit(), "2026-11-28", "2026-11-30")).toBe(0);
  });

  it("on set days: those weekdays", () => {
    expect(plannedBetween(fixed(), "2026-11-23", "2026-11-29")).toBe(3);
  });

  it("this month: sessions done of sessions planned (N of M sessions this month)", () => {
    const h = habit({ doneDates: ["2026-10-31", "2026-11-03", "2026-11-12", "2026-11-13"] });
    expect(sessions(h, "2026-11-25")).toEqual({ done: 3, planned: 4 });
  });
});

describe("the words", () => {
  it("the schedule", () => {
    expect(scheduleOf(habit())).toBe("once a week, any day");
    expect(scheduleOf(habit({ perWeek: 2 }))).toBe("twice a week, any day");
    expect(scheduleOf(habit({ perWeek: 3 }))).toBe("3 times a week, any day");
    expect(scheduleOf(fixed())).toBe("Mondays, Wednesdays and Fridays");
    expect(HABIT_WORDS.repeatsLine(habit({ perWeek: 3 }))).toBe("Repeats 3 times a week, any day");
    expect(stoppedRepeatLine(habit({ recur: undefined, stash: { task: { recur: ALL } } }))).toBe("Used to repeat once a week, any day");
    expect(stoppedRepeatLine(fixed({ recur: undefined, stash: { task: { recur: ["mon"] } } }))).toBe("Used to repeat Mondays");
  });

  it("the strip's line: this week's count, done for today, done this week", () => {
    const today = "2026-11-25";
    expect(habitLine(habit(), today, false)).toBe("0 of 1 this week");
    expect(habitLine(habit({ perWeek: 3, doneDates: ["2026-11-23"] }), today, false)).toBe("1 of 3 this week");
    expect(habitLine(habit({ doneDates: [today] }), today, true)).toBe("Done for today · 1 of 1 this week");
    expect(habitLine(habit({ doneDates: ["2026-11-23"] }), today, false)).toBe("Done this week · 1 of 1 this week");
    expect(habitLine(habit({ doneDates: ["2026-11-23", today] }), today, true)).toBe("Done for today · 2 this week");
    // Set days: as before.
    expect(habitLine(fixed(), today, false)).toBe("Mondays, Wednesdays and Fridays");
    expect(habitLine(fixed(), today, true)).toBe("Done for today");
  });

  it("never a streak and never missed", () => {
    const words = [
      habitLine(habit(), "2026-11-25", false), scheduleOf(habit({ perWeek: 4 })), HABIT_WORDS.weekCount(0, 3), HABIT_WORDS.metThisWeek,
      HABIT_WORDS.chooseDays, HABIT_WORDS.chooseWeekly, HABIT_WORDS.timesLabel,
    ].join(" ").toLowerCase();
    for (const bad of ["streak", "missed", "in a row", "failed", "behind"]) expect(words).not.toContain(bad);
  });
});
