// Goals v2 rows: what the validators take and refuse (made-up data only; the repo is public).
import { describe, expect, it } from "vitest";
import { validGoal, validItem } from "./validate";
import { validPrefs } from "../reminders/duePrefs";
import { BAD_GOALS_PREFS, GOOD_GOALS_PREFS } from "../../../sync/shared/goalPrefsRows";
import {
  MAX_AFTER, MAX_CHECKPOINTS, MAX_DREAM_WHY, MAX_IF_THEN, MAX_IF_THEN_TEXT, MAX_JOURNAL_LINKS, MAX_MEASURE_LOG,
} from "../domain/goalsV2Limits";

const goal = (extra: Record<string, unknown> = {}) => ({
  id: "g1", title: "Pretend goal", areaId: "writing", kind: "practice", milestones: [], createdAt: "2026-11-01", ...extra,
});
const dream = (extra: Record<string, unknown> = {}) => ({
  id: "d1", kind: "dream", title: "A pretend dream", areaId: "mind", milestones: [], createdAt: "2026-11-01", ...extra,
});
const item = (extra: Record<string, unknown> = {}) => ({
  id: "i1", kind: "task", title: "Pretend habit", links: [], areaId: "writing", priority: 2, status: "open",
  createdAt: "2026-11-01", touchedAt: "2026-11-01", recur: ["mon"], ...extra,
});

/** The goal validator as it was before goals v2 (an older app version): only finite / practice. */
const OLD_GOAL_KINDS = ["finite", "practice"];

describe("goal rows (goals v2 fields)", () => {
  it("an older goal row is still valid", () => {
    expect(validGoal(goal())).toBe(true);
    expect(validGoal(goal({ kind: "finite", deadline: "2028-04-19", monthGoals: [], countsFrom: ["exercise"] }))).toBe(true);
  });

  it("takes every new field in its limits", () => {
    const g = goal({
      dreamId: "d1",
      focus: 2,
      doneOn: "2026-11-30",
      measure: { unit: "jars", target: 600, log: [{ on: "2026-11-20", value: 140 }] },
      overall: "measure",
      checkpoints: [{ id: "c1", by: "2026-12-31", target: 2000 }],
      ifThen: [{ id: "p1", if: "the bus is late", then: "write one paragraph" }],
      journalLinks: [
        { id: "j1", source: "together", perWeek: 3, since: "2026-11-01" },
        { id: "j2", source: "workbook-bpd" },
      ],
    });
    expect(validGoal(g)).toBe(true);
  });

  it.each([
    ["focus 0", { focus: 0 }],
    ["focus 5", { focus: 5 }],
    ["focus 1.5", { focus: 1.5 }],
    ["doneOn not a date", { doneOn: "soon" }],
    ["blank dreamId", { dreamId: "" }],
    ["measure without a unit", { measure: { unit: "", target: 5 } }],
    ["measure target 0", { measure: { unit: "x", target: 0 } }],
    ["measure value not a number", { measure: { unit: "x", target: 5, log: [{ on: "2026-11-01", value: "5" }] } }],
    ["measure log too long", { measure: { unit: "x", target: 5, log: Array.from({ length: MAX_MEASURE_LOG + 1 }, () => ({ on: "2026-11-01", value: 1 })) } }],
    ["unknown overall", { overall: "vibes" }],
    ["checkpoint with a bad date", { checkpoints: [{ id: "c", by: "2026-13-01", target: 1 }] }],
    ["too many checkpoints", { checkpoints: Array.from({ length: MAX_CHECKPOINTS + 1 }, (_, i) => ({ id: `c${i}`, by: "2026-12-01", target: 1 })) }],
    ["repeated checkpoint ids", { checkpoints: [{ id: "c", by: "2026-12-01", target: 1 }, { id: "c", by: "2026-12-02", target: 2 }] }],
    ["an if-then with a blank part", { ifThen: [{ id: "p", if: " ", then: "x" }] }],
    ["an if-then too long", { ifThen: [{ id: "p", if: "x".repeat(MAX_IF_THEN_TEXT + 1), then: "x" }] }],
    ["too many if-thens", { ifThen: Array.from({ length: MAX_IF_THEN + 1 }, (_, i) => ({ id: `p${i}`, if: "a", then: "b" })) }],
    ["an if-then with an extra key", { ifThen: [{ id: "p", if: "a", then: "b", secret: 1 }] }],
    ["an unknown journal link", { journalLinks: [{ id: "j", source: "dreams" }] }],
    ["a journal link 8 a week", { journalLinks: [{ id: "j", source: "checkin", perWeek: 8 }] }],
    ["too many journal links", { journalLinks: Array.from({ length: MAX_JOURNAL_LINKS + 1 }, (_, i) => ({ id: `j${i}`, source: "checkin" })) }],
  ])("refuses %s", (_name, extra) => {
    expect(validGoal(goal(extra))).toBe(false);
  });
});

describe("dream rows", () => {
  it("takes a dream, and its Bin and emptied forms", () => {
    expect(validGoal(dream({ why: "Pretend lines", notes: "x" }))).toBe(true);
    expect(validGoal(dream({ status: "deleted", deletedAt: "2026-11-30" }))).toBe(true);
    expect(validGoal(dream({ status: "purged", title: "" }))).toBe(true);
  });

  it.each([
    ["no title", { title: undefined }],
    ["a why too long", { why: "x".repeat(MAX_DREAM_WHY + 1) }],
    ["goal-only fields", { focus: 1 }],
    ["a dream of its own", { dreamId: "d2" }],
    ["an emptied dream with words left", { status: "purged", title: "", why: "x" }],
    ["no milestones list", { milestones: undefined }],
  ])("refuses %s", (_name, extra) => {
    expect(validGoal(dream(extra))).toBe(false);
  });

  it("an older app version's validator refuses a dream (so it waits in quarantine there)", () => {
    expect(OLD_GOAL_KINDS.includes(dream().kind)).toBe(false);
  });
});

describe("item rows: After I…", () => {
  it("takes an anchor in its limit and refuses a blank or long one", () => {
    expect(validItem(item({ after: "water the plants" }))).toBe(true);
    expect(validItem(item({ after: "" }))).toBe(false);
    expect(validItem(item({ after: "x".repeat(MAX_AFTER + 1) }))).toBe(false);
    expect(validItem(item({ after: 3 }))).toBe(false);
  });
});

describe("goals v2 settings rows (prefs)", () => {
  it("takes the good rows the Worker takes", () => {
    for (const r of GOOD_GOALS_PREFS) expect(validPrefs(r), JSON.stringify(r)).toBe(true);
  });
  it("refuses the bad rows the Worker refuses", () => {
    for (const r of BAD_GOALS_PREFS) expect(validPrefs(r), JSON.stringify(r)).toBe(false);
  });
});
