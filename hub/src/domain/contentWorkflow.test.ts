import { describe, expect, it } from "vitest";
import type { ContentCard, LibraryReel } from "./content";
import {
  cardTitleShown, inboxBaseline, isCodeTitle, monthMix, newestAdded, newSaves, nextFreeSlot, postingRhythm, readyCardFromReel,
  resultsSoFar, seriesProgress, shotsFromDeepDive, starterShots, structureText, whyText,
} from "./contentWorkflow";

// Made-up data only (the repo is public).
const card = (id: string, extra: Partial<ContentCard> = {}): ContentCard => ({
  id, kind: "card", status: "on", title: `Pretend ${id}`, stage: "idea", createdAt: "2026-12-01", ...extra,
});
const reel = (code: string, extra: Partial<LibraryReel> = {}): LibraryReel => ({ code, collection: "making", ...extra });

describe("New saves (the morning inbox)", () => {
  const reels = [
    reel("NEW1", { added: "2026-12-14T09:00:00Z" }),
    reel("NEW2", { added: "2026-12-15T07:00:00.123Z" }),
    reel("OLD1", { added: "2026-11-25T09:00:00Z" }),
    reel("GUIDE1", { collection: "guidance", added: "2026-12-15T07:00:00Z" }),
    reel("CREATOR1", { collection: "creators", added: "2026-12-15T07:00:00Z" }),
    reel("NOADD"),
  ];

  it("never cleared: what was added in the last 7 days, newest first, Reels making only", () => {
    expect(newSaves(reels, new Map(), undefined, "2026-12-15").map((r) => r.code)).toEqual(["NEW2", "NEW1"]);
  });

  it("after a clear: only what was added after the mark", () => {
    expect(newSaves(reels, new Map(), "2026-12-14T09:00:00Z", "2026-12-15").map((r) => r.code)).toEqual(["NEW2"]);
  });

  it("a triaged reel leaves the inbox, whatever the choice", () => {
    expect(newSaves(reels, new Map([["NEW2", "skip" as const]]), undefined, "2026-12-15").map((r) => r.code)).toEqual(["NEW1"]);
  });

  it("the baseline: the mark, else 7 days back", () => {
    expect(inboxBaseline("2026-12-14T09:00:00Z", "2026-12-15")).toBe("2026-12-14T09:00:00Z");
    expect(inboxBaseline(undefined, "2026-12-15")).toBe("2026-12-08");
  });

  it("clearing marks the newest added moment it showed (never the clock)", () => {
    expect(newestAdded(reels)).toBe("2026-12-15T07:00:00.123Z");
    expect(newestAdded([reel("X")])).toBeUndefined();
  });
});

describe("the suggested post day", () => {
  it("the next Tue/Thu from today with nothing planned on it", () => {
    // 15 Dec 2026 is a Tuesday.
    expect(nextFreeSlot([], "2026-12-15")).toBe("2026-12-15");
    expect(nextFreeSlot([card("a", { postDate: "2026-12-15" })], "2026-12-15")).toBe("2026-12-17");
    expect(nextFreeSlot([card("a", { postDate: "2026-12-15" }), card("b", { postDate: "2026-12-17" })], "2026-12-15")).toBe("2026-12-22");
  });

  it("a binned card doesn't take a slot", () => {
    expect(nextFreeSlot([card("a", { postDate: "2026-12-15", status: "deleted" })], "2026-12-15")).toBe("2026-12-15");
  });
});

describe("a ready card from a reel", () => {
  const t2 = {
    why_it_works: ["Pretend: the payoff comes first.", "Pretend: no talking."],
    script: [{ t: "0.0-2.0", beat: "hook", said: null, on_screen: "pretend caption" }, { t: "2.0-8.0", beat: "build", said: "pretend line" }],
    shotlist: [
      { t: "0.0-1.0", shot: "handheld POV", framing: "pretend mat, high angle", action: "pretend tinkering" },
      { t: "1.0-2.5", shot: "close-up", framing: "pretend device in hand" },
      "not a shot",
    ],
  };

  it("reads like a plan: My version title, the reel as reference, its hook, why and structure copied in, its shot list adapted", () => {
    const c = readyCardFromReel({ ...reel("PRETEND01", { premise: "Someone builds a pretend lamp.", account: "@pretend_maker", hook: "pretend hook", take: "Do it with a projector", formats: ["Reveal"] }), t2 });
    expect(c.title).toBe("My version: Someone builds a pretend lamp.");
    expect(c.from).toEqual({ kind: "pick", ref: "PRETEND01" });
    expect(c.refs).toEqual(["PRETEND01"]);
    expect(c.link).toBe("https://www.instagram.com/reel/PRETEND01/");
    expect(c.hook).toBe("pretend hook");
    expect(c.format).toBe("Reveal");
    expect(c.notes).toBe("Take: Do it with a projector");
    expect(c.why).toBe("• Pretend: the payoff comes first.\n• Pretend: no talking.");
    expect(c.structure).toBe("0.0-2.0 hook: pretend caption\n2.0-8.0 build: pretend line");
    expect(c.shots).toEqual([
      { id: "s1", shot: "handheld POV", framing: "pretend mat, high angle", action: "pretend tinkering", len: "1", ref: "PRETEND01" },
      { id: "s2", shot: "close-up", framing: "pretend device in hand", len: "1.5", ref: "PRETEND01" },
    ]);
  });

  it("a day, a time and a project given land on it", () => {
    const c = readyCardFromReel(reel("PRETEND01", { premise: "p" }), { postDate: "2026-12-17", postTime: "17:30", series: "Pretend series" });
    expect([c.postDate, c.postTime, c.series]).toEqual(["2026-12-17", "17:30", "Pretend series"]);
  });

  it("a long premise is cut with an ellipsis to fit a title", () => {
    const c = readyCardFromReel(reel("P", { premise: "x".repeat(300) }));
    expect(c.title.length).toBe(120);
    expect(c.title.endsWith("…")).toBe(true);
  });

  it("no deep dive: a starter shot list from the shot bank", () => {
    const bank = {
      stages: [
        { id: "hook", name: "Pretend hooks", shots: [{ name: "Pretend dial macro", how: "low and close", refs: [{ code: "BANK01" }] }] },
        { id: "parts", name: "Pretend parts", shots: [{ name: "Pretend parts flat lay", refs: [] }] },
        { id: "reveal", name: "Pretend reveal", shots: [{ name: "Pretend hero shot", refs: [] }] },
        { id: "ending", name: "Pretend endings", shots: [{ name: "Pretend loop back", refs: [] }] },
      ],
    };
    const c = readyCardFromReel(reel("P", { premise: "p", formats: ["Reveal"] }), { shotbank: bank });
    expect(c.shots?.map((s) => s.shot)).toEqual(["Pretend dial macro", "Pretend hero shot", "Pretend loop back"]);
    expect(c.shots?.[0]).toMatchObject({ framing: "low and close", ref: "BANK01" });
    const build = readyCardFromReel(reel("P", { premise: "p", formats: ["Build with me"] }), { shotbank: bank });
    expect(build.shots?.map((s) => s.shot)).toContain("Pretend parts flat lay");
  });

  it("no deep dive and no bank: no shots (never made up)", () => {
    expect(readyCardFromReel(reel("P", { premise: "p" })).shots).toBeUndefined();
    expect(starterShots(undefined, "Reveal")).toEqual([]);
  });

  it("the deep dive readers take only what they can read", () => {
    expect(shotsFromDeepDive({ shotlist: [{ shot: "" }, { t: "x", shot: "a" }] }, "C1")).toEqual([{ id: "s1", shot: "a", ref: "C1" }]);
    expect(whyText({ why_it_works: "not a list" })).toBeUndefined();
    expect(structureText({ script: [{ beat: "hook" }] })).toBe("hook");
  });
});

describe("a card's title as shown", () => {
  const lookup = new Map([["DfPRETEND1", reel("DfPRETEND1", { premise: "A pretend premise" })]]);

  it("spots the auto-made code titles", () => {
    expect(isCodeTitle("DfPRETEND1", "DfPRETEND1")).toBe(true);
    expect(isCodeTitle("DfPRETEND1 (@pretend_maker)", "DfPRETEND1")).toBe(true);
    expect(isCodeTitle("My pretend lamp", "DfPRETEND1")).toBe(false);
  });

  it("a code title shows the reel's premise; her own title is never replaced", () => {
    expect(cardTitleShown(card("a", { title: "DfPRETEND1 (@pretend_maker)", from: { kind: "pick", ref: "DfPRETEND1" } }), lookup)).toBe("A pretend premise");
    expect(cardTitleShown(card("a", { title: "DfPRETEND1", refs: ["DfPRETEND1"] }), lookup)).toBe("A pretend premise");
    expect(cardTitleShown(card("a", { title: "My pretend lamp", refs: ["DfPRETEND1"] }), lookup)).toBe("My pretend lamp");
    expect(cardTitleShown(card("a", { title: "DfOTHER01", refs: ["DfOTHER01"] }), lookup)).toBe("DfOTHER01");
  });
});

describe("Direction", () => {
  const cards = [
    card("p1", { series: "Pretend A", stage: "posted", postedOn: "2026-12-01", postDate: "2026-12-01", format: "Reveal", views: 1000, sends: 3 }),
    card("p2", { series: "Pretend A", stage: "posted", postedOn: "2026-12-08", format: "Build", views: 3000 }),
    card("p3", { series: "Pretend A", stage: "filmed", postDate: "2026-12-17", format: "Reveal" }),
    card("p4", { series: "Pretend B", stage: "idea" }),
    card("p5", { stage: "posted", postedOn: "2026-11-20", format: "Reveal" }),
    card("gone", { series: "Pretend A", status: "deleted", stage: "posted", postedOn: "2026-12-02" }),
  ];

  it("each series: episodes, posted, in progress", () => {
    expect(seriesProgress(cards, ["Pretend B", "Pretend A"])).toEqual([
      { series: "Pretend B", episodes: 1, posted: 0, inProgress: 0 },
      { series: "Pretend A", episodes: 3, posted: 2, inProgress: 1 },
    ]);
  });

  it("this month's mix: by format and by series, posted and still planned", () => {
    const mix = monthMix(cards, "2026-12", "2026-12-15");
    expect(mix.formats).toEqual([
      { name: "Reveal", posted: 1, planned: 1 },
      { name: "Build", posted: 1, planned: 0 },
    ]);
    expect(mix.series).toEqual([{ name: "Pretend A", posted: 2, planned: 1 }]);
  });

  it("posting rhythm: posted per week against her two slots, oldest week first", () => {
    const weeks = postingRhythm(cards, "2026-12-15", 4);
    expect(weeks.map((w) => [w.monday, w.posted, w.target])).toEqual([
      ["2026-11-23", 0, 2],
      ["2026-11-30", 1, 2],
      ["2026-12-07", 1, 2],
      ["2026-12-14", 0, 2],
    ]);
  });

  it("results so far: posts with results, total and best views", () => {
    expect(resultsSoFar(cards)).toEqual({ posted: 3, withResults: 2, views: 4000, best: { id: "p2", views: 3000 } });
  });
});
