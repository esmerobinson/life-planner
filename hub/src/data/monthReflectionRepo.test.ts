import { db } from "./db";
import {
  listMonthReflections, monthReflectionsDone, readMonthReflection, removeMonthReflectionVersion, reviewDoneDays, saveMonthReflection, type FormSession,
} from "./repo";
import { validJournal } from "./validate";
import { MAX_MONTH_REFLECTION } from "../journal/monthReflection";
import { confirmedDevice, keyFor } from "../test/journalKey";
import { clock, emptyDb } from "../together/testKit";

// Monthly review reflections: sealed journal rows ("month-reflection"), a version per device, filed
// under the first day of the month they are about. Made-up words only.

const MAC = "device-pretend-mac-01";
const PHONE = "device-pretend-phone-1";

beforeEach(emptyDb);

async function key() {
  const jk = await keyFor("fake-journal-month-reflection");
  await confirmedDevice(db, jk);
  return jk;
}
const session = (month: string): FormSession => ({ date: `${month}-01`, seen: [], submittedAt: null });

it("saves sealed under the month's first day; nothing she wrote is in clear", async () => {
  clock("2026-12-02T10:00:00");
  const jk = await key();
  const s = session("2026-11");
  s.version = await saveMonthReflection(jk, MAC, { text: "Pretend Quillowmere month" }, s);
  expect(await readMonthReflection(jk, "2026-11")).toMatchObject({ fields: { text: "Pretend Quillowmere month" }, done: false });
  await saveMonthReflection(jk, MAC, { text: "Pretend Quillowmere month, more" }, s, true);
  expect(await readMonthReflection(jk, "2026-11")).toMatchObject({ done: true, doneOn: "2026-12-02", fields: { text: "Pretend Quillowmere month, more" } });
  expect(await readMonthReflection(jk, "2026-10")).toMatchObject({ id: "", done: false });

  const rows = await db.journal.where("kind").equals("month-reflection").toArray();
  expect(rows).toHaveLength(1);
  for (const r of rows) {
    expect(validJournal(r)).toBe(true);
    expect(r.date).toBe("2026-11-01");
    expect(r.id).toMatch(/^month-reflection:2026-11-01:device-pretend-mac-01_[0-9a-z]+$/);
    expect(JSON.stringify(r)).not.toMatch(/Quillowmere|Pretend|text/);
  }
});

it("only ever filed under a month's first day, and never longer than the box holds", async () => {
  clock("2026-12-02T10:00:00");
  const jk = await key();
  await expect(saveMonthReflection(jk, MAC, { text: "Pretend" }, { date: "2026-11-02", seen: [], submittedAt: null })).rejects.toThrow();
  await expect(saveMonthReflection(jk, MAC, { text: "x".repeat(MAX_MONTH_REFLECTION + 1) }, session("2026-11"))).rejects.toThrow();
  expect(await db.journal.where("kind").equals("month-reflection").count()).toBe(0);
  // A row of this kind under another day is refused everywhere (sync, backup, local writes).
  await saveMonthReflection(jk, MAC, { text: "Pretend" }, session("2026-11"));
  const [row] = await db.journal.where("kind").equals("month-reflection").toArray();
  expect(validJournal(row)).toBe(true);
  const suffix = row!.id.slice("month-reflection:2026-11-01:".length);
  expect(validJournal({ ...row!, date: "2026-11-02", id: `month-reflection:2026-11-02:${suffix}` })).toBe(false);
});

it("two devices' versions both stay until she chooses; every month is listed newest first", async () => {
  const c = clock("2026-12-02T10:00:00");
  const jk = await key();
  await saveMonthReflection(jk, MAC, { text: "Pretend from the Mac" }, session("2026-11"), true);
  c.set("2026-12-02T10:05:00");
  await saveMonthReflection(jk, PHONE, { text: "Pretend from the phone" }, session("2026-11"), true);
  await saveMonthReflection(jk, MAC, { text: "Pretend October" }, session("2026-10"), true);
  const nov = await readMonthReflection(jk, "2026-11");
  expect(nov.fields.text).toBe("Pretend from the phone");
  expect(nov.others.map((o) => o.fields.text)).toEqual(["Pretend from the Mac"]);
  await removeMonthReflectionVersion(jk, PHONE, nov.others[0]!);
  expect((await readMonthReflection(jk, "2026-11")).others).toEqual([]);
  expect((await listMonthReflections(jk)).map((m) => [m.month, m.fields.text])).toEqual([
    ["2026-11", "Pretend from the phone"],
    ["2026-10", "Pretend October"],
  ]);
});

it("a done reflection is Mental health work on the day she pressed Done (one per month); a draft isn't", async () => {
  const c = clock("2026-12-02T10:00:00");
  const jk = await key();
  await saveMonthReflection(jk, MAC, { text: "Pretend November" }, session("2026-11"), true);
  c.set("2026-12-03T01:30:00"); // the 3am rule: still the 2nd
  await saveMonthReflection(jk, MAC, { text: "Pretend October" }, session("2026-10"), true);
  await saveMonthReflection(jk, MAC, { text: "Pretend September draft" }, session("2026-09"));
  expect(await monthReflectionsDone(jk)).toEqual([
    { month: "2026-11", day: "2026-12-02" },
    { month: "2026-10", day: "2026-12-02" },
  ]);
  expect([...(await reviewDoneDays(jk))]).toEqual(["2026-12-02"]);
});
