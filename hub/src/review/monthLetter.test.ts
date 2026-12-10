import type { JournalFacts } from "../farm/earning";
import type { Goal, Item } from "../domain/types";
import { lastMonthOf, monthLetterFacts, nextMonthOf, prevMonthOf, type MonthLetterInput } from "./monthLetter";
import { letterParagraphs, MONTH_WORDS, plainText } from "./monthWords";

// The month letter (monthly review, 2B): only what she did, gently. Made-up names and numbers.

const task = (id: string, over: Partial<Item>): Item => ({
  id, kind: "task", title: `Pretend ${id}`, links: [], areaId: "writing", priority: 2, status: "open",
  createdAt: "2026-10-01", touchedAt: "2026-10-01", ...over,
});
const daily = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as Item["recur"];
const novDays = (n: number) => Array.from({ length: n }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);

const JOURNAL: JournalFacts = {
  morning: new Set(["2026-11-02", "2026-11-03", "2026-10-30"]),
  shortPages: new Set(),
  checkins: new Set(["2026-11-02", "2026-11-04", "2026-11-05", "2026-12-01"]),
  exercise: [
    { date: "2026-11-02", card: "c1" }, { date: "2026-11-02", card: "c2" }, { date: "2026-11-09", card: "c3" }, { date: "2026-10-31", card: "c0" },
  ],
  reviews: new Set(["2026-11-09", "2026-11-16"]),
  chapters: [{ track: "bpd", chapter: 1, doneOn: "2026-11-09" }, { track: "bpd", chapter: 0, doneOn: "2026-10-20" }],
  workbooks: { dbt: null, bpd: null },
};

const base = (over: Partial<MonthLetterInput> = {}): MonthLetterInput => ({
  month: "2026-11", items: [], goals: [], stickersSeenOn: null, routine: null, journal: null, ...over,
});

it("counts the month's to-dos by area, its What I did notes, and nothing from other months", () => {
  const f = monthLetterFacts(base({
    items: [
      task("a", { status: "done", completedAt: "2026-11-03", did: [{ id: "d1", on: "2026-11-03", note: "Pretend note" }] }),
      task("b", { status: "archived", completedAt: "2026-11-20", areaId: "mind", did: [{ id: "d2", on: "2026-11-20" }, { id: "d3", on: "2026-10-31" }] }),
      task("c", { status: "done", completedAt: "2026-11-21" }),
      task("d", { status: "done", completedAt: "2026-10-31" }),
      task("e", { status: "deleted", completedAt: "2026-11-05" }),
      task("f", { status: "done", completedAt: "2026-11-05", areaId: "inbox" }),
    ],
  }));
  expect(f.todos).toEqual({ done: 3, byArea: [{ area: "writing", n: 2 }, { area: "mind", n: 1 }] });
  expect(f.did).toEqual({ notes: 2, todos: 2 });
  expect(f).toMatchObject({ first: "2026-11-01", last: "2026-11-30", days: 30 });
});

it("habits: most days at 80% of planned, the rest she came back to; never a run, never a gap", () => {
  const f = monthLetterFacts(base({
    items: [
      task("read", { recur: daily, doneDates: novDays(24) }), // 24 of 30: most days
      task("sketch", { recur: daily, doneDates: novDays(9) }), // came back to it
      task("stretch", { recur: daily, doneDates: [] }), // nothing: not mentioned at all
      // Made on the 21st: 10 planned, 8 done is most days.
      task("walk", { recur: daily, createdAt: "2026-11-21", doneDates: novDays(30).slice(20, 28) }),
    ],
  }));
  expect(f.habits.mostDays.map((h) => [h.title, h.did, h.of])).toEqual([["Pretend read", 24, 30], ["Pretend walk", 8, 10]]);
  expect(f.habits.someDays.map((h) => h.title)).toEqual(["Pretend sketch"]);
});

it("the journal part only while it opens here; mental health days are cards and weekly reviews", () => {
  expect(monthLetterFacts(base()).journal).toBeNull();
  const f = monthLetterFacts(base({ journal: JOURNAL }));
  expect(f.journal).toEqual({
    mentalHealthDays: ["2026-11-02", "2026-11-09", "2026-11-16"], cards: 3, weeklyReviews: 2, chapters: 1, checkins: 3, morning: 2,
  });
});

it("goals: reached ones, and how far the others got (only with something done)", () => {
  const goal = (id: string, target: number, log: string[]): Goal => ({
    id, title: `Pretend goal ${id}`, areaId: "body", kind: "ongoing", milestones: [], createdAt: "2026-10-01",
    monthGoals: [{ id: `m${id}`, month: "2026-11", kind: "count", title: "Sessions", target, log, auto: false }],
  } as unknown as Goal);
  const f = monthLetterFacts(base({
    goals: [goal("a", 2, ["2026-11-02", "2026-11-03"]), goal("b", 12, novDays(9)), goal("c", 4, []), { ...goal("d", 1, ["2026-11-02"]), status: "deleted" }],
  }));
  expect(f.goals.reached.map((g) => g.title)).toEqual(["Pretend goal a"]);
  expect(f.goals.going).toEqual([{ id: "b", title: "Pretend goal b", n: 9, of: 12 }]);
});

it("Rio stickers that went into her Collection that month, in book order", () => {
  const order = ["hen", "daisy", "seeds-mind"];
  const f = monthLetterFacts(base({
    stickersSeenOn: new Map([["seeds-mind", "2026-11-02"], ["hen", "2026-11-30"], ["daisy", "2026-12-01"], ["lilypad", "2026-10-31"]]),
    bookIndex: (k) => order.indexOf(k),
  }));
  expect(f.stickers).toEqual(["hen", "seeds-mind"]);
  expect(monthLetterFacts(base()).stickers).toEqual([]);
});

it("the routine: days with some of it, and days with all of it", () => {
  const steps = [
    { id: "s1", title: "Pretend step one", min: "", order: 0, habitId: null, days: null },
    { id: "s2", title: "Pretend step two", min: "", order: 1, habitId: null, days: null },
  ] as unknown as NonNullable<MonthLetterInput["routine"]>["steps"];
  const tick = (date: string, step: string) => ({ id: `routine-tick:${date}:${step}`, date, step, done: true });
  const f = monthLetterFacts(base({
    routine: { steps, ticks: [tick("2026-11-02", "s1"), tick("2026-11-02", "s2"), tick("2026-11-03", "s1")] },
  }));
  expect(f.routine).toEqual({ someDays: 2, allDays: 1 });
  expect(monthLetterFacts(base({ routine: { steps: [], ticks: [] } })).routine).toBeNull();
});

it("the words: gentle, only what she did; no missed, no only, no comparing, no streaks", () => {
  const f = monthLetterFacts(base({
    journal: JOURNAL,
    items: [
      task("a", { status: "done", completedAt: "2026-11-03", did: [{ id: "d1", on: "2026-11-03" }] }),
      task("b", { status: "done", completedAt: "2026-11-04", areaId: "mind" }),
      task("read", { recur: daily, doneDates: novDays(24) }),
      task("sketch", { recur: daily, doneDates: novDays(3) }),
    ],
  }));
  const text = letterParagraphs(f).map(plainText);
  expect(text).toEqual([
    "You did mental health work on 3 days: 3 workbook cards and 2 weekly reviews. You finished 1 workbook chapter. You checked in on 3 days and wrote morning pages on 2 mornings.",
    "You ticked off 2 to-dos. They were in Mind (1) and Writing (1).",
    "You wrote down what you did 1 time, across 1 to-do.",
    "You kept up Pretend read most days. You also came back to Pretend sketch.",
  ]);
  const all = [...text, ...Object.values(MONTH_WORDS).map((w) => (typeof w === "function" ? (w as (m: string, n: number) => string)("2026-11", 30) : w))].join(" ");
  for (const bad of [/missed/i, /\bonly\b/i, /in a row/i, /streak/i, /last month/i, /than/i, /behind/i, /fail/i, /should/i]) {
    expect(all).not.toMatch(bad);
  }
});

it("many areas: the two with most", () => {
  const areas = ["writing", "writing", "writing", "mind", "mind", "art", "body"] as const;
  const f = monthLetterFacts(base({ items: areas.map((a, i) => task(`t${i}`, { areaId: a, status: "done", completedAt: "2026-11-10" })) }));
  expect(plainText(letterParagraphs(f)[0]!)).toBe("You ticked off 7 to-dos. Most were in Writing (3) and Mind (2).");
});

it("a quiet month says so kindly and lists nothing", () => {
  const f = monthLetterFacts(base({ journal: { ...JOURNAL, morning: new Set(), checkins: new Set(), exercise: [], reviews: new Set(), chapters: [] } }));
  expect(letterParagraphs(f)).toEqual([]);
  expect(MONTH_WORDS.quiet("2026-11")).toBe("November was a quiet month in Esmeworld, and that's okay.");
});

it("months: last month from today, and stepping either way across a year", () => {
  expect(lastMonthOf("2026-12-02")).toBe("2026-11");
  expect(lastMonthOf("2027-01-01")).toBe("2026-12");
  expect(nextMonthOf("2026-12")).toBe("2027-01");
  expect(prevMonthOf("2027-01")).toBe("2026-12");
});
