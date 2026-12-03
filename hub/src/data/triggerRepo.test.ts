import { db } from "./db";
import {
  deleteTrigger, listTriggers, newTriggerId, readTrigger, removeTriggerVersion, saveTrigger, shownTriggers, type TriggerSession,
} from "./repo";
import { validJournal } from "./validate";
import { newTrigger, type TriggerFields } from "../journal/triggers";
import { confirmedDevice, keyFor } from "../test/journalKey";
import { clock, emptyDb } from "../together/testKit";

// Triggers' rows: sealed, one group of versions per entry, filed under the app day it was first
// written, its day the app day of its moment (3am rule); a version per device, never cleared
// silently; Delete holds over a version that hadn't seen it. Made-up words only.

const MAC = "device-pretend-mac-01";
const PHONE = "device-pretend-phone-1";

beforeEach(emptyDb);

async function key() {
  const jk = await keyFor("fake-journal-triggers");
  await confirmedDevice(db, jk);
  return jk;
}
const fields = (over: Partial<TriggerFields> = {}): TriggerFields => ({ ...newTrigger(Date.now()), trigger: "Pretend Wexford comment", ...over });
const session = (tid: string, seen: string[] = []): TriggerSession => ({ tid, seen, settled: [] });

it("saves sealed as she goes (one row, rewritten); nothing she wrote is in clear; filed under today", async () => {
  clock("2026-12-01T21:40:00");
  const jk = await key();
  const tid = newTriggerId("2026-12-01");
  const s = session(tid);
  await saveTrigger(jk, MAC, s, fields());
  await saveTrigger(jk, MAC, s, fields({ intensity: 6, fight: "yes", happened: "Pretend Wexford argument", body: ["racing-heart"], chain: { ...newTrigger(0).chain, thoughts: "Pretend Wexford thought" } }));
  const rows = await db.journal.where("kind").equals("trigger").toArray();
  expect(rows).toHaveLength(1);
  for (const r of rows) {
    expect(validJournal(r)).toBe(true);
    expect(r.id).toMatch(new RegExp(`^${tid}_${MAC}_[0-9a-f]{8}$`));
    expect(r.date).toBe("2026-12-01");
    for (const w of ["Wexford", "Pretend", "racing", "intensity", "fight"]) expect(JSON.stringify(r)).not.toContain(w);
  }
  const v = await readTrigger(jk, tid);
  expect(v.fields).toMatchObject({ trigger: "Pretend Wexford comment", intensity: 6, fight: "yes", body: ["racing-heart"] });
  expect(v.fields.chain.thoughts).toBe("Pretend Wexford thought");
  expect(v.day).toBe("2026-12-01");
  expect(v.fields.days).toEqual(["2026-12-01"]);
  expect((await listTriggers(jk)).map((x) => x.tid)).toEqual([tid]);
});

it("a trigger at 01:30 belongs to the day before (3am rule); a moment moved to another day moves it, and both days carry it", async () => {
  const c = clock("2026-12-02T01:30:00");
  const jk = await key();
  const tid = newTriggerId("2026-12-01");
  const s = session(tid);
  await saveTrigger(jk, MAC, s, fields({ when: c.now() }));
  let v = await readTrigger(jk, tid);
  expect(v.day).toBe("2026-12-01");
  expect(v.fields.days).toEqual(["2026-12-01"]);
  c.set("2026-12-02T18:00:00");
  await saveTrigger(jk, MAC, s, fields({ when: new Date("2026-11-29T20:00:00").getTime(), days: v.fields.days }));
  v = await readTrigger(jk, tid);
  expect(v.day).toBe("2026-11-29");
  // Every day it belonged to or was written on.
  expect(v.fields.days).toEqual(["2026-11-29", "2026-12-01", "2026-12-02"]);
});

it("an entry with only its moment is never kept; emptied, it no longer shows", async () => {
  clock("2026-12-01T21:40:00");
  const jk = await key();
  const tid = newTriggerId("2026-12-01");
  const s = session(tid);
  await saveTrigger(jk, MAC, s, fields());
  await saveTrigger(jk, MAC, s, fields({ trigger: "" }));
  expect(await listTriggers(jk)).toEqual([]);
  expect((await readTrigger(jk, tid)).fields.days).toEqual([]);
});

it("too long: nothing is written", async () => {
  clock("2026-12-01T21:40:00");
  const jk = await key();
  await expect(saveTrigger(jk, MAC, session(newTriggerId("2026-12-01")), fields({ trigger: "x".repeat(201) }))).rejects.toThrow(/too long/);
  expect(await db.journal.where("kind").equals("trigger").count()).toBe(0);
});

it("two devices from the same version, without syncing: both show until she picks one (never cleared silently)", async () => {
  clock("2026-12-01T21:40:00");
  const jk = await key();
  const tid = newTriggerId("2026-12-01");
  await saveTrigger(jk, MAC, session(tid), fields());
  const seen = (await readTrigger(jk, tid)).seen;
  await saveTrigger(jk, MAC, session(tid, seen), fields({ skills: "Pretend Mac skill" }));
  await saveTrigger(jk, PHONE, session(tid, seen), fields({ skills: "Pretend phone skill" }));
  const v = await readTrigger(jk, tid);
  expect(v.others).toHaveLength(1);
  expect([v.fields.skills, v.others[0]!.fields.skills].sort()).toEqual(["Pretend Mac skill", "Pretend phone skill"]);
  // She removes the other one: only hers is left.
  await removeTriggerVersion(jk, MAC, tid, v.others[0]!);
  const after = await readTrigger(jk, tid);
  expect(after.others).toEqual([]);
  expect(after.fields.skills).toBe(v.fields.skills);
});

it("two entries on two devices the same day never touch each other", async () => {
  clock("2026-12-01T21:40:00");
  const jk = await key();
  await saveTrigger(jk, MAC, session(newTriggerId("2026-12-01")), fields({ trigger: "Pretend first" }));
  await saveTrigger(jk, PHONE, session(newTriggerId("2026-12-01")), fields({ trigger: "Pretend second" }));
  expect((await shownTriggers(jk)).map((v) => v.fields.trigger).sort()).toEqual(["Pretend first", "Pretend second"]);
  expect((await listTriggers(jk)).every((v) => v.others.length === 0)).toBe(true);
});

it("Delete: gone everywhere; a version from a device that hadn't seen the delete is listed, never brings it back by itself", async () => {
  clock("2026-12-01T21:40:00");
  const jk = await key();
  const tid = newTriggerId("2026-12-01");
  const s = session(tid);
  await saveTrigger(jk, MAC, s, fields());
  const before = await readTrigger(jk, tid);
  await deleteTrigger(jk, MAC, tid, [...before.seen, s.version!]);
  expect(await listTriggers(jk)).toEqual([]);
  // The phone, still on the version before the delete, writes on.
  await saveTrigger(jk, PHONE, session(tid, before.seen), fields({ skills: "Pretend phone after" }));
  const v = await readTrigger(jk, tid);
  expect(v.deleted).toBe(true);
  expect(v.others.map((o) => o.fields.skills)).toEqual(["Pretend phone after"]);
  expect(await shownTriggers(jk)).toEqual([]);
  // She uses it: back.
  const other = v.others[0]!;
  await saveTrigger(jk, MAC, { tid, seen: [...other.seen], settled: [...v.seen] }, other.fields);
  const back = await readTrigger(jk, tid);
  expect(back.deleted).toBeUndefined();
  expect(back.fields.skills).toBe("Pretend phone after");
  expect((await shownTriggers(jk)).map((x) => x.tid)).toEqual([tid]);
});

it("Delete, then she removes the other device's version: deleted for good", async () => {
  clock("2026-12-01T21:40:00");
  const jk = await key();
  const tid = newTriggerId("2026-12-01");
  await saveTrigger(jk, MAC, session(tid), fields());
  const before = await readTrigger(jk, tid);
  await deleteTrigger(jk, MAC, tid, before.seen);
  await saveTrigger(jk, PHONE, session(tid, before.seen), fields({ skills: "Pretend phone after" }));
  const v = await readTrigger(jk, tid);
  await removeTriggerVersion(jk, MAC, tid, v.others[0]!);
  expect(await listTriggers(jk)).toEqual([]);
});

it("a row another key sealed: listed as can't open, never shown", async () => {
  clock("2026-12-01T21:40:00");
  const jk = await key();
  const other = await keyFor("fake-journal-someone-else");
  const { sealJson, journalAad } = await import("../journal/crypto");
  const id = `trigger:2026-11-30:${"a".repeat(16)}_${PHONE}_0000beef`;
  await db.journal.put({ id, kind: "trigger", date: "2026-11-30", fp: other.fp, ...(await sealJson(other.key, { v: 1 }, journalAad(id))) });
  const list = await listTriggers(jk);
  expect(list).toHaveLength(1);
  expect(list[0]!.unreadable).toBe(1);
  expect(await shownTriggers(jk)).toEqual([]);
});

it("a moment moved twice in one box session keeps every day it belonged to (the box's own row keeps its days)", async () => {
  clock("2026-12-01T21:40:00");
  const jk = await key();
  const tid = newTriggerId("2026-12-01");
  const s = session(tid);
  const f = fields();
  await saveTrigger(jk, MAC, s, { ...f, when: new Date("2026-11-29T20:00:00").getTime() });
  // The box still holds the days it opened with (none): the row's own days stay.
  await saveTrigger(jk, MAC, s, { ...f, when: new Date("2026-11-30T20:00:00").getTime() });
  expect((await readTrigger(jk, tid)).fields.days).toEqual(["2026-11-29", "2026-11-30", "2026-12-01"]);
});
