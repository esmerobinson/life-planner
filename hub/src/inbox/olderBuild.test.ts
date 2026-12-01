import { vi } from "vitest";
import { db } from "../data/db";
import { exportBackup, restoreBackup } from "../data/backup";
import { listExerciseEntries } from "../data/repo";
import { validJournal } from "../data/validate";
import { addDays, todayISO } from "../domain/dates";
import type { JournalRow } from "../domain/types";
import type { JournalKey } from "../journal/crypto";
import { FakeSyncServer } from "../sync/fakeServer";
import { getMeta, saveSyncSettings, syncOnce } from "../sync/engine";
import { confirmedDevice, keyFor } from "../test/journalKey";
import { FakeInboxServer } from "./fakeInboxServer";
import { runInbox } from "./filer";
import { readInboxKeys } from "./keys";
import { sendEntries } from "./sender";

// A device on the build before the Claude inbox: it has no "inbox-key" journal kind (its
// validJournal refuses it, as the live validate.ts does) and never calls /v1/inbox/*. The older
// app is this code with that kind taken out of JOURNAL_KINDS (as testingTogetherOlderVersion does
// for share/learned). It must take the newer device's rows without a crash, lose nothing, keep
// the key row (sealed) for after its update, and show Claude's entries as ordinary freeform work.

const older = vi.hoisted(() => ({ removed: ["inbox-key"], list: [] as string[] }));
vi.mock("../domain/types", async (importOriginal) => {
  const real = await importOriginal<typeof import("../domain/types")>();
  older.list.push(...real.JOURNAL_KINDS);
  return { ...real, JOURNAL_KINDS: older.list };
});
const toOlder = () => older.removed.forEach((k) => older.list.includes(k) && older.list.splice(older.list.indexOf(k), 1));
const update = () => older.list.push(...older.removed.filter((k) => !older.list.includes(k)));

const TOKEN = "01de".padEnd(64, "0"); // fake
const INBOX_TOKEN = "01df".padEnd(64, "0"); // fake
const SERVER = "https://sync.example.test";
const TODAY = todayISO();
let jk: JournalKey;
beforeAll(async () => {
  jk = await keyFor("fake-journal-inbox-older");
});
beforeEach(async () => {
  update();
  await Promise.all([db.journal.clear(), db.pending.clear(), db.syncMeta.clear(), db.quarantine.clear()]);
  await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
  await confirmedDevice(db, jk);
});
afterEach(update);

/** The newer device (this database, on this build) makes the key and files one Claude entry; then this database becomes the older app, empty. */
async function newerDeviceFiles() {
  const server = new FakeSyncServer(TOKEN);
  const inbox = new FakeInboxServer(server, INBOX_TOKEN);
  const go = async () => {
    expect((await syncOnce({ db, fetch: inbox.fetch })).kind).toBe("ok");
    await runInbox({ fetch: inbox.fetch, today: TODAY, mayMakeKey: true });
  };
  await go();
  await go();
  await sendEntries({ serverUrl: SERVER, token: INBOX_TOKEN }, [{ date: addDays(TODAY, -2), title: "Pretend Gorsemoor", text: "Pretend words" }], inbox.fetch, { today: TODAY });
  await go();
  await go();
  expect([...inbox.drops.values()][0]!.state).toBe("filed");
  const keyRow = (await db.journal.where("kind").equals("inbox-key").first()) as JournalRow;

  toOlder();
  await Promise.all([db.journal.clear(), db.pending.clear(), db.syncMeta.clear(), db.quarantine.clear()]);
  await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
  await confirmedDevice(db, jk);
  return { server, inbox, keyRow };
}

it("the older app really refuses the key row's kind", async () => {
  const { keyRow } = await newerDeviceFiles();
  expect(validJournal(keyRow)).toBe(false);
  update();
  expect(validJournal(keyRow)).toBe(true);
});

it("receiving them: the key row waits in quarantine, Claude's entry shows as freeform work, sync carries on; after the update the key applies", async () => {
  const { server, keyRow } = await newerDeviceFiles();
  expect((await syncOnce({ db, fetch: server.fetch })).kind).toBe("ok");
  expect(await getMeta(db, "cursor")).toBe(server.seq);
  expect(await db.journal.get(keyRow.id)).toBeUndefined();
  expect((await db.quarantine.toArray()).map((q) => q.id)).toEqual([keyRow.id]);
  const { entries } = await listExerciseEntries(jk, addDays(TODAY, 1));
  expect(entries.map((e) => [e.theme, e.text])).toEqual([["Pretend Gorsemoor", "Pretend words"]]);

  update();
  expect((await syncOnce({ db, fetch: server.fetch })).kind).toBe("ok");
  expect(await db.quarantine.count()).toBe(0);
  expect(await readInboxKeys(jk)).toHaveLength(1);
});

it("a backup made by the older app keeps the key row (sealed) and restores; it applies after the update", async () => {
  const { server, keyRow } = await newerDeviceFiles();
  await syncOnce({ db, fetch: server.fetch });
  const file = JSON.parse(JSON.stringify(await exportBackup(TODAY)));
  expect(file.journal.map((r: JournalRow) => r.id)).toContain(keyRow.id);
  await Promise.all([db.journal.clear(), db.pending.clear(), db.syncMeta.clear(), db.quarantine.clear()]);
  await confirmedDevice(db, jk);
  await restoreBackup(file, "replace");
  expect((await db.quarantine.toArray()).map((q) => q.id)).toContain(keyRow.id);
  update();
  await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
  expect((await syncOnce({ db, fetch: server.fetch })).kind).toBe("ok");
  expect(await readInboxKeys(jk)).toHaveLength(1);
});
