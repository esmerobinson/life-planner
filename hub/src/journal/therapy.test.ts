import {
  homeworkPrompt, quickItems, quickSplit,
  byDay, carriedCopies, currentSession, homeworkDone, homeworkRows, isTherapyEntry, newItem, sessionDays, therapyFilled, therapyKey, toCarry,
  weekLast, type TherapyItem,
} from "./therapy";

// Therapy homework's pure rules. Made-up homework only.

const item = (over: Partial<TherapyItem> = {}): TherapyItem => ({ ...newItem(), title: "Pretend breathing practice", ...over });
const S1 = "2026-11-24"; // a Tuesday session
const S2 = "2026-12-01"; // the next one

describe("the sealed shape", () => {
  const stamp = { v: 1, submittedAt: null, at: 1 };
  it("takes a version with items; refuses a repeated id, a bad day, too many items, an unknown id shape", () => {
    const a = item();
    expect(isTherapyEntry({ ...stamp, items: [a] })).toBe(true);
    expect(isTherapyEntry({ ...stamp, items: [] })).toBe(true);
    expect(isTherapyEntry({ ...stamp, items: [a, a] })).toBe(false);
    expect(isTherapyEntry({ ...stamp, items: [{ ...a, done: "2026-13-01" }] })).toBe(false);
    expect(isTherapyEntry({ ...stamp, items: [{ ...a, id: "Has Spaces" }] })).toBe(false);
    expect(isTherapyEntry({ ...stamp, items: Array.from({ length: 31 }, () => item()) })).toBe(false);
    expect(isTherapyEntry({ ...stamp, items: [{ ...a, title: "x".repeat(201) }] })).toBe(false);
    expect(isTherapyEntry({ v: 1, at: 1, items: [a] })).toBe(false); // no stamp
  });
  it("an item with nothing written isn't homework; trailing spaces don't make a different version", () => {
    expect(therapyFilled({ items: [item({ title: "  " })] })).toBe(false);
    const a = item();
    expect(therapyKey({ items: [a] })).toBe(therapyKey({ items: [{ ...a, title: `${a.title}  ` }, item({ title: "" })] }));
  });
});

describe("the week", () => {
  it("by: her own day, else the next session, else 7 days after", () => {
    expect(byDay(item({ by: "2026-11-27" }), S1, S2)).toBe("2026-11-27");
    expect(byDay(item(), S1, S2)).toBe(S2);
    expect(byDay(item(), S1, null)).toBe(S2);
    expect(weekLast(S1, "2026-11-30")).toBe("2026-11-29");
    expect(weekLast(S1, null)).toBe(S2);
  });

  it("the session days offered: today and the 7 days before", () => {
    expect(sessionDays(S2)).toEqual(["2026-12-01", "2026-11-30", "2026-11-29", "2026-11-28", "2026-11-27", "2026-11-26", "2026-11-25", "2026-11-24"]);
  });

  it("this week's session: the newest on or before today", () => {
    const list = [{ date: S1, items: [] }, { date: S2, items: [] }];
    expect(currentSession(list, "2026-11-30")!.date).toBe(S1);
    expect(currentSession(list, S2)!.date).toBe(S2);
    expect(currentSession(list, "2026-11-01")).toBeNull();
  });
});

describe("Home's rows", () => {
  it("each item not done shows from its session until its week ends; done or carried never", () => {
    const a = item({ title: "Pretend A" });
    const b = item({ title: "Pretend B", done: "2026-11-25" });
    const c = item({ title: "Pretend C" });
    const one = [{ date: S1, items: [a, b, c] }];
    expect(homeworkRows(one, "2026-11-23")).toEqual([]);
    expect(homeworkRows(one, S1).map((r) => r.title)).toEqual(["Pretend A", "Pretend C"]);
    expect(homeworkRows(one, S2).map((r) => r.title)).toEqual(["Pretend A", "Pretend C"]); // the default "by" day
    expect(homeworkRows(one, "2026-12-02")).toEqual([]); // the week has ended: no "overdue"
    // The next session added on its day: last week's end the day before; a carried one shows only as its copy.
    const [copy] = carriedCopies([c]);
    const two = [{ date: S1, items: [a, b, c] }, { date: S2, items: [copy!] }];
    expect(homeworkRows(two, "2026-11-30").map((r) => r.title)).toEqual(["Pretend A"]);
    expect(homeworkRows(two, S2).map((r) => [r.title, r.session])).toEqual([["Pretend C", S2]]);
  });

  it("an item with its own later by day stays until then", () => {
    const a = item({ by: "2026-12-04" });
    expect(homeworkRows([{ date: S1, items: [a] }], "2026-12-04")).toHaveLength(1);
    expect(homeworkRows([{ date: S1, items: [a] }], "2026-12-05")).toHaveLength(0);
  });
});

describe("carry over", () => {
  it("the session before's items not done and not carried yet; copies keep the words, not the note or the tick", () => {
    const a = item({ title: "Pretend A", details: "Pretend details", note: "Pretend note", by: "2026-11-26" });
    const b = item({ title: "Pretend B", done: "2026-11-25" });
    const list = [{ date: S1, items: [a, b] }, { date: S2, items: [] as TherapyItem[] }];
    expect(toCarry(list, S2).map((i) => i.title)).toEqual(["Pretend A"]);
    const copies = carriedCopies(toCarry(list, S2));
    expect(copies[0]).toMatchObject({ title: "Pretend A", details: "Pretend details", note: "", by: null, done: null, from: a.id });
    expect(copies[0]!.id).not.toBe(a.id);
    list[1]!.items = copies;
    expect(toCarry(list, S2)).toEqual([]);
  });
});

it("done items count on the day she ticked them", () => {
  const list = [{ date: S1, items: [item({ done: "2026-11-25" }), item(), item({ title: "", done: "2026-11-26" })] }];
  expect(homeworkDone(list).map((d) => d.date)).toEqual(["2026-11-25"]);
});

describe("quick entry (Esme, 1 Dec 2026: homework every Monday and Tuesday)", () => {
  it("each line is one item; list marks and blank lines dropped; a long line keeps every word", () => {
    const long = `Pretend ${"word ".repeat(60)}end`;
    const items = quickItems(`- Pretend one\n• Pretend two\n\n  3. Pretend three \n* Pretend four\n[ ] Pretend five\n${long}`);
    expect(items.slice(0, 5).map((i) => i.title)).toEqual(["Pretend one", "Pretend two", "Pretend three", "Pretend four", "Pretend five"]);
    expect(items.every((i) => i.done === null && i.by === null && i.note === "")).toBe(true);
    expect(items[5]!.title.length).toBeLessThanOrEqual(200);
    expect(items[5]!.details).toBe(long.trim());
    expect(new Set(items.map((i) => i.id)).size).toBe(6);
    expect(quickItems(" \n\n")).toEqual([]);
  });

  it("never drops a line: past the room left, the rest stay (as typed, without blank lines); so does a line too long to keep", () => {
    const forty = Array.from({ length: 40 }, (_, i) => `- Pretend ${i}`).join("\n");
    const a = quickSplit(forty, 30);
    expect(a.items.map((i) => i.title)).toEqual(Array.from({ length: 30 }, (_, i) => `Pretend ${i}`));
    expect(a.rest).toBe(Array.from({ length: 10 }, (_, i) => `- Pretend ${i + 30}`).join("\n"));
    expect(quickSplit("Pretend a\nPretend b\nPretend c", 2)).toMatchObject({ rest: "Pretend c" });
    const huge = `Pretend ${"x".repeat(4100)}`;
    const b = quickSplit(`Pretend short\n${huge}`, 30);
    expect(b.items.map((i) => i.title)).toEqual(["Pretend short"]);
    expect(b.rest).toBe(huge);
    expect(quickSplit("", 30)).toEqual({ items: [], rest: "" });
  });

  it("Home's prompt: on Monday and Tuesday, until a session that week has homework", () => {
    const MON = "2026-11-30";
    expect(homeworkPrompt([], MON)).toBe(true);
    expect(homeworkPrompt([], S2)).toBe(true); // Tuesday
    expect(homeworkPrompt([], "2026-12-02")).toBe(false); // Wednesday
    expect(homeworkPrompt([], "2026-11-29")).toBe(false); // Sunday
    expect(homeworkPrompt([{ date: S1, items: [item()] }], S2)).toBe(true); // last week's doesn't count
    expect(homeworkPrompt([{ date: MON, items: [item()] }], S2)).toBe(false);
    expect(homeworkPrompt([{ date: MON, items: [item({ title: "" })] }], S2)).toBe(true); // nothing written
  });
});
