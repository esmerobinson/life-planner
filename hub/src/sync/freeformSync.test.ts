import Dexie from "dexie";
import { vi } from "vitest";
import { db, HubDB } from "../data/db";
import { addFreeform, deleteFreeform, editFreeform } from "../data/repo";
import { validJournal } from "../data/validate";
import { confirmedDevice, keyFor } from "../test/journalKey";
import type { JournalKey } from "../journal/crypto";
import { FakeSyncServer } from "./fakeServer";
import { saveSyncSettings, syncOnce } from "./engine";

// Freeform work (journal/freeform.ts) syncs like every journal row: its rows are the existing
// "exercise" and "exercise-entry" kinds with the usual ids, so another device (on this build or
// the released one, whose row check is the same) takes them all and holds none back. Made-up words.

const TOKEN = "f7ee".padEnd(64, "0"); // fake
const SERVER = "https://sync.example.test";
const ME = "device-mac-0001";
let jk: JournalKey;
const open: HubDB[] = [];
beforeAll(async () => {
  jk = await keyFor("fake-journal-freeform-sync");
});
let clock = 1_800_000_000_000;
beforeEach(async () => {
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 10));
  await Promise.all([db.journal.clear(), db.files.clear(), db.pending.clear(), db.syncMeta.clear(), db.quarantine.clear()]);
  await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
  await confirmedDevice(db, jk);
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const d of open.splice(0)) {
    d.close();
    await Dexie.delete(d.name);
  }
});

it("added, edited and deleted freeform work reaches another device whole: every row taken, none held back", async () => {
  const server = new FakeSyncServer(TOKEN);
  const id = await addFreeform(jk, "2026-11-29", ME, "Pretend title", "Pretend line one\nPretend line two");
  await editFreeform(jk, "2026-11-29", ME, id, "Pretend title", "Pretend edited");
  const gone = await addFreeform(jk, "2026-11-27", ME, "Pretend gone", "Pretend words");
  await deleteFreeform(jk, "2026-11-27", ME, gone, "Pretend gone");
  expect((await syncOnce({ db, fetch: server.fetch })).kind).toBe("ok");
  expect(await db.pending.count()).toBe(0);

  const phone = new HubDB("freeform-sync-phone");
  open.push(phone);
  await saveSyncSettings(phone, { serverUrl: SERVER, token: TOKEN });
  expect((await syncOnce({ db: phone, fetch: server.fetch })).kind).toBe("ok");
  const mine = (await db.journal.where("kind").anyOf("exercise", "exercise-entry").toArray()).sort((a, b) => a.id.localeCompare(b.id));
  const theirs = (await phone.journal.where("kind").anyOf("exercise", "exercise-entry").toArray()).sort((a, b) => a.id.localeCompare(b.id));
  expect(mine).toHaveLength(6); // 2 marks rows, 4 entry rows (added, edited, added, deleted)
  expect(theirs.map((r) => [r.id, r.ct])).toEqual(mine.map((r) => [r.id, r.ct]));
  expect(theirs.every(validJournal)).toBe(true);
  expect(await phone.quarantine.count()).toBe(0);
});
