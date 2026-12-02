import {
  byWeek, carryingDays, countInWeek, dayOfWhen, fromLocalInput, isTriggerEntry, MAX_TRIGGER_DAYS, newTrigger, toLocalInput, triggerFilled, triggerKey,
} from "./triggers";
import { addDays } from "../domain/dates";

// The pure rules: the shape kept sealed, the 3am day, the days that carry an entry's words, and the
// weeks. Made-up words only.

const at = (s: string) => new Date(s).getTime();
const entry = (over: Record<string, unknown> = {}) => ({ v: 1, ...newTrigger(at("2026-12-01T21:40:00")), submittedAt: null, at: 1, ...over });

it("the sealed shape: every field within its limits", () => {
  expect(isTriggerEntry(entry())).toBe(true);
  expect(isTriggerEntry(entry({ intensity: 11 }))).toBe(false);
  expect(isTriggerEntry(entry({ intensity: 2.5 }))).toBe(false);
  expect(isTriggerEntry(entry({ fight: "maybe" }))).toBe(false);
  expect(isTriggerEntry(entry({ trigger: "x".repeat(201) }))).toBe(false);
  expect(isTriggerEntry(entry({ body: ["racing-heart", "racing-heart"] }))).toBe(false);
  expect(isTriggerEntry(entry({ body: ["Not An Id"] }))).toBe(false);
  // A sensation from a later list is kept (shown as it is).
  expect(isTriggerEntry(entry({ body: ["pretend-later-one"] }))).toBe(true);
  expect(isTriggerEntry(entry({ days: ["2026-13-01"] }))).toBe(false);
  expect(isTriggerEntry(entry({ chain: { thoughts: "x" } }))).toBe(false);
  expect(isTriggerEntry(entry({ deleted: true }))).toBe(true);
});

it("the 3am day: 01:30 is the day before", () => {
  expect(dayOfWhen(at("2026-12-02T01:30:00"))).toBe("2026-12-01");
  expect(dayOfWhen(at("2026-12-02T03:00:00"))).toBe("2026-12-02");
});

it("carrying days: the ones it had, its own day and the day written on; the newest kept", () => {
  expect(carryingDays({ days: ["2026-11-20"], when: at("2026-12-01T21:00:00") }, at("2026-12-02T10:00:00"))).toEqual(["2026-11-20", "2026-12-01", "2026-12-02"]);
  const many = Array.from({ length: 40 }, (_, i) => addDays("2026-10-01", i));
  expect(carryingDays({ days: many, when: at("2026-12-01T21:00:00") }, at("2026-12-01T22:00:00"))).toHaveLength(MAX_TRIGGER_DAYS);
});

it("filled: the moment alone isn't an entry; a tap is", () => {
  expect(triggerFilled(newTrigger(1))).toBe(false);
  expect(triggerFilled({ ...newTrigger(1), fight: "no" })).toBe(true);
  expect(triggerFilled({ ...newTrigger(1), intensity: 0 })).toBe(true);
  expect(triggerFilled({ ...newTrigger(1), trigger: "Pretend", deleted: true })).toBe(false);
  // Its carrying days are not part of what she wrote.
  expect(triggerKey({ ...newTrigger(1), days: ["2026-12-01"] })).toBe(triggerKey(newTrigger(1)));
});

it("the moment input: local time both ways; a moment much later than now is refused", () => {
  const t = at("2026-12-01T21:40:00");
  expect(toLocalInput(t)).toBe("2026-12-01T21:40");
  expect(fromLocalInput("2026-12-01T21:40", t)).toBe(t);
  expect(fromLocalInput("2026-12-02T21:40", t)).toBeNull();
  expect(fromLocalInput("", t)).toBeNull();
});

it("by week: newest week first, newest first within; counts a week", () => {
  const e = (day: string, when: string) => ({ day, fields: { when: at(when) } });
  const list = [e("2026-11-24", "2026-11-24T10:00"), e("2026-12-01", "2026-12-01T09:00"), e("2026-12-01", "2026-12-01T21:00")];
  expect(byWeek(list).map((w) => [w.week, w.entries.map((x) => x.fields.when)])).toEqual([
    ["2026-11-30", [at("2026-12-01T21:00"), at("2026-12-01T09:00")]],
    ["2026-11-23", [at("2026-11-24T10:00")]],
  ]);
  expect(countInWeek(list, "2026-11-30")).toBe(2);
  expect(countInWeek(list, "2026-11-16")).toBe(0);
});
