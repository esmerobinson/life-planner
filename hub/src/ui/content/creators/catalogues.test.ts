import { creatorReels, creatorStats, parseCatalogues, spriteFile, spriteStyle, yearsOf } from "./catalogues";

// Made-up creators only (the repo is public).
const FILE = {
  tile: [96, 170, 10, 10],
  creators: {
    pretend_maker: {
      count: 3, sheets: 1,
      reels: [
        { code: "PRETENDa01", date: "2026-11-01", views: 5000, likes: 300, caption: "Pretend lamp build", sprite: [0, 0] },
        {
          code: "PRETENDa02", date: "2026-06-10", views: 900, likes: 80, caption: "Pretend tiny phone", sprite: [0, 13], analysed: true,
          t2: { description: "Pretend description", why_it_works: ["Pretend why"], shotlist: [{ t: 0, shot: "Pretend shot", framing: "macro" }], script: [{ t: "0-2", beat: "hook", on_screen: "Pretend words" }], audio: "Pretend audio", edit_notes: ["Pretend note"] },
        },
        { code: "PRETENDa03", date: "2025-12-31", likes: 10, caption: "Pretend old one" },
        { code: "bad code!", date: "2026-01-01", caption: "left out" },
        { code: "PRETENDa04", date: "yesterday", caption: "left out" },
      ],
    },
    "bad/handle": { reels: [] },
    "pretend.other": { reels: [] },
  },
};

describe("creator catalogues (Mac only)", () => {
  it("reads creators and their reels; anything it can't read is left out", () => {
    const r = parseCatalogues(JSON.stringify(FILE));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file.creators.map((c) => c.handle)).toEqual(["pretend_maker", "pretend.other"]);
    const reels = r.file.creators[0].reels;
    expect(reels.map((x) => x.code)).toEqual(["PRETENDa01", "PRETENDa02", "PRETENDa03"]);
    expect(reels[1].t2).toMatchObject({ description: "Pretend description", whyItWorks: ["Pretend why"], audio: "Pretend audio", editNotes: ["Pretend note"] });
    expect(reels[1].t2!.shotlist[0]).toMatchObject({ t: "0", shot: "Pretend shot", framing: "macro" });
    expect(reels[1].t2!.script[0]).toMatchObject({ beat: "hook", onScreen: "Pretend words" });
    expect(reels[0].t2).toBeUndefined();
  });

  it("not JSON, or no creators: not a catalogue", () => {
    expect(parseCatalogues("{").ok).toBe(false);
    expect(parseCatalogues("[]").ok).toBe(false);
  });

  it("a reel's cover is its tile in the sprite sheet", () => {
    const r = parseCatalogues(JSON.stringify(FILE));
    if (!r.ok) throw new Error();
    const [, second] = r.file.creators[0].reels;
    expect(spriteFile("pretend_maker", second)).toBe("pretend_maker-0.jpg");
    expect(spriteStyle("pretend_maker", second, r.file.tile)).toEqual({
      backgroundImage: 'url("/reel-lab-files/creators/pretend_maker-0.jpg")',
      backgroundSize: "1000% 1000%",
      backgroundPosition: `${(3 / 9) * 100}% ${(1 / 9) * 100}%`,
    });
    expect(spriteStyle("pretend_maker", r.file.creators[0].reels[2], r.file.tile)).toBeUndefined();
  });

  it("sorts, filters by year and searches captions", () => {
    const r = parseCatalogues(JSON.stringify(FILE));
    if (!r.ok) throw new Error();
    const reels = r.file.creators[0].reels;
    expect(creatorReels(reels, { sort: "views" }).map((x) => x.code)).toEqual(["PRETENDa01", "PRETENDa02", "PRETENDa03"]);
    expect(creatorReels(reels, { sort: "old" }).map((x) => x.code)).toEqual(["PRETENDa03", "PRETENDa02", "PRETENDa01"]);
    expect(creatorReels(reels, { sort: "date", year: "2026" }).map((x) => x.code)).toEqual(["PRETENDa01", "PRETENDa02"]);
    expect(creatorReels(reels, { sort: "date", query: "PHONE" }).map((x) => x.code)).toEqual(["PRETENDa02"]);
    expect(yearsOf(reels)).toEqual(["2026", "2025"]);
  });

  it("the board's numbers: reels, median views, a week (all time and the last 6 months), analysed", () => {
    const r = parseCatalogues(JSON.stringify(FILE));
    if (!r.ok) throw new Error();
    const s = creatorStats(r.file.creators[0].reels, Date.parse("2026-12-10"));
    expect(s.reels).toBe(3);
    expect(s.medianViews).toBe(900);
    expect(s.analysed).toBe(1);
    expect(s.perWeekRecent).toBeCloseTo(1 / 26);
    expect(s.perWeek).toBeGreaterThan(0);
  });
});
