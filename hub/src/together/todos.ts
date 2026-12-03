// Oliver's to-dos in Esmeworld (Esme, 1 Dec 2026: "its just the ones that come from Oliver";
// ticking both ways: "yes!"). Contract: Oliver's agent's answers of 2 Dec (due-integration.md).
// Each run of the Together link:
//
// 1. READS the to-dos Oliver gave her in Together: `todos` rows of her couple she owns and he
//    made (`owner_id` = her, `created_by` ≠ her), `type` "task" only. Only what changed since the
//    last read (by `updated_at`, then id: every change bumps it, deletes too), with a full read
//    once a day so nothing missed (or hard-deleted) stays wrong for long. No delivery gate: there
//    is no `delivered_at`, and `created_at` is never compared with this device's clock.
// 2. BRINGS each one into her Inbox as a normal to-do (`Item.together = { id }`; the item's id is
//    worked out from the Together id, so two devices never make two, and one lost from this device
//    (a Replace) comes back on the next read). It is written with its own old stamp, so a copy the
//    sync server already has (her edits on another device) wins. Title, due date and details come
//    from Together; area, priority, notes she writes and everything else are hers. One already
//    deleted before it was ever seen is never brought in; one already done only if it was done in
//    the last DONE_RECENT_MS (shown as done, so recent history isn't missing).
// 3. FOLLOWS his changes against what Together last said (`base`): a field he changed is copied
//    over; one only she changed is kept. Deleted or declined there: ARCHIVED here (never deleted;
//    coordinator, 3 Dec); brought back there: back out (only if it was this that archived it).
// 4. TICKS (review C1/I4, 3 Dec; any device, coordinator 3 Dec). Only a tick or untick she made in
//    Esmeworld, on any of her devices, is ever sent: it is SYNCED on the to-do as her explicit
//    action (`Item.togetherTick`: the value, the moment, the device; data/togetherTicks.ts), and
//    the device signed in to Together sends it and then clears it. Anything else that differs is
//    never taken for her edit:
//    - Together's done state changed since this device last saw it: copied here.
//    - First contact with a to-do already here (a device signing in for the first time, or the
//      record lost) and after a Replace: Together's state wins and is adopted here.
//    - Otherwise a difference with no action (an old copy) is left as it is.
//    A pending tick is dropped, and Together's state adopted, if Together's row changed after she
//    made it (never re-ticking something she unticked). Before it is sent the row is read again:
//    already so in Together, nothing is sent; a done event already live, none is added. A tick
//    sets `done_at` (to her tick's moment) and logs one "done" event (TICK_EVENTS); an untick
//    clears `done_at` and soft-deletes only her most recent live done event, as Together does.
//    A to-do needing a note (`needs_note`) is never ticked from here.
//
// Never: a to-do is never made or deleted in Together; nothing but `done_at` is written to one.
// A to-do she turned into something else (an idea, a habit, a project, a book), archived, or put
// in the Bin herself is left alone both ways.
//
// Offline or a server error stops the run (tried again next run). A refused tick (a guard, a row
// gone) is set aside and counted on the Together box; tried again on Send now or when she ticks
// it again. A refused read stops only this part. While sync is catching up (first pull not done)
// nothing here runs.
//
// What it keeps (`togetherTodos` in syncMeta: this device only, never synced or backed up): the
// read cursor and, per to-do, what Together last said.

import type { HubDB } from "../data/db";
import { mergeBlocked, readSyncGate, withSyncLock } from "../data/syncGate";
import { keepOwnStamps } from "../data/changeTracking";
import { readHeld } from "../data/restoreCopies";
import { DEVICE_RETIRED_AT_META, formerDeviceIds } from "../data/deviceIds";
import { clearItemTick, clearTicks, readTicks, saveTickState, withoutTick, type TickStates } from "../data/togetherTicks";
import { todayISO } from "../domain/dates";
import type { ISODate, Item } from "../domain/types";
import { isBook } from "../domain/books";
import { isProject } from "../domain/projects";
import type { CallResult } from "./client";
import { togetherId } from "./ids";

/** The switch for this whole part (Esme decided it, 1 Dec 2026). */
export const SYNC_OLIVER_TODOS = { on: true };
/**
 * A tick from here also logs a "done" `todo_events` row, and an untick soft-deletes her most
 * recent live one, as Together's own tick and Undo do (Oliver's agent, 2 Dec, answer 3). Off:
 * only `done_at` is written, and events already waiting don't go either.
 */
export const TICK_EVENTS = { on: true };

export const TOGETHER_TODOS_META = "togetherTodos";
/** The strip's marker (PROVISIONAL wording; Esme rewords). */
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

/** A to-do already done when first seen comes in (as done) only if done this recently. */
export const DONE_RECENT_MS = 7 * 24 * 60 * 60_000;

/** Her action as the sending device sees it: from the to-do, with this device's progress on it. */
export interface PendingTick {
  to: boolean;
  at: number;
  /** The Together row version she saw when she did it (absent on older actions: then by time). */
  seen?: string;
  refused?: string;
  phase?: "event";
  ours?: string;
}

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

/** What Together said last time this device looked (to tell his changes from hers). */
export interface Agreed {
  title: string;
  description: string | null;
  due: ISODate | null;
  done: boolean;
  deleted: boolean;
}

export interface TodoRecord {
  remote: RemoteTodo;
  /** The Esmeworld to-do, once brought in (or found here). */
  item?: string;
  base?: Agreed;
  /** Archived here because Together deleted (or declined) it, so un-deleting there brings it back. */
  archived?: true;
  /** Emptied from her Bin: left alone for good. */
  gone?: true;
  /** Her tick here waits: Together wants a note with it (tick it there). */
  needsNote?: true;
  /** The row versions our own sends made, each to the version it replaced (so they never count as Together changing). */
  ours?: Record<string, string>;
  /** Open here (not done, binned or archived) after the last run: for the box's open count. */
  hereOpen?: true;
  /**
   * A send in flight (written down before its PATCH): the version it read and the done_at it
   * sends. If its reply is lost, the next read recognises the version it made as ours.
   */
  trying?: { before: string; doneAt: string | null };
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
  /** How many former device ids this device had: one more means a Replace. */
  formerSeen?: number;
  /** A Replace happened: the next full pass adopts Together's state everywhere. */
  adoptAll?: true;
  /** When (this device's clock): actions made before it came from the old copy and are dropped. */
  replacedAt?: number;
  /** How this part's last run ended (its own status: never the journal's). */
  status?: { kind: "ok" | "offline" | "needs-sign-in" | "error"; at: number };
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
}

export interface TodoSummary {
  /** Together refused the read: nothing of this part ran. */
  unreadable?: boolean;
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
export function todoCounts(rec: TogetherTodos | undefined, ticks: TickStates = {}): { refused: number; needsNote: number; linked: number; open: number } {
  const rows = Object.values(rec?.rows ?? {});
  return {
    open: rows.filter((r) => r.hereOpen && !r.gone && !r.remote.deleted && r.remote.doneAt === null).length,
    refused: Object.values(ticks).filter((t) => t.refused).length,
    needsNote: rows.filter((r) => r.needsNote).length,
    linked: rows.filter((r) => r.item && !r.gone).length,
  };
}

/** Notes how this part's run ended (the Together box shows it; never the journal's status). */
export async function noteTodoStatus(db: HubDB, userId: string, kind: NonNullable<TogetherTodos["status"]>["kind"], at: number): Promise<void> {
  const rec = await readTodoRecord(db);
  const next: TogetherTodos = rec && rec.userId === userId ? { ...rec, status: { kind, at } } : { userId, rows: {}, status: { kind, at } };
  await saveTodoRecord(db, next);
}

/** Whether an automatic run is worth starting for this part (a tick waiting, or a read due). */
export async function todosWanted(db: HubDB, now: number): Promise<boolean> {
  if (!SYNC_OLIVER_TODOS.on) return false;
  const rec = await readTodoRecord(db);
  if (!rec) return true;
  if (rec.lastReadAt === undefined || now - rec.lastReadAt >= TODO_READ_GAP_MS) return true;
  // An action of hers waiting (made here or synced from another device), not set aside.
  const states = await readTicks();
  return !!(await db.items.filter((i) => !!i.togetherTick && !!i.together && !states[i.together.id]?.refused).first());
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
  /** The record's row (null: forget it). */
  next: TodoRecord | null;
  /** The to-do as it should be saved here (null: unchanged). */
  write: Item | null;
  /** `write` is a to-do new here (saved with its own old stamp). */
  create?: boolean;
  /** Send this pending tick (sendTick reads the row again first). */
  push?: PendingTick;
  /** The pending tick is settled or out of date: drop it. */
  drop?: boolean;
  /** `write` only records Together's row version: saved with the row's own stamp + 1. */
  quiet?: boolean;
}

/** The day a Together `done_at` falls on here (the app's day, ending at 3am). */
const dayOfStamp = (iso: string): ISODate => todayISO(new Date(iso));

function withDone(it: Item, done: boolean, day: ISODate): Item {
  if (done) return { ...it, status: "done", completedAt: day };
  const { completedAt: _c, ...rest } = it;
  return { ...rest, status: "open" };
}

/**
 * A pending action is out of date: Together's row changed after the version she saw (fix round 5:
 * by version, so no clock is compared; our own sends don't count). An older action without a
 * version falls back to comparing times.
 */
export function outOfDate(t: PendingTick, version: string, ours: Record<string, string> = {}): boolean {
  if (t.seen === undefined) return Date.parse(version) > t.at;
  let v = version;
  for (let i = 0; i < 25 && ours[v] !== undefined && v !== t.seen; i++) v = ours[v]!;
  return v !== t.seen;
}

/**
 * What one Together to-do means here, given the Esmeworld to-do it is (or would be) and her
 * pending tick on this device. Pure: the caller saves `write` and sends `push`.
 */
export function decide(
  id: string,
  rec: TodoRecord,
  item: Item | undefined,
  ctx: { now: number; today: ISODate; itemId: string; tick?: PendingTick; retryRefused?: boolean; adoptAll?: boolean; replacedAt?: number },
): Decision {
  const R = rec.remote;
  const hasTick = !!ctx.tick;
  if (rec.gone) return { next: rec, write: null, drop: hasTick };
  const r: TodoRecord = { ...rec };
  delete r.needsNote;

  if (!item) {
    // Deleted (or done before the last week) when first seen: never brought in (forgotten until it changes).
    const recent = R.doneAt === null || Date.parse(R.doneAt) >= ctx.now - DONE_RECENT_MS;
    if (!r.item && (R.deleted || !recent)) return { next: null, write: null, drop: hasTick };
    // Deleted there and not here: nothing to show; remembered (it comes back if brought back).
    if (R.deleted) return { next: { ...r, item: r.item ?? ctx.itemId, base: agreedFrom(R) }, write: null, drop: hasTick };
    // Brought in: the first time, or again when this device lost it (a Replace; review I5).
    let fresh: Item = {
      id: ctx.itemId,
      kind: "task",
      title: R.title.trim() || "(untitled)",
      links: [],
      areaId: "inbox",
      priority: 2,
      status: "open",
      createdAt: ctx.today,
      touchedAt: ctx.today,
      together: { id, v: R.updatedAt },
      ...(R.due ? { due: R.due } : {}),
      ...(R.description ? { notes: R.description } : {}),
    };
    if (R.doneAt !== null) fresh = withDone(fresh, true, dayOfStamp(R.doneAt));
    delete r.archived;
    return { next: { ...r, item: fresh.id, base: agreedFrom(R) }, write: fresh, create: true, drop: hasTick };
  }
  if (item.status === "purged") return { next: { ...r, item: item.id, gone: true }, write: null, drop: hasTick };

  // First contact with a to-do already here, or after a Replace: Together's state wins.
  const adopt = !r.item || r.base === undefined || !!ctx.adoptAll;
  r.item = item.id;
  const base: Agreed = { ...(r.base ?? agreedFrom(R)) };
  r.base = base;
  let it = item;
  let changed = false;
  // Turned into something else here: left alone both ways.
  if (!plainTodo(it)) return { next: { ...r, base: agreedFrom(R) }, write: null, drop: hasTick };

  // Deleted, or brought back, in Together.
  if (R.deleted) {
    // Newly deleted there, or adopting, or this link archived it and a copy (an offline phone's
    // edit) has brought it back out: archived (again).
    if ((it.status === "open" || it.status === "done") && (!base.deleted || adopt || r.archived)) {
      it = { ...it, status: "archived" };
      r.archived = true;
      changed = true;
    }
  } else if (base.deleted && r.archived && it.status === "archived") {
    it = { ...it, status: it.completedAt ? "done" : "open" };
    changed = true;
  }
  if (!R.deleted) delete r.archived;
  base.deleted = R.deleted;
  if (R.deleted || (it.status !== "open" && it.status !== "done")) {
    // Deleted there, or in her Bin or archived by her: left alone (his changes reach it if it comes back).
    return finish(r, it, changed, ctx.today, { drop: hasTick });
  }

  // His changes to the title, due date and details (hers are kept until he changes one).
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
  const remote = R.doneAt !== null;
  // (A `tick` cleared below is settled or dropped: the to-do then follows Together, never stays apart.)
  let tick = ctx.tick;
  let out: Pick<Decision, "push" | "drop"> = {};
  let adoptDone = adopt;
  if (tick && (it.status === "done") !== tick.to) {
    // The to-do no longer says what the action says (an older app version changed only the
    // status, re-review RI1): never sent; Together's state wins.
    out = { drop: true };
    tick = undefined;
    adoptDone = true;
  } else if (tick && ctx.adoptAll && tick.at < (ctx.replacedAt ?? Infinity)) {
    // After a Replace: an action made before it (carried in the old copy) is never sent.
    out = { drop: true };
    tick = undefined;
    adoptDone = true;
  } else if (tick && tick.phase !== "event" && outOfDate(tick, R.updatedAt, r.ours)) {
    // Together changed after she ticked: hers is out of date, Together's state wins.
    out = { drop: true };
    tick = undefined;
    adoptDone = true;
  }
  if (tick) {
    if (tick.phase === "event") {
      // Its done_at went; the event settles only while the row is as that write left it.
      if (TICK_EVENTS.on && R.updatedAt === tick.ours) out = { push: tick };
      else {
        // Together changed since its done_at went (or events are off): settled, Together's state wins (RM1).
        out = { drop: true };
        tick = undefined;
        adoptDone = true;
      }
    } else if (remote === tick.to) {
      // Already so in Together. If that is her own tick landing (its reply lost), its event may still be owed.
      out = TICK_EVENTS.on && tick.to && Date.parse(R.doneAt!) === tick.at ? { push: tick } : { drop: true };
    } else if (tick.to && R.needsNote) {
      r.needsNote = true; // never ticked from here: she ticks it in Together
    } else if (!tick.refused || ctx.retryRefused) {
      out = { push: tick };
    }
  }
  if (!tick) {
    const local = it.status === "done";
    // Copied here when Together's done state changed since this device last looked, or when
    // adopting. A difference with no tick from this device (made on another device) is left.
    if (local !== remote && (adoptDone || remote !== base.done)) {
      it = withDone(it, remote, remote ? dayOfStamp(R.doneAt!) : ctx.today);
      changed = true;
    }
  }
  base.done = remote;
  return finish(r, it, changed, ctx.today, out);
}

function finish(r: TodoRecord, it: Item, changed: boolean, today: ISODate, out: Pick<Decision, "push" | "drop">): Decision {
  // The row version she sees (her next action is judged against it); alone, a quiet write.
  const v = r.remote.updatedAt;
  const versioned = it.together && it.together.v !== v ? { ...it, together: { ...it.together, v } } : null;
  if (changed) return { next: r, write: { ...(versioned ?? it), touchedAt: today }, ...out };
  return { next: r, write: versioned, ...(versioned ? { quiet: true } : {}), ...out };
}

// ---- the run -------------------------------------------------------------------------------

/**
 * Reads Oliver's to-dos, brings in and updates them here, and sends the ticks she made on this
 * device. Throws what `link.call` throws (sign in again, offline); saved before each write.
 */
export async function syncOliverTodos(link: TodoLink, opts: TodoOpts = {}): Promise<TodoSummary> {
  const db = link.db;
  const sum: TodoSummary = { brought: 0, changedHere: 0, ticksSent: 0, refused: 0 };
  // Sync hasn't pulled everything yet: to-dos here may be missing or old. Wait.
  if (mergeBlocked(await readSyncGate(db.syncMeta))) return sum;
  let rec = await readTodoRecord(db);
  if (!rec || rec.userId !== link.userId) rec = { userId: link.userId, rows: {} };
  // A Replace since the last run: pending ticks are forgotten and Together's state wins.
  const former = (await formerDeviceIds(db.syncMeta)).length;
  if (rec.formerSeen !== undefined && former > rec.formerSeen) {
    rec.adoptAll = true;
    const at = (await db.syncMeta.get(DEVICE_RETIRED_AT_META))?.value;
    rec.replacedAt = typeof at === "number" ? at : link.now();
    await clearTicks();
  }
  rec.formerSeen = former;

  const ok = await read(link, rec);
  // A send whose reply was lost: the version Together now has is ours if it holds what we sent.
  for (const row of Object.values(rec.rows)) {
    const t = row.trying;
    if (!t) continue;
    if (row.remote.updatedAt !== t.before && row.remote.doneAt === t.doneAt) row.ours = { ...(row.ours ?? {}), [row.remote.updatedAt]: t.before };
    delete row.trying;
  }
  await saveTodoRecord(db, rec);
  if (!ok) return { ...sum, unreadable: true };

  // Decide and save here, under the sync lock (never halfway through a sync run).
  const pushes: { id: string; itemId: string; tick: PendingTick }[] = [];
  await withSyncLock(db, async () => {
    const states = await readTicks();
    // To-dos a Replace restored are held until sync settles them (restoreCopies.ts): not edited
    // meanwhile (an edit would make an "Older copy"), and the adoption waits for them.
    const held = await readHeld(db);
    let heldSkipped = false;
    const ids = Object.keys(rec.rows);
    const itemIds = new Map<string, string>();
    for (const id of ids) itemIds.set(id, rec.rows[id]!.item ?? (await itemIdFor(id)));
    for (const id of ids) {
      const row = rec.rows[id]!;
      const itemId = itemIds.get(id)!;
      if (held?.items[itemId] !== undefined) {
        heldSkipped = true;
        continue;
      }
      const { d, tick } = await db.transaction("rw", db.items, async () => {
        const item = await db.items.get(itemId);
        const tick = pendingOf(item, states[id]);
        const now = link.now();
        const d = decide(id, row, item, {
          now, today: todayISO(new Date(now)), itemId, tick, retryRefused: opts.retryRefused, adoptAll: rec.adoptAll, replacedAt: rec.replacedAt,
        });
        if (!d.create && (d.write || (tick && d.drop))) {
          // A change Together made (her action, if settled, comes off with it). Only the row
          // version, or only clearing her action: the row's own stamp + 1, so an edit made on
          // another device meanwhile always wins (RI2).
          let w = d.write ?? item!;
          if (tick && d.drop) w = withoutTick(w, tick.at) ?? w;
          if (!d.write || d.quiet) {
            keepOwnStamps();
            w = { ...w, updatedAt: (item?.updatedAt ?? 0) + 1 };
          }
          await db.items.put(w); // over what was read just now
        }
        if (d.next) {
          const final = d.write ?? item;
          if (final?.status === "open" && !d.next.gone) d.next.hereOpen = true;
          else delete d.next.hereOpen;
        }
        return { d, tick };
      });
      if (d.write && d.create) {
        // New here (or back after a Replace).
        // Stamp 1 (re-review RM6): any copy the server has, however old, wins over it.
        await db.transaction("rw", db.items, async () => {
          keepOwnStamps();
          if (!(await db.items.get(itemId))) await db.items.put({ ...d.write!, updatedAt: 1 });
        });
      }
      if (d.write && !d.quiet) d.create ? sum.brought++ : sum.changedHere++;
      if (d.next) rec.rows[id] = d.next;
      else delete rec.rows[id];
      if (tick && d.drop) await saveTickState(id, tick.at, null);
      // Progress kept for an action no longer on the to-do (she made a newer one, or it was settled elsewhere).
      const st = states[id];
      if (st && st.at !== tick?.at) await saveTickState(id, st.at, null);
      if (d.push) pushes.push({ id, itemId, tick: d.push });
    }
    if (!heldSkipped) delete rec.adoptAll;
    await saveTodoRecord(db, rec);
  });

  for (const p of pushes.slice(0, TODO_LIMITS.ticksPerRun)) {
    const r = await sendTick(link, rec, p.id, p.itemId, p.tick);
    if (r === "sent") sum.ticksSent++;
    else if (r === "refused") sum.refused++;
    await saveTodoRecord(db, rec);
  }
  return sum;
}

/** Her action on a to-do, with this device's progress on it (if for that same action). */
function pendingOf(item: Item | undefined, state: TickStates[string] | undefined): PendingTick | undefined {
  const t = item?.togetherTick;
  if (!t) return undefined;
  const mine = state && state.at === t.at ? state : undefined;
  return {
    to: t.done,
    at: t.at,
    ...(t.seen ? { seen: t.seen } : {}),
    ...(mine?.refused ? { refused: mine.refused } : {}),
    ...(mine?.phase ? { phase: mine.phase, ours: mine.ours } : {}),
  };
}

/** Her action is settled (sent, already so, or out of date): off the to-do and this device's state. */
async function settled(link: TodoLink, id: string, itemId: string, at: number, v?: string): Promise<void> {
  await clearItemTick(itemId, at, v);
  await saveTickState(id, at, null);
}

/** Her done events on a to-do still live, most recent first. */
async function liveDoneEvents(link: TodoLink, todoId: string, limit: number): Promise<string[] | null> {
  const path = `todo_events?todo_id=eq.${enc(todoId)}&user_id=eq.${enc(link.userId)}&kind=eq.done&deleted_at=is.null&order=at.desc&limit=${limit}&select=id`;
  const r = await link.call("GET", path, undefined, "");
  if (r.kind !== "ok" || !Array.isArray(r.body)) return null;
  return r.body.map((e) => String((e as { id?: unknown }).id ?? "")).filter(Boolean);
}

/**
 * Sends one pending tick: Together's row is read again first, and nothing is sent that is out of
 * date or already so there. Then the done event: one logged only if none of hers is live; on an
 * untick, only her most recent live one is undone.
 */
async function sendTick(link: TodoLink, rec: TogetherTodos, id: string, itemId: string, tick: PendingTick): Promise<"sent" | "refused" | "skipped"> {
  const fresh = await link.call(
    "GET",
    `todos?id=eq.${enc(id)}&couple_id=eq.${enc(link.coupleId)}&owner_id=eq.${enc(link.userId)}&select=id,done_at,deleted_at,declined_at,needs_note,updated_at`,
    undefined,
    "",
  );
  const now = fresh.kind === "ok" && Array.isArray(fresh.body) ? (fresh.body[0] as Record<string, unknown> | undefined) : undefined;
  const at = typeof now?.updated_at === "string" ? now.updated_at : null;
  const doneAt = typeof now?.done_at === "string" ? now.done_at : null;
  if (!now || !at || now.deleted_at || now.declined_at) {
    await settled(link, id, itemId, tick.at); // gone or deleted there: the next read archives it
    return "skipped";
  }
  if (tick.phase === "event") {
    if (at === tick.ours) await settleEvent(link, id, tick);
    await settled(link, id, itemId, tick.at);
    return "skipped";
  }
  if (outOfDate(tick, at, rec.rows[id]?.ours)) {
    await settled(link, id, itemId, tick.at); // Together changed after the version she saw: the next run adopts it
    return "skipped";
  }
  if ((doneAt !== null) === tick.to) {
    // Already so (her own tick whose reply was lost: its event may still be owed).
    if (tick.to && Date.parse(doneAt!) === tick.at) await settleEvent(link, id, tick);
    await settled(link, id, itemId, tick.at);
    return "skipped";
  }
  if (tick.to && now.needs_note === true) return "skipped";
  // The to-do must still say what the action says, as read just now (re-review RI1).
  const item = await link.db.items.get(itemId);
  if (!item || !plainTodo(item) || item.togetherTick?.at !== tick.at || (item.status === "done") !== tick.to) {
    await saveTickState(id, tick.at, null);
    if (item && item.togetherTick?.at === tick.at) await clearItemTick(itemId, tick.at);
    return "skipped";
  }

  const stamp = tick.to ? new Date(tick.at).toISOString() : null;
  const row0 = rec.rows[id];
  if (row0) {
    row0.trying = { before: at, doneAt: stamp };
    await saveTodoRecord(link.db, rec);
  }
  const filter = `id=eq.${enc(id)}&owner_id=eq.${enc(link.userId)}&deleted_at=is.null&done_at=${tick.to ? "is.null" : "not.is.null"}`;
  const r = await link.call("PATCH", `todos?${filter}&select=id,done_at,updated_at`, { done_at: stamp }, "return=representation");
  const back = r.kind === "ok" && Array.isArray(r.body) && r.body.length === 1 ? (r.body[0] as Record<string, unknown>) : null;
  if (row0) delete row0.trying;
  if (!back) {
    if (r.kind === "ok") {
      // No row matched: if another device's send (or Together) got there first, it is settled (RM4).
      const again = await link.call("GET", `todos?id=eq.${enc(id)}&couple_id=eq.${enc(link.coupleId)}&owner_id=eq.${enc(link.userId)}&select=done_at`, undefined, "");
      const row = again.kind === "ok" && Array.isArray(again.body) ? (again.body[0] as Record<string, unknown> | undefined) : undefined;
      if (row && (typeof row.done_at === "string") === tick.to) {
        await settled(link, id, itemId, tick.at);
        return "skipped";
      }
    }
    await saveTickState(id, tick.at, { at: tick.at, refused: r.kind === "refused" ? r.code || String(r.status) : "no-row" });
    return "refused";
  }
  const ours = typeof back.updated_at === "string" ? back.updated_at : undefined;
  const row = rec.rows[id];
  if (row) {
    row.remote = { ...row.remote, doneAt: stamp, ...(ours ? { updatedAt: ours } : {}) };
    if (row.base) row.base = { ...row.base, done: tick.to };
    if (ours) {
      // This version is ours (it replaced `at`): it never makes an action of hers look out of date.
      const all = { ...(row.ours ?? {}), [ours]: at };
      const keys = Object.keys(all);
      row.ours = Object.fromEntries(keys.slice(Math.max(0, keys.length - 20)).map((k) => [k, all[k]!]));
    }
  }
  if (TICK_EVENTS.on && ours) {
    // done_at went: only the event is left, while the row stays as this write left it.
    await saveTickState(id, tick.at, { at: tick.at, phase: "event", ours });
    await settleEvent(link, id, { ...tick, phase: "event", ours });
  }
  await settled(link, id, itemId, tick.at, ours);
  return "sent";
}

/** The done event for a tick that went (none added if one of hers is live), or the untick's undo. */
async function settleEvent(link: TodoLink, todoId: string, tick: PendingTick): Promise<void> {
  if (!TICK_EVENTS.on) return;
  const live = await liveDoneEvents(link, todoId, 1);
  if (live === null) return;
  if (tick.to) {
    if (live.length > 0) return;
    const body = {
      id: await togetherId("done", `${todoId}:${tick.at}`, 1), couple_id: link.coupleId, todo_id: todoId, user_id: link.userId,
      kind: "done", at: new Date(tick.at).toISOString(),
    };
    await link.call("POST", "todo_events", body, "resolution=ignore-duplicates,return=minimal");
  } else if (live[0]) {
    await link.call("PATCH", `todo_events?id=eq.${enc(live[0])}&user_id=eq.${enc(link.userId)}&deleted_at=is.null`, { deleted_at: new Date(link.now()).toISOString() });
  }
}
