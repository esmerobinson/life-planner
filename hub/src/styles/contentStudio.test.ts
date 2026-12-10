import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// The Content area's look (the claude.ai board's) (10 Dec 2026): its fonts are bundled, never fetched, and
// every rule is scoped to Content (.cs, .content-peek) so nothing leaks into other areas.
const here = resolve(__dirname);
const css = readFileSync(resolve(here, "contentStudio.css"), "utf8");

describe("the Content studio look", () => {
  it("loads nothing from another site: every font is a local woff2 that exists, with its OFL licence beside it", () => {
    expect(css).not.toMatch(/https?:\/\//);
    const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThanOrEqual(11);
    for (const u of urls) {
      expect(u).toMatch(/^\.\.\/assets\/fonts\/content\/[a-z0-9-]+\.woff2$/);
      expect(existsSync(resolve(here, u))).toBe(true);
    }
    for (const f of ["unifrakturmaguntia", "librecaslontext", "cormorantsc"]) {
      expect(readFileSync(resolve(here, `../assets/fonts/content/OFL-${f}.txt`), "utf8")).toContain("SIL Open Font License");
    }
  });

  it("every rule is scoped to Content (.cs or .content-peek), apart from @font-face", () => {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@font-face\s*\{[^}]*\}/g, "");
    const selectors = [...body.matchAll(/([^{}@]+)\{[^{}]*\}/g)].map((m) => m[1].trim()).filter((s) => s && !/^(from|to|\d+%)$/.test(s));
    for (const group of selectors) {
      // Commas inside :where()/:is() don't split a selector.
      let depth = 0;
      const parts = [""];
      for (const ch of group) {
        if (ch === "(") depth++;
        if (ch === ")") depth--;
        if (ch === "," && depth === 0) parts.push("");
        else parts[parts.length - 1] += ch;
      }
      for (const sel of parts.map((x) => x.trim())) {
        expect(sel, sel).toMatch(/^((\.is-phone )?\.(cs|content-peek)\b|:where\(\.cs, \.content-peek\) )/);
      }
    }
  });
});
