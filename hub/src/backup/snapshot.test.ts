import { readFileSync } from "node:fs";
import { db } from "../data/db";
import {
  addFreeform, addMorningPhoto, cardRef, deleteFreeform, fileInboxEntry, finishMorningPage, importExerciseCards, logExerciseEntry, newTriggerId, readExerciseCards, saveExerciseDraft, saveLearned, saveMonthReflection,
  saveMorningDraft, saveNote, saveSharePrivate, saveTherapySession, saveTrigger, saveWeeklyReview, saveWeekReview, shareId, submitExerciseEntry,
} from "../data/repo";
import { journalId } from "../data/validate";
import { exerciseCardIdKey, journalAad, sealJson } from "../journal/crypto";
import { EMPTY_WEEK_REVIEW } from "../journal/routine";
import { newItem } from "../journal/therapy";
import { newTrigger } from "../journal/triggers";
import { EMPTY_WEEKLY_REVIEW } from "../journal/weeklyReview";
import { claudeFreeformId } from "../inbox/drop";
import { parseCardFile } from "../journal/exercise";
import { FAKE_CARD_FILE_KINDS } from "../test/exerciseCards";
import { keyFor } from "../test/journalKey";
import { clock, DEVICE, emptyDb, highlightOn, journalDay, type Clock } from "../together/testKit";
import { readBackup } from "./format";
import { buildBackup, wordsFrom } from "./snapshot";

// The exercise backup holds finished workbook exercises and Freeform work, and nothing else she
// writes, however it is filed. Made-up words only; every forbidden one holds "Zorrel".

const DAY = "2026-11-28";
const LATER = new Date("2026-11-30T20:00:00Z").getTime();
/** Local time, as her device's clock. */
const at = (s: string) => new Date(s).getTime();
// Everything is written at midday on DAY unless a test moves the clock (testKit: Date.now too).
let c: Clock;
beforeEach(async () => {
  await emptyDb();
  c = clock(`${DAY}T12:00:00`);
});

it("the day she did both: the card and the Freeform work, and not a word of anything else from that day", async () => {
  const { jk, set } = await journalDay(DAY, { exercise: true, checkin: true });
  await addFreeform(jk, DAY, DEVICE, "Pretend skills notes", "Pretend line one\nPretend line two");
  // Everything else the journal and the app hold, on the same day.
  await saveLearned(jk, DAY, DEVICE, "Zorrel learned");
  await highlightOn(DAY, "Zorrel highlight", "Zorrel highlight note");
  await saveTrigger(jk, DEVICE, { tid: newTriggerId(DAY), seen: [], settled: [] }, { ...newTrigger(new Date(`${DAY}T12:00:00`).getTime()), trigger: "Zorrel trigger", fight: "yes", happened: "Zorrel fight", skills: "Zorrel skill" });
  await saveTherapySession(jk, DEVICE, { items: [{ ...newItem(), title: "Zorrel homework", details: "Zorrel details", note: "Zorrel note", done: DAY }] }, { date: DAY, seen: [], submittedAt: null });
  await saveWeekReview(jk, DEVICE, { ...EMPTY_WEEK_REVIEW, well: "Zorrel review" }, { date: DAY, seen: [], submittedAt: Date.now() }, true);
  await saveNote(jk, DAY, DEVICE, { prompt: null, thought: "Zorrel thought", steady: "Zorrel steady", memory: "Zorrel memory", skill: "Zorrel skill" });
  await finishMorningPage(jk, DAY, DEVICE, "Zorrel morning");
  await saveMorningDraft(jk, DAY, DEVICE, "Zorrel morning draft");
  await addMorningPhoto(jk, DAY, { mime: "image/jpeg", data: btoa("Zorrel photo"), width: 4, height: 3 });
  await saveExerciseDraft(jk, DAY, DEVICE, cardRef(set.cards.find((c) => c.id === "b-002")!), "Zorrel unsent draft");
  await db.items.put({ id: "zorrel", kind: "task", title: "Zorrel to-do", notes: "Zorrel", links: [], areaId: "mind", priority: 2, status: "done", completedAt: DAY, createdAt: DAY, touchedAt: DAY });
  const kinds = new Set((await db.journal.toArray()).map((r) => r.kind));
  expect([...kinds]).toEqual(expect.arrayContaining(["trigger", "therapy", "week-review", "learned", "highlight", "note", "page", "draft", "photo", "answer", "exercise-entry"]));

  const b = (await buildBackup(jk, LATER))!;
  expect(b).toEqual({
    v: 1, olderLeftOut: false,
    days: [{
      date: DAY, words: "shared",
      exercises: [
        { kind: "workbook", title: "Pretend first workbook · Day 1 · Pretend first-book one", answers: [{ question: "", answer: "Pretend exercise answer" }] },
        { kind: "freeform", title: "Pretend skills notes", answers: [{ question: "", answer: "Pretend line one\nPretend line two" }] },
      ],
    }],
  });
  expect(JSON.stringify(b)).not.toMatch(/Zorrel|check-in/i);
  expect(readBackup(b)).toEqual(b);
});

it("a day with everything except an exercise isn't there at all, not even its date", async () => {
  const { jk } = await journalDay(DAY, { checkin: true, learned: "Zorrel learned" });
  await saveTrigger(jk, DEVICE, { tid: newTriggerId(DAY), seen: [], settled: [] }, { ...newTrigger(new Date(`${DAY}T12:00:00`).getTime()), trigger: "Zorrel trigger" });
  await saveTherapySession(jk, DEVICE, { items: [{ ...newItem(), title: "Zorrel homework", done: DAY }] }, { date: DAY, seen: [], submittedAt: null });
  await saveWeekReview(jk, DEVICE, { ...EMPTY_WEEK_REVIEW, well: "Zorrel" }, { date: DAY, seen: [], submittedAt: Date.now() }, true);
  await finishMorningPage(jk, DAY, DEVICE, "Zorrel morning");
  expect((await buildBackup(jk, LATER))!.days).toEqual([]);
});

it("private: names only, never an answer, a question or her own Freeform title; unticked, they're back", async () => {
  const { jk } = await journalDay(DAY, { exercise: true });
  await addFreeform(jk, DAY, DEVICE, "Zorrel own title", "Zorrel own words");
  await saveSharePrivate(jk, DAY, "exercise", true);
  const day = (await buildBackup(jk, LATER))!.days[0]!;
  expect(day.words).toBe("private");
  expect(day.exercises).toEqual([
    { kind: "workbook", title: "Pretend first workbook · Day 1 · Pretend first-book one", answers: [] },
    { kind: "freeform", title: "Freeform work", answers: [] },
  ]);
  await saveSharePrivate(jk, DAY, "exercise", false);
  expect(JSON.stringify(await buildBackup(jk, LATER))).toContain("Zorrel own words");
});

it("today: names only; a day after today isn't there", async () => {
  const { jk } = await journalDay(DAY, { exercise: true });
  await addFreeform(jk, DAY, DEVICE, "Zorrel title", "Zorrel words");
  const b = (await buildBackup(jk, at(`${DAY}T22:00:00`)))!;
  expect(b.days[0]!.words).toBe("waiting");
  expect(JSON.stringify(b)).not.toMatch(/Zorrel|Pretend exercise answer/);
  expect((await buildBackup(jk, at("2026-11-27T12:00:00")))!.days).toEqual([]);
});

it("a private tick that won't open, or is held for a newer version, counts as private", async () => {
  const { jk } = await journalDay(DAY, { exercise: true });
  const other = await keyFor("fake-journal-someone-else");
  const id = shareId(DAY, "exercise");
  const sealed = { id, kind: "share" as const, date: DAY, fp: other.fp, ...(await sealJson(other.key, { v: 1, private: false, at: 1 }, journalAad(id))) };
  await db.journal.put(sealed);
  expect((await buildBackup(jk, LATER))!.days[0]!.words).toBe("private");
  await db.journal.delete(id);
  expect((await buildBackup(jk, LATER))!.days[0]!.words).toBe("shared");
  await db.quarantine.put({ table: "journal", id, updatedAt: 1, data: sealed, reason: "pretend", cursor: 1 });
  expect((await buildBackup(jk, LATER))!.days[0]!.words).toBe("private");
});

it("a day with an exercise row that won't open, or is held, is left out; the others stay", async () => {
  const { jk } = await journalDay(DAY, { exercise: true });
  await addFreeform(jk, "2026-11-27", DEVICE, "Pretend other day", "Pretend words");
  const dates = async () => (await buildBackup(jk, LATER))!.days.map((d) => d.date);
  expect(await dates()).toEqual([DAY, "2026-11-27"]);
  const other = await keyFor("fake-journal-someone-else");
  const id = journalId("exercise-entry", DAY, `${await exerciseCardIdKey(other, "freeform:pretend")}:device-pretend-phone-1`);
  const row = { id, kind: "exercise-entry" as const, date: DAY, fp: other.fp, ...(await sealJson(other.key, { v: 1 }, journalAad(id))) };
  await db.journal.put(row);
  expect(await dates()).toEqual(["2026-11-27"]);
  await db.journal.delete(id);
  await db.quarantine.put({ table: "journal", id, updatedAt: 1, data: row, reason: "pretend", cursor: 1 });
  expect(await dates()).toEqual(["2026-11-27"]);
});

it("deleted Freeform work and edited answers leave nothing old behind; n/a is left out", async () => {
  const { jk, card } = await journalDay(DAY, { exercise: true });
  const id = await addFreeform(jk, DAY, DEVICE, "Zorrel title", "Zorrel words");
  await deleteFreeform(jk, DAY, DEVICE, id, "Zorrel title");
  await submitExerciseEntry(jk, DAY, DEVICE, cardRef(card), "N/A");
  const b = (await buildBackup(jk, LATER))!;
  expect(b.days[0]!.exercises).toEqual([{ kind: "workbook", title: expect.any(String), answers: [] }]);
});

it("too big: the newest days stay, older ones are left out and it says so", async () => {
  const { jk } = await journalDay(DAY, { exercise: true });
  for (const d of ["2026-11-25", "2026-11-26", "2026-11-27"]) await addFreeform(jk, d, DEVICE, "Pretend long", "é".repeat(500));
  const b = (await buildBackup(jk, LATER, 2600))!;
  expect(b.olderLeftOut).toBe(true);
  expect(b.days.map((d) => d.date)).toEqual([DAY, "2026-11-27", "2026-11-26"]);
  expect(new TextEncoder().encode(JSON.stringify(b)).byteLength).toBeLessThanOrEqual(2600);
});

it("month reflections and the newer weekly review never go", async () => {
  const { jk } = await journalDay(DAY, { exercise: true });
  await saveMonthReflection(jk, DEVICE, { text: "Zorrel reflection" }, { date: "2026-11-01", seen: [], submittedAt: null }, true);
  await saveWeeklyReview(jk, DEVICE, { ...EMPTY_WEEKLY_REVIEW, proud: "Zorrel proud" }, { date: "2026-11-23", seen: [], submittedAt: null }, true);
  expect((await db.journal.toArray()).map((r) => r.kind)).toEqual(expect.arrayContaining(["month-reflection", "weekly-review"]));
  const b = (await buildBackup(jk, at("2099-01-01T12:00:00")))!;
  expect(b.days.map((d) => d.date)).toEqual([DAY]);
  expect(JSON.stringify(b)).not.toMatch(/Zorrel|review/i);
});

it("words wait until her day is over in every time zone (a device left in another country)", async () => {
  const { jk } = await journalDay(DAY, { exercise: true });
  expect(new Date(wordsFrom(DAY)).toISOString()).toBe("2026-11-29T15:00:00.000Z"); // 3am on the 29th, 12 hours behind UTC
  expect((await buildBackup(jk, wordsFrom(DAY) - 1)).days[0]!.words).toBe("waiting");
  expect((await buildBackup(jk, wordsFrom(DAY))).days[0]!.words).toBe("shared");
});

it("work filed late for an earlier day waits from when it was written, so she can tick it private first", async () => {
  const { jk } = await journalDay("2026-11-22", { exercise: true });
  c.set(`${DAY}T12:00:00`);
  await addFreeform(jk, "2026-11-22", DEVICE, "Zorrel late", "Zorrel late words");
  const soon = await buildBackup(jk, at(`${DAY}T13:00:00`));
  expect(soon.days[0]!.words).toBe("waiting");
  expect(JSON.stringify(soon)).not.toContain("Zorrel");
  expect(JSON.stringify(await buildBackup(jk, LATER))).toContain("Zorrel late words");
});

it("an entry the Claude inbox files long after it was written still waits until the next morning", async () => {
  const { jk } = await journalDay("2026-11-20", { checkin: true });
  const made = at("2026-11-23T10:00:00");
  await fileInboxEntry(jk, "2026-11-22", DEVICE, claudeFreeformId("0".repeat(32), made), "Zorrel filed", "Zorrel filed words", made);
  const soon = await buildBackup(jk, at(`${DAY}T12:05:00`));
  expect(soon.days.map((d) => [d.date, d.words])).toEqual([["2026-11-22", "waiting"]]);
  expect(JSON.stringify(soon)).not.toContain("Zorrel");
  expect(JSON.stringify(await buildBackup(jk, LATER))).toContain("Zorrel filed words");
});

it("a tracker card finished on an open day never brings out the day of it she logged and ticked private", async () => {
  const { jk } = await journalDay("2026-11-20", { checkin: true });
  await importExerciseCards(jk, parseCardFile(JSON.stringify(FAKE_CARD_FILE_KINDS))!, "2026-11-20");
  const cards = await readExerciseCards(jk);
  if (cards.state !== "ok") throw new Error("no cards");
  const ref = cardRef(cards.set.cards.find((x) => x.id === "kinds-tracker")!);
  const days = (n: number) => [{ prompt: "Pretend sleep log", kind: "tracker", answer: [["8", "Zorrel first"], ["7", "Pretend second"], ["6", "Pretend third"]].map((r, i) => (i < n ? r : ["", ""])) }] as never;
  await logExerciseEntry(jk, "2026-11-25", DEVICE, ref, days(1));
  await submitExerciseEntry(jk, "2026-11-27", DEVICE, ref, days(3));
  expect(JSON.stringify(await buildBackup(jk, LATER))).toContain("Zorrel first"); // nothing private: it goes
  await saveSharePrivate(jk, "2026-11-25", "exercise", true);
  const b = await buildBackup(jk, LATER);
  expect(b.days.map((d) => [d.date, d.words, d.exercises[0]!.answers])).toEqual([["2026-11-27", "shared", []]]);
});

it("a card file that won't open here still gives a copy (so a private tick always gets through)", async () => {
  const { jk } = await journalDay(DAY, { exercise: true });
  await db.journal.update("cards", { ct: "AAAA" });
  expect((await readExerciseCards(jk)).state).toBe("unreadable");
  await saveSharePrivate(jk, DAY, "exercise", true);
  expect((await buildBackup(jk, LATER)).days).toEqual([{ date: DAY, words: "private", exercises: [{ kind: "workbook", title: expect.any(String), answers: [] }] }]);
});

it("the reader imports only the exercise readers, and the format is the server's own", () => {
  const src = readFileSync("src/backup/snapshot.ts", "utf8");
  const from = (m: string) => new RegExp(`import \\{([^}]*)\\} from "${m}"`).exec(src)?.[1]!.split(",").map((s) => s.trim()).filter(Boolean);
  expect(from("../data/journalRepo")).toEqual(["listExerciseEntries", "readExerciseCards", "readExerciseProgress", "readSharePrivate", "shareId", "unreadableExerciseDates"]);
  expect(from("../together/journalNotes")).toEqual(["cardQAs", "isNA"]);
  expect(src).not.toMatch(/db\.(items|goals|prefs|files|meetings|content)\b/);
  // One look at journal rows themselves, for when they were written only (still sealed).
  expect(src.match(/db\.journal\b.*/g)).toEqual(['db.journal.where("date").equals(date).toArray()).filter((r) => r.kind === "exercise-entry").map((r) => r.updatedAt ?? 0);']);
  const copy = readFileSync("src/backup/format.ts", "utf8");
  expect(copy.slice(copy.indexOf("\n") + 1)).toBe(readFileSync("../sync/shared/exerciseBackup.ts", "utf8"));
});
