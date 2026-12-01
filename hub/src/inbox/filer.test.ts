import Dexie from "dexie";
import { vi } from "vitest";
import { applyUntracked } from "../data/changeTracking";
import { db, HubDB } from "../data/db";
import { exportBackup, parseBackup, restoreBackup } from "../data/backup";
import { editFreeform, listExerciseEntries, readExerciseProgress } from "../data/repo";
import { validJournal } from "../data/validate";
import { addDays, todayISO } from "../domain/dates";
import type { JournalKey } from "../journal/crypto";
import { JOURNAL_KEY_META } from "../journal/keyStore";
import { exerciseDoneDays } from "../journal/rows";
import { FakeSyncServer } from "../sync/fakeServer";
import { saveSyncSettings, syncOnce } from "../sync/engine";
import { confirmedDevice, keyFor } from "../test/journalKey";
import { readJournalDays } from "../together/journalNotes";
import { newDropId, newInboxKey, sealDrop } from "./crypto";
import { INBOX_DAYS_BACK, isClaudeFreeformId, utcDay } from "./drop";
import { FakeInboxServer } from "./fakeInboxServer";
import { runInbox, type InboxOutcome } from "./filer";
import { readInboxKeys } from "./keys";
import { inboxStatus, sendEntries } from "./sender";

// The Claude inbox end to end on this build: Claude seals entries (sender.ts) to the key a device
// made by itself (keys.ts); devices file them as Freeform work (filer.ts) exactly once, and only
// report one filed once the server has her words. Fake servers; made-up words only.

const TOKEN = "c1a0".padEnd(64, "0"); // fake sync token
const INBOX_TOKEN = "1b0c".padEnd(64, "9"); // fake inbox token
const SERVER = "https://sync.example.test";
const TODAY = todayISO();
const YESTERDAY = addDays(TODAY, -1);
const TOMORROW = addDays(TODAY, 1);
let jk: JournalKey;
const open: HubDB[] = [];
beforeAll(async () => {
  jk = await keyFor("fake-journal-claude-inbox");
});

async function freshDevice() {
  await Promise.all([db.journal.clear(), db.files.clear(), db.pending.clear(), db.syncMeta.clear(), db.quarantine.clear()]);
  await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
  await confirmedDevice(db, jk);
}
beforeEach(freshDevice);
afterEach(async () => {
  vi.restoreAllMocks();
  for (const d of open.splice(0)) {
    d.close();
    await Dexie.delete(d.name);
  }
});

function servers() {
  const sync = new FakeSyncServer(TOKEN);
  const inbox = new FakeInboxServer(sync, INBOX_TOKEN);
  return { sync, inbox, claude: { serverUrl: SERVER, token: INBOX_TOKEN } };
}

/** A run after a sync in this session (as the runner makes it once a sync has finished). */
const run = (inbox: FakeInboxServer): Promise<InboxOutcome> => runInbox({ fetch: inbox.fetch, today: TODAY, mayMakeKey: true });
const sync = async (inbox: FakeInboxServer, d: HubDB = db) => expect((await syncOnce({ db: d, fetch: inbox.fetch })).kind).toBe("ok");
const ok = (o: InboxOutcome) => {
  if (o.kind !== "ok") throw new Error(`inbox run: ${o.kind}`);
  return o;
};

/** This device made and published its inbox key: sync, run (key made), sync (row sent), run (published). */
async function readyDevice(inbox: FakeInboxServer) {
  await sync(inbox);
  await run(inbox);
  await sync(inbox);
  await run(inbox);
  expect(inbox.keys).toHaveLength(1);
}

const claudeEntries = (entries: { date: string; title: string; text: string }[]) => entries;

describe("the key", () => {
  it("is made once, by itself, only after the first full pull, and published only once the server has its sealed row", async () => {
    const { inbox } = servers();
    ok(await run(inbox)); // before any pull: no key yet
    expect(await db.journal.where("kind").equals("inbox-key").count()).toBe(0);

    await sync(inbox);
    ok(await run(inbox));
    const rows = await db.journal.where("kind").equals("inbox-key").toArray();
    expect(rows).toHaveLength(1);
    expect(rows.every(validJournal)).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/"d"|"jwk"/); // sealed: no key material in clear
    expect(inbox.keys).toHaveLength(0); // its row hasn't reached the server yet

    await sync(inbox);
    ok(await run(inbox));
    ok(await run(inbox));
    expect(inbox.keys).toHaveLength(1);
    expect(inbox.keys[0]!.kid).toBe((await readInboxKeys(jk))[0]!.kid);
    expect(inbox.calls.filter((c) => c.path === "/v1/inbox/keys")).toHaveLength(1); // remembered
    expect(await db.journal.where("kind").equals("inbox-key").count()).toBe(1); // never a second key
    expect(inbox.calls.every((c) => c.token === TOKEN)).toBe(true); // the device only ever uses its sync token
  });

  it("a device opening the app makes no key before this session's sync has pulled the one already made (review 1)", async () => {
    const { inbox } = servers();
    await readyDevice(inbox);
    const kid = inbox.keys[0]!.kid;
    // Another device, already set up in an earlier session ("first pull done"), with the key not pulled yet.
    await freshDevice();
    await db.syncMeta.put({ key: "firstPullDone", value: true });
    ok(await runInbox({ fetch: inbox.fetch, today: TODAY })); // the opening run
    expect(await db.journal.where("kind").equals("inbox-key").count()).toBe(0);
    await sync(inbox);
    ok(await run(inbox));
    expect((await readInboxKeys(jk)).map((k) => k.kid)).toEqual([kid]);
    expect(inbox.keys).toHaveLength(1);
  });

  it("a key row held in quarantine (from before an update) is a key: none is made beside it (review 1)", async () => {
    const { inbox } = servers();
    await sync(inbox);
    await db.quarantine.put({ table: "journal", id: "inbox-key:0123456789abcdef", updatedAt: 5, data: { pretend: true }, reason: "pretend", cursor: 0 });
    ok(await run(inbox));
    expect(await db.journal.where("kind").equals("inbox-key").count()).toBe(0);
  });

  it("another device takes the key that is already there instead of making its own", async () => {
    const { inbox } = servers();
    await readyDevice(inbox);
    const kid = inbox.keys[0]!.kid;
    await freshDevice(); // a second device, same journal
    await sync(inbox);
    ok(await run(inbox));
    expect((await readInboxKeys(jk)).map((k) => k.kid)).toEqual([kid]);
    expect(inbox.keys).toHaveLength(1);
  });
});

describe("filing", () => {
  it("files a drop as Freeform work on its day, marked as Claude's; reported filed only once the server has it", async () => {
    const { inbox, claude } = servers();
    await readyDevice(inbox);
    const { sent } = await sendEntries(claude, claudeEntries([{ date: YESTERDAY, title: "Pretend Gorsemoor notes", text: "Pretend **bold** line\n• Pretend bullet" }]), inbox.fetch, { today: TODAY });
    expect(sent).toHaveLength(1);
    expect(JSON.stringify([...inbox.drops.values()])).not.toContain("Gorsemoor"); // the server only sees ciphertext

    const first = ok(await run(inbox));
    expect(first).toMatchObject({ filed: 1, reported: 0, waitingForSync: 1, invalid: [] });
    expect(inbox.drops.get(sent[0]!.id)!.state).toBe("waiting"); // not before the server has her words
    const { entries } = await listExerciseEntries(jk, TOMORROW);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ date: YESTERDAY, theme: "Pretend Gorsemoor notes", text: "Pretend **bold** line\n• Pretend bullet", saved: true, submitted: true });
    expect(isClaudeFreeformId(entries[0]!.id)).toBe(true);
    // It counts as that day's exercise, as any freeform work does.
    expect(exerciseDoneDays((await readExerciseProgress(jk)).marks).has(YESTERDAY)).toBe(true);

    await sync(inbox);
    expect(ok(await run(inbox))).toMatchObject({ filed: 0, reported: 1, waitingForSync: 0 });
    expect(inbox.drops.get(sent[0]!.id)).toMatchObject({ state: "filed", body: null });
    expect(await inboxStatus(claude, inbox.fetch)).toEqual([expect.objectContaining({ id: sent[0]!.id, state: "filed" })]);
    expect(ok(await run(inbox))).toMatchObject({ filed: 0, reported: 0 });
    expect((await listExerciseEntries(jk, TOMORROW)).entries).toHaveLength(1);

    // Edited by her: still Claude's (the marker comes from the id), and it goes to Together as freeform work.
    await editFreeform(jk, YESTERDAY, "device-pretend-0001", entries[0]!.id, "Pretend Gorsemoor notes", "Pretend edited words");
    const after = (await listExerciseEntries(jk, TOMORROW)).entries;
    expect(after).toHaveLength(1);
    expect(after[0]!.text).toBe("Pretend edited words");
    expect(isClaudeFreeformId(after[0]!.id)).toBe(true);
    const days = await readJournalDays(jk, TOMORROW);
    expect(days.exercise?.notes.get(YESTERDAY)?.full).toContain("Pretend Gorsemoor notes");
    expect(days.exercise?.notes.get(YESTERDAY)?.freeform?.keys).toHaveLength(1);
  });

  it("two devices filing the same drop at once make ONE entry", async () => {
    const { inbox, sync: server, claude } = servers();
    await readyDevice(inbox);
    const { sent } = await sendEntries(claude, [{ date: YESTERDAY, title: "Pretend twice", text: "Pretend words once" }], inbox.fetch, { today: TODAY });

    // Device A files it and, before it syncs, is set aside (its database copied out).
    expect(ok(await run(inbox)).filed).toBe(1);
    const a = new HubDB("claude-inbox-device-a");
    open.push(a);
    const meta = await db.syncMeta.toArray();
    const rows = await db.journal.toArray();
    const pending = await db.pending.toArray();
    await applyUntracked(a, async () => {
      await a.syncMeta.bulkPut(meta);
      await a.journal.bulkPut(rows);
      await a.pending.bulkPut(pending);
    });

    // Device B (this database, a new device id) hasn't seen A's entry: it files the drop too.
    await freshDevice();
    await sync(inbox);
    expect(ok(await run(inbox)).filed).toBe(1);

    // Both sync. One entry row on the server, one entry everywhere.
    await sync(inbox, a);
    await sync(inbox);
    const entryRows = [...server.rows.values()].filter((r) => r.table === "journal" && r.id.endsWith(":claude-inbox"));
    expect(entryRows).toHaveLength(1);
    const { entries } = await listExerciseEntries(jk, TOMORROW);
    expect(entries.map((e) => [e.theme, e.text, e.others.length])).toEqual([["Pretend twice", "Pretend words once", 0]]);
    const marks = (await readExerciseProgress(jk)).marks.filter((m) => m.id === entries[0]!.id);
    expect(new Set(marks.map((m) => m.device)).size).toBe(2); // each device's own mark, one day
    expect(exerciseDoneDays(marks).size).toBe(1);
    expect((await readJournalDays(jk, TOMORROW)).exercise?.notes.get(YESTERDAY)?.freeform?.keys).toHaveLength(1);

    expect(ok(await run(inbox)).reported).toBe(1);
    expect(inbox.drops.get(sent[0]!.id)!.state).toBe("filed");
  });

  it("a drop that fails to save is not reported and waits; the next run files it", async () => {
    const { inbox, claude } = servers();
    await readyDevice(inbox);
    const { sent } = await sendEntries(claude, [{ date: TODAY, title: "Pretend retry", text: "Pretend words" }], inbox.fetch, { today: TODAY });
    const spy = vi.spyOn(db.journal, "bulkPut").mockRejectedValueOnce(new Error("pretend full disk"));
    expect(ok(await run(inbox))).toMatchObject({ filed: 0, reported: 0, waitingForSync: 0 });
    expect(inbox.drops.get(sent[0]!.id)!.state).toBe("waiting");
    expect((await listExerciseEntries(jk, TOMORROW)).entries).toHaveLength(0);
    spy.mockRestore();

    expect(ok(await run(inbox)).filed).toBe(1);
    // Sync fails (offline): still not reported.
    expect((await syncOnce({ db, fetch: async () => { throw new TypeError("offline"); } })).kind).toBe("offline");
    expect(ok(await run(inbox))).toMatchObject({ reported: 0, waitingForSync: 1 });
    await sync(inbox);
    expect(ok(await run(inbox)).reported).toBe(1);
  });

  it("an invalid drop is never filed or dropped: kept on the server with its reason, and shown", async () => {
    const { inbox } = servers();
    await readyDevice(inbox);
    const key = inbox.keys[0]!;
    const drop = async (payload: unknown, mangle?: (d: Awaited<ReturnType<typeof sealDrop>>) => void) => {
      const d = await sealDrop(key.pub, newDropId(), payload);
      mangle?.(d);
      await inbox.fetch(`${SERVER}/v1/inbox/drop`, { method: "POST", headers: { Authorization: `Bearer ${INBOX_TOKEN}` }, body: JSON.stringify(d) });
      return d.id;
    };
    const sentDay = utcDay(Date.now()); // the fake server's day it takes them
    const future = await drop({ v: 1, date: addDays(sentDay, 2), title: "Pretend", text: "Pretend", sentAt: 5 });
    const old = await drop({ v: 1, date: addDays(sentDay, -62), title: "Pretend", text: "Pretend", sentAt: 6 });
    const empty = await drop({ v: 1, date: TODAY, title: "Pretend", text: "  ", sentAt: 7 });
    const tampered = await drop({ v: 1, date: TODAY, title: "Pretend", text: "Pretend", sentAt: 8 }, (d) => void (d.ct = `${d.ct.slice(0, -8)}AAAAAAA=`));

    const out = ok(await run(inbox));
    expect(out.filed).toBe(0);
    const reasons = Object.fromEntries(out.invalid.map((i) => [i.id, i.reason]));
    expect(reasons).toEqual({ [future]: "future_date", [old]: "too_old", [empty]: "no_text", [tampered]: "cannot_open" });
    for (const id of [future, old, empty, tampered]) {
      expect(inbox.drops.get(id)).toMatchObject({ state: "invalid", body: expect.objectContaining({ ct: expect.any(String) }) });
    }
    expect(await db.journal.where("kind").equals("exercise-entry").count()).toBe(0);
    // Still shown on the next run (from the server), not reported again.
    const reports = inbox.calls.filter((c) => c.path === "/v1/inbox/report").length;
    expect(ok(await run(inbox)).invalid).toHaveLength(4);
    expect(inbox.calls.filter((c) => c.path === "/v1/inbox/report").length).toBe(reports);
  });

  it.each([
    ["filed the day after it was sent, dated INBOX_DAYS_BACK days before then", -INBOX_DAYS_BACK, 1],
    ["filed on a device a day behind (another time zone), dated the day it was sent", 0, -1],
  ])("never stranded by the filing device's own day: %s (review 2)", async (_name, back, deviceOffset) => {
    const { inbox, claude } = servers();
    await readyDevice(inbox);
    const sentDay = utcDay(Date.now());
    const { sent } = await sendEntries(claude, [{ date: addDays(sentDay, back), title: "Pretend late", text: "Pretend words" }], inbox.fetch, { today: sentDay });
    const out = ok(await runInbox({ fetch: inbox.fetch, today: addDays(sentDay, deviceOffset), mayMakeKey: true }));
    expect(out).toMatchObject({ filed: 1, invalid: [] });
    expect(inbox.drops.get(sent[0]!.id)!.state).toBe("waiting"); // until synced
  });

  it("a drop for a key not here yet waits (never invalid)", async () => {
    const { inbox } = servers();
    await readyDevice(inbox);
    const stranger = await newInboxKey();
    inbox.keys.push({ kid: stranger.kid, pub: stranger.pub, at: 1 });
    const d = await sealDrop(stranger.pub, newDropId(), { v: 1, date: TODAY, title: "Pretend", text: "Pretend", sentAt: 9 });
    await inbox.fetch(`${SERVER}/v1/inbox/drop`, { method: "POST", headers: { Authorization: `Bearer ${INBOX_TOKEN}` }, body: JSON.stringify(d) });
    expect(ok(await run(inbox))).toMatchObject({ filed: 0, waitingForKey: 1, invalid: [] });
    expect(inbox.drops.get(d.id)!.state).toBe("waiting");
  });

  it("does nothing with the journal locked, without sync, or against a Worker from before the inbox", async () => {
    const { inbox } = servers();
    await sync(inbox);
    inbox.old = true;
    expect((await run(inbox)).kind).toBe("unavailable");
    await sync(inbox); // sync itself is untouched
    await db.syncMeta.delete(JOURNAL_KEY_META);
    expect((await run(inbox)).kind).toBe("locked");
    await db.syncMeta.delete("token");
    expect((await run(inbox)).kind).toBe("off");
  });

  it("Claude's sender checks every entry first and sends nothing when one fails", async () => {
    const { inbox, claude } = servers();
    await readyDevice(inbox);
    await expect(
      sendEntries(claude, [{ date: TODAY, title: "Pretend fine", text: "Pretend" }, { date: TOMORROW, title: "Pretend", text: "Pretend" }], inbox.fetch, { today: TODAY }),
    ).rejects.toThrow(/Entry 2: future_date/);
    expect(inbox.drops.size).toBe(0);
  });
});

describe("backups", () => {
  it.each(["replace", "merge"] as const)("the sealed key row is in a backup and restores with %s; drops are not in backups", async (mode) => {
    const { inbox, claude } = servers();
    await readyDevice(inbox);
    await sendEntries(claude, [{ date: YESTERDAY, title: "Pretend Gorsemoor", text: "Pretend words" }], inbox.fetch, { today: TODAY });
    const file = JSON.parse(JSON.stringify(await exportBackup(TODAY)));
    expect(() => parseBackup(file)).not.toThrow();
    const ids = file.journal.map((r: { id: string }) => r.id);
    expect(ids.filter((id: string) => id.startsWith("inbox-key:"))).toHaveLength(1);
    expect(JSON.stringify(file)).not.toMatch(/Gorsemoor|"jwk"/);

    await Promise.all([db.journal.clear(), db.pending.clear(), db.syncMeta.clear(), db.quarantine.clear()]);
    await confirmedDevice(db, jk);
    await restoreBackup(file, mode);
    expect((await readInboxKeys(jk)).map((k) => k.kid)).toEqual([inbox.keys[0]!.kid]);
  });
});
