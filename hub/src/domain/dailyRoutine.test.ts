import {
  AUTOLINK_ID, DEFAULT_STEPS, nextStepId, routineDay, routineHabitIds, routineStepFor, routineSteps, shownInRoutine, stepDays, stepRowId,
  stepShowsOn, suggestLinks, tickRowId, validRoutineRow, type RoutineStepRow, type RoutineTickRow,
} from "./dailyRoutine";
import type { Item } from "./types";

// "Today's routine" on Home (Esme approved, 17 Nov 2026). All data is fictional.

const TODAY = "2026-11-17";
const habit = (id: string, title: string, extra: Partial<Item> = {}): Item => ({
  id, kind: "task", title, links: [], areaId: "mind", priority: 2, status: "open",
  createdAt: "2026-11-01", touchedAt: "2026-11-01", recur: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], ...extra,
});
const step = (stepId: string, fields: Omit<RoutineStepRow, "id"> = {}): RoutineStepRow => ({ id: stepRowId(stepId), ...fields });
const tick = (stepId: string, done: boolean, date = TODAY): RoutineTickRow => ({ id: tickRowId(date, stepId), date, step: stepId, done });

describe("the default routine", () => {
  it("is her ten steps, in order, each with its minimum", () => {
    const steps = routineSteps([]);
    expect(steps.map((s) => s.title)).toEqual([
      "Up between 8 and 9am",
      "5-minute meditation",
      "Daylight: outside or by the brightest window",
      "Vitamins with morning tea",
      "One workbook card",
      "Book: 30+ minutes, end with \"Next: …\"",
      "Today's lane (content, art or business)",
      "After lunch: 1–2 more workbook cards",
      "Wind down: screens down, evening check-in, glance at tomorrow's \"Next:\"",
      "Bed",
    ]);
    expect(steps[0]!.min).toBe("out of bed in that window, even after a bad night");
    expect(steps[7]!.min).toBe("skip, the morning one counts");
    expect(steps.every((s) => s.habitId === undefined)).toBe(true);
    expect(DEFAULT_STEPS).toHaveLength(10);
  });

  it("stored rows override a default step's fields, remove it, or add steps", () => {
    const steps = routineSteps([
      step("d2", { title: "Meditate (pretend)" }),
      step("d3", { removed: true }),
      step("abc12", { title: "Stretch", min: "one stretch", order: 2.5 }),
      step("d4", { habitId: "h-vit" }),
      step("d5", { habitId: null }),
    ]);
    expect(steps.map((s) => s.id).slice(0, 5)).toEqual(["d1", "d2", "abc12", "d4", "d5"]);
    expect(steps[1]!.title).toBe("Meditate (pretend)");
    expect(steps[1]!.min).toBe("three slow breaths on the edge of the bed"); // the default stays
    expect(steps[3]!.habitId).toBe("h-vit");
    expect(steps[4]!.habitId).toBeNull();
    expect(steps).toHaveLength(10);
  });

  it("orders ties by id, so two devices always show the same order", () => {
    const steps = routineSteps([step("d2", { order: 1 })]);
    expect(steps.map((s) => s.id).slice(0, 2)).toEqual(["d1", "d2"]);
  });
});

describe("rows are checked (sync and local writes)", () => {
  it("accepts well-formed step and tick rows", () => {
    expect(validRoutineRow(step("d1"))).toBe(true);
    expect(validRoutineRow(step("d1", { title: "x", min: "", order: 3, habitId: null, removed: false, updatedAt: 5 }))).toBe(true);
    expect(validRoutineRow(step("zz9", { title: "A new step" }))).toBe(true);
    expect(validRoutineRow(step("zz9", { removed: true }))).toBe(true);
    expect(validRoutineRow({ ...step("d1"), laterField: 1 })).toBe(true);
    expect(validRoutineRow(tick("d1", true))).toBe(true);
  });

  it("refuses malformed ones", () => {
    for (const bad of [
      step("d1", { title: "" }), step("d1", { title: "x".repeat(121) }), step("d1", { min: "x".repeat(201) }),
      step("d1", { order: Number.NaN }), step("d1", { habitId: 3 as never }), step("d1", { removed: "yes" as never }),
      step("zz9"), // a new step with no title
      { id: "routine-step:BAD ID", title: "x" },
      { id: "routine-step:", title: "x" },
      { ...tick("d1", true), done: "yes" },
      { ...tick("d1", true), date: "2026-11-18" }, // the id says another day
      { ...tick("d1", true), step: "d2" },
      { id: "routine-tick:2026-02-30:d1", date: "2026-02-30", step: "d1", done: true },
      { id: "routine-other:1" },
    ]) {
      expect(validRoutineRow(bad)).toBe(false);
    }
  });
});

describe("suggested habit links", () => {
  const habits = [
    habit("h-plan", "Plan my day"),
    habit("h-vit", "Vitamins"),
    habit("h-up", "Up by 8am + light"),
    habit("h-wind", "Wind down"),
    habit("h-yoga", "Yoga", { recur: ["tue", "sat"] }),
    habit("h-med", "Meditate", { status: "archived" }), // not live: never suggested
    habit("h-med2", "Meditation (pretend)", { recur: ["mon", "wed"] }), // weekly: never auto-linked
    { ...habit("h-task", "Vitamin shopping"), recur: undefined }, // a to-do, not a habit
  ];

  it("links obvious steps by keyword, each habit to one step at most, daily habits only", () => {
    expect(suggestLinks([], habits)).toEqual([
      { stepId: "d1", habitId: "h-up" }, // "up by"; step 3's "light" then has no habit left
      { stepId: "d4", habitId: "h-vit" },
      { stepId: "d9", habitId: "h-wind" },
    ]);
  });

  it("only for a step with no row of its own: never one she renamed, linked, unlinked or removed", () => {
    expect(suggestLinks([step("d1", { title: "Up by 9 (mine)" }), step("d4", { removed: true }), step("d9", { habitId: null })], habits)).toEqual([
      { stepId: "d3", habitId: "h-up" }, // the only step left without a row of its own that matches
    ]);
  });

  it("a habit held by any stored row, a removed step's too, is never suggested again", () => {
    // Removing step 1 (which held "Up by 8am + light") doesn't hand it to step 3 ("light").
    expect(suggestLinks([step("d1", { removed: true, habitId: "h-up" })], habits)).toEqual([
      { stepId: "d4", habitId: "h-vit" },
      { stepId: "d9", habitId: "h-wind" },
    ]);
    expect(suggestLinks([step("d6", { habitId: "h-vit" })], habits)).toEqual([
      { stepId: "d1", habitId: "h-up" },
      { stepId: "d9", habitId: "h-wind" },
    ]);
  });

  it("the one-time marker is a valid routine row", () => {
    expect(validRoutineRow({ id: AUTOLINK_ID, updatedAt: 1 })).toBe(true);
    expect(validRoutineRow({ id: AUTOLINK_ID })).toBe(true);
  });
});

describe("the day's view", () => {
  const habits = [habit("h-vit", "Vitamins", { doneDates: ["2026-11-16", TODAY] }), habit("h-up", "Up by 8am")];
  const steps = routineSteps([step("d4", { habitId: "h-vit" }), step("d1", { habitId: "h-up" })]);

  it("a linked step is ticked when its habit is done today; others by their own tick", () => {
    const day = routineDay(steps, habits, [tick("d2", true), tick("d3", false)], TODAY);
    expect(day.rows.filter((r) => r.done).map((r) => r.step.id)).toEqual(["d2", "d4"]);
    expect(day.rows.find((r) => r.step.id === "d4")!.habit?.title).toBe("Vitamins");
    expect(day.rows.find((r) => r.step.id === "d1")!.habit?.title).toBe("Up by 8am");
    expect(day.done).toBe(2);
    expect(day.total).toBe(10);
  });

  it("another day's ticks don't count (the list starts fresh each day)", () => {
    const day = routineDay(steps, [habit("h-vit", "Vitamins", { doneDates: ["2026-11-16"] })], [tick("d2", true, "2026-11-16")], TODAY);
    expect(day.done).toBe(0);
  });

  it("a step linked to a habit follows the habit's days: on its off days it doesn't show or count (30 Nov 2026)", () => {
    const yoga = habit("h-yoga", "Yoga", { recur: ["wed", "sun"], doneDates: [TODAY] }); // TODAY is a Tuesday
    const linked = routineSteps([step("d2", { habitId: "h-yoga" })]);
    const tue = routineDay(linked, [yoga], [tick("d2", true)], TODAY);
    expect(tue.rows.find((r) => r.step.id === "d2")).toBeUndefined();
    expect(tue.total).toBe(9);
    const wed = routineDay(linked, [{ ...yoga, doneDates: ["2026-11-18"] }], [], "2026-11-18").rows.find((r) => r.step.id === "d2")!;
    expect(wed.habit?.title).toBe("Yoga");
    expect(wed.done).toBe(true);
  });

  it("its own days override the habit's: on a day the habit isn't on, the step keeps its own tick (no off-day session)", () => {
    const yoga = habit("h-yoga", "Yoga", { recur: ["wed", "sun"], doneDates: [TODAY] });
    const linked = routineSteps([step("d2", { habitId: "h-yoga", days: ["tue", "wed"] })]);
    const tue = routineDay(linked, [yoga], [tick("d2", false)], TODAY).rows.find((r) => r.step.id === "d2")!;
    expect(tue.habit).toBeUndefined();
    expect(tue.done).toBe(false);
    // Sunday is the habit's but not the step's: the step isn't on.
    expect(routineDay(linked, [yoga], [], "2026-11-22").rows.find((r) => r.step.id === "d2")).toBeUndefined();
  });

  it("a link to a habit that's gone (binned, stopped) falls back to the step's own tick", () => {
    const gone = routineDay(steps, [habit("h-vit", "Vitamins", { status: "deleted", doneDates: [TODAY] })], [tick("d4", true)], TODAY);
    const row = gone.rows.find((r) => r.step.id === "d4")!;
    expect(row.habit).toBeUndefined();
    expect(row.done).toBe(true);
  });

  it("the next step is the first unticked one after the last ticked, so a skipped step never nags", () => {
    expect(nextStepId(routineDay(steps, [], [], TODAY).rows)).toBe("d1");
    expect(nextStepId(routineDay(steps, [], [tick("d1", true)], TODAY).rows)).toBe("d2");
    expect(nextStepId(routineDay(steps, [], [tick("d1", true), tick("d5", true)], TODAY).rows)).toBe("d6");
    // The last step ticked: back to the first one still open.
    expect(nextStepId(routineDay(steps, [], [tick("d10", true)], TODAY).rows)).toBe("d1");
    const all = DEFAULT_STEPS.map((s) => tick(s.id, true));
    expect(nextStepId(routineDay(routineSteps([]), [], all, TODAY).rows)).toBeNull();
  });
});

describe("a step linked to an N-times-a-week habit (2026-11-25)", () => {
  // Week of Monday 2026-11-16 to Sunday 2026-11-22; TODAY (the 17th) is its Tuesday.
  const walk = (doneDates: string[]) => habit("h-walk", "Walk (pretend)", { perWeek: 2, doneDates });
  const linked = routineSteps([step("d2", { habitId: "h-walk" })]);
  const row = (h: Item, day: string, ticks: RoutineTickRow[] = []) =>
    routineDay(linked, [h], ticks, day).rows.find((r) => r.step.id === "d2")!;

  it("is linked every day until the week's sessions are done, ticked by the habit's tick", () => {
    expect(row(walk([]), TODAY).habit?.title).toBe("Walk (pretend)");
    const r = row(walk([TODAY]), TODAY);
    expect(r.habit).toBeDefined();
    expect(r.done).toBe(true);
  });

  it("once the week is met (on an earlier day) the step keeps its own tick until Monday", () => {
    const met = walk(["2026-11-16", TODAY]);
    const thu = row(met, "2026-11-19", [tick("d2", true, "2026-11-19")]);
    expect(thu.habit).toBeUndefined();
    expect(thu.done).toBe(true);
    expect(row(met, "2026-11-23").habit).toBeDefined(); // next Monday
  });

  it("is never suggested automatically (only every-day habits are), even with all seven days kept", () => {
    expect(suggestLinks([], [habit("h-up", "Up by 8am", { perWeek: 3 })])).toEqual([]);
  });
});

// Esme, 30 Nov 2026: "make it so daily routine; things can appear on certain days".
describe("a step's days", () => {
  const MON = "2026-11-16";
  it("every day by default; its own days when set (kept in week order); bad days are refused", () => {
    const [plain] = routineSteps([step("sa", { title: "Pretend stretch" })]).filter((s) => s.id === "sa");
    expect(plain!.days).toBeNull();
    expect(stepDays(plain!, [])).toEqual(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
    const [some] = routineSteps([step("sb", { title: "Pretend swim", days: ["fri", "mon"] })]).filter((s) => s.id === "sb");
    expect(some!.days).toEqual(["mon", "fri"]);
    expect(stepShowsOn(some!, [], MON)).toBe(true);
    expect(stepShowsOn(some!, [], TODAY)).toBe(false);
    expect(validRoutineRow(step("sb", { title: "x", days: ["mon"] }))).toBe(true);
    expect(validRoutineRow(step("sb", { title: "x", days: null }))).toBe(true);
    for (const bad of [[], ["mon", "mon"], ["monday"], "mon", ["mon", "tue", "wed", "thu", "fri", "sat", "sun", "mon"]]) {
      expect(validRoutineRow({ ...step("sb", { title: "x" }), days: bad })).toBe(false);
    }
  });

  it("a linked step follows its habit's days unless it has its own; a gone habit: every day", () => {
    const swim = habit("h-swim", "Pretend swim", { recur: ["sat", "mon"] });
    const s = routineSteps([step("d3", { habitId: "h-swim" })]).find((x) => x.id === "d3")!;
    expect(stepDays(s, [swim])).toEqual(["mon", "sat"]);
    expect(stepDays({ ...s, days: ["tue"] }, [swim])).toEqual(["tue"]);
    expect(stepDays(s, [{ ...swim, status: "archived" }])).toHaveLength(7);
  });

  it("the day's count leaves out steps not on today", () => {
    const steps = routineSteps([step("d1", { days: ["mon"] }), step("d2", { days: ["tue"] })]);
    expect(routineDay(steps, [], [], TODAY).rows.map((r) => r.step.id)).not.toContain("d1");
    expect(routineDay(steps, [], [], TODAY).total).toBe(9);
    expect(routineDay(steps, [], [], MON).rows.map((r) => r.step.id)).not.toContain("d2");
  });

  it("an older version's row (no days) still reads, and a newer field is allowed through", () => {
    expect(routineSteps([step("d1", { title: "Pretend up" })]).find((s) => s.id === "d1")!.days).toBeNull();
    expect(validRoutineRow({ ...step("d1"), days: ["mon"], someLaterField: 1 })).toBe(true);
  });
});

// Esme, 30 Nov 2026: "repeating tasks that are part of daily routine ... should appear in daily
// routine instead of the main to do list".
describe("a habit shown in the routine instead of the main list", () => {
  const breathe = habit("h-breathe", "Pretend breathing practice");
  const lift = habit("h-lift", "Pretend calisthenics", { recur: ["mon", "wed", "fri"], remindAt: "sunset-90" });
  const other = habit("h-other", "Pretend journal");

  it("linked to a step on today: in the routine; not linked: on the main list", () => {
    const steps = routineSteps([step("sa", { title: "Breathe", habitId: "h-breathe" })]);
    expect(shownInRoutine(breathe, steps, TODAY)).toBe(true);
    expect(shownInRoutine(other, steps, TODAY)).toBe(false);
    expect([...routineHabitIds(steps, [breathe, other], TODAY)]).toEqual(["h-breathe"]);
    expect(routineStepFor(breathe, steps)?.id).toBe("sa");
    expect(routineStepFor(other, steps)).toBeUndefined();
  });

  it("unlinked (null) or the step removed: back on the main list", () => {
    expect(shownInRoutine(breathe, routineSteps([step("sa", { title: "B", habitId: null })]), TODAY)).toBe(false);
    expect(shownInRoutine(breathe, routineSteps([step("sa", { title: "B", habitId: "h-breathe", removed: true })]), TODAY)).toBe(false);
  });

  it("a day the step isn't on (its own days leave it out): on the main list, so never hidden from both", () => {
    const steps = routineSteps([step("sa", { title: "Breathe", habitId: "h-breathe", days: ["mon"] })]);
    expect(shownInRoutine(breathe, steps, "2026-11-16")).toBe(true);
    expect(shownInRoutine(breathe, steps, TODAY)).toBe(false);
    expect(routineHabitIds(steps, [breathe], TODAY).size).toBe(0);
  });

  it("following the habit's own days: in the routine on each of them", () => {
    const steps = routineSteps([step("sb", { title: "Lift", habitId: "h-lift" })]);
    expect(shownInRoutine(lift, steps, "2026-11-16")).toBe(true); // Monday
    expect(shownInRoutine(lift, steps, "2026-11-18")).toBe(true); // Wednesday
    expect(shownInRoutine(lift, steps, TODAY)).toBe(false); // Tuesday: not due anywhere anyway
  });

  it("a habit that's no longer live is never 'in the routine'", () => {
    const steps = routineSteps([step("sa", { title: "B", habitId: "h-breathe" })]);
    expect(shownInRoutine({ ...breathe, status: "archived" }, steps, TODAY)).toBe(false);
    expect(routineHabitIds(steps, [{ ...breathe, recur: [] }], TODAY).size).toBe(0);
  });
});

describe("a step linked to an N-times-a-week habit: its days (merge, 30 Nov 2026)", () => {
  it("is on every day, as Today shows the habit, whatever days the habit keeps for older versions", () => {
    const walk = habit("h-walk", "Pretend walk", { recur: ["sat"], perWeek: 1 });
    const s = routineSteps([step("d2", { habitId: "h-walk" })]).find((x) => x.id === "d2")!;
    expect(stepDays(s, [walk])).toHaveLength(7);
    expect(shownInRoutine(walk, [s], TODAY, [walk])).toBe(true); // a Tuesday
    expect(stepDays({ ...s, days: ["mon"] }, [walk])).toEqual(["mon"]);
  });
});
