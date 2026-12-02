// Oliver's to-dos in Esmeworld (Esme, 1 Dec 2026: "its just the ones that come from Oliver";
// ticking both ways: "yes!"). Each run of the Together link:
//
// 1. READS the to-dos Oliver gave her in Together: `todos` rows of her couple she owns and he
//    made (`owner_id` = her, `created_by` ≠ her), plain tasks only (`type` "task": no habits,
//    fight responses or own-ups). Only what changed since the last read (by `updated_at`, then
//    id), with a full read once a day so nothing missed (or hard-deleted) stays wrong for long.
// 2. BRINGS each one into her Inbox as a normal to-do (`Item.together = { id }`; the item's id is
//    worked out from the Together id, so two devices never make two). Title, due date and
//    details come from Together; area, priority, notes she writes and everything else are hers.
//    One already done or deleted before it was ever seen is never brought in. One Oliver
//    schedules for later (`created_at` ahead) waits until then, as in Together.
// 3. FOLLOWS changes, three ways, against what both sides last agreed (`base`): a field Oliver
//    changed is copied over; one only she changed is kept. Deleted (or declined) in Together:
//    the to-do goes to her Bin; brought back there: it comes back out (only if it was this that
//    binned it).
// 4. TICKS both ways. Done in Together and not changed here: ticked here (its day from Together's
//    `done_at`). Ticked or unticked here and not changed there: `done_at` is set or cleared in
//    Together, and (TICK_EVENTS) a `todo_events` "done" row is logged or undone, as Together's own
//    tick does. Both changed: they agree (a tick is yes or no), so nothing is sent: no double
//    ticks, and a write here never echoes back (what was sent becomes the agreed state).
//
// Never: a to-do is never made or deleted in Together; nothing but `done_at` is written to one.
// A to-do she turned into something else (an idea, a habit, a project, a book), archived or put
// in the Bin herself is left alone both ways. A to-do needing a note in Together (`needs_note`)
// isn't ticked from here (Esmeworld has no note to give): the box says to tick it in Together.
//
// Offline or a server error stops the run (tried again next run): what was agreed is saved after
// each write, so nothing goes twice. A refused tick (no UPDATE grant, a guard, a row gone) is
// set aside and counted on the Together box; it is tried again when she ticks it again, or on
// Send now. A refused read stops only this part. While sync is catching up (first pull not done)
// nothing here runs; after a Replace (restoreHold) Together wins every difference and nothing is
// sent, so an old backup can never untick a to-do in Together.
//
// What it keeps (`togetherTodos` in syncMeta: this device only, never synced or backed up): the
// read cursor and, per to-do, what Together last said and what both sides last agreed.

import type { HubDB } from "../data/db";
import { mergeBlocked, readSyncGate, withSyncLock } from "../data/syncGate";
import { todayISO } from "../domain/dates";
import type { ISODate, Item } from "../domain/types";
import { isBook } from "../domain/books";
import { isProject } from "../domain/projects";
import type { CallResult } from "./client";
import { togetherId } from "./ids";

/** The switch for this whole part (Esme decided it, 1 Dec 2026). */
export const SYNC_OLIVER_TODOS = { on: true };
/**
 * A tick from here also logs a "done" `todo_events` row (and an untick undoes hers), as
 * Together's own tick does (its Undo looks for it; Together link brief §3). Waiting for
 * Oliver's agent to confirm it is wanted (report: oliver-todos.md, question 3).
 */
export const TICK_EVENTS = { on: true };

export const TOGETHER_TODOS_META = "togetherTodos";
/** The Together box's provisional line and the strip's marker (Esme rewords). */
export const FROM_OLIVER = "From Oliver";
/** An automatic run reads again at most this often without a sync (runner.ts). */
export const TODO_READ_GAP_MS = 5 * 60_000;
/** A full read (not only what changed) at least this often. */
export const FULL_READ_EVERY_MS = 24 * 60 * 60_000;
/**
 * Rows per page read; the most pages one run reads (the rest next run, from the cursor); the
 * most ticks sent in one run (the rest next run). An object so tests can make them small.
 */
export const TODO_LIMITS = { page: 500, pages: 40, ticksPerRun: 50 };

/** What Together last said about one to-do. */
export interface RemoteTodo {
  title: string;
  description: string | null;
  due: ISODate | null;
  /** `done_at`, as Together keeps it. */
  doneAt: string | null;
  /** `deleted_at` or `declined_at` is set. */
  deleted: boolean;
  needsNote: boolean;
  createdAt: string;
  updatedAt: string;
}

/** What both sides last agreed. */
export interface Agreed {
  title: string;
  description: string | null;
  due: ISODate | null;
  done: boolean;
  deleted: boolean;
}

export interface TodoRecord {
  remote: RemoteTodo;
  /** The Esmeworld to-do, once brought in. */
  item?: string;
  base?: Agreed;
  /** It is in her Bin because Together deleted it (so un-deleting there brings it back). */
  binned?: true;
  /** Emptied from her Bin: left alone for good. */
  gone?: true;
  /** A tick (true) or untick (false) Together refused, and why: tried again on a new tick or Send now. */
  refused?: { to: boolean; code: string };
  /** Her tick here can't go: Together wants a note with it. */
  needsNote?: true;
  /** A "done" event to log (its id and time) once `done_at` is set; kept until it has gone. */
  event?: { id: string; at: string };
  /** Her "done" events to undo once `done_at` is cleared. */
  undoEvents?: true;
}

export interface TogetherTodos {
  /** The Together user this belongs to (another account starts afresh). */
  userId: string;
  /** The last row read: the next read starts after it. */
  cursor?: { at: string; id: string };
  lastReadAt?: number;
  lastFullAt?: number;
  /** By Together id. */
  rows: Record<string, TodoRecord>;
  /** The last read was refused (its code): nothing of this part ran. */
  unreadable?: string;
}

/** What the run needs from the sender (its Ctx): one request; auth and offline throw. */
export interface TodoLink {
  db: HubDB;
  userId: string;
  coupleId: string;
  now(): number;
  call(method: "GET" | "POST" | "PATCH", path: string, body: unknown, prefer?: string): Promise<CallResult & { kind: "ok" | "refused" }>;
}

export interface TodoOpts {
  /** Send now: ticks set aside are tried again. */
  retryRefused?: boolean;
  /** After a Replace, until sync has caught up: Together wins, nothing is sent. */
  remoteWins?: boolean;
}

export interface TodoSummary {
  brought: number;
  changedHere: number;
  ticksSent: number;
  refused: number;
}

const enc = encodeURIComponent;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SELECT = "id,title,description,due_date,done_at,deleted_at,declined_at,needs_note,created_at,updated_at";

export const readTodoRecord = async (db: HubDB) => (await db.syncMeta.get(TOGETHER_TODOS_META))?.value as TogetherTodos | undefined;
const saveTodoRecord = (db: HubDB, rec: TogetherTodos) => db.syncMeta.put({ key: TOGETHER_TODOS_META, value: rec });

/** The Esmeworld to-do's id for a Together to-do (the same on every device). */
export const itemIdFor = (togetherTodoId: string) => togetherId("item", togetherTodoId, 1);

/** Counts for the Together box. */
export function todoCounts(rec: TogetherTodos | undefined): { refused: number; needsNote: number; linked: number } {
  const rows = Object.values(rec?.rows ?? {});
  return {
    refused: rows.filter((r) => r.refused).length,
    needsNote: rows.filter((r) => r.needsNote).length,
    linked: rows.filter((r) => r.item && !r.gone).length,
  };
}

/** Whether an automatic run is worth starting for this part (a tick waiting, or a read due). */
export async function todosWanted(db: HubDB, now: number): Promise<boolean> {
  if (!SYNC_OLIVER_TODOS.on) return false;
  const rec = await readTodoRecord(db);
  if (!rec) return true;
  if (rec.lastReadAt === undefined || now - rec.lastReadAt >= TODO_READ_GAP_MS) return true;
  return Object.values(rec.rows).some((r) => r.event || r.undoEvents);
}

// ---- reading ------------------------------------------------------------------------------

/** One row as Together sent it, or null when it isn't one we understand. */
export function remoteOf(row: unknown): (RemoteTodo & { id: string }) | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const id = str(r.id), createdAt = str(r.created_at), updatedAt = str(r.updated_at);
  if (!id || !createdAt || !updatedAt || typeof r.title !== "string") return null;
  const due = str(r.due_date);
  return {
    id,
    title: r.title,
    description: str(r.description) || null,
    due: due && DATE.test(due.slice(0, 10)) ? due.slice(0, 10) : null,
    doneAt: str(r.done_at),
    deleted: !!r.deleted_at || !!r.declined_at,
    needsNote: r.needs_note === true,
    createdAt,
    updatedAt,
  };
}

/** Reads what changed (everything on a full read). False when Together refused the read. */
async function read(link: TodoLink, rec: TogetherTodos): Promise<boolean> {
  const now = link.now();
  const full = rec.lastFullAt === undefined || now - rec.lastFullAt >= FULL_READ_EVERY_MS;
  let cursor = full ? undefined : rec.cursor;
  const seen = new Set<string>();
  for (let page = 0; page < TODO_LIMITS.pages; page++) {
    const after = cursor
      ? `&or=${enc(`(updated_at.gt.${cursor.at},and(updated_at.eq.${cursor.at},id.gt.${cursor.id}))`)}`
      : "";
    const path =
      `todos?couple_id=eq.${enc(link.coupleId)}&owner_id=eq.${enc(link.userId)}&created_by=neq.${enc(link.userId)}&type=eq.task` +
      `${after}&order=updated_at.asc,id.asc&limit=${TODO_LIMITS.page}&select=${SELECT}`;
    const r = await link.call("GET", path, undefined, "");
    if (r.kind !== "ok" || !Array.isArray(r.body)) {
      rec.unreadable = r.kind === "refused" ? r.code || String(r.status) : "not-a-list";
      return false;
    }
    for (const raw of r.body) {
      const t = remoteOf(raw);
      if (!t) continue;
      const { id, ...remote } = t;
      seen.add(id);
      const had = rec.rows[id];
      rec.rows[id] = had ? { ...had, remote } : { remote };
      cursor = { at: remote.updatedAt, id };
    }
    if (r.body.length < TODO_LIMITS.page) {
      if (full) {
        // Gone from Together altogether (or no longer hers or his): as good as deleted.
        for (const [id, row] of Object.entries(rec.rows)) if (!seen.has(id)) row.remote = { ...row.remote, deleted: true };
        rec.lastFullAt = now;
      }
      break;
    }
  }
  if (cursor) rec.cursor = cursor;
  delete rec.unreadable;
  rec.lastReadAt = now;
  return true;
}

// ---- deciding ------------------------------------------------------------------------------

/** A plain to-do (ticks mean done / not done): not an idea, book, habit or project. */
export const plainTodo = (i: Item) => i.kind === "task" && !i.recur?.length && !isProject(i) && !isBook(i);

const agreedFrom = (r: RemoteTodo): Agreed => ({ title: r.title, description: r.description, due: r.due, done: r.doneAt !== null, deleted: r.deleted });

export interface Decision {
  next: TodoRecord | null;
  /** The to-do as it should be saved here (null: unchanged). */
  write: Item | null;
  /** Send this tick (true) or untick (false) to Together. */
  push?: boolean;
}

/** The day a Together `done_at` falls on here (the app's day, ending at 3am). */
const dayOfStamp = (iso: string): ISODate => todayISO(new Date(iso));

function withDone(it: Item, done: boolean, day: ISODate): Item {
  if (done) return { ...it, status: "done", completedAt: day };
  const { completedAt: _c, ...rest } = it;
  return { ...rest, status: "open" };
}

/**
 * What one Together to-do means here, given the Esmeworld to-do it is (or would be). Pure: the
 * caller saves `write` (only if the to-do hasn't changed meanwhile) and sends `push`.
 */
export function decide(
  id: string,
  rec: TodoRecord,
  item: Item | undefined,
  ctx: { now: number; today: ISODate; itemId: string; retryRefused?: boolean; remoteWins?: boolean },
): Decision {
  const R = rec.remote;
  // Scheduled for later in Together: not delivered yet.
  if (Date.parse(R.createdAt) > ctx.now) return { next: rec, write: null };
  if (rec.gone) return { next: rec, write: null };
  const r: TodoRecord = { ...rec };
  let it: Item;
  let changed = false;
  if (!r.item) {
    if (item) {
      // Brought in already (another device signed in, or a backup): carried on from here.
      if (item.status === "purged") return { next: { ...r, item: item.id, gone: true }, write: null };
      r.item = item.id;
      r.base = agreedFrom(R);
      it = item;
    } else {
      // Never seen open: never brought in (and forgotten until it changes).
      if (R.deleted || R.doneAt !== null) return { next: null, write: null };
      const fresh: Item = {
        id: ctx.itemId,
        kind: "task",
        title: R.title.trim() || "(untitled)",
        links: [],
        areaId: "inbox",
        priority: 2,
        status: "open",
        createdAt: ctx.today,
        touchedAt: ctx.today,
        together: { id },
        ...(R.due ? { due: R.due } : {}),
        ...(R.description ? { notes: R.description } : {}),
      };
      return { next: { ...r, item: fresh.id, base: agreedFrom(R) }, write: fresh };
    }
  } else {
    if (!item || item.status === "purged") return { next: { ...r, gone: true }, write: null };
    it = item;
  }
  const base: Agreed = { ...(r.base ?? agreedFrom(R)) };
  r.base = base;
  // Turned into something else here: left alone both ways.
  if (!plainTodo(it)) return { next: r, write: null };

  // Deleted, or brought back, in Together.
  if (R.deleted !== base.deleted) {
    if (R.deleted && (it.status === "open" || it.status === "done")) {
      it = { ...it, status: "deleted", deletedAt: ctx.today };
      r.binned = true;
      changed = true;
    } else if (!R.deleted && r.binned && it.status === "deleted") {
      const { deletedAt: _d, ...rest } = it;
      it = { ...rest, status: it.completedAt ? "done" : "open" };
      changed = true;
    }
    if (!R.deleted) delete r.binned;
    base.deleted = R.deleted;
  }
  if (R.deleted) return finish(r, it, changed, ctx.today);
  // In her Bin or archived by her: left alone (his changes reach it if she brings it back).
  if (it.status !== "open" && it.status !== "done") return finish(r, it, changed, ctx.today);

  // Oliver's changes to the title, due date and details (hers are kept until he changes one).
  if (R.title !== base.title) {
    const t = R.title.trim() || it.title;
    if (t !== it.title) (it = { ...it, title: t }), (changed = true);
    base.title = R.title;
  }
  if (R.due !== base.due) {
    if ((it.due ?? null) !== R.due) {
      const { due: _d, ...rest } = it;
      it = R.due ? { ...rest, due: R.due } : (rest as Item);
      changed = true;
    }
    base.due = R.due;
  }
  if (R.description !== base.description) {
    // Her notes are hers: replaced only while they are still his old details (or empty).
    if (!it.notes?.trim() || it.notes === (base.description ?? undefined)) {
      const { notes: _n, ...rest } = it;
      const next = R.description ? { ...rest, notes: R.description } : (rest as Item);
      if (next.notes !== it.notes) (it = next), (changed = true);
    }
    base.description = R.description;
  }

  // Ticks.
  const local = it.status === "done";
  const remote = R.doneAt !== null;
  if (remote !== base.done) {
    // Changed in Together: copied here unless she changed it too (then they agree already).
    if (local !== remote) {
      it = withDone(it, remote, remote ? dayOfStamp(R.doneAt!) : ctx.today);
      changed = true;
    }
    base.done = remote;
    delete r.refused;
    delete r.needsNote;
  } else if (local !== base.done) {
    if (ctx.remoteWins) {
      it = withDone(it, remote, remote ? dayOfStamp(R.doneAt!) : ctx.today);
      changed = true;
      delete r.refused;
      delete r.needsNote;
    } else if (local && R.needsNote) {
      r.needsNote = true;
    } else if (r.refused && r.refused.to === local && !ctx.retryRefused) {
      // Set aside: tried again on a new tick or Send now.
    } else {
      delete r.needsNote;
      return { ...finish(r, it, changed, ctx.today), push: local };
    }
  } else {
    delete r.refused;
    delete r.needsNote;
  }
  return finish(r, it, changed, ctx.today);
}

function finish(r: TodoRecord, it: Item, changed: boolean, today: ISODate): Decision {
  return { next: r, write: changed ? { ...it, touchedAt: today } : null };
}

/** The `done_at` to send for her tick: the moment she ticked, if that was on its done day; else midday of it. */
export function doneStamp(item: Item): string {
  const day = item.completedAt!;
  if (item.updatedAt !== undefined && todayISO(new Date(item.updatedAt)) === day) return new Date(item.updatedAt).toISOString();
  return new Date(`${day}T12:00:00`).toISOString();
}

// ---- the run -------------------------------------------------------------------------------

/**
 * Reads Oliver's to-dos, brings in and updates them here, and sends her ticks. Throws what
 * `link.call` throws (sign in again, offline); the record is saved after every step first.
 */
export async function syncOliverTodos(link: TodoLink, opts: TodoOpts = {}): Promise<TodoSummary> {
  const db = link.db;
  const sum: TodoSummary = { brought: 0, changedHere: 0, ticksSent: 0, refused: 0 };
  // Sync hasn't pulled everything yet: to-dos here may be missing or old. Wait.
  if (mergeBlocked(await readSyncGate(db.syncMeta))) return sum;
  let rec = await readTodoRecord(db);
  if (!rec || rec.userId !== link.userId) rec = { userId: link.userId, rows: {} };

  const ok = await read(link, rec);
  await saveTodoRecord(db, rec);
  if (!ok) return sum;

  // Decide and save here, under the sync lock (never halfway through a sync run).
  const pushes: { id: string; itemId: string; to: boolean }[] = [];
  await withSyncLock(db, async () => {
    const now = link.now();
    const today = todayISO(new Date(now));
    for (const id of Object.keys(rec.rows)) {
      const row = rec.rows[id]!;
      const itemId = row.item ?? (await itemIdFor(id));
      await db.transaction("rw", db.items, async () => {
        const item = await db.items.get(itemId);
        const d = decide(id, row, item, { now, today, itemId, retryRefused: opts.retryRefused, remoteWins: opts.remoteWins });
        if (d.write) {
          // Only over what was read just now (in this same transaction).
          await db.items.put(d.write);
          if (!item) sum.brought++;
          else sum.changedHere++;
        }
        if (d.next) rec.rows[id] = d.next;
        else delete rec.rows[id];
        if (d.push !== undefined) pushes.push({ id, itemId, to: d.push });
      });
    }
    await saveTodoRecord(db, rec);
  });

  if (!opts.remoteWins) {
    for (const p of pushes.slice(0, TODO_LIMITS.ticksPerRun)) {
      const r = await sendTick(link, rec, p);
      if (r === "sent") sum.ticksSent++;
      else if (r === "refused") sum.refused++;
      await saveTodoRecord(db, rec);
    }
  }
  // Events of ticks agreed now, whose tick went in a run cut off before its event did.
  await finishEvents(link, rec);
  return sum;
}

/** Sends one tick or untick (only if the to-do still says so here). */
async function sendTick(link: TodoLink, rec: TogetherTodos, p: { id: string; itemId: string; to: boolean }): Promise<"sent" | "refused" | "skipped"> {
  const row = rec.rows[p.id];
  const item = await link.db.items.get(p.itemId);
  if (!row?.base || !item || !plainTodo(item) || (item.status === "done") !== p.to) return "skipped";
  const doneAt = p.to ? doneStamp(item) : null;
  // Its event is written down first: if the reply to the tick is lost, the next run (which then
  // finds the tick in Together) still logs it, once (its id is fixed).
  delete row.event;
  delete row.undoEvents;
  if (TICK_EVENTS.on) {
    if (p.to) row.event = { id: await togetherId("done", `${p.id}:${doneAt}`, 1), at: doneAt! };
    else row.undoEvents = true;
  }
  await saveTodoRecord(link.db, rec);
  const filter = `id=eq.${enc(p.id)}&owner_id=eq.${enc(link.userId)}&deleted_at=is.null`;
  const r = await link.call("PATCH", `todos?${filter}&select=id,done_at,updated_at`, { done_at: doneAt }, "return=representation");
  const back = r.kind === "ok" && Array.isArray(r.body) && r.body.length === 1 ? (r.body[0] as Record<string, unknown>) : null;
  if (!back) {
    row.refused = { to: p.to, code: r.kind === "refused" ? r.code || String(r.status) : "no-row" };
    delete row.event;
    delete row.undoEvents;
    return "refused";
  }
  delete row.refused;
  row.base = { ...row.base, done: p.to };
  row.remote = {
    ...row.remote,
    doneAt: typeof back.done_at === "string" ? back.done_at : doneAt,
    ...(typeof back.updated_at === "string" ? { updatedAt: back.updated_at } : {}),
  };
  await saveTodoRecord(link.db, rec);
  await finishEvent(link, p.id, row);
  return "sent";
}

async function finishEvents(link: TodoLink, rec: TogetherTodos): Promise<void> {
  for (const [id, row] of Object.entries(rec.rows)) {
    if (!row.event && !row.undoEvents) continue;
    await finishEvent(link, id, row);
    await saveTodoRecord(link.db, rec);
  }
}

/**
 * Logs her tick's "done" event, or undoes her live ones. Ids are fixed, so a repeat is a
 * duplicate (fine). A refusal isn't tried again (the tick itself has gone): it only drops out.
 */
async function finishEvent(link: TodoLink, todoId: string, row: TodoRecord): Promise<void> {
  // Only once the tick (or untick) is agreed, and while it still is: otherwise it is dropped.
  if (row.event) {
    if (row.base?.done && !row.base.deleted) {
      const body = { id: row.event.id, couple_id: link.coupleId, todo_id: todoId, user_id: link.userId, kind: "done", at: row.event.at };
      await link.call("POST", "todo_events", body, "resolution=ignore-duplicates,return=minimal");
    }
    delete row.event;
  }
  if (row.undoEvents) {
    if (row.base && !row.base.done && !row.base.deleted) {
      const filter = `todo_id=eq.${enc(todoId)}&user_id=eq.${enc(link.userId)}&kind=eq.done&deleted_at=is.null`;
      await link.call("PATCH", `todo_events?${filter}`, { deleted_at: new Date(link.now()).toISOString() });
    }
    delete row.undoEvents;
  }
}
