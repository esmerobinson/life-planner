import { GOOD_CARD, INVALID_CONTENT, VALID_CONTENT } from "../../../sync/shared/contentRows";
import {
  boardColumns, cardFromBrief, cardFromPick, cardFromPlannerPost, plannerCardId, lateCards, monthReview, postedLog, readReelLabExport, scheduleWeeks, shiftMonth,
  stageOfBrief, stagePatch, undatedScheduled, unplannedCards, validContent, type ContentCard,
} from "./content";

// Made-up cards only (the repo is public). 1 Dec 2026 is a Tuesday.
const today = "2026-12-01";
const card = (id: string, p: Partial<ContentCard> = {}): ContentCard => ({
  id, kind: "card", status: "on", title: `Pretend ${id}`, stage: "idea", createdAt: "2026-11-20", ...p,
});

describe("content rows: the same rules as the sync Worker", () => {
  it.each(VALID_CONTENT)("accepts %s", (_name, row) => {
    expect(validContent(row)).toBe(true);
  });
  it.each(INVALID_CONTENT)("refuses %s", (_name, row) => {
    expect(validContent(row)).toBe(false);
  });
  it("refuses an id over 128 characters", () => {
    expect(validContent({ ...GOOD_CARD, id: "x".repeat(129) })).toBe(false);
  });
});

describe("the Board", () => {
  it("puts each live card in its stage's column: dated first (soonest), then the rest oldest first; the Bin's are left out", () => {
    const cols = boardColumns([
      card("late-made", { createdAt: "2026-11-25" }),
      card("early-made", { createdAt: "2026-11-10" }),
      card("dated-fri", { postDate: "2026-12-04" }),
      card("dated-tue", { postDate: "2026-12-01", postTime: "18:00" }),
      card("filmed", { stage: "filmed" }),
      card("binned", { status: "deleted", deletedAt: today }),
    ]);
    expect(cols.idea.map((c) => c.id)).toEqual(["dated-tue", "dated-fri", "early-made", "late-made"]);
    expect(cols.filmed.map((c) => c.id)).toEqual(["filmed"]);
    expect(cols.posted).toEqual([]);
  });

  it("moving to Posted notes the day it went out (its post day, else today); moving back clears it", () => {
    expect(stagePatch(card("a"), "posted", today)).toEqual({ stage: "posted", postedOn: today });
    expect(stagePatch(card("a", { postDate: "2026-11-27" }), "posted", today)).toEqual({ stage: "posted", postedOn: "2026-11-27" });
    expect(stagePatch(card("a", { stage: "posted", postedOn: "2026-11-27" }), "edited", today)).toEqual({ stage: "edited", postedOn: undefined });
  });
});

describe("the Posting schedule", () => {
  it("shows 4 weeks from this Monday: every Tue and Fri from today on, plus any other day with a card", () => {
    const weeks = scheduleWeeks([card("sun", { postDate: "2026-12-06" }), card("past", { postDate: "2026-11-30" })], today);
    expect(weeks.map((w) => w.monday)).toEqual(["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"]);
    expect(weeks[0].days.map((d) => [d.date, d.slot, d.cards.map((c) => c.id)])).toEqual([
      ["2026-12-01", true, []],
      ["2026-12-04", true, []],
      ["2026-12-06", false, ["sun"]],
    ]);
    expect(weeks[1].days.map((d) => d.date)).toEqual(["2026-12-08", "2026-12-11"]);
  });

  it("a posted card shows on the day it went out", () => {
    const weeks = scheduleWeeks([card("p", { stage: "posted", postDate: "2026-12-04", postedOn: "2026-12-05" })], today);
    expect(weeks[0].days.find((d) => d.date === "2026-12-05")?.cards.map((c) => c.id)).toEqual(["p"]);
    expect(weeks[0].days.find((d) => d.date === "2026-12-04")?.cards).toEqual([]);
  });

  it("not posted on its day: late; scheduled with no day; cards she can still plan", () => {
    const cards = [
      card("late", { stage: "edited", postDate: "2026-11-27" }),
      card("went", { stage: "posted", postDate: "2026-11-27", postedOn: "2026-11-27" }),
      card("queued", { stage: "scheduled" }),
      card("idea"),
      card("dated", { postDate: "2026-12-04" }),
    ];
    expect(lateCards(cards, today).map((c) => c.id)).toEqual(["late"]);
    expect(undatedScheduled(cards).map((c) => c.id)).toEqual(["queued"]);
    expect(unplannedCards(cards).map((c) => c.id).sort()).toEqual(["idea", "queued"]);
  });

  it("the Posted log is newest first", () => {
    const cards = [
      card("a", { stage: "posted", postedOn: "2026-11-03" }),
      card("b", { stage: "posted", postedOn: "2026-11-27" }),
      card("c", { stage: "edited" }),
    ];
    expect(postedLog(cards).map((c) => c.id)).toEqual(["b", "a"]);
  });

  it("the monthly review: what went out, posting days used, what's planned and what's in the pipe", () => {
    const cards = [
      card("tue", { stage: "posted", postedOn: "2026-12-01" }),
      card("sat", { stage: "posted", postedOn: "2026-12-05" }),
      card("nov", { stage: "posted", postedOn: "2026-11-27" }),
      card("planned", { stage: "filmed", postDate: "2026-12-11" }),
      card("next-month", { stage: "scripted", postDate: "2027-01-05" }),
      card("idea"),
    ];
    const r = monthReview(cards, "2026-12", today);
    expect(r.posted.map((c) => c.id)).toEqual(["tue", "sat"]);
    // December 2026: Tuesdays 1, 8, 15, 22, 29 and Fridays 4, 11, 18, 25.
    expect(r.slots).toBe(9);
    expect(r.slotsUsed).toBe(1);
    expect(r.planned.map((c) => c.id)).toEqual(["planned"]);
    expect(r.pipeline).toEqual({ idea: 1, scripted: 1, filmed: 1, edited: 0, scheduled: 0 });
    expect(monthReview(cards, "2026-11", today).posted.map((c) => c.id)).toEqual(["nov"]);
  });

  it("months step across a year", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
  });
});

describe("Reel Lab", () => {
  const file = (p: Record<string, unknown> = {}) => ({
    format: "esmeworld-reellab",
    version: 1,
    exportedAt: "2026-12-01T10:00:00Z",
    boardUrl: "https://example.com/pretend-board",
    briefs: [
      { id: "I-901", title: "  Pretend lamp build ", status: "scripted", pillar: "Make", formats: ["Reveal", ""], targetPost: "2026-12-08", concept: "A pretend lamp.", posted: { url: null } },
      { id: "I-902", title: "", status: "idea" },
      { id: "I-901", title: "A repeat", status: "idea" },
    ],
    picks: [
      { code: "PRETEND01", url: "https://example.com/reel/PRETEND01", account: "@pretend_maker", premise: "Someone builds a lamp.", fit: 4, take: "Do it with a projector" },
      { code: "PRETEND02", url: "http://example.com/not-https", fit: 9 },
      { nope: true },
    ],
    ...p,
  });

  it("reads the export: tidied, the unusable entries left out and counted", () => {
    const r = readReelLabExport(file(), today);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.skipped).toBe(3);
    expect(r.snapshot).toMatchObject({ id: "reellab", kind: "reellab", importedAt: today, boardUrl: "https://example.com/pretend-board" });
    expect(r.snapshot.briefs).toEqual([
      { id: "I-901", title: "Pretend lamp build", status: "scripted", pillar: "Make", formats: ["Reveal"], targetPost: "2026-12-08", concept: "A pretend lamp." },
    ]);
    expect(r.snapshot.picks[1]).toEqual({ code: "PRETEND02" });
    expect(validContent(r.snapshot)).toBe(true);
  });

  it("refuses a file that isn't an export (or a version it doesn't know)", () => {
    expect(readReelLabExport({ app: "life-hub" }, today).ok).toBe(false);
    expect(readReelLabExport(file({ version: 2 }), today).ok).toBe(false);
    expect(readReelLabExport(file({ briefs: "none" }), today).ok).toBe(false);
    expect(readReelLabExport(null, today).ok).toBe(false);
  });

  it("keeps at most 100 briefs and 200 picks, every text cut to its limit", () => {
    const r = readReelLabExport(
      file({
        briefs: Array.from({ length: 120 }, (_, i) => ({ id: `I-${i}`, title: "t".repeat(300), status: "idea", concept: "c".repeat(5000) })),
        picks: Array.from({ length: 250 }, (_, i) => ({ code: `P${i}`, premise: "p".repeat(900) })),
      }),
      today,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.snapshot.briefs).toHaveLength(100);
    expect(r.snapshot.picks).toHaveLength(200);
    expect(r.skipped).toBe(70);
    expect(r.snapshot.briefs[0].title).toHaveLength(200);
    expect(validContent(r.snapshot)).toBe(true);
  });

  it("a brief's status becomes the stage (parked and anything new: Idea)", () => {
    expect(stageOfBrief("Scripted")).toBe("scripted");
    expect(stageOfBrief("parked")).toBe("idea");
    expect(stageOfBrief("re-cut")).toBe("idea");
  });

  it("Make it a card from a brief: its stage, its concept as notes, its target day only when still to come", () => {
    const b = { id: "I-901", title: "Pretend lamp build", status: "scripted", targetPost: "2026-12-08", concept: "A pretend lamp." };
    expect(cardFromBrief(b, today)).toEqual({ title: "Pretend lamp build", stage: "scripted", from: { kind: "brief", ref: "I-901" }, postDate: "2026-12-08", notes: "A pretend lamp." });
    expect(cardFromBrief({ ...b, targetPost: "2026-11-29" }, today)).not.toHaveProperty("postDate");
    expect(cardFromBrief({ ...b, status: "posted", targetPost: "2026-11-29", postedUrl: "https://example.com/p" }, today)).toMatchObject({
      stage: "posted", postDate: "2026-11-29", postedUrl: "https://example.com/p",
    });
  });

  it("Make it a card from a starred reel: an Idea with the reel as its link", () => {
    expect(cardFromPick({ code: "PRETEND01", url: "https://example.com/reel/PRETEND01", account: "@pretend_maker", premise: "Someone builds a lamp.", take: "Projector" })).toEqual({
      title: "Someone builds a lamp. (@pretend_maker)",
      stage: "idea",
      from: { kind: "pick", ref: "PRETEND01" },
      link: "https://example.com/reel/PRETEND01",
      notes: "Projector",
    });
    expect(cardFromPick({ code: "PRETEND02" }).title).toBe("PRETEND02");
  });

  it("reads the Planner's posts when the export has them: tidied, duplicates and unusable ones left out", () => {
    const r = readReelLabExport(file({
      posts: [
        { id: "p000pretend1", title: " Pretend tarot box ", status: "Filmed", date: "2026-12-04", notes: "Batch with the lamp", hook: "you won't guess", pillar: "Make" },
        { id: "p000pretend2", title: "Pretend gravy", status: "Idea", date: "" },
        { id: "p000pretend1", title: "A repeat", status: "Idea" },
        { id: "bad id!", title: "Pretend", status: "Idea" },
        { id: "p000pretend3", title: "", status: "Idea" },
      ],
    }), today);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.posts).toEqual([
      { id: "p000pretend1", title: "Pretend tarot box", stage: "filmed", date: "2026-12-04", notes: "Batch with the lamp", hook: "you won't guess" },
      { id: "p000pretend2", title: "Pretend gravy", stage: "idea" },
    ]);
    expect(r.skipped).toBe(6); // 3 from the briefs and picks above, 3 posts
    // An export without posts (an older exporter) is fine.
    const older = readReelLabExport(file(), today);
    expect(older.ok && older.posts).toEqual([]);
  });

  it("a Planner post becomes a card with an id from the post's (so it is never made twice, on any device)", () => {
    expect(plannerCardId("p000pretend1")).toBe("rlp-p000pretend1");
    expect(cardFromPlannerPost({ id: "p000pretend1", title: "Pretend tarot box", stage: "filmed", date: "2026-12-04", notes: "Batch with the lamp", hook: "you won't guess" })).toEqual({
      id: "rlp-p000pretend1", title: "Pretend tarot box", stage: "filmed", postDate: "2026-12-04",
      notes: "Hook: you won't guess\nBatch with the lamp", from: { kind: "planner", ref: "p000pretend1" },
    });
  });

  it("refuses an export too big to sync as one row (review M2)", () => {
    const big = Array.from({ length: 100 }, (_, i) => ({
      id: `I-${i}`, title: "t".repeat(200), status: "idea", concept: "c".repeat(1200), postedUrl: `https://example.com/${"u".repeat(1900)}`,
      formats: Array(12).fill("f".repeat(80)), inspiredBy: Array(8).fill("@".repeat(80)),
    }));
    const picks = Array.from({ length: 200 }, (_, i) => ({ code: `P${i}`, url: `https://example.com/${"u".repeat(1900)}`, premise: "p".repeat(600), take: "t".repeat(600) }));
    const r = readReelLabExport(file({ briefs: big, picks }), today);
    expect(r).toEqual({ ok: false, reason: "tooBig" });
  });
});
