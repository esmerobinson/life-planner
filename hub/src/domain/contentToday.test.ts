import { dailyTip, nextToFilm, playbookRules, weekSlots } from "./contentToday";
import type { ContentCard } from "./content";

// Made-up cards only. Thursday 10 December 2026.
const today = "2026-12-10";
const card = (id: string, p: Partial<ContentCard> = {}): ContentCard => ({
  id, kind: "card", status: "on", title: `Pretend ${id}`, stage: "idea", createdAt: "2026-11-20", ...p,
});

describe("Content > Today", () => {
  it("next to film: the soonest planned card not posted yet", () => {
    const cards = [
      card("later", { postDate: "2026-12-17" }),
      card("soon", { postDate: "2026-12-15" }),
      card("past", { postDate: "2026-12-01" }),
      card("gone", { postDate: "2026-12-11", stage: "posted" }),
      card("binned", { postDate: "2026-12-11", status: "deleted" }),
    ];
    expect(nextToFilm(cards, today)?.id).toBe("soon");
  });

  it("with nothing planned: the first card with a shot list that isn't edited yet; else none", () => {
    expect(nextToFilm([card("a"), card("b", { shots: [{ id: "s", shot: "x" }] })], today)?.id).toBe("b");
    expect(nextToFilm([card("c", { stage: "edited", shots: [{ id: "s", shot: "x" }] })], today)).toBeUndefined();
  });

  it("this week's posting days (Tue and Thu) with their cards, posted ones on the day they went out", () => {
    const slots = weekSlots([card("tue", { postDate: "2026-12-08", stage: "posted", postedOn: "2026-12-08" }), card("thu", { postDate: "2026-12-10" }), card("fri", { postDate: "2026-12-11" })], today);
    expect(slots.map((s) => [s.date, s.cards.map((c) => c.id)])).toEqual([["2026-12-08", ["tue"]], ["2026-12-10", ["thu"]]]);
  });

  it("a tip a day from the playbook's rules (the same all day, read with care)", () => {
    const pb = { sections: [{ rules: [{ rule: "Pretend rule one" }, { rule: " " }, "x"] }, { rules: [{ rule: "Pretend rule two" }] }, "x"] };
    expect(playbookRules(pb)).toEqual(["Pretend rule one", "Pretend rule two"]);
    const a = dailyTip(pb, today);
    expect(a).toBe(dailyTip(pb, today));
    expect(dailyTip(pb, "2026-12-11")).not.toBe(a);
    expect(dailyTip(undefined, today)).toBeUndefined();
  });
});
