import { buildIndex, cardFrames, shortCount, filterReels, fromPicks, fromSynced, normalise, parseReelsFile, reelTitle, sortReels, type ShownReel } from "./reels";
import { readPlaybook } from "./playbook";

// Made-up reels only (the repo is public).
const reel = (code: string, p: Partial<ShownReel> = {}): ShownReel => ({ code, url: `https://example.com/${code}`, images: [], ...p });

describe("reels.json (the Mac's copy of the library)", () => {
  it("reads it: category ids become names, unreadable reels and repeats are dropped, pictures limited to the known six", () => {
    const r = parseReelsFile(JSON.stringify({
      version: 1, exportedAt: "2026-12-01T10:00:00Z", categories: { builds: "Pretend builds" },
      reels: [
        { code: "PRETEND01", url: "https://example.com/1", account: "pretend_maker", category: "builds", hookLine: "look", fit: 4, images: ["hook", "transcript", "f1"], likes: 3, saved: 0 },
        { code: "PRETEND01", premise: "a repeat" },
        { code: "../etc" },
        { code: "PRETEND02", url: "http://not-https", fit: 9, saved: -1 },
        "nope",
      ],
    }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file.reels).toEqual([
      { code: "PRETEND01", url: "https://example.com/1", account: "@pretend_maker", collection: "making", category: "Pretend builds", hook: "look", fit: 4, images: ["hook", "f1"], likes: 3, saved: 0 },
      { code: "PRETEND02", url: "https://www.instagram.com/reel/PRETEND02/", collection: "making", images: [] },
    ]);
  });

  it("refuses what it can't read, never throwing", () => {
    expect(parseReelsFile("not json").ok).toBe(false);
    expect(parseReelsFile("[]").ok).toBe(false);
    expect(parseReelsFile(JSON.stringify({ version: 2, reels: [] })).ok).toBe(false);
    expect(parseReelsFile(JSON.stringify({ version: 1 })).ok).toBe(false);
  });
});

describe("search, filters, sort", () => {
  const reels = [
    reel("A1", { premise: "Pretend Café lamp", formats: ["Reveal"], saved: 1, likes: 5, date: "2026-10-01" }),
    reel("B2", { transcript: "pretend words about a projector", collection: "guidance", saved: 0, likes: 50, date: "2026-11-01" }),
    reel("C3", { account: "@pretend_maker", category: "Pretend art", saved: 2 }),
  ];
  const index = buildIndex(reels);

  it("search is accent-free and looks at the transcript too", () => {
    expect(normalise("Café")).toBe("cafe");
    expect(filterReels(index, { query: "cafe" }, new Set()).map((r) => r.code)).toEqual(["A1"]);
    expect(filterReels(index, { query: "PROJECTOR" }, new Set()).map((r) => r.code)).toEqual(["B2"]);
  });

  it("filters by format, category, collection and stars", () => {
    expect(filterReels(index, { format: "Reveal" }, new Set()).map((r) => r.code)).toEqual(["A1"]);
    expect(filterReels(index, { category: "Pretend art" }, new Set()).map((r) => r.code)).toEqual(["C3"]);
    expect(filterReels(index, { collection: "making" }, new Set()).map((r) => r.code)).toEqual(["A1", "C3"]);
    expect(filterReels(index, { starred: true }, new Set(["C3"])).map((r) => r.code)).toEqual(["C3"]);
  });

  it("reads a creator catalogue reel, its first-fetched moment, length and cut pace (15 Dec 2026)", () => {
    const parsed = parseReelsFile(JSON.stringify({ version: 1, reels: [
      { code: "PRETENDc1", collection: "creators", added: "2026-12-09T10:00:00.123Z", duration: 19.9, avgShot: 1.9 },
      { code: "PRETENDc2", collection: "other", added: "soon", duration: -1 },
    ] }));
    expect(parsed.ok && parsed.file.reels.map((r) => [r.collection, r.added, r.duration, r.avgShot])).toEqual([
      ["creators", "2026-12-09T10:00:00.123Z", 19.9, 1.9],
      ["making", undefined, undefined, undefined],
    ]);
    expect(filterReels(buildIndex(parsed.ok ? parsed.file.reels : []), { collection: "creators" }, new Set()).map((r) => r.code)).toEqual(["PRETENDc1"]);
    expect([shortCount(950), shortCount(12_400), shortCount(1_250_000)]).toEqual(["950", "12K", "1.3M"]);
  });

  it("sorts by saved order, newest, most liked", () => {
    expect(sortReels(reels, "saved").map((r) => r.code)).toEqual(["B2", "A1", "C3"]);
    expect(sortReels(reels, "date").map((r) => r.code)).toEqual(["B2", "A1", "C3"]);
    expect(sortReels(reels, "likes").map((r) => r.code)).toEqual(["B2", "A1", "C3"]);
  });

  it("a card's film strip is three clean frames, else the wide strip, never the contact sheet; its title the premise, else the caption, account or code", () => {
    expect(cardFrames(reel("X", { images: ["hook", "f1", "f2", "f3", "strip", "sheet"] }))).toEqual({ frames: ["f1", "f2", "f3"], wide: false });
    expect(cardFrames(reel("X", { images: ["hook", "strip"] }))).toEqual({ frames: ["strip"], wide: true });
    expect(cardFrames(reel("X", { images: ["hook", "sheet"] }))).toEqual({ frames: [], wide: false });
    expect(reelTitle(reel("X", { caption: "Pretend caption" }))).toBe("Pretend caption");
    expect(reelTitle(reel("X"))).toBe("X");
  });

  it("the synced library and an older import's picks become the same shape (no pictures)", () => {
    expect(fromSynced([{ code: "A1", premise: "p" }])).toEqual([{ code: "A1", premise: "p", url: "https://www.instagram.com/reel/A1/", images: [] }]);
    expect(fromPicks([{ code: "A1", url: "https://example.com/a", fit: 3 }])).toEqual([{ code: "A1", url: "https://example.com/a", fit: 3, images: [] }]);
  });
});

describe("the playbook, read with care", () => {
  it("keeps what it can read and leaves out the rest", () => {
    const p = readPlaybook({
      north: { title: "Pretend north", text: "t" },
      sections: [
        { id: "a", title: "Pretend A", rules: [{ rule: "r1", kind: "dont" }, { nope: 1 }], week: [{ day: "Tue", type: "x" }], cards: [{ name: "n", text: "t" }] },
        { title: "" },
        { id: "t", title: "Pretend table", table: { head: ["h"], rows: [["c", 2], "bad"] } },
        "nope",
      ],
    })!;
    expect(p.sections.map((s) => s.title)).toEqual(["Pretend A", "Pretend table"]);
    expect(p.sections[0].rules).toEqual([{ kind: "dont", rule: "r1", why: undefined }]);
    expect(p.sections[0].week).toEqual([{ day: "Tue", type: "x", what: "" }]);
    expect(p.sections[1].table).toEqual({ head: ["h"], rows: [["c", "2"]] });
  });

  it("nothing readable: none", () => {
    expect(readPlaybook(undefined)).toBeNull();
    expect(readPlaybook({ sections: "x" })).toBeNull();
    expect(readPlaybook([])).toBeNull();
  });
});
