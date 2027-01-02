import { createHash } from "node:crypto";
import { db } from "../data/db";
import { addFreeform, saveSharePrivate } from "../data/repo";
import { clock, DEVICE, emptyDb, journalDay } from "../together/testKit";
import { readBackup } from "./format";
import { BackupRunner } from "./runner";
import { RESAVE_MS, runBackup, switchBackup, type BackupOutcome } from "./saver";

// When the exercise backup saves, and when it must not. The stand-in server answers as
// sync/src/exerciseBackup.ts does. Made-up words only.

const DAY = "2026-11-28";
const NOW = new Date("2026-11-30T20:00:00Z").getTime();
const TOKEN = "5ec7".padEnd(64, "a");

function server() {
  const s = {
    on: true, behind: false, stale: false, body: null as string | null, savedAt: null as number | null, now: NOW, old: false, offline: false,
    seen: [] as { path: string; method: string; auth: string | null; body: string; cursor: string | null }[],
    fetch: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (s.offline) throw new TypeError("offline");
      const { pathname: path, searchParams } = new URL(String(input));
      const body = String(init.body ?? "");
      s.seen.push({ path, method: init.method ?? "GET", auth: new Headers(init.headers).get("Authorization"), body, cursor: searchParams.get("cursor") });
      const reply = (status: number, v: unknown) => new Response(JSON.stringify(v), { status });
      if (s.old) return reply(404, { error: "not_found" });
      if (path.endsWith("/switch")) {
        s.on = JSON.parse(body).on;
        if (!s.on) s.body = s.savedAt = null;
      } else if (path === "/v1/exercise-backup") {
        if (!readBackup(JSON.parse(body))) return reply(400, { error: "bad_backup" });
        if (!s.on) return reply(409, { error: "backup_off" });
        if (s.behind) return reply(409, { error: "backup_behind" });
        s.body = body;
        s.savedAt = s.now;
        s.stale = false;
      }
      return reply(200, { on: s.on, hash: s.body === null ? null : createHash("sha256").update(s.body).digest("hex"), savedAt: s.savedAt, days: 1, stale: s.stale });
    }) as typeof fetch,
  };
  return s;
}
const saves = (s: ReturnType<typeof server>) => s.seen.filter((r) => r.path === "/v1/exercise-backup").length;
const run = (s: ReturnType<typeof server>) => runBackup({ fetch: s.fetch, now: () => s.now });

/** As after a sync that sent everything. */
const sent = () => db.pending.clear();

beforeEach(async () => {
  await emptyDb();
  clock(`${DAY}T12:00:00`);
  await db.syncMeta.bulkPut([{ key: "serverUrl", value: "https://sync.example.test/" }, { key: "token", value: TOKEN }, { key: "firstPullDone", value: true }, { key: "cursor", value: 7 }]);
});

it("saves; unchanged, not again until an hour has passed; a change saves at once and replaces it all", async () => {
  const s = server();
  const { jk } = await journalDay(DAY, { exercise: true });
  await sent();
  expect(await run(s)).toEqual({ kind: "ok", saved: true });
  expect(s.body).toContain("Pretend exercise answer");
  expect(s.seen.every((r) => r.auth === `Bearer ${TOKEN}`)).toBe(true);
  expect(await run(s)).toEqual({ kind: "ok", saved: false });
  s.now += RESAVE_MS;
  expect(await run(s)).toEqual({ kind: "ok", saved: true });
  await saveSharePrivate(jk, DAY, "exercise", true);
  expect(await run(s)).toEqual({ kind: "waiting" }); // not sent from here yet: after the sync that sends it
  await sent();
  expect(await run(s)).toEqual({ kind: "ok", saved: true });
  expect(s.body).not.toContain("Pretend exercise answer");
});

it("a copy hiding its answers is saved again at once, even when nothing in it changed", async () => {
  const s = server();
  await journalDay(DAY, { exercise: true });
  await sent();
  await run(s);
  expect(await run(s)).toEqual({ kind: "ok", saved: false });
  s.stale = true;
  expect(await run(s)).toEqual({ kind: "ok", saved: true });
  expect(await run(s)).toEqual({ kind: "ok", saved: false });
});

it("an exercise the server refuses doesn't hold up a private tick", async () => {
  const s = server();
  const { jk } = await journalDay(DAY, { exercise: true });
  await sent();
  await run(s);
  await saveSharePrivate(jk, DAY, "exercise", true);
  await sent();
  await db.pending.put({ table: "journal", id: `exercise-entry:${DAY}:pretend`, stuck: true } as never);
  expect(await run(s)).toEqual({ kind: "ok", saved: true });
  expect(s.body).not.toContain("Pretend exercise answer");
});

it("another device's older copy is put right, though nothing changed here", async () => {
  const s = server();
  await journalDay(DAY, { exercise: true });
  await sent();
  await run(s);
  s.body = JSON.stringify({ v: 1, olderLeftOut: false, days: [] });
  expect(await run(s)).toEqual({ kind: "ok", saved: true });
  expect(s.body).toContain("Pretend exercise answer");
});

it("never saves while off, before the first full pull, with the journal locked, without sync, offline or to an older server", async () => {
  const s = server();
  expect(await run(s)).toEqual({ kind: "waiting" }); // locked: no key here
  await journalDay(DAY, { exercise: true });
  await sent();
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

it("says how far it had synced; a device that is behind changes nothing and tries after the next sync", async () => {
  const s = server();
  await journalDay(DAY, { exercise: true });
  await sent();
  s.behind = true;
  expect(await run(s)).toEqual({ kind: "waiting" });
  expect(s.seen.at(-1)!.cursor).toBe("7");
  expect(s.body).toBeNull();
  s.behind = false;
  expect(await run(s)).toEqual({ kind: "ok", saved: true });
});

it("her journal isn't changed by a run", async () => {
  const s = server();
  const { jk } = await journalDay(DAY);
  await addFreeform(jk, DAY, DEVICE, "Pretend title", "Pretend words");
  await sent();
  const before = JSON.stringify([await db.journal.toArray(), await db.pending.toArray()]);
  expect(await run(s)).toEqual({ kind: "ok", saved: true });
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
  await set({ status: "error", lastSyncedAt: 5 }); // part of it landed, then it failed
  expect(runs).toBe(0);
  await set({ status: "idle", lastSyncedAt: 2 });
  expect(runs).toBe(1);
  await set({ status: "idle", lastSyncedAt: 2 });
  expect(runs).toBe(1);
  stop();
});
