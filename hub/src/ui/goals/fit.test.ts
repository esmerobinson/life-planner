import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CARD_MICRO, CARD_SLIM, phoneLayout, phoneMainHeight } from "./fit";

const SE = phoneMainHeight({ w: 375, h: 667, safeTop: 20, safeBottom: 0 });
const PRO = phoneMainHeight({ w: 390, h: 844, safeTop: 47, safeBottom: 34 });
const SMALL = phoneMainHeight({ w: 320, h: 568, safeTop: 20, safeBottom: 0 });

describe("the phone's fit (review N2)", () => {
  it("4 focus goals + 1 other: every card keeps its band and status line at 375×667 and 390×844", () => {
    const se = phoneLayout(SE, 4, 1);
    expect(se.card).toBeGreaterThanOrEqual(CARD_SLIM);
    expect(se.tight).toBe(false);
    expect(se.fold).toBe(true); // at 375×667 the one strip folds to give the cards room
    const pro = phoneLayout(PRO, 4, 1);
    expect(pro).toMatchObject({ fold: false, tight: false });
    expect(pro.card).toBeGreaterThanOrEqual(CARD_SLIM);
  });

  it("4 + 12 folds the other goals; the cards still fit", () => {
    for (const h of [SE, PRO]) {
      const l = phoneLayout(h, 4, 12);
      expect(l.fold).toBe(true);
      expect(l.card).toBeGreaterThanOrEqual(CARD_SLIM);
    }
  });

  it("320×568 with 4 + 12: tight (headings hidden visually), cards at their micro size", () => {
    const l = phoneLayout(SMALL, 4, 12);
    expect(l).toMatchObject({ fold: true, tight: true });
    expect(l.card).toBeGreaterThanOrEqual(CARD_MICRO);
  });

  it("600×500 (a wide phone): four cards go two across, so they fit without tightening", () => {
    const h = phoneMainHeight({ w: 600, h: 500, safeTop: 0, safeBottom: 0 });
    expect(phoneLayout(h, 4, 1, 600).tight).toBe(false);
    expect(phoneLayout(h, 4, 1, 600).card).toBeGreaterThanOrEqual(CARD_SLIM);
  });

  it("few goals never fold or tighten", () => {
    expect(phoneLayout(SE, 1, 3)).toMatchObject({ fold: false, tight: false });
    expect(phoneLayout(SE, 0, 5)).toMatchObject({ fold: false, tight: false });
  });
});

describe("the phone's slim card rules are not overridden (review N2)", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles/goalsV2.css"), "utf8");
  it("the slim and micro tiers come after the plain phone rules, with one more class", () => {
    const plain = Math.max(css.indexOf(".gv2.is-phone .gv2-band {"), css.indexOf(".gv2.is-phone .gv2-body {"));
    const slim = css.indexOf("@container gv2card (max-height: 110px)");
    const micro = css.indexOf("@container gv2card (max-height: 60px)");
    expect(plain).toBeGreaterThan(0);
    expect(slim).toBeGreaterThan(plain);
    expect(micro).toBeGreaterThan(slim);
    expect(css.slice(slim, micro)).toContain(".gv2 .gv2-card.gv2-card .gv2-band {");
    expect(css.slice(slim, micro)).toContain(".gv2 .gv2-card.gv2-card .gv2-body {");
  });
  it("fix round 3: the item panel's goal picker can't widen the panel; the phone strip shows its deadline chip", () => {
    expect(css).toMatch(/\.gv2-goal-pick select \{\s*width: 100%;/);
    expect(css).toMatch(/\.gv2-goal-pick > span,\s*\.gv2-goal-pick select \{\s*min-width: 0;\s*max-width: 100%;/);
    expect(css).not.toMatch(/\.gv2\.is-phone \.gv2-strip-foot \{\s*display: none;/);
  });

  it("fix round 3: drops are measured classes in the design's order, not guessed heights", () => {
    const order = [".d1 .gv2-ifthen-full", ".d2 .gv2-checkpoint", ".d3 .gv2-drop-chips", ".d4 .gv2-drop-overall", ".d5 .gv2-ifthen", ".d6 .gv2-feed"];
    const at = order.map((sel) => css.indexOf(`.gv2-card${sel}`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(css).not.toMatch(/@container gv2card \(max-height: (560|440|360|300|230)px\)/);
  });

  it("fix round 4: a shelf takes its content's height, so it can't use size containment (that makes an auto height 0) or hide strip parts by height", () => {
    const shelf = css.slice(css.indexOf(".gv2-shelf {"), css.indexOf("}", css.indexOf(".gv2-shelf {")));
    expect(shelf).not.toMatch(/container:[^;]*\/\s*size/);
    expect(css).not.toMatch(/@container gv2shelf/);
  });

  it("on the phone the shelves take only their own height", () => {
    expect(css).toMatch(/\.gv2\.is-phone \.gv2-shelves \{\s*flex: none;/);
  });
});
