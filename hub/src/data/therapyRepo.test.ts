import { db } from "./db";
import {
  homeworkDoneItems, listTherapySessions, readTherapySession, saveTherapySession, type FormSession,
} from "./repo";
import { validJournal } from "./validate";
import { doneToday, newItem, type TherapyFields, type TherapyItem } from "../journal/therapy";
import { confirmedDevice, keyFor } from "../test/journalKey";
import { clock, emptyDb } from "../together/testKit";

// Therapy homework's rows: sealed, a version per device, filed under the session's day; an item's
// done day is the app day she ticked it (3am rule). Made-up homework only.

const S1 = "2026-11-24";
const MAC = "device-pretend-mac-01";
const PHONE = "device-pretend-phone-1";

beforeEach(emptyDb);

async function key() {
  const jk = await keyFor("fake-journal-therapy");
  await confirmedDevice(db, jk);
  return jk;
}
const session = (date: string): FormSession => ({ date, seen: [], submittedAt: null });
const item = (over: Partial<TherapyItem> = {}): TherapyItem => ({ ...newItem(), title: "Pretend Quindle breathing", ...over });

it("saves sealed under the session's day as she goes; nothing she wrote is in clear", async () => {
  clock(`${S1}T18:00:00`);
  const jk = await key();
  const s = session(S1);
  const a = item({ details: "Pretend Quindle details" });
  s.version = await saveTherapySession(jk, MAC, { items: [a] }, s);
  await saveTherapySession(jk, MAC, { items: [a, item({ title: "Pretend second" })] }, s);
  const day = await readTherapySession(jk, S1);
  expect(day.fields.items.map((i) => i.title)).toEqual(["Pretend Quindle breathing", "Pretend second"]);
  expect(day.others).toEqual([]);
  const rows = await db.journal.where("kind").equals("therapy").toArray();
  expect(rows).toHaveLength(1); // the session's own row, rewritten as she goes
  for (const r of rows) {
    expect(validJournal(r)).toBe(true);
    expect(r.id).toMatch(new RegExp(`^therapy:${S1}:${MAC}_[0-9a-z]+$`));
    for (const w of ["Quindle", "Pretend", "title", a.id]) expect(JSON.stringify(r)).not.toContain(w);
  }
  expect((await listTherapySessions(jk)).map((x) => x.date)).toEqual([S1]);
});

it("a tick at 01:30 belongs to the day before (3am rule), and counts there", async () => {
  const c = clock("2026-11-26T01:30:00");
  const jk = await key();
  const a = item({ done: doneToday(new Date(c.now())) });
  await saveTherapySession(jk, MAC, { items: [a] }, session(S1));
  expect((await readTherapySession(jk, S1)).fields.items[0]!.done).toBe("2026-11-25");
  expect(await homeworkDoneItems(jk)).toEqual([{ date: "2026-11-25", id: a.id }]);
});

it("another device's version is never cleared: both show until she picks one", async () => {
  clock(`${S1}T18:00:00`);
  const jk = await key();
  const a = item();
  const mac = session(S1);
  await saveTherapySession(jk, MAC, { items: [a] }, mac);
  const seen = (await readTherapySession(jk, S1)).seen;
  // Both devices go on from the same version, without syncing in between.
  await saveTherapySession(jk, MAC, { items: [{ ...a, done: S1 }] }, mac);
  await saveTherapySession(jk, PHONE, { items: [{ ...a, note: "Pretend phone note" }] }, { date: S1, seen, submittedAt: null });
  const day = await readTherapySession(jk, S1);
  expect(day.others).toHaveLength(1);
  expect([day.fields, day.others[0]!.fields].map((f) => f.items[0]!.note).sort()).toEqual(["", "Pretend phone note"]);
});

/** The tab's Delete: the box saves a deletion over the version shown. */
async function del(jk: Awaited<ReturnType<typeof key>>, device: string, seen: string[]) {
  await saveTherapySession(jk, device, { items: [], deleted: true }, { date: S1, seen: [...seen], submittedAt: null });
}

it("deleting a session (the tab's Delete) replaces every version listed: nothing of it is left, and nothing counts", async () => {
  clock(`${S1}T18:00:00`);
  const jk = await key();
  const a = item({ done: S1 });
  await saveTherapySession(jk, MAC, { items: [a] }, session(S1));
  await saveTherapySession(jk, PHONE, { items: [a, item({ title: "Pretend other" })] }, session(S1));
  const day = await readTherapySession(jk, S1);
  expect(day.others).toHaveLength(1);
  await del(jk, MAC, day.seen);
  const after = await readTherapySession(jk, S1);
  expect(after.fields.items).toEqual([]);
  expect(after.others).toEqual([]);
  expect(await listTherapySessions(jk)).toEqual([]);
  expect(await homeworkDoneItems(jk)).toEqual([]);
});

it("refuses an item listed twice, and too much", async () => {
  const jk = await key();
  const a = item();
  await expect(saveTherapySession(jk, MAC, { items: [a, a] }, session(S1))).rejects.toThrow();
  const long: TherapyFields = { items: [item({ note: "x".repeat(4001) })] };
  await expect(saveTherapySession(jk, MAC, long, session(S1))).rejects.toThrow(/too long/);
  expect(await db.journal.count()).toBeGreaterThan(0); // only the key's own rows
  expect(await db.journal.where("kind").equals("therapy").count()).toBe(0);
});

it("counts like an exercise card done that day: the Mental health row's days, the farm, goals counting exercises", async () => {
  clock(`${S1}T18:00:00`);
  const jk = await key();
  const a = item({ done: "2026-11-25" });
  await saveTherapySession(jk, MAC, { items: [a, item({ title: "Pretend not done" })] }, session(S1));
  const { mentalWorkDays } = await import("./repo");
  expect(await mentalWorkDays(jk)).toEqual(new Set(["2026-11-25"]));
  const { readJournalFacts } = await import("../farm/journalFacts");
  const facts = await readJournalFacts(jk);
  expect(facts.exercise).toEqual([{ date: "2026-11-25", card: `therapy:${a.id}` }]);
  expect(facts.chapters).toEqual([]); // never in a workbook
});

// Privacy review I1 (P4).
it("a delete is a tombstone: another device's older version written after it never brings the session back by itself", async () => {
  clock(`${S1}T18:00:00`);
  const jk = await key();
  const a = item({ title: "Pretend Quindle kept" });
  await saveTherapySession(jk, MAC, { items: [a] }, session(S1));
  const before = await readTherapySession(jk, S1);
  await del(jk, PHONE, before.seen);
  // The Mac hadn't synced: it ticks the item over the version it still shows.
  await saveTherapySession(jk, MAC, { items: [{ ...a, done: S1 }] }, { date: S1, seen: [...before.seen], submittedAt: null });
  const day = await readTherapySession(jk, S1);
  expect(day.fields.items).toEqual([]);
  expect(day.others.map((o) => o.fields.items[0]!.done)).toEqual([S1]);
  expect(await homeworkDoneItems(jk)).toEqual([]);
  // Listed (so she can choose), but with nothing of it counted or shown as homework.
  expect((await listTherapySessions(jk)).map((s) => [s.date, s.fields.items.length])).toEqual([[S1, 0]]);
  // Removing that version: gone for good.
  const { removeTherapyVersion } = await import("./repo");
  await removeTherapyVersion(jk, MAC, day.others[0]!);
  expect(await listTherapySessions(jk)).toEqual([]);
  // A new session that day afterwards starts over the deletion.
  const again = await readTherapySession(jk, S1);
  await saveTherapySession(jk, MAC, { items: [item({ title: "Pretend new" })] }, { date: S1, seen: [...again.seen], submittedAt: null });
  expect((await readTherapySession(jk, S1)).fields.items.map((i) => i.title)).toEqual(["Pretend new"]);
});

it("a card and a homework item done the same day: one Mental health day, one farm exercise day", async () => {
  clock("2026-11-25T18:00:00");
  const { journalDay } = await import("../together/testKit");
  const { jk } = await journalDay("2026-11-25", { exercise: true });
  await saveTherapySession(jk, MAC, { items: [item({ done: "2026-11-25" })] }, session(S1));
  const { readExerciseProgress, mentalWorkDays } = await import("./repo");
  const { mentalHealthDays } = await import("../journal/rows");
  const days = mentalHealthDays((await readExerciseProgress(jk)).marks, await mentalWorkDays(jk));
  expect([...days]).toEqual(["2026-11-25"]);
  const { readJournalFacts } = await import("../farm/journalFacts");
  const { counters } = await import("../farm/earning");
  const facts = await readJournalFacts(jk);
  expect(facts.exercise).toHaveLength(2); // goals count each (a card, an item)
  const c = counters({ start: "2026-11-01", today: "2026-11-25", items: [], goals: [], todayDone: [], journal: facts });
  expect(c.get("exercise-days")).toBe(1);
});
