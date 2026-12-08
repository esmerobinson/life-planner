import { describe, expect, it } from "vitest";
import { loadChapter } from "./content";
import { canOpen, dayDone, minutesLeft, nextChapter, readerDoneDays } from "./daily";
import type { PtDoneRow } from "./rows";

const done = (n: number, date: PtDoneRow["date"], removed?: boolean): PtDoneRow =>
  ({ id: `pt:done:${n}`, n, date, ...(removed ? { removed } : {}) });

describe("nextChapter / canOpen", () => {
  it("starts at 1 and caps at 148", () => {
    expect(nextChapter(undefined)).toBe(1);
    expect(nextChapter({ lastFinished: 0 })).toBe(1);
    expect(nextChapter({ lastFinished: 5 })).toBe(6);
    expect(nextChapter({ lastFinished: 148 })).toBe(148);
  });
  it("opens anything up to the next chapter", () => {
    expect(canOpen(1, undefined)).toBe(true);
    expect(canOpen(2, undefined)).toBe(false);
    expect(canOpen(6, { lastFinished: 5 })).toBe(true);
    expect(canOpen(7, { lastFinished: 5 })).toBe(false);
    expect(canOpen(3, { lastFinished: 5 })).toBe(true);
  });
});

describe("dayDone", () => {
  it("needs a finished chapter and cards done or none due", () => {
    expect(dayDone(1, false, 0)).toBe(true);
    expect(dayDone(1, false, 4)).toBe(false);
    expect(dayDone(1, true, 4)).toBe(true);
    expect(dayDone(0, true, 0)).toBe(false);
  });
});

describe("readerDoneDays", () => {
  it("counts three chapters in one day as one day", () => {
    expect(readerDoneDays([done(1, "2026-12-03"), done(2, "2026-12-03"), done(3, "2026-12-03")]).size).toBe(1);
  });
  it("keeps a 00:05 row dated 2026-12-04 separate from 2026-12-03", () => {
    const s = readerDoneDays([done(1, "2026-12-03"), done(2, "2026-12-04")]);
    expect([...s].sort()).toEqual(["2026-12-03", "2026-12-04"]);
  });
  it("skips removed chapters", () => {
    expect(readerDoneDays([done(1, "2026-12-03", true), done(2, "2026-12-04")]).size).toBe(1);
  });
});

describe("minutesLeft", () => {
  it("rounds words / 120, minimum 1", async () => {
    const ch = (await loadChapter(2))!;
    expect(minutesLeft(ch, 0)).toBe(6);
    expect(minutesLeft(ch, 4)).toBe(4);
    expect(minutesLeft(ch, 99)).toBe(1);
  });
});
