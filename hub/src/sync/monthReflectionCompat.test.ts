import Dexie from "dexie";
import { vi } from "vitest";
import { HubDB } from "../data/db";
import type { JournalRow } from "../domain/types";
import { journalAad, sealJson, type JournalKey } from "../journal/crypto";
import { keyFor } from "../test/journalKey";
import { FakeSyncServer } from "./fakeServer";
import { getMeta, saveSyncSettings, syncOnce } from "./engine";

// A month's reflections (monthly review, "month-reflection", filed under the month's first day). An
// app version from before them (simulated: its validJournal refuses the kind, as the previous
// release's does) must hold them in quarantine, keep syncing everything else, and apply them after
// an update. Made-up values only.

const older = vi.hoisted(() => ({ on: true }));
vi.mock("../data/validate", async (importOriginal) => {
  const real = await importOriginal<typeof import("../data/validate")>();
  return {
    ...real,
    validJournal: (r: unknown): r is JournalRow => real.validJournal(r) && !(older.on && (r as { kind?: string }).kind === "month-reflection"),
  };
});

const TOKEN = "5ba8".padEnd(64, "0"); // fake
const SERVER = "https://sync.example.test";
let jk: JournalKey;
const open: HubDB[] = [];
beforeAll(async () => {
  jk = await keyFor("fake-journal-month-compat");
});
afterEach(async () => {
  for (const d of open.splice(0)) {
    d.close();
    await Dexie.delete(d.name);
  }
});

async function sealed(kind: JournalRow["kind"], id: string, date: string, entry: unknown): Promise<JournalRow> {
  return { id, kind, date, fp: jk.fp, ...(await sealJson(jk.key, entry, journalAad(id))), updatedAt: 0 };
}

it("an older app version quarantines a month's reflections (no crash), keeps syncing the rest, applies them after an update", async () => {
  const reflection = await sealed("month-reflection", "month-reflection:2026-11-01:device-phone-01_a1", "2026-11-01", {
    v: 1, text: "Pretend month words", submittedAt: 1, doneOn: "2026-12-02", at: 1,
  });
  const page = await sealed("page", "page:2026-12-02:3f2a1b4c-0000-4000-8000-000000000006", "2026-12-02", { v: 1, text: "Pretend page", at: 2 });
  const server = new FakeSyncServer(TOKEN);
  const changes = [reflection, page].map((r, i) => ({ table: "journal", id: r.id, updatedAt: 10 + i, data: { ...r, updatedAt: 10 + i } }));
  await server.fetch(`${SERVER}/v1/sync`, {
    method: "POST", headers: { Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ deviceId: "newer-device-1", cursor: 0, changes }),
  });
  const old = new HubDB("month-compat-1");
  open.push(old);
  await saveSyncSettings(old, { serverUrl: SERVER, token: TOKEN });
  expect((await syncOnce({ db: old, fetch: server.fetch })).kind).toBe("ok");
  expect(await old.journal.get(page.id)).toBeTruthy();
  expect(await old.journal.get(reflection.id)).toBeUndefined();
  expect((await old.quarantine.toArray()).map((q) => q.id)).toEqual([reflection.id]);
  expect(await getMeta(old, "cursor")).toBe(server.seq);
  expect(await old.pending.count()).toBe(0);

  older.on = false; // the update
  await syncOnce({ db: old, fetch: server.fetch });
  expect(await old.journal.get(reflection.id)).toMatchObject({ kind: "month-reflection", date: "2026-11-01" });
  expect(await old.quarantine.count()).toBe(0);
});
