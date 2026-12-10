import { describe, expect, it } from "vitest";
import aliases from "./content/aliases.json";
import { BOOK, cachedLoad, loadChapter, loadEntry, loadGrammar, occurrencesOf } from "./content";

describe("portuguese content loader", () => {
  it("loads the annotated chapter", async () => {
    const ch = await loadChapter(2);
    expect(ch).not.toBeNull();
    expect(ch!.label).toBe("CAPÍTULO II");
    expect(ch!.paragraphs).toHaveLength(9);
    expect(ch!.pages).toEqual([5, 7]);
    expect(ch!.paragraphs.map((p) => p.words)).toEqual([23, 119, 34, 16, 58, 183, 72, 126, 95]);
    expect(ch!.paragraphs.map((p) => p.page)).toEqual([5, 5, 5, 5, 5, 5, 6, 6, 7]);
  });

  it("returns null for a chapter that is not annotated", async () => {
    expect(await loadChapter(148)).toBeNull();
  });

  it("tokens reproduce each paragraph's text (word counts match)", async () => {
    const ch = (await loadChapter(2))!;
    for (const p of ch.paragraphs) {
      const text = p.tokens.map((t) => t[0]).join("");
      expect(text.split(/\s+/).length).toBe(p.words);
    }
  });

  it("validates: every entry, phrase, why and grammar key resolves", async () => {
    const ch = (await loadChapter(2))!;
    const grammar = await loadGrammar();
    for (const p of ch.paragraphs) {
      for (const [text, entry, phrase, why] of p.tokens) {
        if (entry) expect(await loadEntry(entry), `entry ${entry} for "${text}"`).not.toBeNull();
        if (phrase) expect(await loadEntry(phrase), `phrase ${phrase}`).not.toBeNull();
        if (why) expect(ch.why[why], `why ${why}`).toBeTypeOf("string");
      }
    }
    for (const g of ch.grammar) expect(grammar[g.id], `grammar ${g.id}`).toBeDefined();
  });

  it("loads a verb entry with its form description (phase 1 key, through aliases)", async () => {
    const e = await loadEntry("põem#put");
    expect(e?.key).toBe("pôr#put");
    expect(e?.verb?.form).toContain("põem");
  });

  it("resolves aliases first", async () => {
    expect(aliases["old#x" as keyof typeof aliases]).toBeDefined();
    const via = await loadEntry("old#x");
    expect(via).not.toBeNull();
    expect(via).toEqual(await loadEntry("pôr#put"));
    expect(via!.key).toBe("pôr#put");
  });

  it("finds a word in the dictionary chunk of its first letter, accents stripped", async () => {
    expect((await loadEntry("criado#servant"))?.kind).toBe("word");
    expect((await loadEntry("é#is"))?.kind).toBe("verb");
    expect(await loadEntry("zzz#none")).toBeNull();
  });

  it("lists occurrences and the book totals", async () => {
    const occ = await occurrencesOf("criado#servant");
    expect(occ).toEqual([[2, 1]]);
    expect(await occurrencesOf("nope#x")).toEqual([]);
    expect(BOOK).toEqual({ chapters: 148, pages: 310, annotated: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20] });
  });
});

describe("cachedLoad", () => {
  it("drops a rejected load so the next attempt retries, and keeps a good one", async () => {
    const cache = new Map<string, Promise<string>>();
    let calls = 0;
    const load = () => (++calls === 1 ? Promise.reject(new Error("offline")) : Promise.resolve("ok"));
    await expect(cachedLoad(cache, "k", load)).rejects.toThrow("offline");
    await Promise.resolve();
    expect(await cachedLoad(cache, "k", load)).toBe("ok");
    expect(await cachedLoad(cache, "k", load)).toBe("ok");
    expect(calls).toBe(2);
  });
});
