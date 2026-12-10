import { db } from "../data/db";
import { saveMonthReflection, saveWeeklyReview, weeklyReviewDoneDays, reviewDoneDays } from "../data/repo";
import { EMPTY_WEEKLY_REVIEW } from "../journal/weeklyReview";
import { confirmedDevice, keyFor } from "../test/journalKey";
import { clock, emptyDb } from "../together/testKit";
import { letterParagraphs, plainText } from "./monthWords";
import { readMonthLetter } from "./readMonth";

// Fix round 2, I1 (the reviewer's repro): a done monthly reflection is Mental health work on its
// day, but never a "weekly review" in the letter. Made-up words only.

const MAC = "device-pretend-mac-01";
beforeEach(async () => {
  await emptyDb();
  await db.farm.clear();
});

async function key() {
  const jk = await keyFor("fake-journal-read-month");
  await confirmedDevice(db, jk);
  return jk;
}

it("Done on November's reflections on 2 Dec: December's letter has a mental health day, and no weekly review", async () => {
  clock("2026-12-02T10:00:00");
  const jk = await key();
  await saveMonthReflection(jk, MAC, { text: "Pretend November" }, { date: "2026-11-01", seen: [], submittedAt: null }, true);
  expect([...(await reviewDoneDays(jk))]).toEqual(["2026-12-02"]); // still Mental health work
  expect([...(await weeklyReviewDoneDays(jk))]).toEqual([]);
  const f = await readMonthLetter("2026-12", jk);
  expect(f.journal).toMatchObject({ mentalHealthDays: ["2026-12-02"], weeklyReviews: 0, cards: 0 });
  const text = letterParagraphs(f).map(plainText).join(" ");
  expect(text).toContain("You did mental health work on 1 day.");
  expect(text).not.toMatch(/weekly review/);
});

it("a weekly review and a reflection on the same day: 1 weekly review, 1 day", async () => {
  clock("2026-12-02T10:00:00");
  const jk = await key();
  await saveMonthReflection(jk, MAC, { text: "Pretend November" }, { date: "2026-11-01", seen: [], submittedAt: null }, true);
  await saveWeeklyReview(jk, MAC, { ...EMPTY_WEEKLY_REVIEW, proud: "Pretend proud" }, { date: "2026-11-30", seen: [], submittedAt: null }, true);
  const f = await readMonthLetter("2026-12", jk);
  expect(f.journal).toMatchObject({ mentalHealthDays: ["2026-12-02"], weeklyReviews: 1 });
});
