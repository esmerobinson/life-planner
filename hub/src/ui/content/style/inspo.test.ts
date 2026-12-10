import { inspoImageUrl, parseInspoFile, validInspoFile } from "./inspo";

// The moodboard's list on the Mac (esmeworld/inspo.json, written by the exporter). Made-up data only.
const FILE = {
  version: 1,
  exportedAt: "2026-12-10T10:00:00Z",
  pins: [
    { id: "p1", file: "pin_1.jpg", board: "Pretend board", link: "https://www.pinterest.com/pin/1/", mood: true },
    { id: "p2", file: "pin_2.png", board: "Pretend board", mood: false },
    { id: "p3", file: "pin_3.webp", link: "http://example.com/not-https", mood: "yes" },
    { id: "p4", file: "pin_4.jpg", link: "javascript:alert(1)", mood: true },
    { id: "p1", file: "pin_1.jpg", mood: true },
    { id: "bad id!", file: "pin_5.jpg" },
    { id: "p6", file: "../outside.jpg" },
    { id: "p7", file: "notes.txt" },
    { id: "p8", file: ".hidden.jpg" },
    "not a pin",
  ],
};

describe("parseInspoFile", () => {
  it("keeps pins with a safe id and picture name; https links only; mood only when true", () => {
    const r = parseInspoFile(JSON.stringify(FILE));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file.exportedAt).toBe("2026-12-10T10:00:00Z");
    expect(r.file.pins).toEqual([
      { id: "p1", file: "pin_1.jpg", board: "Pretend board", link: "https://www.pinterest.com/pin/1/", mood: true },
      { id: "p2", file: "pin_2.png", board: "Pretend board", mood: false },
      { id: "p3", file: "pin_3.webp", mood: false },
      { id: "p4", file: "pin_4.jpg", mood: true },
    ]);
  });

  it("refuses what isn't the file, never throws", () => {
    for (const text of ["{not json", "[]", JSON.stringify({ version: 2, pins: [] }), JSON.stringify({ version: 1 })]) {
      expect(parseInspoFile(text).ok).toBe(false);
    }
  });
});

describe("validInspoFile and inspoImageUrl", () => {
  it("a plain picture name only, as the Mac app serves", () => {
    for (const ok of ["pin_1.jpg", "a.JPEG", "x-y.png", "z.webp"]) expect(validInspoFile(ok)).toBe(true);
    for (const bad of ["", ".jpg", "../a.jpg", "a/b.jpg", "a.gif", "a.jpg.txt", "a b.jpg", "a%2F.jpg", `${"a".repeat(100)}.jpg`]) expect(validInspoFile(bad)).toBe(false);
  });
  it("is served from the Mac app's reel-lab-files", () => {
    expect(inspoImageUrl("pin_1.jpg")).toBe("/reel-lab-files/inspo/pin_1.jpg");
  });
});
