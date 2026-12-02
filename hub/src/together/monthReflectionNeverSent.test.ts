import { db } from "../data/db";
import { saveMonthReflection, saveWeeklyReview } from "../data/repo";
import { EMPTY_WEEKLY_REVIEW } from "../journal/weeklyReview";
import { sendToTogether } from "./sender";
import { clock, DEVICE, emptyDb, guardedFetch, journalDay, liveDays, liveNote, signedIn } from "./testKit";

// Monthly review (Esme's brief, 2 Dec 2026): her reflections are saved in the journal, sealed, and
// stay hers: nothing of them (the words, that she wrote any, the month) ever goes to Together, on
// the day she wrote them or any other. The letter itself is never stored, so it can't go either.
// Every request is recorded. Made-up words only.

beforeEach(emptyDb);

const DAY = "2026-12-02";
const FORBIDDEN = ["Pretend Vellowmarsh reflection", "Vellowmarsh", "month-reflection", "Monthly review", "reflection"];

it("a month's reflections never go to Together, alongside a day that does", async () => {
  const c = clock(`${DAY}T19:00:00`);
  const fake = await signedIn(c);
  const { jk } = await journalDay(DAY, { exercise: true, checkin: true });
  await saveMonthReflection(jk, DEVICE, { text: "Pretend Vellowmarsh reflection" }, { date: "2026-11-01", seen: [], submittedAt: null }, true);
  // A done weekly review the same day: its line goes, as it always has (the recorder is still on).
  await saveWeeklyReview(jk, DEVICE, { ...EMPTY_WEEKLY_REVIEW, proud: "Pretend proud" }, { date: "2026-11-30", seen: [], submittedAt: null }, true);
  const rec = guardedFetch(fake.fetch, () => FORBIDDEN, c.now);
  expect(await sendToTogether({ fetch: rec.fetch, now: c.now })).toMatchObject({ kind: "ok" });
  c.set("2026-12-03T09:00:00");
  expect(await sendToTogether({ fetch: rec.fetch, now: c.now })).toMatchObject({ kind: "ok" });
  expect(rec.violations).toEqual([]);
  // The day itself did go (so the recorder saw real sending).
  expect(liveNote(fake, DAY)).toContain("Weekly review done");
  expect(await db.journal.where("kind").equals("month-reflection").count()).toBe(1);
});

it("a day whose only Mental health work is a done reflection adds no Together day", async () => {
  const c = clock(`${DAY}T19:00:00`);
  const fake = await signedIn(c);
  const { jk } = await journalDay("2026-11-20", { exercise: true }); // an earlier day that does go
  await saveMonthReflection(jk, DEVICE, { text: "Pretend Vellowmarsh reflection" }, { date: "2026-11-01", seen: [], submittedAt: null }, true);
  const rec = guardedFetch(fake.fetch, () => FORBIDDEN, c.now);
  expect(await sendToTogether({ fetch: rec.fetch, now: c.now })).toMatchObject({ kind: "ok" });
  expect(rec.violations).toEqual([]);
  expect(liveNote(fake, "2026-11-20")).toBeTruthy();
  expect(liveNote(fake, DAY)).toBeUndefined();
  expect(liveDays(fake).map((d) => d.day)).toEqual(["2026-11-20"]);
});
