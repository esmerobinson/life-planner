import { describe, expect, it } from "vitest";

declare const process: { cwd(): string };
declare function require(id: string): { readFileSync(p: string, enc: string): string; resolve(...p: string[]): string };
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const portuguese: string = readFileSync(resolve(process.cwd(), "src/styles/portuguese.css"), "utf8");

type Spec = [number, number, number];

/** Specificity (ids, classes/attributes/pseudo-classes, types) of one simple selector list item. */
function specificity(sel: string): Spec {
  const s = sel.replace(/\[[^\]]*\]/g, ".a");
  const ids = (s.match(/#[\w-]+/g) ?? []).length;
  const cls = (s.match(/\.[\w-]+|:(?!:)[a-z-]+/g) ?? []).length;
  const types = (s.match(/(^|[\s>+~])[a-z][\w-]*/g) ?? []).length;
  return [ids, cls, types];
}
const beats = (a: Spec, b: Spec) => (a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2]);

function selectorsContaining(css: string, part: string): string[] {
  const out: string[] = [];
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g))
    for (const s of m[1].split(",").map((x) => x.trim())) if (s.includes(part)) out.push(s);
  return out;
}

describe("Portuguese reader word buttons (they carry aria-pressed)", () => {
  const pill = specificity("button[aria-pressed]");
  const pressed = specificity('button[aria-pressed="true"]');

  it("computes specificity sensibly", () => {
    expect(pill).toEqual([0, 1, 1]);
    expect(pressed).toEqual([0, 1, 1]);
  });

  it("every word-button rule beats the app-wide pill and its pressed fill", () => {
    const sels = [".pt-word", ".pt-common", ".pt-phrase", "button.sel"].flatMap((p) => selectorsContaining(portuguese, p));
    expect(sels.length).toBeGreaterThanOrEqual(8);
    for (const sel of sels) {
      expect(beats(specificity(sel), pill), `${sel} vs pill`).toBe(true);
      expect(beats(specificity(sel), pressed), `${sel} vs pressed`).toBe(true);
    }
  });

  it("the selected pink also survives hover", () => {
    expect(selectorsContaining(portuguese, "button.sel:hover")).toHaveLength(1);
  });
});
