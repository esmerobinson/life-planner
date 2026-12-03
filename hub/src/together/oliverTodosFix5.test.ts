// Oliver's to-dos, fix round 5 (not shipped on 3 Dec: handoff-2026-11-25.md, "3 Dec, second pass").
// The to-dos part runs AFTER her journal days, catches everything (offline, sign-in, faults) as
// its own status, and never touches lastSent or the journal run; the runner's own to-dos runs
// ("todos" mode) do only to-dos. A tick is judged out of date by Together's row version, not by
// comparing clocks. Every value is made up.

import { db } from "../data/db";
import { applyUntracked } from "../data/changeTracking";
import { tickItem } from "../data/repo";
import { HELD_KEY } from "../data/restoreCopies";
import { retireDeviceId } from "../data/deviceIds";
import { todayISO } from "../domain/dates";
import { sendToTogether } from "./sender";
import { readSent } from "./store";
import { TogetherRunner } from "./runner";
import { clock, COUPLE, emptyDb, journalDay, ME, PARTNER, signedIn, type Clock, CHALLENGE } from "./testKit";
import type { FakeSupabase } from "./fakeSupabase";
import { itemIdFor, readTodoRecord, SYNC_OLIVER_TODOS, TICK_EVENTS, todoCounts, TODO_LIMITS } from "./todos";

const X = "00000000-0000-4000-8000-0000000c0001";
const Y = "00000000-0000-4000-8000-0000000c0002";
const DAY = "2026-12-02";

beforeEach(async () => {
  await emptyDb();
  SYNC_OLIVER_TODOS.on = true;
  TICK_EVENTS.on = true;
  Object.assign(TODO_LIMITS, { page: 500, pages: 40, ticksPerRun: 50 });
});

const give = (fake: FakeSupabase, tid: string, extra: Record<string, unknown> = {}) =>
  fake.giveTodo({ id: tid, couple_id: COUPLE, owner_id: ME, created_by: PARTNER, title: `Pretend to-do ${tid.slice(-4)}`, ...extra });
const press = (fake: FakeSupabase, c: Clock, f: typeof fetch = fake.fetch) =>
  sendToTogether({ fetch: f, now: c.now, mode: "send", retryRefused: true, batchPauseMs: 0, routineChallenges: false });
const todosRun = (fake: FakeSupabase, c: Clock) => sendToTogether({ fetch: fake.fetch, now: c.now, mode: "todos" });
const itemOf = async (tid: string) => db.items.get(await itemIdFor(tid));
const todoCalls = (fake: FakeSupabase) => fake.requests.filter((r) => /\/rest\/v1\/todo(s|_events)\?|\/rest\/v1\/todo_events$/.test(r.url));
const today = (c: Clock) => todayISO(new Date(c.now()));

describe("the to-dos part never stops her journal days", () => {
  for (const [what, inj] of [
    ["offline", { networkError: true as const }],
    ["a server error", { status: 503 }],
    ["a refusal", { status: 403, body: { code: "42501", message: "fake: no" } }],
    ["a 401 that a refresh doesn't cure", { status: 401 }],
  ] as const) {
    it(`a to-dos read that fails (${what}): her day still goes, Send now finishes, lastSent moves, the to-dos status says why`, async () => {
      const c = clock(`${DAY}T10:00:00`);
      const fake = await signedIn(c);
      await journalDay(DAY, { exercise: true, checkin: true });
      give(fake, X);
      fake.inject({ ...inj, when: (r: { method: string; url: string }) => r.method === "GET" && r.url.includes("/rest/v1/todos?") } as never);
      if (what.startsWith("a 401")) fake.inject({ status: 401, when: (r) => r.method === "GET" && r.url.includes("/rest/v1/todos?") });
      const out = await press(fake, c);
      expect(out).toMatchObject({ kind: "ok" });
      expect(fake.dayRow(CHALLENGE, DAY)?.note).toBeTruthy();
      expect((await readSent(db))?.lastSentAt).toBe(c.now());
      expect((await readTodoRecord(db))?.status?.kind).not.toBe("ok");
    });
  }

  it("to-dos go after the journal days (every challenge write comes before the first to-dos request)", async () => {
    const c = clock(`${DAY}T10:00:00`);
    const fake = await signedIn(c);
    await journalDay(DAY, { exercise: true, checkin: true });
    give(fake, X);
    await press(fake, c);
    const firstTodo = fake.requests.findIndex((r) => r.url.includes("/rest/v1/todo"));
    const lastDay = fake.requests.map((r) => r.url.includes("challenge_days")).lastIndexOf(true);
    expect(firstTodo).toBeGreaterThan(lastDay);
    expect(await itemOf(X)).toBeTruthy();
    expect((await readTodoRecord(db))?.status?.kind).toBe("ok");
  });

  it("a to-dos run of its own (the runner's) does only to-dos: no journal request, lastSent and lastCopied untouched", async () => {
    const c = clock(`${DAY}T10:00:00`);
    const fake = await signedIn(c);
    await journalDay(DAY, { exercise: true, checkin: true });
    give(fake, X);
    await press(fake, c);
    const sent = await readSent(db);
    c.advance(60 * 60_000);
    fake.requests.splice(0);
    expect(await todosRun(fake, c)).toMatchObject({ kind: "ok" });
    expect(fake.requests.filter((r) => r.url.includes("/rest/v1/") && !r.url.includes("/rest/v1/todo"))).toEqual([]);
    expect(await readSent(db)).toEqual(sent);
  });

  it("the unit fake answers every to-dos query a run makes (nothing 404s)", async () => {
    const c = clock(`${DAY}T10:00:00`);
    const fake = await signedIn(c);
    give(fake, X);
    await press(fake, c);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c));
    await press(fake, c);
    c.advance(60_000);
    const { untickItem } = await import("../data/repo");
    await untickItem(await itemIdFor(X), today(c));
    await press(fake, c);
    expect(todoCalls(fake).length).toBeGreaterThan(0);
    expect(todoCalls(fake).filter((r) => r.status === 404)).toEqual([]);
  });
});

describe("a tick is judged by Together's row version, not by clocks", () => {
  it("her device's clock is hours behind Together's: her tick still goes (the e2e's frozen page clock)", async () => {
    const c = clock(`${DAY}T10:00:00`);
    const fake = await signedIn(c);
    fake.now = () => c.now() + 5 * 60 * 60_000; // Together's clock: 5 hours ahead of hers
    give(fake, X);
    await press(fake, c);
    await tickItem(await itemIdFor(X), today(c));
    await press(fake, c);
    expect(fake.todos.get(X)!.done_at).not.toBeNull();
    expect(fake.liveDoneEvents(X)).toHaveLength(1);
  });

  it("her device's clock is hours ahead: a change Oliver made after the version she saw still drops her tick", async () => {
    const c = clock(`${DAY}T10:00:00`);
    const fake = await signedIn(c);
    fake.now = () => c.now() - 5 * 60 * 60_000; // Together's clock: 5 hours behind hers
    give(fake, X);
    await press(fake, c);
    await tickItem(await itemIdFor(X), today(c));
    c.advance(60_000);
    fake.editTodo(X, { title: "Pretend renamed by him" });
    await press(fake, c);
    expect(fake.todos.get(X)!.done_at).toBeNull();
    expect(await itemOf(X)).toMatchObject({ status: "open", title: "Pretend renamed by him" });
  });

  it("our own earlier send doesn't make her next action look out of date", async () => {
    const c = clock(`${DAY}T10:00:00`);
    const fake = await signedIn(c);
    fake.now = () => c.now() + 5 * 60 * 60_000;
    give(fake, X);
    await press(fake, c);
    await tickItem(await itemIdFor(X), today(c));
    const { untickItem } = await import("../data/repo");
    // A copy that still carries the version from before our send (the phone, not synced yet).
    const stale = (await itemOf(X))!;
    await press(fake, c);
    expect(fake.todos.get(X)!.done_at).not.toBeNull();
    await applyUntracked(db, () => db.items.put({ ...stale, updatedAt: Date.now() + 1000 }));
    c.advance(60_000);
    await untickItem(await itemIdFor(X), today(c));
    await press(fake, c);
    expect(fake.todos.get(X)!.done_at).toBeNull();
  });
});

describe("the review's lows", () => {
  it("after a Replace, held rows aren't edited and adoptAll stays until they are free", async () => {
    const c = clock(`${DAY}T10:00:00`);
    const fake = await signedIn(c);
    give(fake, X);
    await press(fake, c);
    const kept = (await itemOf(X))!;
    c.advance(60_000);
    fake.tickInTogether(X, ME);
    await applyUntracked(db, async () => {
      await db.items.clear();
      await db.items.put(kept);
      await db.syncMeta.put({ key: HELD_KEY, value: { items: { [kept.id]: kept.updatedAt ?? 1 }, goals: {} } });
    });
    await retireDeviceId(db.syncMeta);
    const before = (await itemOf(X))!;
    await press(fake, c);
    expect(await itemOf(X)).toEqual(before); // held: not touched
    expect((await readTodoRecord(db))?.adoptAll).toBe(true);
    await db.syncMeta.delete(HELD_KEY); // the hold settles
    await press(fake, c);
    expect((await itemOf(X))?.status).toBe("done");
    expect((await readTodoRecord(db))?.adoptAll).toBeUndefined();
  });

  it("an offline phone edit doesn't bring back a to-do Together deleted: it is archived again", async () => {
    const c = clock(`${DAY}T10:00:00`);
    const fake = await signedIn(c);
    give(fake, X);
    await press(fake, c);
    c.advance(60_000);
    fake.editTodo(X, { deleted_at: new Date(c.now()).toISOString() });
    await press(fake, c);
    expect((await itemOf(X))?.status).toBe("archived");
    // The phone's older open copy, edited offline, wins the row.
    const it = (await itemOf(X))!;
    await applyUntracked(db, () => db.items.put({ ...it, status: "open", notes: "Pretend phone note", updatedAt: (it.updatedAt ?? 0) + 10_000 }));
    await press(fake, c);
    expect(await itemOf(X)).toMatchObject({ status: "archived", notes: "Pretend phone note" });
  });

  it("the open count leaves out ones she binned or archived herself", async () => {
    const c = clock(`${DAY}T10:00:00`);
    const fake = await signedIn(c);
    give(fake, X);
    give(fake, Y);
    await press(fake, c);
    expect(todoCounts(await readTodoRecord(db)).open).toBe(2);
    await db.items.update(await itemIdFor(Y), { status: "deleted", deletedAt: today(c) });
    await press(fake, c);
    expect(todoCounts(await readTodoRecord(db)).open).toBe(1);
  });
});

describe("the runner", () => {
  it("its to-dos runs are 'todos' runs (never a journal run), and they don't change the box's last outcome", async () => {
    vi.useFakeTimers();
    try {
      const send = vi.fn(async (o: { mode: string }) => (o.mode === "todos" ? ({ kind: "offline" } as const) : ({ kind: "ok", sent: 0, refused: 0 } as const)));
      const r = new TogetherRunner(send, async () => false, async () => true);
      const stop = r.start({ getState: () => ({ status: "off", lastSyncedAt: null }), subscribe: () => () => undefined });
      await vi.advanceTimersByTimeAsync(61_000);
      expect(send.mock.calls.every(([o]) => o.mode === "todos")).toBe(true);
      expect(send.mock.calls.length).toBeGreaterThan(0);
      expect(r.getState().last).toBeNull();
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
