import { formatK, groupResults, latestResults, median, parseCount, parsePercent, resultRows } from "./contentResults";
import type { ContentCard } from "./content";

// Made-up cards only (the repo is public).
const card = (id: string, p: Partial<ContentCard> = {}): ContentCard => ({
  id, kind: "card", status: "on", title: `Pretend ${id}`, stage: "posted", createdAt: "2026-11-20", ...p,
});

describe("results: typing them in", () => {
  it("reads counts as Insights shows them (1.2K, 12,400, 3M); blank is none; anything else is wrong", () => {
    expect(parseCount("1.2K")).toBe(1200);
    expect(parseCount("12,400")).toBe(12400);
    expect(parseCount(" 3m ")).toBe(3_000_000);
    expect(parseCount("41")).toBe(41);
    expect(parseCount("")).toBeUndefined();
    expect(parseCount("lots")).toBeNull();
    expect(parseCount("-3")).toBeNull();
  });

  it("reads a skip rate in percent (a % sign allowed), 0–100", () => {
    expect(parsePercent("38.5")).toBe(38.5);
    expect(parsePercent("40%")).toBe(40);
    expect(parsePercent("")).toBeUndefined();
    expect(parsePercent("120")).toBeNull();
  });

  it("shows big numbers short", () => {
    expect(formatK(undefined)).toBe("—");
    expect(formatK(950)).toBe("950");
    expect(formatK(1250)).toBe("1.3K");
    expect(formatK(12_400)).toBe("12K");
    expect(formatK(2_500_000)).toBe("2.5M");
  });
});

describe("results: what works", () => {
  const cards = [
    card("a", { views: 1000, sends: 10, skip: 40, format: "Build", series: "S1", sound: "Voiceover", postedOn: "2026-12-01" }),
    card("b", { views: 3000, sends: 60, skip: 30, format: "Build", series: "S1", sound: "Music", postedOn: "2026-12-03" }),
    card("c", { views: 2000, format: "Reveal", postedOn: "2026-11-28" }),
    card("d", { sends: 5 }),
    card("e", { views: 9000, status: "deleted" }),
  ];

  it("a post counts once it has views (live cards only); sends per 1K views worked out", () => {
    const rows = resultRows(cards);
    expect(rows.map((r) => r.card.id).sort()).toEqual(["a", "b", "c"]);
    expect(rows.find((r) => r.card.id === "b")!.sendsPer1K).toBe(20);
    expect(rows.find((r) => r.card.id === "c")!.sendsPer1K).toBeUndefined();
  });

  it("the median is the lower middle (like the Reel Lab board)", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2);
    expect(median([])).toBeUndefined();
  });

  it("by format: posts, median views, sends per 1K and skip rate; most viewed first; no format is —", () => {
    expect(groupResults(resultRows(cards), "format")).toEqual([
      { name: "Reveal", posts: 1, views: 2000, sendsPer1K: undefined, skip: undefined },
      { name: "Build", posts: 2, views: 1000, sendsPer1K: 10, skip: 30 },
    ]);
    expect(groupResults(resultRows([card("x", { views: 5 })]), "series")[0].name).toBe("—");
  });

  it("the latest results first (by the day it went out)", () => {
    expect(latestResults(cards, 2).map((r) => r.card.id)).toEqual(["b", "a"]);
  });
});
