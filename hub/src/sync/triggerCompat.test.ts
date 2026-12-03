import Dexie from "dexie";
import { vi } from "vitest";
import { HubDB } from "../data/db";
import type { JournalRow } from "../domain/types";
import { journalAad, sealJson, type JournalKey } from "../journal/crypto";
import { newTrigger } from "../journal/triggers";
import { keyFor } from "../test/journalKey";
import { FakeSyncServer } from "./fakeServer";
import { getMeta, saveSyncSettings, syncOnce } from "./engine";

// A new journal kind, "trigger" (journal/triggers.ts). An app version from before it (simulated:
// its validJournal refuses the kind, as the previous release's does) must hold the rows in
// quarantine, keep syncing everything else, and apply them after an update. Made-up values only.

const older = vi.hoisted(() => ({ on: true }));
vi.mock("../data/validate", async (importOriginal) => {
  const real = await importOriginal<typeof import("../data/validate")>();
  return {
    ...real,
    validJournal: (r: unknown): r is JournalRow => real.validJournal(r) && !(older.on && (r as { kind?: string }).kind === "trigger"),
  };
});

const TOKEN = "7c1e".padEnd(64, "0"); // fake
const SERVER = "https://sync.example.test";
const DAY = "2026-11-30";
let jk: JournalKey;
const open: HubDB[] = [];
beforeAll(async () => {
  jk = await keyFor("fake-journal-trigger-compat");
});
afterEach(async () => {
  for (const d of open.splice(0)) {
    d.close();
    await Dexie.delete(d.name);
  }
});

async function sealed(kind: JournalRow["kind"], id: string, entry: unknown): Promise<JournalRow> {
  return { id, kind, date: DAY, fp: jk.fp, ...(await sealJson(jk.key, entry, journalAad(id))), updatedAt: 0 };
}

it("an older app version quarantines trigger rows (no crash), keeps syncing the rest, applies them after an update", async () => {
  const trig = await sealed("trigger", `trigger:${DAY}:0123456789abcdef_device-phone-01_0a1b2c3d`, {
    v: 1, ...newTrigger(new Date(`${DAY}T21:00:00`).getTime()), trigger: "Pretend Thornby remark", fight: "no", days: [DAY], submittedAt: null, at: 1,
  });
  const page = await sealed("page", `page:${DAY}:3f2a1b4c-0000-4000-8000-000000000006`, { v: 1, text: "Pretend page", at: 2 });
  const server = new FakeSyncServer(TOKEN);
  const changes = [trig, page].map((r, i) => ({ table: "journal", id: r.id, updatedAt: 10 + i, data: { ...r, updatedAt: 10 + i } }));
  await server.fetch(`${SERVER}/v1/sync`, {
    method: "POST", headers: { Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ deviceId: "newer-device-1", cursor: 0, changes }),
  });
  const old = new HubDB("trigger-compat-1");
  open.push(old);
  await saveSyncSettings(old, { serverUrl: SERVER, token: TOKEN });
  expect((await syncOnce({ db: old, fetch: server.fetch })).kind).toBe("ok");
  expect(await old.journal.get(page.id)).toBeTruthy();
  expect(await old.journal.get(trig.id)).toBeUndefined();
  expect((await old.quarantine.toArray()).map((q) => q.id)).toEqual([trig.id]);
  expect(await getMeta(old, "cursor")).toBe(server.seq);
  expect((await syncOnce({ db: old, fetch: server.fetch })).kind).toBe("ok");
  expect(await old.pending.count()).toBe(0);

  older.on = false; // the update
  await syncOnce({ db: old, fetch: server.fetch });
  expect(await old.journal.get(trig.id)).toMatchObject({ kind: "trigger", date: DAY });
  expect(await old.quarantine.count()).toBe(0);
});
