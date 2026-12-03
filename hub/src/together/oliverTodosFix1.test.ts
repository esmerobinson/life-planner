// Oliver's to-dos, fix round 1 (review oliver-todos-review.md, 3 Dec 2026; contract: Oliver's
// agent's answers of 2 Dec). Two devices are played on the one test database: each keeps its own
// device-only rows (syncMeta: the Together sign-in, its record, its pending ticks) and its own
// copy of the synced to-dos; `syncItems` stands in for the Esmeworld sync (newest stamp wins).
// Both talk to the same fake Together. Every value is made up.

import { db } from "../data/db";
import { applyUntracked } from "../data/changeTracking";
import { retireDeviceId } from "../data/deviceIds";
import { tickItem, untickItem } from "../data/repo";
import { readTicks } from "../data/togetherTicks";
import { todayISO } from "../domain/dates";
import type { Item } from "../domain/types";
import type { FakeSupabase } from "./fakeSupabase";
import { sendToTogether, signInToTogether } from "./sender";
import { clock, COUPLE, emptyDb, EMAIL, fakeTogether, ME, PARTNER, PASSWORD, type Clock } from "./testKit";
import { itemIdFor, readTodoRecord, SYNC_OLIVER_TODOS, TICK_EVENTS, TODO_LIMITS } from "./todos";

const id = (n: number) => `00000000-0000-4000-8000-0000000b${String(n).padStart(4, "0")}`;
const X = id(1);

beforeEach(async () => {
  await emptyDb();
  SYNC_OLIVER_TODOS.on = true;
  TICK_EVENTS.on = true;
  Object.assign(TODO_LIMITS, { page: 500, pages: 40, ticksPerRun: 50 });
});

const give = (fake: FakeSupabase, tid: string, extra: Record<string, unknown> = {}) =>
  fake.giveTodo({ id: tid, couple_id: COUPLE, owner_id: ME, created_by: PARTNER, title: `Pretend to-do ${tid.slice(-4)}`, ...extra });
const run = (fake: FakeSupabase, c: Clock) => sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
const press = (fake: FakeSupabase, c: Clock) => sendToTogether({ fetch: fake.fetch, now: c.now, mode: "send", retryRefused: true });
const itemOf = async (tid: string) => db.items.get(await itemIdFor(tid));
const today = (c: Clock) => todayISO(new Date(c.now()));
const signIn = async (fake: FakeSupabase, c: Clock) => {
  const r = await signInToTogether({ fetch: fake.fetch, now: c.now }, { url: fake.url, anonKey: fake.anonKey, email: EMAIL, password: PASSWORD });
  if (r.kind !== "ok") throw new Error("sign-in failed");
};
const todoPatches = (fake: FakeSupabase) => fake.requests.filter((r) => r.method === "PATCH" && r.url.includes("/rest/v1/todos?"));
const eventWrites = (fake: FakeSupabase) => fake.requests.filter((r) => r.method !== "GET" && r.url.includes("/rest/v1/todo_events"));
const clear = (fake: FakeSupabase) => void fake.requests.splice(0);

// ---- two devices on one test database ----------------------------------------------------------

interface Device {
  meta: { key: string; value: unknown }[];
  items: Item[];
}
const blank = (): Device => ({ meta: [], items: [] });
let current: Device | null = null;

/** Puts `d` on the test database (the other device's rows put away first), as it was left. */
async function use(d: Device): Promise<void> {
  if (current) Object.assign(current, { meta: await db.syncMeta.toArray(), items: await db.items.toArray() });
  await applyUntracked(db, async () => {
    await db.syncMeta.clear();
    await db.items.clear();
    await db.pending.clear();
    await db.syncMeta.bulkPut(d.meta);
    await db.items.bulkPut(d.items);
  });
  current = d;
}

/** The Esmeworld sync from one device to the other: the newer stamp of each to-do wins. */
async function syncItems(from: Device, to: Device): Promise<void> {
  if (current) Object.assign(current, { meta: await db.syncMeta.toArray(), items: await db.items.toArray() });
  for (const it of from.items) {
    const i = to.items.findIndex((x) => x.id === it.id);
    if (i < 0) to.items.push(structuredClone(it));
    else if ((to.items[i]!.updatedAt ?? 0) < (it.updatedAt ?? 0)) to.items[i] = structuredClone(it);
  }
  if (current === to) {
    current = null;
    await use(to);
  }
}

afterEach(() => {
  current = null;
});

async function twoDevices() {
  const c = clock("2026-12-02T10:00:00");
  const fake = fakeTogether(c);
  const mac = blank(), phone = blank();
  await use(mac);
  await signIn(fake, c);
  return { c, fake, mac, phone };
}

// ---- C1: first contact never takes a difference for her edit ------------------------------------

describe("C1: a device signing in for the first time adopts Together's state, and sends nothing", () => {
  it("ticked in Together's app while the Mac didn't run: the phone's first run ticks it here, never unticks it there", async () => {
    const { c, fake, mac, phone } = await twoDevices();
    give(fake, X);
    await run(fake, c); // the Mac brings it in
    await syncItems(mac, phone);
    c.advance(8 * 60 * 60_000);
    fake.tickInTogether(X, ME); // that evening, in Together's own app
    const doneAt = fake.todos.get(X)!.done_at;
    c.advance(12 * 60 * 60_000);
    await use(phone);
    await signIn(fake, c); // next morning, a first sign-in on the phone
    clear(fake);
    await run(fake, c);
    expect(todoPatches(fake)).toEqual([]);
    expect(eventWrites(fake)).toEqual([]);
    expect(fake.todos.get(X)!.done_at).toBe(doneAt);
    expect(fake.liveDoneEvents(X)).toHaveLength(1);
    expect((await itemOf(X))?.status).toBe("done");
  });

  it("unticked in Together: a first sign-in with it ticked here adopts open, never re-ticks it", async () => {
    const { c, fake, mac, phone } = await twoDevices();
    give(fake, X);
    await run(fake, c);
    c.advance(60_000);
    fake.tickInTogether(X, ME);
    await run(fake, c);
    expect((await itemOf(X))?.status).toBe("done");
    await syncItems(mac, phone);
    c.advance(60 * 60_000);
    fake.untickInTogether(X, ME);
    await use(phone);
    await signIn(fake, c);
    clear(fake);
    await run(fake, c);
    expect(todoPatches(fake)).toEqual([]);
    expect(fake.todos.get(X)!.done_at).toBeNull();
    expect((await itemOf(X))?.status).toBe("open");
  });

  it("the record lost on a device (to-dos still here): Together's state is adopted, nothing sent", async () => {
    const { c, fake } = await twoDevices();
    give(fake, X);
    await run(fake, c);
    c.advance(60_000);
    fake.tickInTogether(X, ME);
    await db.syncMeta.delete("togetherTodos");
    clear(fake);
    await run(fake, c);
    expect(todoPatches(fake)).toEqual([]);
    expect((await itemOf(X))?.status).toBe("done");
  });

  it("a difference that isn't her action (an old copy synced in) is never sent, nor undone", async () => {
    const { c, fake, mac, phone } = await twoDevices();
    give(fake, X);
    await run(fake, c);
    await syncItems(mac, phone);
    await use(phone);
    // A copy marked done without a tick (an older app version's write): no action on it.
    const it = (await itemOf(X))!;
    await db.items.put({ ...it, status: "done", completedAt: today(c) });
    await syncItems(phone, mac);
    await use(mac);
    clear(fake);
    await run(fake, c);
    expect(todoPatches(fake)).toEqual([]);
    expect(fake.todos.get(X)!.done_at).toBeNull();
    expect((await itemOf(X))?.status).toBe("done");
  });
});

// ---- any device's tick reaches Together (coordinator, 3 Dec) -------------------------------------

describe("a tick on her phone (not signed in to Together) is sent by the Mac", () => {
  it("the phone ticks, the Mac sends it: Together is updated once, one event, and the action is cleared everywhere", async () => {
    const { c, fake, mac, phone } = await twoDevices();
    give(fake, X);
    await run(fake, c);
    await syncItems(mac, phone);
    await use(phone); // not signed in to Together here
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c));
    const action = (await itemOf(X))!.togetherTick!;
    expect(action).toMatchObject({ done: true });
    await syncItems(phone, mac);
    await use(mac);
    clear(fake);
    await run(fake, c);
    expect(todoPatches(fake)).toHaveLength(1);
    expect(fake.todos.get(X)!.done_at).toBe(new Date(action.at).toISOString());
    expect(fake.liveDoneEvents(X)).toHaveLength(1);
    expect((await itemOf(X))!.togetherTick).toBeUndefined();
    // Again (the Mac, then the phone's copy synced back with the action cleared): nothing more.
    clear(fake);
    await run(fake, c);
    await syncItems(mac, phone);
    await use(phone);
    expect((await itemOf(X))!.togetherTick).toBeUndefined();
    await syncItems(phone, mac);
    await use(mac);
    await run(fake, c);
    expect(todoPatches(fake)).toEqual([]);
    expect(eventWrites(fake)).toEqual([]);
  });

  it("stale: the phone's tick reaches the Mac after Together changed: dropped, Together's state wins, nothing sent", async () => {
    const { c, fake, mac, phone } = await twoDevices();
    give(fake, X);
    await run(fake, c);
    await syncItems(mac, phone);
    await use(phone);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c)); // the phone, offline for a while
    c.advance(60 * 60_000);
    fake.editTodo(X, { title: "Pretend renamed by him" }); // Together changes after her tick
    await syncItems(phone, mac);
    await use(mac);
    clear(fake);
    await run(fake, c);
    expect(todoPatches(fake)).toEqual([]);
    expect(eventWrites(fake)).toEqual([]);
    expect(await itemOf(X)).toMatchObject({ status: "open", title: "Pretend renamed by him" });
    expect((await itemOf(X))!.togetherTick).toBeUndefined();
  });

  it("the phone unticks what the Mac already sent as ticked: the untick goes once, her latest action wins", async () => {
    const { c, fake, mac, phone } = await twoDevices();
    give(fake, X);
    await run(fake, c);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c));
    await run(fake, c);
    expect(fake.todos.get(X)!.done_at).not.toBeNull();
    await syncItems(mac, phone);
    await use(phone);
    c.advance(60_000);
    await untickItem(await itemIdFor(X), today(c));
    await syncItems(phone, mac);
    await use(mac);
    clear(fake);
    await run(fake, c);
    expect(todoPatches(fake)).toHaveLength(1);
    expect(fake.todos.get(X)!.done_at).toBeNull();
    expect(fake.liveDoneEvents(X)).toEqual([]);
    expect((await itemOf(X))?.status).toBe("open");
  });
});

// ---- I1: no delivery gate ----------------------------------------------------------------------

it("I1: a to-do whose created_at is ahead of this device's clock comes in at once", async () => {
  const c = clock("2026-12-02T10:00:00");
  const fake = fakeTogether(c);
  await signIn(fake, c);
  give(fake, X, { created_at: new Date("2026-12-04T10:00:00").toISOString() });
  await run(fake, c);
  expect((await itemOf(X))?.status).toBe("open");
});

// ---- I2: untick undoes only the most recent live done event -------------------------------------

describe("I2: an untick soft-deletes only her most recent live done event", () => {
  it("from Esmeworld", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    await run(fake, c);
    c.advance(60_000);
    fake.tickInTogether(X, ME);
    c.advance(60_000);
    // A second live done event of hers (an older app's double tick).
    const older = fake.liveDoneEvents(X)[0]!;
    fake.events.set("pretend-older-event", { ...older, id: "pretend-older-event", at: "2026-11-30T09:00:00.000Z" });
    await run(fake, c);
    expect((await itemOf(X))?.status).toBe("done");
    c.advance(60_000);
    await untickItem(await itemIdFor(X), today(c));
    await run(fake, c);
    expect(fake.todos.get(X)!.done_at).toBeNull();
    expect(fake.liveDoneEvents(X).map((e) => e.id)).toEqual(["pretend-older-event"]);
    expect(fake.events.get(older.id as string)!.deleted_at).not.toBeNull();
  });

  it("the fake's own Undo does the same (it follows the contract, not the link)", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    give(fake, X);
    fake.tickInTogether(X, ME);
    c.advance(60_000);
    fake.tickInTogether(X, ME);
    expect(fake.liveDoneEvents(X)).toHaveLength(2);
    fake.untickInTogether(X, ME);
    expect(fake.liveDoneEvents(X)).toHaveLength(1);
  });

  it("the link can't undo every event at once: the fake refuses a PATCH of events by to-do", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    const auth = (await db.syncMeta.get("together"))!.value as { accessToken: string };
    const res = await fake.fetch(`${fake.url}/rest/v1/todo_events?todo_id=eq.${X}&user_id=eq.${ME}&kind=eq.done&deleted_at=is.null`, {
      method: "PATCH", headers: { apikey: fake.anonKey, Authorization: `Bearer ${auth.accessToken}` }, body: JSON.stringify({ deleted_at: "2026-12-02T10:00:00Z" }),
    });
    expect(res.status).toBe(400);
  });
});

// ---- I3: sends are idempotent -----------------------------------------------------------------

describe("I3: a saved tick is checked against Together before it goes", () => {
  it("offline as it went, then ticked in Together's app: nothing sent, no second event", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    await run(fake, c);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c));
    fake.inject({ networkError: true, when: (r) => r.method === "PATCH" && r.url.includes("/rest/v1/todos?") });
    expect(await run(fake, c)).toMatchObject({ kind: "ok" }); // her journal run goes on
    expect((await readTodoRecord(db))?.status?.kind).toBe("offline");
    c.advance(60_000);
    fake.tickInTogether(X, ME);
    clear(fake);
    await run(fake, c);
    expect(todoPatches(fake)).toEqual([]);
    expect(eventWrites(fake)).toEqual([]);
    expect(fake.liveDoneEvents(X)).toHaveLength(1);
    expect((await itemOf(X))!.togetherTick).toBeUndefined();
  });

  it("done_at already set by someone else and a live event: the tick settles without a write", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    await run(fake, c);
    c.advance(60_000);
    fake.tickInTogether(X, ME);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c)); // after Together's tick, before a run
    clear(fake);
    await run(fake, c);
    await press(fake, c);
    expect(todoPatches(fake)).toEqual([]);
    expect(eventWrites(fake)).toEqual([]);
    expect(fake.liveDoneEvents(X)).toHaveLength(1);
  });

  it("a live done event of hers already there (done_at clear): done_at is set, no second event", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    fake.tickInTogether(X, ME);
    fake.editTodo(X, { done_at: null }); // an older app cleared done_at but left its event live
    await run(fake, c);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c));
    clear(fake);
    await run(fake, c);
    expect(todoPatches(fake)).toHaveLength(1);
    expect(eventWrites(fake)).toEqual([]);
    expect(fake.liveDoneEvents(X)).toHaveLength(1);
  });

  it("two devices with the same tick waiting: one write, one event", async () => {
    const { c, fake, mac, phone } = await twoDevices();
    give(fake, X);
    await run(fake, c);
    await syncItems(mac, phone);
    await use(phone);
    await signIn(fake, c);
    await run(fake, c);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c)); // on the phone
    await use(mac);
    c.advance(1_000);
    await tickItem(await itemIdFor(X), today(c)); // and on the Mac, before either ran
    clear(fake);
    await run(fake, c); // the Mac
    await use(phone);
    await run(fake, c); // the phone
    expect(todoPatches(fake)).toHaveLength(1);
    expect(fake.liveDoneEvents(X)).toHaveLength(1);
  });
});

// ---- I4: pending ticks are per device, timed, and dropped when Together is newer -------------------

describe("I4: only her own ticks on this device go, and never an out-of-date one", () => {
  it("the review's two-device interleaving: the phone never re-ticks what she unticked on the Mac", async () => {
    const { c, fake, mac, phone } = await twoDevices();
    give(fake, X);
    await run(fake, c);
    await syncItems(mac, phone);
    await use(phone);
    await signIn(fake, c);
    await run(fake, c); // the phone's record: open
    await use(mac);
    c.set("2026-12-02T10:00:00");
    await tickItem(await itemIdFor(X), today(c));
    await run(fake, c); // the Mac sends the tick
    await syncItems(mac, phone); // the phone gets the done to-do, but its Together run waits
    c.set("2026-12-02T10:05:00");
    await untickItem(await itemIdFor(X), today(c));
    await run(fake, c); // the Mac sends the untick
    expect(fake.todos.get(X)!.done_at).toBeNull();
    await use(phone);
    clear(fake);
    await run(fake, c); // the phone runs at last, its copy still done
    expect(todoPatches(fake)).toEqual([]);
    expect(eventWrites(fake)).toEqual([]);
    expect(fake.todos.get(X)!.done_at).toBeNull();
    await syncItems(mac, phone);
    expect((await itemOf(X))?.status).toBe("open");
    await use(mac);
    await run(fake, c);
    expect(fake.todos.get(X)!.done_at).toBeNull();
    expect(fake.liveDoneEvents(X)).toEqual([]);
  });

  it("Together changed after her tick (it waited offline): it is dropped and Together's state wins", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    await run(fake, c);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c));
    fake.inject({ networkError: true, when: (r) => r.method === "GET" && r.url.includes("/rest/v1/todos?") });
    expect(await run(fake, c)).toMatchObject({ kind: "ok" }); // her journal run goes on
    expect((await readTodoRecord(db))?.status?.kind).toBe("offline");
    c.advance(60_000);
    fake.editTodo(X, { title: "Pretend renamed by him" });
    clear(fake);
    await run(fake, c);
    expect(todoPatches(fake)).toEqual([]);
    expect((await itemOf(X))!.togetherTick).toBeUndefined();
    expect(await itemOf(X)).toMatchObject({ status: "open", title: "Pretend renamed by him" });
  });

  it("ticked, then unticked before it went: nothing is sent at all", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    await run(fake, c);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c));
    c.advance(1_000);
    await untickItem(await itemIdFor(X), today(c));
    expect((await itemOf(X))!.togetherTick).toMatchObject({ done: false });
    clear(fake);
    await run(fake, c);
    expect(todoPatches(fake)).toEqual([]);
    expect(eventWrites(fake)).toEqual([]);
  });

  it("the tick's reply lost, then she unticks: the untick goes (her last action), never a re-tick here", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    await run(fake, c);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c));
    fake.inject({ lostReply: true, when: (r) => r.method === "PATCH" && r.url.includes("/rest/v1/todos?") });
    expect(await run(fake, c)).toMatchObject({ kind: "ok" }); // her journal run goes on
    expect((await readTodoRecord(db))?.status?.kind).toBe("offline");
    expect(fake.todos.get(X)!.done_at).not.toBeNull();
    c.advance(60_000);
    await untickItem(await itemIdFor(X), today(c));
    await run(fake, c);
    expect(fake.todos.get(X)!.done_at).toBeNull();
    expect((await itemOf(X))?.status).toBe("open");
  });
});

// ---- I5: never dropped for good after a Replace -------------------------------------------------

describe("I5: after a Replace, his to-dos come back and Together's state wins", () => {
  it("one missing from the backup comes back on the next read; one in it is set to Together's state; ticks waiting are forgotten", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    give(fake, id(2));
    await run(fake, c);
    // The backup holds this one, open, with an old action of hers on it (never sent after a Replace).
    const backup = { ...(await itemOf(id(2)))!, togetherTick: { done: false, at: Date.now() - 1_000 } }; // made before the Replace
    c.advance(60_000);
    fake.tickInTogether(id(2), ME);
    await run(fake, c);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c));
    // A Replace with sync off: to-dos as in the backup (X missing), a new device id.
    await applyUntracked(db, async () => {
      await db.items.clear();
      await db.items.put(backup);
    });
    await retireDeviceId(db.syncMeta);
    clear(fake);
    await run(fake, c);
    expect(todoPatches(fake)).toEqual([]);
    expect((await itemOf(id(2)))!.togetherTick).toBeUndefined();
    expect((await itemOf(X))?.status).toBe("open");
    expect((await itemOf(id(2)))?.status).toBe("done");
    c.advance(60_000);
    fake.editTodo(X, { title: "Pretend renamed later" });
    await run(fake, c);
    expect((await itemOf(X))?.title).toBe("Pretend renamed later");
  });

  it("missing here for any reason (not emptied from her Bin): brought back, done or not, never marked gone", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    await run(fake, c);
    c.advance(60_000);
    fake.tickInTogether(X, ME);
    await run(fake, c);
    await applyUntracked(db, () => db.items.clear());
    await run(fake, c);
    expect(await itemOf(X)).toMatchObject({ status: "done", together: { id: X } });
    expect((await readTodoRecord(db))?.rows[X]?.gone).toBeUndefined();
  });

  it("brought back with its own old stamp: a newer copy from the sync server wins over it", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    await run(fake, c);
    const made = (await itemOf(X))!;
    expect(made.updatedAt).toBeLessThan(Date.parse("2026-12-02T10:00:00"));
  });
});

// ---- minor: switching TICK_EVENTS off stops queued events ----------------------------------------

it("TICK_EVENTS switched off with an event still waiting: it never goes", async () => {
  const c = clock("2026-12-02T10:00:00");
  const fake = fakeTogether(c);
  await signIn(fake, c);
  give(fake, X);
  await run(fake, c);
  c.advance(60_000);
  await tickItem(await itemIdFor(X), today(c));
  fake.inject({ networkError: true, when: (r) => r.method === "POST" && r.url.includes("/rest/v1/todo_events") });
  expect(await run(fake, c)).toMatchObject({ kind: "ok" }); // her journal run goes on
    expect((await readTodoRecord(db))?.status?.kind).toBe("offline");
  expect(fake.todos.get(X)!.done_at).not.toBeNull();
  expect((await readTicks())[X]).toMatchObject({ phase: "event" });
  TICK_EVENTS.on = false;
  clear(fake);
  await run(fake, c);
  expect(eventWrites(fake)).toEqual([]);
  expect(await readTicks()).toEqual({});
  expect((await itemOf(X))!.togetherTick).toBeUndefined();
});

it("her action is noted on the to-do on any device (signed in or not), one per to-do, the latest winning; never on her own to-dos", async () => {
  const c = clock("2026-12-02T10:00:00");
  const fake = fakeTogether(c);
  await signIn(fake, c);
  give(fake, X);
  await run(fake, c);
  await db.syncMeta.put({ key: "deviceId", value: "pretend-device" });
  await tickItem(await itemIdFor(X), today(c));
  await untickItem(await itemIdFor(X), today(c));
  await tickItem(await itemIdFor(X), today(c));
  expect((await itemOf(X))!.togetherTick).toMatchObject({ done: true, device: "pretend-device" });
  await db.syncMeta.delete("together");
  await untickItem(await itemIdFor(X), today(c));
  expect((await itemOf(X))!.togetherTick).toMatchObject({ done: false });
  await db.items.put({ id: "own", kind: "task", title: "Pretend own", links: [], areaId: "admin", priority: 2, status: "open", createdAt: "2026-12-01", touchedAt: "2026-12-01" });
  await tickItem("own", today(c));
  expect((await db.items.get("own"))!.togetherTick).toBeUndefined();
});

describe("already done when first seen", () => {
  it("done in the last 7 days: brought in as done; done before that: not brought in", async () => {
    const c = clock("2026-12-10T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X, { done_at: new Date("2026-12-06T09:00:00").toISOString() });
    give(fake, id(2), { done_at: new Date("2026-12-01T09:00:00").toISOString() });
    await run(fake, c);
    expect(await itemOf(X)).toMatchObject({ status: "done", completedAt: "2026-12-06" });
    expect(await itemOf(id(2))).toBeUndefined();
    expect(todoPatches(fake)).toEqual([]);
  });
});

// ---- fix round 3 (re-review, 3 Dec) -------------------------------------------------------------

describe("fix round 3", () => {
  it("RI1 / Probe N1: ticked on a new device, unticked on an old-version device (status only): nothing sent, both agree", async () => {
    const { c, fake, mac, phone } = await twoDevices();
    give(fake, X);
    await run(fake, c);
    await syncItems(mac, phone);
    await use(phone);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c)); // the new version: done, with its action
    c.advance(60_000);
    // The old version unticks: status only, the unknown togetherTick kept as it is.
    const { completedAt: _c, ...rest } = (await itemOf(X))!;
    await db.items.put({ ...rest, status: "open" });
    await syncItems(phone, mac);
    await use(mac);
    clear(fake);
    await run(fake, c);
    expect(todoPatches(fake)).toEqual([]);
    expect(eventWrites(fake)).toEqual([]);
    expect(fake.todos.get(X)!.done_at).toBeNull();
    expect(await itemOf(X)).toMatchObject({ status: "open" });
    expect((await itemOf(X))!.togetherTick).toBeUndefined();
  });

  it("RI1: a status that changes between the decision and the send stops the send", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    await run(fake, c);
    c.advance(60_000);
    const tid = await itemIdFor(X);
    await tickItem(tid, today(c));
    // As the row is read again before the PATCH, an old-version write reopens the to-do here.
    const f: typeof fetch = async (input, init) => {
      const url = String(input);
      if ((init?.method ?? "GET") === "GET" && url.includes(`/rest/v1/todos?id=eq.${X}`)) {
        const { completedAt: _c, ...rest } = (await db.items.get(tid))!;
        await db.items.put({ ...rest, status: "open" });
      }
      return fake.fetch(input, init);
    };
    clear(fake);
    await sendToTogether({ fetch: f, now: c.now, mode: "hide" });
    expect(todoPatches(fake)).toEqual([]);
    expect(fake.todos.get(X)!.done_at).toBeNull();
    await run(fake, c);
    expect(todoPatches(fake)).toEqual([]);
    expect(await itemOf(X)).toMatchObject({ status: "open" });
    expect((await itemOf(X))!.togetherTick).toBeUndefined();
  });

  it("RI2 / Probe N2: a note added on the phone right after ticking survives the Mac clearing the action", async () => {
    const { c, fake, mac, phone } = await twoDevices();
    give(fake, X);
    await run(fake, c);
    await syncItems(mac, phone);
    await use(phone);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c));
    await syncItems(phone, mac); // the tick reaches the Mac
    c.advance(5_000);
    await db.items.update(await itemIdFor(X), { notes: "Pretend note written after ticking" }); // phone, not synced yet
    await use(mac);
    await run(fake, c); // the Mac sends the tick and clears the action
    expect(fake.todos.get(X)!.done_at).not.toBeNull();
    await syncItems(mac, phone);
    await syncItems(phone, mac);
    await use(phone);
    expect((await itemOf(X))?.notes).toBe("Pretend note written after ticking");
    await use(mac);
    expect((await itemOf(X))?.notes).toBe("Pretend note written after ticking");
    clear(fake);
    await run(fake, c); // the phone's copy still carries the action: settled, nothing sent
    expect(todoPatches(fake)).toEqual([]);
    expect(eventWrites(fake)).toEqual([]);
    expect(fake.liveDoneEvents(X)).toHaveLength(1);
    expect((await itemOf(X))?.notes).toBe("Pretend note written after ticking");
    expect((await itemOf(X))!.togetherTick).toBeUndefined();
  });

  it("RM1 / Probe P8: tick went, its event cut off, then unticked in Together: Esmeworld follows (open)", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    await run(fake, c);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c));
    fake.inject({ networkError: true, when: (r) => r.method === "POST" && r.url.includes("/rest/v1/todo_events") });
    expect(await run(fake, c)).toMatchObject({ kind: "ok" }); // her journal run goes on
    expect((await readTodoRecord(db))?.status?.kind).toBe("offline");
    c.advance(60_000);
    fake.untickInTogether(X, ME);
    await run(fake, c);
    expect(fake.todos.get(X)!.done_at).toBeNull();
    expect((await itemOf(X))?.status).toBe("open");
    expect(fake.liveDoneEvents(X)).toEqual([]);
  });

  it("RM2 / Probe N4: after a Replace, a tick made after it still goes on the next run; one carried in the old copy is dropped", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    give(fake, id(2));
    await run(fake, c);
    c.advance(60_000);
    await tickItem(await itemIdFor(id(2)), today(c)); // in the backup, with its action (before the Replace)
    const backup = await db.items.toArray();
    c.advance(60_000);
    await applyUntracked(db, async () => {
      await db.items.clear();
      await db.items.bulkPut(backup);
    });
    await retireDeviceId(db.syncMeta); // the Replace
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c)); // after it (on the phone, synced here)
    clear(fake);
    await run(fake, c); // the first run after the Replace
    expect(todoPatches(fake)).toHaveLength(1);
    expect(fake.todos.get(X)!.done_at).not.toBeNull();
    expect(fake.todos.get(id(2))!.done_at).toBeNull();
    expect(await itemOf(id(2))).toMatchObject({ status: "open" }); // Together's state
    expect((await itemOf(id(2)))!.togetherTick).toBeUndefined();
  });

  it("RM4: two signed-in devices racing the same tick: the second's empty PATCH is settled, not a refusal", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    await run(fake, c);
    c.advance(60_000);
    await tickItem(await itemIdFor(X), today(c));
    // The other device's PATCH lands just before this one's.
    const f: typeof fetch = async (input, init) => {
      if (init?.method === "PATCH" && String(input).includes("/rest/v1/todos?")) fake.todos.set(X, { ...fake.todos.get(X)!, done_at: "2026-12-02T09:01:00.000Z" });
      return fake.fetch(input, init);
    };
    await sendToTogether({ fetch: f, now: c.now, mode: "hide" });
    expect(Object.values(await readTicks()).filter((t) => t.refused)).toEqual([]);
    expect((await itemOf(X))!.togetherTick).toBeUndefined();
    expect((await itemOf(X))?.status).toBe("done");
  });

  it("RM6: a to-do brought in carries stamp 1, so any server copy wins", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    await run(fake, c);
    expect((await itemOf(X))!.updatedAt).toBe(1);
  });
});

// ---- round 4 (the duplicate branch's list) -------------------------------------------------------

describe("round 4", () => {
  it("deleted or declined in Together: the to-do is archived here (never deleted); brought back: back out", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    give(fake, id(2));
    await run(fake, c);
    c.advance(60_000);
    fake.editTodo(X, { deleted_at: new Date(c.now()).toISOString() });
    fake.editTodo(id(2), { declined_at: new Date(c.now()).toISOString() });
    await run(fake, c);
    expect((await itemOf(X))?.status).toBe("archived");
    expect((await itemOf(id(2)))?.status).toBe("archived");
    c.advance(60_000);
    fake.editTodo(X, { deleted_at: null });
    await run(fake, c);
    expect((await itemOf(X))?.status).toBe("open");
    expect(await db.items.count()).toBe(2);
  });

  it("one she archived herself stays archived when Together brings it back", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    await run(fake, c);
    await db.items.update(await itemIdFor(X), { status: "archived" });
    c.advance(60_000);
    fake.editTodo(X, { deleted_at: new Date(c.now()).toISOString() });
    await run(fake, c);
    c.advance(60_000);
    fake.editTodo(X, { deleted_at: null });
    await run(fake, c);
    expect((await itemOf(X))?.status).toBe("archived");
  });

  it("a re-signed device (record and sign-in gone, to-dos still here) makes no duplicates", async () => {
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    give(fake, id(2));
    await run(fake, c);
    await db.syncMeta.delete("together");
    await db.syncMeta.delete("togetherTodos");
    await signIn(fake, c);
    await run(fake, c);
    expect(await db.items.count()).toBe(2);
    expect((await db.items.toArray()).map((i) => i.together?.id).sort()).toEqual([X, id(2)].sort());
  });

  it("the box counts how many of Oliver's to-dos are open", async () => {
    const { todoCounts } = await import("./todos");
    const c = clock("2026-12-02T10:00:00");
    const fake = fakeTogether(c);
    await signIn(fake, c);
    give(fake, X);
    give(fake, id(2));
    give(fake, id(3));
    await run(fake, c);
    c.advance(60_000);
    fake.tickInTogether(id(2), ME);
    fake.editTodo(id(3), { deleted_at: new Date(c.now()).toISOString() });
    await run(fake, c);
    expect(todoCounts(await readTodoRecord(db)).open).toBe(1);
  });
});
