import { STICKERS } from "./catalogue";
import { STICKER_GROUPS, codeOf, groupOf, labelOf, tiltOf } from "./stickerLabels";

const byKey = (k: string) => STICKERS.find((s) => s.key === k)!;

describe("the Stickers page's labels", () => {
  it("puts every sticker in one of the page's groups, none left over", () => {
    const keys = new Set(STICKER_GROUPS.map((g) => g.key));
    for (const s of STICKERS) expect(keys.has(groupOf(s))).toBe(true);
    // Every group the page lists has at least one sticker.
    for (const g of STICKER_GROUPS) expect(STICKERS.some((s) => groupOf(s) === g.key)).toBe(true);
  });

  it("labels every sticker plainly, in a palette colour (never the magenta fallback)", () => {
    for (const s of STICKERS) {
      const l = labelOf(s);
      expect(l.top.length).toBeGreaterThan(0);
      expect(l.big.length).toBeGreaterThan(0);
      expect(l.big.length).toBeLessThanOrEqual(5);
      expect(l.unit.length).toBeGreaterThan(0);
      expect(l.colour).toMatch(/^#[0-9a-f]{6}$/);
      expect(l.colour).not.toBe("#ff00ff");
    }
  });

  it("says what a to-do sticker is for: the area, the count, and the area's colour (Writing: pink, as its tile)", () => {
    const writing = STICKERS.find((s) => s.rule.source === "todos:writing" && s.rule.at === 10)!;
    expect(labelOf(writing)).toEqual({ top: "Writing", big: "10", unit: "to-dos", colour: "#ef8fb1" });
    const first = STICKERS.find((s) => s.rule.source === "todos:mind" && s.rule.at === 1)!;
    expect(labelOf(first).unit).toBe("to-do");
    expect(groupOf(byKey("cleared-writing"))).toBe("cleared");
  });

  it("tilts an earned sticker the same way every visit, a little", () => {
    for (const s of STICKERS) {
      expect(tiltOf(s.key)).toBe(tiltOf(s.key));
      expect(Math.abs(tiltOf(s.key))).toBeLessThanOrEqual(6);
    }
    expect(codeOf(STICKERS[0]!)).toBe("#001");
  });
});
