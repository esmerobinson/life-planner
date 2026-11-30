import { vi } from "vitest";
import { db } from "./db";
import { exportBackup, parseBackup, restoreBackup } from "./backup";
import {
  addFreeform, cardRef, deleteFreeform, editFreeform, FREEFORM_NOT_READY, importExerciseCards, listExerciseEntries, readExerciseProgress,
  recordExerciseShown, submitExerciseEntry,
} from "./repo";
import { validJournal } from "./validate";
import { addDays } from "../domain/dates";
import { journalAad, openJson, type JournalKey } from "../journal/crypto";
import { ENTRY_CHECK } from "../journal/entries";
import { parseCardFile, planExercise, replacingRestarts, type CardSet } from "../journal/exercise";
import {
  dayLabel, freeformDays, freeformLines, freeformReady, isFreeformId, MAX_FREEFORM_TEXT, MAX_FREEFORM_TITLE, newFreeformId,
} from "../journal/freeform";
import { workbooks } from "../journal/workbooks";
import { exerciseDoneDays } from "../journal/rows";
import { workbookProgress } from "../farm/earning";
import { forgetJournalFacts, readJournalFacts } from "../farm/journalFacts";
import { cardTitle } from "../ui/journal/ResponseView";
import { loadJournalDocs } from "../search/journalSearch";
import { searchJournal } from "../search/search";
import { FAKE_CARD_TEXT_BOOKS } from "../test/exerciseCards";
import { confirmedDevice, keyFor } from "../test/journalKey";

// Freeform work (journal/freeform.ts): her own work for today or one of the 7 days before it,
// stored as an exercise response to a card in no card file, with the day's done mark. It must
// count as an exercise done that day and never move her workbooks on. Made-up words only.

const TODAY = "2026-11-30";
const YESTERDAY = "2026-11-29";
const ME = "device-mac-0001";
const PHONE = "device-phone-01";
let jk: JournalKey;
let set: CardSet;
beforeAll(async () => {
  jk = await keyFor("fake-journal-freeform");
  set = parseCardFile(FAKE_CARD_TEXT_BOOKS)!;
});

let clock = 1_800_000_000_000;
beforeEach(async () => {
  clock = 1_800_000_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 10));
  await Promise.all([db.journal.clear(), db.files.clear(), db.pending.clear(), db.syncMeta.clear(), db.quarantine.clear()]);
  await confirmedDevice(db, jk);
  forgetJournalFacts();
});
afterEach(() => vi.restoreAllMocks());

const open = async (id: string) => {
  const row = (await db.journal.get(id))!;
  return openJson(jk.key, row, journalAad(row.id)) as Promise<Record<string, unknown>>;
};
const marksOf = async () => (await readExerciseProgress(jk)).marks;

describe("the pure parts", () => {
  it("ids, limits and the days offered", () => {
    const id = newFreeformId(1_800_000_000_000);
    expect(isFreeformId(id)).toBe(true);
    expect(id.length).toBeLessThanOrEqual(40);
    expect(newFreeformId(1_800_000_000_000) < newFreeformId(1_800_000_000_100)).toBe(true); // in the order made
    expect(isFreeformId("b-001")).toBe(false);
    expect(freeformDays(TODAY)).toEqual([TODAY, YESTERDAY, "2026-11-28", "2026-11-27", "2026-11-26", "2026-11-25", "2026-11-24", "2026-11-23"]);
    expect(dayLabel(TODAY, TODAY)).toBe("Today");
    expect(dayLabel(YESTERDAY, TODAY)).toBe("Yesterday");
    expect(dayLabel("2026-11-28", TODAY)).toBe("Sat 28 Nov");
    expect(freeformReady("Pretend title", "Pretend words")).toBe(true);
    expect(freeformReady("  ", "Pretend words")).toBe(false);
    expect(freeformReady("Pretend title", " \n ")).toBe(false);
    expect(freeformReady("x".repeat(MAX_FREEFORM_TITLE + 1), "Pretend words")).toBe(false);
    expect(freeformReady("Pretend title", "x".repeat(MAX_FREEFORM_TEXT + 1))).toBe(false);
    expect(MAX_FREEFORM_TEXT).toBeGreaterThanOrEqual(6000);
  });

  it("reads her text back as lines: bullets and **bold** spans, every line break kept", () => {
    expect(freeformLines("• one **brave** step\n\nplain **open")).toEqual([
      { bullet: true, runs: [{ text: "one ", bold: false }, { text: "brave", bold: true }, { text: " step", bold: false }] },
      { bullet: false, runs: [{ text: "", bold: false }] },
      { bullet: false, runs: [{ text: "plain **open", bold: false }] },
    ]);
  });
});

describe("saving for a past day", () => {
  it("the entry and its done mark are both dated that day, on this device's rows, and valid rows", async () => {
    const id = await addFreeform(jk, YESTERDAY, ME, "Pretend skills notes", "• Pretend line one\nPretend line two");
    expect(isFreeformId(id)).toBe(true);
    const rows = await db.journal.where("kind").anyOf("exercise", "exercise-entry").toArray();
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.date).toBe(YESTERDAY);
      expect(validJournal(r)).toBe(true);
    }
    const entryRow = rows.find((r) => r.kind === "exercise-entry")!;
    expect(entryRow.id).toMatch(new RegExp(`^exercise-entry:${YESTERDAY}:[0-9a-f]{12}:${ME}$`));
    expect(JSON.stringify(rows)).not.toContain("Pretend"); // sealed
    const entry = await open(entryRow.id);
    expect(entry).toMatchObject({ v: 2, id, day: null, theme: "Pretend skills notes", text: "• Pretend line one\nPretend line two" });
    expect(entry.submittedAt).toBe(entry.at);
    expect(await open(`exercise:${YESTERDAY}:${ME}`)).toMatchObject({ v: 2, id, done: true, also: [] });
    expect(await marksOf()).toEqual([{ date: YESTERDAY, device: ME, id, done: true, primary: true }]);
    expect(exerciseDoneDays(await marksOf())).toEqual(new Set([YESTERDAY]));
    const { entries } = await listExerciseEntries(jk, addDays(TODAY, 1));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ date: YESTERDAY, id, theme: "Pretend skills notes", text: "• Pretend line one\nPretend line two", submitted: true, saved: true });
  });

  it("on a day that already has a card, it goes in as a further card done: the day's own card stays", async () => {
    await importExerciseCards(jk, set, YESTERDAY);
    const card = set.cards.find((c) => c.id === "b-001")!;
    await submitExerciseEntry(jk, YESTERDAY, ME, cardRef(card), "Pretend card answer");
    const id = await addFreeform(jk, YESTERDAY, ME, "Pretend title", "Pretend words");
    expect(await open(`exercise:${YESTERDAY}:${ME}`)).toMatchObject({ id: "b-001", done: true, also: [id] });
  });

  it("today, before today's card is recorded: today's card stays today's card (not done), the work counts", async () => {
    await importExerciseCards(jk, set, TODAY);
    const before = planExercise(set.cards, await marksOf(), new Set(), TODAY, ME);
    const id = await addFreeform(jk, TODAY, ME, "Pretend title", "Pretend words", before.today.card.id);
    expect(await open(`exercise:${TODAY}:${ME}`)).toMatchObject({ id: before.today.card.id, done: false, also: [id] });
    const after = planExercise(set.cards, await marksOf(), new Set(), TODAY, ME);
    expect(after.today.card.id).toBe(before.today.card.id);
    expect(after.today.done).toBe(false);
    expect(after.record).toBe(false);
    expect(after.doneToday.size).toBe(0);
    expect(await recordExerciseShown(jk, TODAY, ME, before.today.card.id)).toBe(false); // already recorded
    expect(exerciseDoneDays(await marksOf())).toEqual(new Set([TODAY]));
  });

  it("nothing is written without a title and words, or over the limits", async () => {
    await expect(addFreeform(jk, YESTERDAY, ME, " ", "Pretend words")).rejects.toThrow(FREEFORM_NOT_READY);
    await expect(addFreeform(jk, YESTERDAY, ME, "Pretend title", "")).rejects.toThrow(FREEFORM_NOT_READY);
    await expect(addFreeform(jk, YESTERDAY, ME, "Pretend title", "x".repeat(MAX_FREEFORM_TEXT + 1))).rejects.toThrow(FREEFORM_NOT_READY);
    expect(await db.journal.where("kind").anyOf("exercise", "exercise-entry").count()).toBe(0);
  });

  it("a long handwritten page fits (and comes back exactly)", async () => {
    const page = Array.from({ length: 300 }, (_, i) => `• Pretend line ${i} with some made-up words in it`).join("\n");
    expect(page.length).toBeGreaterThan(6000);
    await addFreeform(jk, YESTERDAY, ME, "Pretend page", page);
    expect((await listExerciseEntries(jk, TODAY)).entries[0]!.text).toBe(page);
  });
});

describe("editing and deleting", () => {
  it("an edit is a new version: the newest shows (title too), the earlier one stays under it; the day stays done", async () => {
    const id = await addFreeform(jk, YESTERDAY, ME, "Pretend title", "Pretend first words");
    await editFreeform(jk, YESTERDAY, ME, id, "Pretend better title", "Pretend second words");
    const { entries } = await listExerciseEntries(jk, TODAY);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ id, theme: "Pretend better title", text: "Pretend second words" });
    expect(entries[0]!.others.map((o) => [o.text, o.earlier])).toEqual([["Pretend first words", true]]);
    expect(await db.journal.where("kind").equals("exercise-entry").count()).toBe(2); // nothing written over
    expect((await marksOf()).filter((m) => m.done)).toHaveLength(1);
  });

  it("a delete leaves it out everywhere (not done that day any more); every version stays stored", async () => {
    const id = await addFreeform(jk, YESTERDAY, ME, "Pretend title", "Pretend words");
    const keep = await addFreeform(jk, YESTERDAY, ME, "Pretend other", "Pretend other words");
    await deleteFreeform(jk, YESTERDAY, ME, id, "Pretend title");
    const { entries } = await listExerciseEntries(jk, TODAY);
    expect(entries.map((e) => e.id)).toEqual([keep]);
    expect((await marksOf()).map((m) => m.id)).toEqual([keep]);
    const rows = await db.journal.where("kind").equals("exercise-entry").toArray();
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(validJournal(r)).toBe(true);
    // Deleting the last one: the day isn't done any more.
    await deleteFreeform(jk, YESTERDAY, ME, keep, "Pretend other");
    expect(exerciseDoneDays(await marksOf()).size).toBe(0);
    expect((await listExerciseEntries(jk, TODAY)).entries).toEqual([]);
  });

  it("deleted on another device (its mark on the first device's row): left out there too, the farm too", async () => {
    const id = await addFreeform(jk, YESTERDAY, ME, "Pretend title", "Pretend words");
    expect((await readJournalFacts(jk)).exercise).toEqual([{ date: YESTERDAY, card: id }]);
    await deleteFreeform(jk, YESTERDAY, PHONE, id, "Pretend title");
    expect(await open(`exercise:${YESTERDAY}:${ME}`)).toMatchObject({ id, done: true }); // never written over
    expect(await marksOf()).toEqual([]);
    expect((await readJournalFacts(jk)).exercise).toEqual([]);
    // An edit after it (her words win): back, and counted again.
    await editFreeform(jk, YESTERDAY, PHONE, id, "Pretend title", "Pretend words again");
    expect((await listExerciseEntries(jk, TODAY)).entries.map((e) => e.text)).toEqual(["Pretend words again"]);
    expect(exerciseDoneDays(await marksOf())).toEqual(new Set([YESTERDAY]));
  });

  it("only freeform work is deleted here", async () => {
    await expect(deleteFreeform(jk, YESTERDAY, ME, "b-001", "Pretend")).rejects.toThrow();
  });
});

it("journal search finds it by its title and by its words; a deleted one isn't found", async () => {
  const id = await addFreeform(jk, YESTERDAY, ME, "Pretend Zephyrine notes", "Pretend Quillon words");
  const docs = await loadJournalDocs(jk, TODAY);
  expect(searchJournal(docs, "zephyrine", TODAY).map((h) => h.title)).toEqual(["Mental health exercise · Pretend Zephyrine notes"]);
  expect(searchJournal(docs, "quillon", TODAY)).toHaveLength(1);
  await deleteFreeform(jk, YESTERDAY, ME, id, "Pretend Zephyrine notes");
  expect(searchJournal(await loadJournalDocs(jk, TODAY), "zephyrine", TODAY)).toEqual([]);
});

describe("her workbook is never moved on", () => {
  it("plan, queue, rounds, workbook bars and chapters, the farm's chapters and Replace's warning are the same with freeform work", async () => {
    await importExerciseCards(jk, set, "2026-11-20");
    const card = (id: string) => cardRef(set.cards.find((c) => c.id === id)!);
    await submitExerciseEntry(jk, "2026-11-25", ME, card("b-001"), "Pretend answer");
    await submitExerciseEntry(jk, "2026-11-26", ME, card("d-001"), "Pretend answer");
    const snap = async () => {
      const marks = await marksOf();
      const plan = planExercise(set.cards, marks, new Set(), TODAY, ME);
      return {
        today: plan.today, queue: plan.queue.map((c) => c.id), round: plan.round, doneThisRound: [...plan.doneThisRound].sort(),
        books: workbooks(set, plan).map((b) => [b.id, b.done, b.total, b.n, b.chapter]),
        farm: workbookProgress(set.cards, set.tracks, marks),
        restarts: replacingRestarts(marks, set),
      };
    };
    const before = await snap();
    for (const d of ["2026-11-24", "2026-11-25", YESTERDAY]) await addFreeform(jk, d, ME, `Pretend ${d}`, "Pretend words");
    await addFreeform(jk, TODAY, ME, "Pretend today", "Pretend words", before.today.card.id);
    expect(await snap()).toEqual(before);
    expect(exerciseDoneDays(await marksOf())).toEqual(new Set(["2026-11-24", "2026-11-25", "2026-11-26", YESTERDAY, TODAY]));
  });
});

describe("backup, sync validation and an earlier build", () => {
  it("Backup then Replace and Merge: every row passes and comes back; the work reads back the same", async () => {
    const id = await addFreeform(jk, YESTERDAY, ME, "Pretend title", "Pretend line one\nPretend line two");
    await editFreeform(jk, YESTERDAY, ME, id, "Pretend title", "Pretend edited");
    const gone = await addFreeform(jk, "2026-11-25", ME, "Pretend gone", "Pretend words");
    await deleteFreeform(jk, "2026-11-25", ME, gone, "Pretend gone");
    const file = JSON.parse(JSON.stringify(await exportBackup(TODAY)));
    expect(() => parseBackup(file)).not.toThrow();
    expect(JSON.stringify(file)).not.toContain("Pretend");
    const read = async () => ({ entries: (await listExerciseEntries(jk, TODAY)).entries.map((e) => [e.date, e.theme, e.text]), marks: await marksOf() });
    const was = await read();
    for (const mode of ["replace", "merge"] as const) {
      await db.journal.clear();
      await confirmedDevice(db, jk);
      await restoreBackup(file, mode);
      expect(await db.quarantine.count()).toBe(0); // nothing held back as unknown
      expect(await read()).toEqual(was);
    }
    expect(was.entries).toEqual([[YESTERDAY, "Pretend title", "Pretend edited"]]);
  });

  it("an earlier build's checks pass every row (its entry check, as released, ignores the delete flag)", async () => {
    // The released build's (07307c7) exercise-entry check, copied for the shapes freeform rows use
    // (version 2, no day, no parts): it has no clause for `deleted`, so it lets it through.
    const olderEntryCheck = (v: Record<string, unknown>) =>
      typeof v === "object" && v !== null && (v.edit === undefined || v.edit === true) && typeof v.theme === "string" && typeof v.text === "string" &&
      (v.submittedAt === null || typeof v.submittedAt === "number") && typeof v.at === "number" &&
      (v.v === 1 ? false : v.v === 2 && typeof v.id === "string" && v.id !== "" && (v.id as string).length <= 100 && (v.day === null) && v.parts === undefined);
    const id = await addFreeform(jk, YESTERDAY, ME, "Pretend title", "Pretend words");
    await editFreeform(jk, YESTERDAY, ME, id, "Pretend title", "Pretend edited");
    await deleteFreeform(jk, YESTERDAY, PHONE, id, "Pretend title");
    for (const r of await db.journal.where("kind").anyOf("exercise", "exercise-entry").toArray()) {
      expect(validJournal(r)).toBe(true);
      const v = await open(r.id);
      if (r.kind === "exercise-entry") {
        expect(ENTRY_CHECK["exercise-entry"](v)).toBe(true);
        expect(olderEntryCheck(v)).toBe(true);
      } else {
        expect(ENTRY_CHECK.exercise(v)).toBe(true);
      }
    }
  });

  it("what an earlier build shows: the title as the card's name; its plan ignores the id (no crash)", async () => {
    await importExerciseCards(jk, set, YESTERDAY);
    const id = await addFreeform(jk, TODAY, ME, "Pretend title", "Pretend words"); // no today's card given: the entry is the row's own card
    const [entry] = (await listExerciseEntries(jk, addDays(TODAY, 1))).entries;
    expect(cardTitle(entry!, undefined, false)).toBe("Pretend title");
    // Its plan (the same as here, without the freeform rule): an unknown id is simply not a card.
    const marks = await marksOf();
    expect(marks).toEqual([{ date: TODAY, device: ME, id, done: true, primary: true }]);
    expect(() => planExercise(set.cards, marks, new Set(), TODAY, ME)).not.toThrow();
    expect(planExercise(set.cards, marks, new Set(), TODAY, ME).today.card.id).toBe("b-001");
  });
});
