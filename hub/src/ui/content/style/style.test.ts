import { readStyle, validHex } from "./style";

// Her style board as the import carries it (strategy/style.json minus evidence_pins). Made-up data only.
const STYLE = {
  updated: "2026-01-01",
  name: "Pretend look",
  line: "A pretend line",
  why: "Pretend why",
  palette: [
    { name: "Pretend red", hex: "#AA0000", role: "Pretend role", pin: "made-up-asset" },
    { name: "Pretend short", hex: "#0a0" },
    { name: "Pretend bad", hex: "red; background: url(x)" },
    { hex: "#123456" },
    "not a swatch",
  ],
  type: [
    { use: "Pretend titles", font: "Pretend Font", css: "'Pretend Font', serif", why: "Pretend why" },
    { use: "No font here" },
  ],
  motifs: ["pretend motif", 3, " "],
  materials: ["pretend paper"],
  light: ["pretend dusk"],
  apply: [{ where: "Pretend cover", how: "Pretend how" }, { where: "Only where" }, { how: "Only how" }],
  creators: [{ handle: "@made_up", take: "Pretend take", leave: "Pretend leave" }, { take: "no handle" }],
  dont: ["pretend don't"],
  next: ["pretend next"],
};

describe("readStyle (the style board, read with care)", () => {
  it("reads every part, leaving out what it can't read", () => {
    const s = readStyle(STYLE)!;
    expect(s.name).toBe("Pretend look");
    expect(s.line).toBe("A pretend line");
    expect(s.why).toBe("Pretend why");
    expect(s.updated).toBe("2026-01-01");
    expect(s.palette).toEqual([
      { name: "Pretend red", hex: "#aa0000", role: "Pretend role" },
      { name: "Pretend short", hex: "#00aa00" },
      { name: "Pretend bad" },
      { name: "#123456", hex: "#123456" },
    ]);
    expect(s.type).toEqual([{ use: "Pretend titles", font: "Pretend Font", why: "Pretend why" }]);
    expect(s.motifs).toEqual(["pretend motif"]);
    expect(s.materials).toEqual(["pretend paper"]);
    expect(s.light).toEqual(["pretend dusk"]);
    expect(s.apply).toEqual([{ where: "Pretend cover", how: "Pretend how" }, { where: "Only where", how: "" }, { where: "", how: "Only how" }]);
    expect(s.creators).toEqual([{ handle: "@made_up", take: "Pretend take", leave: "Pretend leave" }]);
    expect(s.dont).toEqual(["pretend don't"]);
    expect(s.next).toEqual(["pretend next"]);
  });

  it("no style, or nothing in it it can read: null", () => {
    for (const raw of [undefined, null, "style", [], {}, { palette: "no", motifs: 4 }]) expect(readStyle(raw)).toBeNull();
  });

  it("a style with only lists still shows", () => {
    expect(readStyle({ dont: ["pretend"] })?.dont).toEqual(["pretend"]);
  });
});

describe("validHex (a swatch's colour)", () => {
  it("takes #rgb and #rrggbb (any case), as #rrggbb lower case", () => {
    expect(validHex("#ABC")).toBe("#aabbcc");
    expect(validHex("#a1B2c3")).toBe("#a1b2c3");
    expect(validHex(" #a1b2c3 ")).toBe("#a1b2c3");
  });
  it("refuses anything else (never put in a style as it is)", () => {
    for (const v of ["a1b2c3", "#a1b2c", "#a1b2c3d4", "#ggg", "red", "#fff;color:red", "url(x)", 5, null, undefined]) expect(validHex(v)).toBeUndefined();
  });
});
