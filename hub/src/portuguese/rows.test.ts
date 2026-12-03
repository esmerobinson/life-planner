import { describe, expect, it } from "vitest";
import { cardId, isPtRowId, validPtRow } from "./rows";
import { validPrefs } from "../reminders/duePrefs";

const card = { id: "pt:card:vocab:criado#servant", kind: "vocab", ref: "criado#servant", chapter: 1, para: 2, savedAt: 5 };

describe("pt rows", () => {
  it("validates each row shape", () => {
    expect(validPtRow({ id: "pt:progress", lastFinished: 3, updatedAt: 1 })).toBe(true);
    expect(validPtRow({ id: "pt:day:2026-12-03", date: "2026-12-03", finished: [1, 2], cardsDone: false, tickedByReader: true })).toBe(true);
    expect(validPtRow({ ...card, quote: "abc", removed: true, srs: { x: 1 } })).toBe(true);
    expect(validPtRow({ id: "pt:link", habitId: null })).toBe(true);
    expect(validPtRow({ id: "pt:link", habitId: "h1", suggested: true })).toBe(true);
    expect(validPtRow({ id: "pt:flag:a", ref: "a", chapter: 1, para: 0, note: "hm", at: 9 })).toBe(true);
  });
  it("rejects bad rows", () => {
    expect(validPtRow({ id: "pt:day:2026-13-40", date: "2026-13-40", finished: [], cardsDone: false, tickedByReader: false })).toBe(false);
    expect(validPtRow({ id: "pt:day:2026-12-03", date: "2026-12-04", finished: [], cardsDone: false, tickedByReader: false })).toBe(false);
    expect(validPtRow({ ...card, kind: "other" })).toBe(false);
    expect(validPtRow({ ...card, quote: "x".repeat(501) })).toBe(false);
    expect(validPtRow({ id: "pt:flag:a", ref: "a", chapter: 1, para: 0, note: "x".repeat(1001), at: 9 })).toBe(false);
    expect(validPtRow({ id: "pt:progress", lastFinished: -1 })).toBe(false);
    expect(validPtRow({ id: "pt:progress", lastFinished: 1, updatedAt: 1.5 })).toBe(false);
  });
  it("hooks into validPrefs", () => {
    expect(validPrefs({ id: "pt:progress", lastFinished: 2 })).toBe(true);
    expect(validPrefs({ id: "pt:nope" })).toBe(false);
    expect(isPtRowId("pt:link")).toBe(true);
    expect(isPtRowId("due")).toBe(false);
  });
  it("cardId is deterministic", () => {
    expect(cardId("vocab", "criado#servant")).toBe("pt:card:vocab:criado#servant");
  });
});
