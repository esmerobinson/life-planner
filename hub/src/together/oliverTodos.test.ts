// Oliver's to-dos in Esmeworld (together/todos.ts; Esme 2026-12-01): only the to-dos he gives
// her come in, his changes and deletions follow, ticks go both ways, and the link never makes or
// deletes a to-do in Together. Against the fake Together only; every value is made up.

import { db } from "../data/db";
import { deleteItem, emptyBin, tickItem, untickItem, updateItem } from "../data/repo";
import { todayISO } from "../domain/dates";
import type { Item } from "../domain/types";
import { sendToTogether } from "./sender";
import { readSent, saveSent } from "./store";
import { clock, COUPLE, emptyDb, ME, OTHER_COUPLE, PARTNER, signedIn, type Clock } from "./testKit";
import type { FakeSupabase } from "./fakeSupabase";
import {
  decide, itemIdFor, readTodoRecord, SYNC_OLIVER_TODOS, TICK_EVENTS, todoCounts, TODO_LIMITS, type TodoRecord,
} from "./todos";
import { readTicks } from "../data/togetherTicks";
import { TogetherRunner } from "./runner";

const id = (n: number) => `00000000-0000-4000-8000-0000000a${String(n).padStart(4, "0")}`;
const A = id(1);

beforeEach(async () => {
  await emptyDb();
  SYNC_OLIVER_TODOS.on = true;
  TICK_EVENTS.on = true;
  Object.assign(TODO_LIMITS, { page: 500, pages: 40, ticksPerRun: 50 });
});

/** A to-do Oliver gives her in the fake Together. */
const give = (fake: FakeSupabase, tid: string, extra: Record<string, unknown> = {}) =>
  fake.giveTodo({ id: tid, couple_id: COUPLE, owner_id: ME, created_by: PARTNER, title: `Pretend to-do ${tid.slice(-4)}`, ...extra });

/** An automatic run (after a sync, on opening). */
const auto = (fake: FakeSupabase, c: Clock) => sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
/** Send now. */
const press = (fake: FakeSupabase, c: Clock) => sendToTogether({ fetch: fake.fetch, now: c.now, mode: "send", retryRefused: true });

const itemOf = async (tid: string) => db.items.get(await itemIdFor(tid));
const today = (c: Clock) => todayISO(new Date(c.now()));
/** Every write to a to-do or its events. */
const todoWrites = (fake: FakeSupabase) => fake.requests.filter((r) => r.method !== "GET" && /\/rest\/v1\/todo/.test(r.url));
const todoReads = (fake: FakeSupabase) => fake.requests.filter((r) => r.method === "GET" && /\/rest\/v1\/todos\?/.test(r.url));
const clear = (fake: FakeSupabase) => void fake.requests.splice(0);

async function setUp(start = "2026-12-02T10:00:00") {
  const c = clock(start);
  const fake = await signedIn(c);
  return { c, fake };
}

describe("what comes in", () => {
  it("only the to-dos Oliver gives her (his, for her, plain tasks, delivered), into her Inbox with the due date and details", async () => {
    const { c, fake } = await setUp();
    give(fake, A, { due_date: "2026-12-05", description: "Pretend details from him" });
    fake.giveTodo({ id: id(2), couple_id: COUPLE, owner_id: ME, created_by: ME, title: "Her own pretend to-do" });
    fake.giveTodo({ id: id(3), couple_id: COUPLE, owner_id: PARTNER, created_by: PARTNER, title: "His own pretend to-do" });
    fake.giveTodo({ id: id(4), couple_id: COUPLE, owner_id: PARTNER, created_by: ME, title: "One she gave him" });
    give(fake, id(5), { type: "habit", target: 1, period: "day" });
    give(fake, id(6), { type: "response" });
    give(fake, id(7), { type: "ownup", needs_note: true });
    give(fake, id(8), { done_at: new Date("2026-12-01T09:00:00").toISOString() });
    give(fake, id(9), { deleted_at: "2026-12-01T09:00:00.000Z" });
    give(fake, id(10), { created_at: new Date("2026-12-03T09:00:00").toISOString() }); // a created_at ahead of this device's clock
    fake.giveTodo({ id: id(11), couple_id: OTHER_COUPLE, owner_id: ME, created_by: PARTNER, title: "Another couple's" });

    expect(await auto(fake, c)).toMatchObject({ kind: "ok" });
    // No delivery gate (Oliver's agent, answer 5: there is no delivered_at): both come at once.
    // One done within the last 7 days comes in too, as done.
    expect(await db.items.count()).toBe(3);
    expect(await itemOf(id(8))).toMatchObject({ status: "done", completedAt: "2026-12-01" });
    expect((await itemOf(id(10)))?.status).toBe("open");
    const it = (await itemOf(A))!;
    expect(it).toMatchObject({
      id: await itemIdFor(A), kind: "task", title: "Pretend to-do 0001", areaId: "inbox", priority: 2, status: "open",
      due: "2026-12-05", notes: "Pretend details from him", together: { id: A }, createdAt: "2026-12-02",
    });
    // The read asks only for his to-dos for her.
    const url = decodeURIComponent(todoReads(fake)[0]!.url);
    expect(url).toContain(`owner_id=eq.${ME}`);
    expect(url).toContain(`created_by=neq.${ME}`);
    expect(url).toContain("type=eq.task");
    expect(url).toContain(`couple_id=eq.${COUPLE}`);
    expect(todoWrites(fake)).toEqual([]);
  });

  it("a replay changes nothing and sends nothing: no duplicate, no write", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    await auto(fake, c);
    const before = await itemOf(A);
    clear(fake);
    await auto(fake, c);
    await press(fake, c);
    expect(await db.items.count()).toBe(1);
    expect(await itemOf(A)).toEqual(before);
    expect(todoWrites(fake)).toEqual([]);
  });

  it("Send now and the automatic runs both bring them in (a tick is hers, not her words)", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    await press(fake, c);
    expect(await itemOf(A)).toBeTruthy();
  });

  it("reads only what changed, in pages, even when many rows share one updated_at (keyset paging)", async () => {
    const { c, fake } = await setUp();
    TODO_LIMITS.page = 2;
    for (let n = 1; n <= 5; n++) give(fake, id(n)); // all at the same instant
    await auto(fake, c);
    expect(await db.items.count()).toBe(5);
    expect(todoReads(fake).length).toBe(3);
    clear(fake);
    c.advance(60_000);
    fake.editTodo(id(4), { title: "Pretend renamed" });
    await auto(fake, c);
    expect((await itemOf(id(4)))?.title).toBe("Pretend renamed");
    const reads = todoReads(fake);
    expect(reads).toHaveLength(1);
    expect(decodeURIComponent(reads[0]!.url)).toMatch(/or=\(updated_at\.gt\.[^,]+,and\(updated_at\.eq\.[^,]+,id\.gt\.[0-9a-f-]+\)\)/);
  });

  it("one already in Esmeworld (synced from a device that brought it in) is carried on, never made twice", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    const tid = await itemIdFor(A);
    await db.items.put({
      id: tid, kind: "task", title: "Pretend to-do 0001", links: [], areaId: "admin", priority: 1, status: "open",
      createdAt: "2026-12-01", touchedAt: "2026-12-01", together: { id: A },
    });
    await auto(fake, c);
    expect(await db.items.count()).toBe(1);
    expect(await itemOf(A)).toMatchObject({ areaId: "admin", priority: 1 });
    expect(todoWrites(fake)).toEqual([]);
  });
});

describe("changes and deletions follow", () => {
  it("his title, due date and details follow; her area, priority and notes are kept; her title is kept until he changes his", async () => {
    const { c, fake } = await setUp();
    give(fake, A, { due_date: "2026-12-05", description: "Old pretend details" });
    give(fake, id(2), { description: "First pretend details" });
    await auto(fake, c);
    const tid = await itemIdFor(A);
    await updateItem(tid, { areaId: "admin", priority: 1, notes: "Her pretend note" }, today(c));
    c.advance(60_000);
    fake.editTodo(A, { due_date: "2026-12-09", description: "New pretend details" });
    fake.editTodo(id(2), { description: "Second pretend details" });
    await auto(fake, c);
    expect(await itemOf(A)).toMatchObject({ due: "2026-12-09", areaId: "admin", priority: 1, notes: "Her pretend note", title: "Pretend to-do 0001" });
    // His details replace only details she hasn't written over.
    expect((await itemOf(id(2)))?.notes).toBe("Second pretend details");

    await updateItem(tid, { title: "Her pretend wording" }, today(c));
    c.advance(60_000);
    fake.editTodo(A, { due_date: null });
    await auto(fake, c);
    expect(await itemOf(A)).toMatchObject({ title: "Her pretend wording" });
    expect((await itemOf(A))?.due).toBeUndefined();
    c.advance(60_000);
    fake.editTodo(A, { title: "His pretend new title" });
    await auto(fake, c);
    expect((await itemOf(A))?.title).toBe("His pretend new title");
    expect(todoWrites(fake)).toEqual([]);
  });

  it("deleted (or declined) in Together: archived here (never deleted); brought back there: back out", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    give(fake, id(2));
    await auto(fake, c);
    c.advance(60_000);
    fake.editTodo(A, { deleted_at: new Date(c.now()).toISOString() });
    fake.editTodo(id(2), { declined_at: new Date(c.now()).toISOString() });
    await auto(fake, c);
    expect(await itemOf(A)).toMatchObject({ status: "archived" });
    expect((await itemOf(A))?.deletedAt).toBeUndefined();
    expect((await itemOf(id(2)))?.status).toBe("archived");
    c.advance(60_000);
    fake.editTodo(A, { deleted_at: null });
    await auto(fake, c);
    expect((await itemOf(A))?.status).toBe("open");
    expect((await itemOf(A))?.deletedAt).toBeUndefined();
    expect(todoWrites(fake)).toEqual([]);
  });

  it("gone from Together altogether: the daily full read archives it", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    await auto(fake, c);
    fake.todos.delete(A);
    c.advance(60 * 60_000);
    await auto(fake, c);
    expect((await itemOf(A))?.status).toBe("open"); // only what changed was read
    c.advance(24 * 60 * 60_000);
    await auto(fake, c);
    expect((await itemOf(A))?.status).toBe("archived");
  });

  it("one she binned, emptied, or turned into something else is left alone both ways", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    give(fake, id(2));
    await auto(fake, c);
    await updateItem(await itemIdFor(A), { kind: "idea" }, today(c));
    await deleteItem(await itemIdFor(id(2)), today(c));
    c.advance(60_000);
    fake.tickInTogether(A, ME);
    fake.editTodo(id(2), { title: "Pretend renamed" });
    await auto(fake, c);
    expect(await itemOf(A)).toMatchObject({ kind: "idea", status: "open" });
    expect(await itemOf(id(2))).toMatchObject({ status: "deleted", title: "Pretend to-do 0002" });
    await emptyBin(today(c));
    c.advance(60_000);
    fake.editTodo(id(2), { title: "Pretend renamed again" });
    await auto(fake, c);
    expect((await itemOf(id(2)))?.status).toBe("purged");
    expect((await readTodoRecord(db))?.rows[id(2)]?.gone).toBe(true);
    expect(todoWrites(fake)).toEqual([]);
  });
});

describe("ticks go both ways", () => {
  it("ticked here: done in Together with her tick's time and a done event, once; unticked here: cleared and the event undone", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    await auto(fake, c);
    const tid = await itemIdFor(A);
    c.advance(5 * 60_000);
    await tickItem(tid, today(c));
    const ticked = (await db.items.get(tid))!.togetherTick!;
    expect(ticked.done).toBe(true);
    await auto(fake, c);
    expect(fake.todos.get(A)!.done_at).toBe(new Date(ticked.at).toISOString());
    expect((await db.items.get(tid))!.togetherTick).toBeUndefined(); // settled: cleared
    expect(fake.liveDoneEvents(A)).toEqual([expect.objectContaining({ user_id: ME, kind: "done", at: fake.todos.get(A)!.done_at })]);
    // No echo, no double: what went is agreed.
    clear(fake);
    await auto(fake, c);
    await press(fake, c);
    expect(todoWrites(fake)).toEqual([]);
    expect((await db.items.get(tid))?.status).toBe("done");

    c.advance(5 * 60_000);
    await untickItem(tid, today(c));
    await auto(fake, c);
    expect(fake.todos.get(A)!.done_at).toBeNull();
    expect(fake.liveDoneEvents(A)).toEqual([]);
    clear(fake);
    await auto(fake, c);
    expect(todoWrites(fake)).toEqual([]);

    // Ticked again: a new event (the earlier one stays undone).
    c.advance(5 * 60_000);
    await tickItem(tid, today(c));
    await auto(fake, c);
    expect(fake.liveDoneEvents(A)).toHaveLength(1);
    expect([...fake.events.values()].filter((e) => e.todo_id === A)).toHaveLength(2);
  });

  it("done in Together: ticked here (on the day it was done, by her 3am day), and nothing is sent back", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    await auto(fake, c);
    c.set("2026-12-03T01:30:00"); // still 2 Dec by her day
    fake.tickInTogether(A, ME);
    await auto(fake, c);
    expect(await itemOf(A)).toMatchObject({ status: "done", completedAt: "2026-12-02" });
    c.advance(60_000);
    fake.untickInTogether(A, ME);
    await auto(fake, c);
    expect((await itemOf(A))?.status).toBe("open");
    expect((await itemOf(A))?.completedAt).toBeUndefined();
    expect(todoWrites(fake)).toEqual([]);
  });

  it("ticked on both sides before a run: they agree, nothing is sent (no double tick)", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    await auto(fake, c);
    c.advance(60_000);
    fake.tickInTogether(A, ME);
    await tickItem(await itemIdFor(A), today(c));
    await auto(fake, c);
    expect(todoWrites(fake)).toEqual([]);
    expect(fake.liveDoneEvents(A)).toHaveLength(1); // Together's own
    expect((await itemOf(A))?.status).toBe("done");
  });

  it("Together refuses the tick (no UPDATE grant): set aside and counted, never retried by itself; Send now tries again", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    await auto(fake, c);
    fake.todoUpdateRefused = true;
    await tickItem(await itemIdFor(A), today(c));
    expect(await auto(fake, c)).toMatchObject({ kind: "ok" });
    expect((await itemOf(A))?.status).toBe("done"); // her tick stays
    expect(fake.todos.get(A)!.done_at).toBeNull();
    expect(fake.liveDoneEvents(A)).toEqual([]); // no event for a tick that didn't go
    expect(todoCounts(await readTodoRecord(db), await readTicks())).toMatchObject({ refused: 1 });
    clear(fake);
    await auto(fake, c);
    expect(todoWrites(fake)).toEqual([]);
    await press(fake, c);
    expect(todoWrites(fake)).toHaveLength(1); // tried, refused again
    fake.todoUpdateRefused = false;
    await press(fake, c);
    expect(fake.todos.get(A)!.done_at).not.toBeNull();
    expect(todoCounts(await readTodoRecord(db), await readTicks())).toMatchObject({ refused: 0 });
  });

  it("a refused tick she takes back: nothing to send, the count clears", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    await auto(fake, c);
    fake.todoUpdateRefused = true;
    await tickItem(await itemIdFor(A), today(c));
    await auto(fake, c);
    await untickItem(await itemIdFor(A), today(c));
    clear(fake);
    await auto(fake, c);
    expect(todoWrites(fake)).toEqual([]);
    expect(todoCounts(await readTodoRecord(db), await readTicks())).toMatchObject({ refused: 0 });
  });

  it("offline as the tick goes: tried again next run, once", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    await auto(fake, c);
    await tickItem(await itemIdFor(A), today(c));
    fake.inject({ networkError: true, when: (r) => r.method === "PATCH" && r.url.includes("/rest/v1/todos?") });
    expect(await auto(fake, c)).toMatchObject({ kind: "ok" }); // her journal run goes on
    expect((await readTodoRecord(db))?.status?.kind).toBe("offline");
    expect(fake.todos.get(A)!.done_at).toBeNull();
    await auto(fake, c);
    expect(fake.todos.get(A)!.done_at).not.toBeNull();
    expect(fake.liveDoneEvents(A)).toHaveLength(1);
  });

  it("the tick's reply is lost: the next run finds it done, sends no second tick, and logs its event once", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    await auto(fake, c);
    c.advance(60_000); // Together stamps the tick later than the to-do's last change
    await tickItem(await itemIdFor(A), today(c));
    fake.inject({ lostReply: true, when: (r) => r.method === "PATCH" && r.url.includes("/rest/v1/todos?") });
    expect(await auto(fake, c)).toMatchObject({ kind: "ok" }); // her journal run goes on
    expect((await readTodoRecord(db))?.status?.kind).toBe("offline");
    expect(fake.todos.get(A)!.done_at).not.toBeNull();
    expect(fake.liveDoneEvents(A)).toEqual([]);
    clear(fake);
    await auto(fake, c);
    expect(todoWrites(fake).filter((r) => r.url.includes("/rest/v1/todos?"))).toEqual([]);
    expect(fake.liveDoneEvents(A)).toHaveLength(1);
    clear(fake);
    await auto(fake, c);
    expect(todoWrites(fake)).toEqual([]);
  });

  it("the event's reply is lost: sent again with the same id (a duplicate is nothing)", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    await auto(fake, c);
    await tickItem(await itemIdFor(A), today(c));
    fake.inject({ lostReply: true, when: (r) => r.method === "POST" && r.url.includes("/rest/v1/todo_events") });
    expect(await auto(fake, c)).toMatchObject({ kind: "ok" }); // her journal run goes on
    expect((await readTodoRecord(db))?.status?.kind).toBe("offline");
    await auto(fake, c);
    expect(fake.liveDoneEvents(A)).toHaveLength(1);
  });

  it("a to-do Together wants a note for isn't ticked from here: counted, to tick in Together", async () => {
    const { c, fake } = await setUp();
    give(fake, A, { needs_note: true });
    await auto(fake, c);
    await tickItem(await itemIdFor(A), today(c));
    await auto(fake, c);
    expect(todoWrites(fake)).toEqual([]);
    expect(todoCounts(await readTodoRecord(db))).toMatchObject({ needsNote: 1 });
    c.advance(60_000);
    fake.tickInTogether(A, ME);
    await auto(fake, c);
    expect(todoCounts(await readTodoRecord(db))).toMatchObject({ needsNote: 0 });
  });

  it("with TICK_EVENTS off, only done_at is written", async () => {
    TICK_EVENTS.on = false;
    const { c, fake } = await setUp();
    give(fake, A);
    await auto(fake, c);
    await tickItem(await itemIdFor(A), today(c));
    await auto(fake, c);
    expect(todoWrites(fake).map((r) => r.url.split("?")[0])).toEqual([`${fake.url}/rest/v1/todos`]);
  });

  it("at most ticksPerRun ticks a run; the rest next run", async () => {
    const { c, fake } = await setUp();
    TODO_LIMITS.ticksPerRun = 2;
    TICK_EVENTS.on = false;
    for (let n = 1; n <= 3; n++) give(fake, id(n));
    await auto(fake, c);
    for (let n = 1; n <= 3; n++) await tickItem(await itemIdFor(id(n)), today(c));
    await auto(fake, c);
    expect([1, 2, 3].filter((n) => fake.todos.get(id(n))!.done_at).length).toBe(2);
    await auto(fake, c);
    expect([1, 2, 3].filter((n) => fake.todos.get(id(n))!.done_at).length).toBe(3);
  });
});

describe("what it never does, and when it waits", () => {
  it("never makes or deletes a to-do in Together, writes nothing but done_at, and never sends her notes, area or priority", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    give(fake, id(2));
    await auto(fake, c);
    await updateItem(await itemIdFor(A), { notes: "Her pretend private note", areaId: "admin", priority: 1, title: "Her pretend title" }, today(c));
    await tickItem(await itemIdFor(A), today(c));
    await deleteItem(await itemIdFor(id(2)), today(c));
    await auto(fake, c);
    await untickItem(await itemIdFor(A), today(c));
    await press(fake, c);
    await emptyBin(today(c));
    await press(fake, c);
    const writes = todoWrites(fake);
    expect(writes.length).toBeGreaterThan(0);
    for (const w of writes) {
      const path = new URL(w.url).pathname;
      if (path.endsWith("/todos")) {
        expect(w.method).toBe("PATCH");
        expect(Object.keys(JSON.parse(w.body))).toEqual(["done_at"]);
      } else {
        expect(path.endsWith("/todo_events")).toBe(true);
        const body = JSON.parse(w.body) as Record<string, unknown>;
        if (w.method === "POST") expect(body.kind).toBe("done");
        else expect(Object.keys(body)).toEqual(["deleted_at"]);
      }
    }
    for (const r of fake.requests) {
      for (const secret of ["Her pretend private note", "Her pretend title", "admin"]) expect(r.url + r.body).not.toContain(secret);
    }
    expect(fake.todos.get(id(2))!.deleted_at).toBeNull(); // binned here, never deleted there
    expect(fake.todos.size).toBe(2);
  });

  it("while sync is catching up (first pull not done), nothing is read or brought in", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    await db.syncMeta.put({ key: "token", value: "pretend-sync-token" });
    await auto(fake, c);
    expect(todoReads(fake)).toEqual([]);
    expect(await db.items.count()).toBe(0);
    await db.syncMeta.put({ key: "firstPullDone", value: true });
    await auto(fake, c);
    expect(await db.items.count()).toBe(1);
  });

  it("a refused read stops only this part (journal days carry on); the box is told", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    fake.inject({ status: 403, body: { code: "42501", message: "fake: permission denied" }, when: (r) => r.method === "GET" && r.url.includes("/rest/v1/todos?") });
    expect(await auto(fake, c)).toMatchObject({ kind: "ok" });
    expect(await db.items.count()).toBe(0);
    expect((await readTodoRecord(db))?.unreadable).toBe("42501");
    await auto(fake, c);
    expect(await db.items.count()).toBe(1);
    expect((await readTodoRecord(db))?.unreadable).toBeUndefined();
  });

  it("offline while reading: nothing changes here; next run carries on", async () => {
    const { c, fake } = await setUp();
    give(fake, A);
    fake.inject({ networkError: true, when: (r) => r.method === "GET" && r.url.includes("/rest/v1/todos?") });
    expect(await auto(fake, c)).toMatchObject({ kind: "ok" }); // her journal run goes on
    expect((await readTodoRecord(db))?.status?.kind).toBe("offline");
    expect(await db.items.count()).toBe(0);
    await auto(fake, c);
    expect(await db.items.count()).toBe(1);
  });

  it("switched off: nothing read", async () => {
    SYNC_OLIVER_TODOS.on = false;
    const { c, fake } = await setUp();
    give(fake, A);
    await auto(fake, c);
    expect(todoReads(fake)).toEqual([]);
  });
});

describe("decide (pure)", () => {
  const base = { title: "T", description: null, due: null, done: false, deleted: false };
  const remote = { title: "T", description: null, due: null, doneAt: null, deleted: false, needsNote: false, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" };
  const item: Item = {
    id: "i", kind: "task", title: "T", links: [], areaId: "inbox", priority: 2, status: "open", createdAt: "2026-12-01", touchedAt: "2026-12-01",
    together: { id: "t", v: "2026-12-01T00:00:00Z" },
  };
  const ctx = { now: Date.parse("2026-12-02T10:00:00Z"), today: "2026-12-02", itemId: "i" };
  const done: Item = { ...item, status: "done", completedAt: "2026-12-02" };

  it("a difference with no tick from this device is never sent: left as it is, or (adopting) Together's state wins", () => {
    const rec: TodoRecord = { remote, item: "i", base };
    expect(decide("t", rec, done, ctx)).toMatchObject({ write: null });
    expect(decide("t", rec, done, ctx).push).toBeUndefined();
    const after = decide("t", rec, done, { ...ctx, adoptAll: true });
    expect(after.push).toBeUndefined();
    expect(after.write).toMatchObject({ status: "open" });
    // First contact (no record of it here yet): Together's state wins too.
    expect(decide("t", { remote }, done, ctx).write).toMatchObject({ status: "open" });
  });

  it("her tick is sent; the same with a habit, idea or project is not; one older than Together's last change is dropped", () => {
    const rec: TodoRecord = { remote, item: "i", base };
    const tick = { to: true, at: Date.parse("2026-12-02T10:00:00Z") };
    expect(decide("t", rec, done, { ...ctx, tick }).push).toEqual(tick);
    expect(decide("t", rec, { ...done, kind: "idea" }, { ...ctx, tick }).push).toBeUndefined();
    expect(decide("t", rec, { ...done, recur: ["mon"] }, { ...ctx, tick }).push).toBeUndefined();
    expect(decide("t", rec, { ...done, sessions: [{ id: "s" }] }, { ...ctx, tick }).push).toBeUndefined();
    const later = { ...rec, remote: { ...remote, updatedAt: "2026-12-02T11:00:00Z" } };
    const d = decide("t", later, done, { ...ctx, tick });
    expect(d).toMatchObject({ drop: true, write: { status: "open" } });
    expect(d.push).toBeUndefined();
  });
});

describe("the runner", () => {
  it("asks for an automatic run when a read is due, and not again until the gap has passed", async () => {
    await saveSent(db, { userId: ME, since: "2026-11-01", salt: "00", refused: {} });
    const send = vi.fn(async () => ({ kind: "ok" as const, sent: 0, refused: 0 }));
    const runOnce = async () => {
      send.mockClear();
      const r = new TogetherRunner(send);
      const stop = r.start({ getState: () => ({ status: "off", lastSyncedAt: null }), subscribe: () => () => undefined });
      await new Promise((res) => setTimeout(res, 20));
      stop();
      return send.mock.calls.length;
    };
    expect(await runOnce()).toBe(1);
    await db.syncMeta.put({ key: "togetherTodos", value: { userId: ME, rows: {}, lastReadAt: Date.now() } });
    expect(await runOnce()).toBe(0);
    expect(await readSent(db)).toBeTruthy();
  });
});
