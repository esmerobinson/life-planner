import {
  CONTENT_SPACE_KEY, CONTENT_TAB_KEY, CONTENT_TABS, rememberedSubTabs, rememberedTab, rememberTab, spaceOf, tabForSpace, tabOf,
} from "./contentNav";

beforeEach(() => localStorage.clear());

describe("the Content area's spaces and sub-tabs", () => {
  it("four spaces with the board's sub-tabs, in its order", () => {
    expect(CONTENT_TABS).toEqual(["today", "board", "schedule", "projects", "reellab", "creators", "inspo", "direction", "advice", "style", "coach"]);
    expect(spaceOf("projects")).toBe("make");
    expect(spaceOf("inspo")).toBe("study");
    expect(spaceOf("coach")).toBe("guide");
  });

  it("an old link's ?tab=todos is the Planner; a tab that isn't one is none", () => {
    expect(tabOf("todos")).toBe("board");
    expect(tabOf("nope")).toBeUndefined();
  });

  it("a fresh device opens on Today; then on the last tab", () => {
    expect(rememberedTab()).toBe("today");
    rememberTab("creators");
    expect(localStorage.getItem(CONTENT_TAB_KEY)).toBe("creators");
    expect(rememberedTab()).toBe("creators");
  });

  it("each space remembers its own last sub-tab; a space never seen opens on its first", () => {
    rememberTab("projects");
    rememberTab("style");
    expect(tabForSpace("make")).toBe("projects");
    expect(tabForSpace("guide")).toBe("style");
    expect(tabForSpace("study")).toBe("reellab");
  });

  it("a broken or foreign memory is ignored", () => {
    localStorage.setItem(CONTENT_SPACE_KEY, "{not json");
    expect(rememberedSubTabs()).toEqual({});
    localStorage.setItem(CONTENT_SPACE_KEY, JSON.stringify({ make: "coach", study: "inspo" }));
    expect(rememberedSubTabs()).toEqual({ study: "inspo" });
  });
});
