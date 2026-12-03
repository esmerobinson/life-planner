import type { ContentCard } from "../domain/content";
import { buildIndex, searchIndex } from "./search";

// Content cards in ⌘K search (content planning). Made-up cards only.
const today = "2026-12-01";
const card = (id: string, p: Partial<ContentCard> = {}): ContentCard => ({
  id, kind: "card", status: "on", title: `Pretend ${id}`, stage: "idea", createdAt: "2026-11-20", ...p,
});

describe("content cards in search", () => {
  it("found by title in Content (opening its panel), by notes in Notes; the Bin's are not found", () => {
    const index = buildIndex([], [], today, [], [
      card("lamp", { stage: "filmed", postDate: "2026-12-04", notes: "window light" }),
      card("gone", { status: "deleted", deletedAt: today }),
    ]);
    const byTitle = searchIndex(index, "lamp");
    expect(byTitle).toEqual([{ group: "content", total: 1, hits: [expect.objectContaining({ id: "lamp", tile: "content", meta: "Content · Filmed · Post Fri 4 Dec" })] }]);
    expect(byTitle[0].hits[0].open).toEqual({ panel: "lamp" });
    expect(searchIndex(index, "window")[0]).toMatchObject({ group: "notes", total: 1 });
    expect(searchIndex(index, "gone")).toEqual([]);
  });
});
