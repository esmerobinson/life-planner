import { describe, expect, it } from "vitest";
import { buildIndex, searchIndex } from "./search";
import type { Dream, Goal } from "../domain/types";

const TODAY = "2026-11-25";
const goal: Goal = { id: "g", title: "Pretend goal", areaId: "art", kind: "practice", milestones: [], createdAt: TODAY, ifThen: [{ id: "p", if: "it drizzles", then: "sketch indoors" }] };
const dream: Dream = { id: "d", kind: "dream", title: "Pretend lighthouse dream", why: "A pretend harbour line", areaId: "mind", milestones: [], createdAt: TODAY };

describe("search, goals v2", () => {
  it("finds a goal by its if-then plans, and dreams in their own group (opening the Dream board)", () => {
    const index = buildIndex([], [goal], TODAY, [], [], [dream]);
    expect(searchIndex(index, "drizzles").map((g) => [g.group, g.hits.map((h) => h.title)])).toEqual([["goals", ["Pretend goal"]]]);
    const dreams = searchIndex(index, "lighthouse");
    expect(dreams.map((g) => g.group)).toEqual(["dreams"]);
    expect(dreams[0]!.hits[0]!.open).toEqual({ path: "/dreams" });
  });
});
