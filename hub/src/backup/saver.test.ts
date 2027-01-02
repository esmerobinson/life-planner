import { createHash } from "node:crypto";
import { db } from "../data/db";
import { addFreeform, saveSharePrivate } from "../data/repo";
import { DEVICE, emptyDb, journalDay } from "../together/testKit";
import { readBackup } from "./format";
import { BackupRunner } from "./runner";
import { RESAVE_MS, runBackup, switchBackup, type BackupOutcome } from "./saver";

// When the exercise backup saves, and when it must not. The stand-in server answers as
// sync/src/exerciseBackup.ts does. Made-up words only.

const DAY = "2026-11-28";
const NOW = new Date("2026-11-30T10:00:00").getTime();
const TOKEN = "5ec7".padEnd(64, "a");

function server() {
  const s = {
    on: true, body: null as string | null, savedAt: null as number | null, now: NOW, old: false, offline: false,
    seen: [] as { path: string; method: string; auth: string | null; body: string }[],
    fetch: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (s.offline) throw new TypeError("offline");
      const path = new URL(String(input)).pathname;
      const body = String(init.body ?? "");
      s.seen.push({ path, method: init.method ?? "GET", auth: new Headers(init.headers).get("Authorization"), body });
      const reply = (status: number, v: unknown) => new Response(JSON.stringify(v), { status });
      if (s.old) return reply(404, { error: "not_found" });
      if (path.endsWith("/switch")) {
        s.on = JSON.parse(body).on;
        if (!s.on) s.body = s.savedAt = null;
      } else if (path === "/v1/exercise-backup") {
        if (!readBackup(JSON.parse(body))) return reply(400, { error: "bad_backup" });
        if (!s.on) return reply(409, { error: "backup_off" });
        s.body = body;
        s.savedAt = s.now;
      }
      return reply(200, { on: s.on, hash: s.body === null ? null : createHash("sha256").update(s.body).digest("hex"), savedAt: s.savedAt, days: 1 });
    }) as typeof fetch,
  };
  return s;
}
const saves = (s: ReturnType<typeof server>) => s.seen.filter((r) => r.path === "/v1/exercise-backup").length;
const run = (s: ReturnType<typeof server>) => runBackup({ fetch: s.fetch, now: () => s.now });

beforeEach(async () => {
  await emptyDb();
  await db.syncMeta.bulkPut([{ key: "serverUrl", value: "https://sync.example.test/" }, { key: "token", value: TOKEN }, { key: "firstPullDone", value: true }]);
});

it("saves; unchanged, not again until an hour has passed; a change saves at once and replaces it all", async () => {
  const s = server();
  const { jk } = await journalDay(DAY, { exercise: true });
  expect(await run(s)).toEqual({ kind: "ok", saved: true });
  expect(s.body).toContain("Pretend exercise answer");
  expect(s.seen.every((r) => r.auth === `Bearer ${TOKEN}`)).toBe(true);
  expect(await run(s)).toEqual({ kind: "ok", saved: false });
  s.now += RESAVE_MS;
  expect(await run(s)).toEqual({ kind: "ok", saved: true });
  await saveSharePrivate(jk, DAY, "exercise", true);
  expect(await run(s)).toEqual({ kind: "ok", saved: true });
  expect(s.body).not.toContain("Pretend exercise answer");
});

it("another device's older copy is put right, though nothing changed here", async () => {
  const s = server();
  await journalDay(DAY, { exercise: true });
  await run(s);
  s.body = JSON.stringify({ v: 1, olderLeftOut: false, days: [] });
  expect(await run(s)).toEqual({ kind: "ok", saved: true });
  expect(s.body).toContain("Pretend exercise answer");
});

it("never saves while off, before the first full pull, with the journal locked, without sync, offline or to an older server", async () => {
  const s = server();
  expect(await run(s)).toEqual({ kind: "waiting" }); // locked: no key here
  await journalDay(DAY, { exercise: true });
  await db.syncMeta.put({ key: "firstPullDone", value: false });
  expect(await run(s)).toEqual({ kind: "waiting" });
  await db.syncMeta.put({ key: "firstPullDone", value: true });
  await switchBackup({ fetch: s.fetch }, false);
  expect(await run(s)).toEqual({ kind: "switched-off" });
  await switchBackup({ fetch: s.fetch }, true);
  s.old = true;
  expect(await run(s)).toEqual({ kind: "unavailable" });
  s.old = false;
  s.offline = true;
  expect(await run(s)).toEqual({ kind: "unavailable" });
  expect(await switchBackup({ fetch: s.fetch }, false)).toBeNull();
  s.offline = false;
  await db.syncMeta.delete("token");
  expect(await run(s)).toEqual({ kind: "no-sync" });
  expect(saves(s)).toBe(0);
});

it("her journal isn't changed by a run", async () => {
  const s = server();
  const { jk } = await journalDay(DAY);
  await addFreeform(jk, DAY, DEVICE, "Pretend title", "Pretend words");
  const before = JSON.stringify([await db.journal.toArray(), await db.pending.toArray()]);
  await run(s);
  expect(JSON.stringify([await db.journal.toArray(), await db.pending.toArray()])).toBe(before);
});

it("the runner: only after a sync that finished in this session, never on opening", async () => {
  let runs = 0;
  const runner = new BackupRunner(async () => (runs++, { kind: "waiting" } satisfies BackupOutcome));
  let state = { status: "idle", lastSyncedAt: 1 as number | null };
  const fns = new Set<() => void>();
  const stop = runner.start({ getState: () => state, subscribe: (fn) => (fns.add(fn), () => fns.delete(fn)) });
  const set = async (x: typeof state) => {
    state = x;
    fns.forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 0));
  };
  expect(runs).toBe(0);
  await set({ status: "syncing", lastSyncedAt: 1 });
  await set({ status: "error", lastSyncedAt: 1 });
  expect(runs).toBe(0);
  await set({ status: "idle", lastSyncedAt: 2 });
  expect(runs).toBe(1);
  await set({ status: "idle", lastSyncedAt: 2 });
  expect(runs).toBe(1);
  stop();
});
