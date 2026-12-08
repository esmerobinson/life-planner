import { describe, expect, it } from "vitest";
import { cardId, isPtRowId, MAX_QUOTE, validPtRow } from "./rows";
import { validPrefs } from "../reminders/duePrefs";

const card = { id: "pt:card:vocab:criado#servant", kind: "vocab", ref: "criado#servant", chapter: 1, para: 2, savedAt: 5 };

describe("pt rows", () => {
  it("validates each row shape", () => {
    expect(validPtRow({ id: "pt:progress", lastFinished: 3, updatedAt: 1 })).toBe(true);
    expect(validPtRow({ id: "pt:day:2026-12-03", date: "2026-12-03", finished: [1, 2], cardsDone: false, tickedByReader: true })).toBe(true); // old row, field ignored
    expect(validPtRow({ id: "pt:day:2026-12-03", date: "2026-12-03", cardsDone: false, tickedByReader: true })).toBe(true);
    expect(validPtRow({ id: "pt:done:3", n: 3, date: "2026-12-03" })).toBe(true);
    expect(validPtRow({ id: "pt:done:148", n: 148, date: "2026-12-03", removed: true, updatedAt: 4 })).toBe(true);
    expect(validPtRow({ ...card, quote: "abc", removed: true, srs: { x: 1 } })).toBe(true);
    expect(validPtRow({ id: "pt:link", habitId: null })).toBe(true);
    expect(validPtRow({ id: "pt:link", habitId: "h1", suggested: true })).toBe(true);
    expect(validPtRow({ id: "pt:flag:a", ref: "a", chapter: 1, para: 0, note: "hm", at: 9 })).toBe(true);
  });
  it("rejects bad done rows", () => {
    expect(validPtRow({ id: "pt:done:0", n: 0, date: "2026-12-03" })).toBe(false);
    expect(validPtRow({ id: "pt:done:149", n: 149, date: "2026-12-03" })).toBe(false);
    expect(validPtRow({ id: "pt:done:3", n: 4, date: "2026-12-03" })).toBe(false);
    expect(validPtRow({ id: "pt:done:3.5", n: 3.5, date: "2026-12-03" })).toBe(false);
    expect(validPtRow({ id: "pt:done:3", n: 3, date: "2026-13-40" })).toBe(false);
    expect(validPtRow({ id: "pt:done:3", n: 3, date: "2026-12-03", removed: "y" })).toBe(false);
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
  it("accepts a 500-char phrase card and flag ref", () => {
    const ref = "p".repeat(500);
    expect(validPtRow({ ...card, id: cardId("phrase", ref), kind: "phrase", ref, quote: ref })).toBe(true);
    expect(validPtRow({ id: `pt:flag:${ref}`, ref, chapter: 1, para: 0, note: "n", at: 9 })).toBe(true);
  });
  it("rejects a card whose id does not match cardId(kind, ref)", () => {
    expect(validPtRow({ ...card, id: "pt:card:vocab:other" })).toBe(false);
    expect(validPtRow({ ...card, id: "pt:card:phrase:criado#servant" })).toBe(false);
  });
  it("validPrefs accepts a card row and a day row", () => {
    expect(validPrefs(card)).toBe(true);
    expect(validPrefs({ id: "pt:day:2026-12-03", date: "2026-12-03", finished: [1], cardsDone: true, tickedByReader: false })).toBe(true);
  });
  it("cardId is deterministic", () => {
    expect(cardId("vocab", "criado#servant")).toBe("pt:card:vocab:criado#servant");
  });
});

// Review (8 Dec 2026): the sync server refuses row ids over 128 characters, so a long phrase's card id
// is a fixed-length fingerprint of it: never over the limit, the same phrase always one row.
describe("card ids fit the sync server's 128-character limit", () => {
  const long = "Pretend ".repeat(60).slice(0, MAX_QUOTE);
  it("a short ref keeps its readable id", () => {
    expect(cardId("phrase", "Pretend frase curta")).toBe("pt:card:phrase:Pretend frase curta");
  });
  it("a long phrase gets a short id, the same every time, different for a different phrase", () => {
    const id = cardId("phrase", long);
    expect(id.length).toBeLessThanOrEqual(128);
    expect(cardId("phrase", long)).toBe(id);
    expect(cardId("phrase", `${long.slice(0, -1)}x`)).not.toBe(id);
  });
  it("a long phrase's card row is still valid", () => {
    const row = { id: cardId("phrase", long), kind: "phrase", ref: long, chapter: 1, para: 1, quote: long, savedAt: 1 };
    expect(validPtRow(row)).toBe(true);
  });
});
