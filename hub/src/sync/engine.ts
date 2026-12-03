// The sync engine: one `syncOnce` run sends this device's pending changes to the sync
// server and applies what comes back, following the v1.1 contract
// (docs/superpowers/specs/2026-10-28-sync-api.md plus its v1.1 amendments).
//
// One run is a loop of POST /v1/sync requests:
//   1. build a batch from `pending` (at most 500 changes and 1 MB of JSON), each change
//      carrying the full row (with its own id and updatedAt);
//   2. send it with the stored cursor;
//   3. apply the response in ONE IndexedDB transaction: clear the pending entries whose
//      sent version is still the latest local one, apply each returned row unless this
//      device has a NEWER (or tied) local change to it waiting (that change stays pending
//      and is sent later; the server then returns the winner), store the new cursor;
//   4. repeat while there are unsent pending changes or the server says hasMore.
// Errors: 401 clears the stored token and stops (never retried automatically); 429 reports
// Retry-After; 409 cursor_ahead resets the cursor to 0 and re-sends every local row; 400
// bad_change re-stamps far-future pending changes to now and retries once; anything else
// (including no network) leaves every local change pending.

import { applyUntracked } from "../data/changeTracking";
import { earnedCovers, GOALS_EARNED_ID, unionEarned, type GoalsEarnedRow } from "../domain/goalPrefs";
import { carrySessionTicks, forgetAcceptedTicks, restampTicks } from "../data/sessionTicks";
import { shownPictureIds } from "../domain/page";
import { mergeDidPhotos } from "../domain/whatIDid";
import { noteGoneFromSync } from "../data/photoPurge";
import type { DidPhotos, FileRow, Goal, Item } from "../domain/types";
import { withSyncLock } from "../data/syncGate";
import { validFile, validGoal, validItem, validJournal } from "../data/validate";
import { validFarm } from "../farm/state";
import { validPrefs } from "../reminders/duePrefs";
import { validMeeting } from "../domain/meetings";
import { validMeetsrc } from "../domain/meetsrc";
import { validSuggestion } from "../domain/suggestions";
import { validContent } from "../domain/content";
import { keepRemindersInStep } from "../data/contentRepo";
import { todayISO } from "../domain/dates";
import { retireCandidateForToken, writeAcceptedKeyWrap } from "../journal/keyStore";
import { SYNC_TABLES, type HubDB, type SyncTable } from "../data/db";
import { HELD_TABLES, keepRestoreCopy, readHeld, sameRow, writeHeld, type Held, type HeldTable } from "../data/restoreCopies";
import { ticksKey } from "../data/sessionTicks";

/** The deployed sync server. The Sync page offers it when no address is saved (still editable). */
export const DEFAULT_SYNC_URL = "https://esmeworld-sync.esme-brain.workers.dev";

/** Contract limits for one request (the server allows more; these keep requests small). */
export const MAX_CHANGES_PER_REQUEST = 500;
export const MAX_REQUEST_BYTES = 1_000_000;
/** A pending change stamped further ahead than this is re-stamped to now after a 400 bad_change. */
export const FUTURE_RESTAMP_MS = 23 * 60 * 60 * 1000;
/** Fallback wait when a 429 has no usable Retry-After. */
export const DEFAULT_RETRY_AFTER_MS = 60_000;
/** One change as the server stores it (`{t,i,u,d: JSON text of data}`): at most this many bytes. */
export const MAX_ROW_BYTES = 1_000_000;
/** Safety stop for one run's request loop: 200 rounds is 100,000 rows, far more than a run needs. */
export const MAX_ROUNDS = 200;

export const NEEDS_PASSPHRASE_MESSAGE = "Your password was not accepted. Sign in again to keep syncing.";
export const OFFLINE_MESSAGE = "Could not reach the sync server. Your changes are kept on this device and will sync later.";
export const RATE_LIMITED_MESSAGE = "The sync server asked to wait a little. Sync will try again by itself.";
export const TOO_LARGE_MESSAGE = "A change was too large to sync. It is kept on this device.";
export const REJECTED_MESSAGE = "The sync server did not accept a change. Your changes are kept on this device.";
export const FAILED_MESSAGE = "Sync did not work this time. Your changes are kept on this device.";
export const STOPPED_EARLY_MESSAGE = "Sync stopped before it finished. It will carry on next time.";

export type SyncOutcome =
  /** `held`: changes the server would refuse (or did, one by one); kept here, marked stuck. */
  | { kind: "ok"; sent: number; received: number; held: number }
  | { kind: "not-configured" }
  /** The run used a token that was replaced while it was in flight; run again. */
  | { kind: "superseded" }
  | { kind: "needs-passphrase"; message: string }
  | { kind: "rate-limited"; retryAfterMs: number; message: string }
  | { kind: "offline"; message: string }
  | { kind: "error"; message: string };

export interface SyncEnv {
  db: HubDB;
  fetch: typeof fetch;
}

interface WireChange {
  table: SyncTable;
  id: string;
  updatedAt: number;
  data: Record<string, unknown>;
}

// ---- settings (syncMeta) ----------------------------------------------------------------

export type MetaKey =
  | "deviceId"
  | "cursor"
  | "lastSyncedAt"
  | "token"
  | "serverUrl"
  | "needsPassphrase"
  /** The address the stored cursor belongs to. */
  | "cursorServerUrl"
  /** This device has pulled everything the server had at least once. */
  | "firstPullDone"
  /** When a sync last finished its pull's LAST page (lastSyncedAt is after every page). */
  | "lastFullSyncAt"
  /** Bumped every time a token is saved, so an old run's 401 cannot delete a newer token. */
  | "tokenVersion"
  /** The exact token the server last accepted in a whole run (confirms a journal key). */
  | "acceptedToken"
  /** Newer tables (NEWER_TABLES) the server at `serverUrl` has accepted a row of. */
  | "acceptedTables"
  /** How many runs ended with the token accepted (a counter, never a clock: bug #4). */
  | "acceptedSeq"
  /** `acceptedSeq` when the current token was saved (a Save's journal key needs a later acceptance). */
  | "tokenSeq"
  /** This device's ids before each Replace: its journal rows with them are read, never written (data/deviceIds.ts). */
  | "formerDeviceIds"
  /** The account name typed on the Sign in form (sync/account.ts; this device only). */
  | "accountName";

/**
 * Tables added after the sync server first shipped: a server not yet updated refuses their rows
 * (400 bad_change). Until a run shows the server takes one, a single probe row is sent first; if
 * it is refused, that table's rows wait here for the next run (never marked stuck), and every
 * other table syncs as usual. Without this, each refused row would be split out one by one
 * (farm review I1: 120 rows hit the round cap and stopped other rows syncing).
 */
export const NEWER_TABLES: readonly SyncTable[] = ["farm", "prefs", "meetings", "meetsrc", "suggestions", "content"];

/**
 * Meetings Phase 2 (review I4): a meeting imported from a calendar (a `meetings` row with `src`)
 * has no title of its own, which a Worker from before Phase 2 refuses. It is probed like a newer
 * table, on its own: refused, those rows wait (not stuck, one request a run) and typed meetings and
 * every other table keep syncing. Held too while calendar copies (meetsrc) are.
 */
export const IMPORTED_MEETINGS = "meetings+src";
/** What is probed before it is sent: the newer tables, and imported meetings. */
export const NEWER_KINDS: readonly string[] = [...NEWER_TABLES, IMPORTED_MEETINGS];
/** A change's kind: its table, or IMPORTED_MEETINGS. */
export const kindOf = (table: string, row: unknown): string =>
  table === "meetings" && typeof row === "object" && row !== null && (row as { src?: unknown }).src !== undefined ? IMPORTED_MEETINGS : table;
const tableOfKind = (kind: string) => (kind === IMPORTED_MEETINGS ? "meetings" : kind) as SyncTable;

export async function getMeta<T = unknown>(db: HubDB, key: MetaKey): Promise<T | undefined> {
  return (await db.syncMeta.get(key))?.value as T | undefined;
}

export async function setMeta(db: HubDB, key: MetaKey, value: unknown): Promise<void> {
  await db.syncMeta.put({ key, value });
}

/** This install's random device id (made once, never copied: syncMeta is not in backups). */
export async function getDeviceId(db: HubDB): Promise<string> {
  return db.transaction("rw", db.syncMeta, async () => {
    const have = await getMeta<string>(db, "deviceId");
    if (have) return have;
    const id = crypto.randomUUID();
    await setMeta(db, "deviceId", id);
    return id;
  });
}

/** Stores the address and the DERIVED token (never the passphrase) and re-enables sync. */
export async function saveSyncSettings(db: HubDB, s: { serverUrl: string; token: string }): Promise<void> {
  const serverUrl = normaliseAddress(s.serverUrl);
  // Under the sync lock: a run still in flight against the old address finishes first, so it
  // cannot send the re-marked rows there or write its cursor over the fresh start.
  await withSyncLock(db, () => saveUnderLock(db, serverUrl, s.token));
}

async function saveUnderLock(db: HubDB, serverUrl: string, token: string): Promise<void> {
  await db.transaction("rw", [...syncTables(db), db.pending, db.syncMeta], async () => {
    // A different address is a different server: its cursor means nothing here, and rows
    // already "sent" went somewhere else. Start over: pull everything, send everything.
    if ((await getMeta<string>(db, "cursorServerUrl")) !== serverUrl) {
      await startOver(db);
      await setMeta(db, "cursorServerUrl", serverUrl);
    }
    await setMeta(db, "serverUrl", serverUrl);
    await setMeta(db, "token", token);
    await setMeta(db, "tokenVersion", ((await getMeta<number>(db, "tokenVersion")) ?? 0) + 1);
    await setMeta(db, "tokenSeq", (await getMeta<number>(db, "acceptedSeq")) ?? 0);
    await db.syncMeta.delete("needsPassphrase");
  });
}

/**
 * Lets changes the server refused one by one be tried again (their cause may have been
 * temporary, e.g. a wrong device clock). Called once per app start and on "Sync now"; a
 * change that is still refused is found again by bisecting and stays counted.
 */
export async function retryStuck(db: HubDB): Promise<void> {
  await db.transaction("rw", db.pending, async () => {
    for (const p of await db.pending.filter((x) => x.stuck === true).toArray()) {
      const { stuck: _s, ...rest } = p;
      await db.pending.put(rest);
    }
  });
}

/** Every synced table of `db`, for transactions that must cover them all. */
const syncTables = (db: HubDB) => SYNC_TABLES.map((t) => db.table(t));

/** Trimmed, without trailing slashes, so "https://x/" and "https://x" are one address. */
export function normaliseAddress(text: string): string {
  return text.trim().replace(/\/+$/, "");
}

/**
 * Cursor 0, no last-sync time, first pull not done, and EVERY local row pending again
 * (with its current stamp, so nothing is re-dated). Runs inside the caller's transaction,
 * which must include every synced table, pending and syncMeta.
 */
async function startOver(db: HubDB): Promise<void> {
  for (const table of SYNC_TABLES) {
    const rows = (await db.table(table).toArray()) as { id: string; updatedAt?: number }[];
    await db.pending.bulkPut(rows.map((r) => ({ table, id: r.id, updatedAt: r.updatedAt ?? 1 })));
  }
  await db.syncMeta.put({ key: "cursor", value: 0 });
  await db.syncMeta.delete("lastSyncedAt");
  await db.syncMeta.delete("firstPullDone");
}

/** Stops syncing on this device: forgets the token. Local data and pending changes stay. */
export async function stopSyncing(db: HubDB): Promise<void> {
  await db.transaction("rw", db.syncMeta, async () => {
    await db.syncMeta.delete("token");
    await db.syncMeta.delete("needsPassphrase");
  });
}

// ---- one run ----------------------------------------------------------------------------

/** The row check for each synced table (the same one every local write passes). */
const VALID_ROW: Record<SyncTable, (r: unknown) => boolean> = {
  items: validItem, goals: validGoal, files: validFile, journal: validJournal, farm: validFarm, prefs: validPrefs,
  meetings: validMeeting, meetsrc: validMeetsrc, suggestions: validSuggestion, content: validContent,
};
/** A table this build syncs (a later build may add more; their rows are skipped here). */
const isSyncTable = (t: unknown): t is SyncTable => (SYNC_TABLES as readonly unknown[]).includes(t);

const keyOf = (table: string, id: string) => `${table}\u0000${id}`;
const utf8Length = (s: string) => new TextEncoder().encode(s).length;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Runs a whole sync. Never throws for network or server problems; returns what happened. */
export async function syncOnce(env: SyncEnv): Promise<SyncOutcome> {
  // One run at a time per database, across tabs too (and never during a restore).
  return withSyncLock(env.db, async () => {
    const outcome = await run(env);
    // The server has just accepted this token: a new passphrase saved here may now get its
    // journal keywrap row (journal/keyStore.ts). One more run sends it straight away. If that
    // run fails, this sync still succeeded: the wrap waits as a pending change for the next one.
    if (outcome.kind !== "ok" || !(await writeAcceptedKeyWrap(env.db).catch(() => false))) return outcome;
    const more = await run(env);
    if (more.kind !== "ok") return outcome;
    return { kind: "ok", sent: outcome.sent + more.sent, received: outcome.received + more.received, held: more.held };
  });
}

async function run({ db, fetch }: SyncEnv): Promise<SyncOutcome> {
  const serverUrl = await getMeta<string>(db, "serverUrl");
  const token = await getMeta<string>(db, "token");
  const tokenVersion = await getMeta<number>(db, "tokenVersion");
  if (!serverUrl || !token) return { kind: "not-configured" };
  const deviceId = await getDeviceId(db);
  const url = `${serverUrl.replace(/\/+$/, "")}/v1/sync`;

  let received = await retryQuarantine(db);
  let cursor = (await getMeta<number>(db, "cursor")) ?? 0;
  const attempted = new Set<string>(); // keys sent in this run (re-edits wait for the next run)
  let needPull = true;
  let hasMore = false;
  let cursorReset = false;
  let badChangeRetried = false;
  let sent = 0;
  let held = 0;
  /** Halves of a batch the server refused with 400, being narrowed down to the culprit(s). */
  const probes: Batch[] = [];
  let finished = false;
  // Newer tables this server hasn't taken yet: one probe row each, first (NEWER_TABLES).
  const knownTables = await getMeta<{ url: string; tables: string[] }>(db, "acceptedTables");
  const acceptedTables = new Set(knownTables?.url === serverUrl ? knownTables.tables : []);
  const heldTables = new Set<string>();
  const tableProbes = NEWER_KINDS.filter((t) => !acceptedTables.has(t));
  /** This device's copies of pictures that arrived emptied (purged) this run, checked once the last page is in. */
  const emptied = new Map<string, { local: FileRow; stamp: number }>();

  for (let round = 0; round < MAX_ROUNDS; round++) {
    let batch: Batch | null = null;
    let tableProbe: string | null = null;
    while (probes.length === 0 && tableProbes.length > 0 && tableProbe === null) {
      const t = tableProbes.shift()!;
      const one = await buildBatch(db, deviceId, cursor, attempted, heldTables, t);
      if (one.changes.length > 0) {
        tableProbe = t;
        batch = one;
      }
    }
    const probing = probes.length > 0 || tableProbe !== null;
    if (batch === null && probes.length > 0) batch = probes.shift()!;
    else if (batch === null) {
      const built = await buildBatch(db, deviceId, cursor, attempted, heldTables);
      for (const k of built.held) attempted.add(k);
      held += built.held.length;
      batch = built;
      if (!needPull && !hasMore && batch.changes.length === 0) {
        finished = true;
        break;
      }
    }
    const body = JSON.stringify({ deviceId, cursor, changes: batch.changes });

    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body,
      });
    } catch {
      return { kind: "offline", message: OFFLINE_MESSAGE };
    }

    if (!res.ok) {
      const code = await errorCode(res);
      if (res.status === 401) {
        // Only forget the token THIS run used: one saved meanwhile (Sync page) is kept.
        const stillSame = await db.transaction("rw", db.syncMeta, async () => {
          const same =
            (await getMeta<string>(db, "token")) === token &&
            (await getMeta<number>(db, "tokenVersion")) === tokenVersion;
          if (same) {
            await db.syncMeta.delete("token");
            await setMeta(db, "needsPassphrase", true);
            // A journal key CANDIDATE made from that same (refused) passphrase is retired: it
            // can never be confirmed (journal review C1). A confirmed journal key is never touched.
            await retireCandidateForToken(db, token);
          }
          return same;
        });
        if (!stillSame) return { kind: "superseded" };
        return { kind: "needs-passphrase", message: NEEDS_PASSPHRASE_MESSAGE };
      }
      if (res.status === 429) {
        return { kind: "rate-limited", retryAfterMs: retryAfterMs(res.headers.get("Retry-After")), message: RATE_LIMITED_MESSAGE };
      }
      if (res.status === 409 && code === "cursor_ahead" && !cursorReset) {
        cursorReset = true;
        cursor = 0;
        await resetForCursorAhead(db);
        attempted.clear();
        needPull = true;
        hasMore = false;
        continue;
      }
      if (res.status === 400 && code === "bad_change" && tableProbe !== null) {
        // This server doesn't take the table yet: its rows wait here (not stuck) for a later run.
        heldTables.add(tableProbe);
        // Imported meetings point at calendar copies: while those wait, so do they.
        if (tableProbe === "meetsrc") heldTables.add(IMPORTED_MEETINGS);
        continue;
      }
      if (res.status === 400 && code === "bad_change" && !badChangeRetried && !probing) {
        badChangeRetried = true; // a wrong clock: re-stamp far-future changes, retry once
        await restampFarFuture(db);
        continue;
      }
      if (res.status === 400 && (code === "bad_change" || code === "row_too_large")) {
        // One (or a few) changes are refused. Split the batch until each culprit is alone,
        // hold those back (kept here, marked stuck) and let everything else through.
        if (batch.changes.length > 1) {
          const half = Math.ceil(batch.changes.length / 2);
          probes.unshift(
            { changes: batch.changes.slice(0, half), pendingVersions: batch.pendingVersions },
            { changes: batch.changes.slice(half), pendingVersions: batch.pendingVersions },
          );
          continue;
        }
        if (batch.changes.length === 1) {
          const [only] = batch.changes;
          await markStuck(db, [{ key: keyOf(only!.table, only!.id), table: only!.table, id: only!.id }], batch.pendingVersions);
          attempted.add(keyOf(only!.table, only!.id));
          held++;
          continue;
        }
      }
      if (res.status === 413) return { kind: "error", message: TOO_LARGE_MESSAGE };
      if (res.status === 400) return { kind: "error", message: REJECTED_MESSAGE };
      return { kind: "error", message: FAILED_MESSAGE };
    }

    let reply: { cursor: number; hasMore: boolean; changes: WireChange[] };
    try {
      reply = parseReply(await res.json());
    } catch {
      return { kind: "error", message: FAILED_MESSAGE };
    }

    received += await applyReply(db, batch.changes, batch.pendingVersions, reply, emptied);
    // Cards replaced by another device's copy: an open post reminder here follows its card (a
    // tracked change, sent on the next round; review content-reel-lab I1).
    const cardIds = reply.changes.filter((c) => c.table === "content" && c.data.kind === "card").map((c) => c.id);
    if (cardIds.length) await keepRemindersInStep(db, cardIds, todayISO());
    if (tableProbe !== null) {
      acceptedTables.add(tableProbe);
      await setMeta(db, "acceptedTables", { url: serverUrl, tables: [...acceptedTables] });
    }
    for (const c of batch.changes) attempted.add(keyOf(c.table, c.id));
    sent += batch.changes.length;
    cursor = reply.cursor;
    hasMore = reply.hasMore;
    needPull = false;
  }
  // The loop ran out while there was still work: say so rather than loop on.
  if (!finished) return { kind: "error", message: STOPPED_EARLY_MESSAGE };
  // The server accepted this token for a whole run: remember it, and count the run (the
  // journal key candidate made with exactly this token before this run may now be confirmed,
  // journal/keyStore.ts; an acceptance from before the candidate never counts, bug #4).
  await db.transaction("rw", db.syncMeta, async () => {
    if ((await getMeta<string>(db, "token")) === token && (await getMeta<number>(db, "tokenVersion")) === tokenVersion) {
      await setMeta(db, "acceptedToken", token);
      await setMeta(db, "acceptedSeq", ((await getMeta<number>(db, "acceptedSeq")) ?? 0) + 1);
    }
  });
  return { kind: "ok", sent, received, held };
}

interface Batch {
  changes: WireChange[];
  /** The pending entry's updatedAt when the request was built, per key. */
  pendingVersions: Map<string, number>;
}

/** Marks changes the server refused as stuck, if they are still the version that was sent. */
async function markStuck(db: HubDB, keys: { key: string; table: SyncTable; id: string }[], versions: Map<string, number>) {
  await db.transaction("rw", db.pending, async () => {
    for (const k of keys) {
      const p = await db.pending.get([k.table, k.id]);
      if (p && p.updatedAt === versions.get(k.key)) await db.pending.put({ ...p, stuck: true });
    }
  });
}

/**
 * Pending changes not yet attempted in this run, within the count and size limits, leaving out
 * tables the server doesn't take yet. With `only`, a single change of that table (a probe).
 */
async function buildBatch(
  db: HubDB,
  deviceId: string,
  cursor: number,
  attempted: Set<string>,
  heldTables: ReadonlySet<string> = new Set(),
  /** A kind (NEWER_KINDS): one change of it, a probe. */
  only?: string,
) {
  return db.transaction("rw", [...syncTables(db), db.pending, db.syncMeta], async () => {
    // To-dos and goals a Replace restored wait until this device's next full pull has settled
    // them (bug #50, data/restoreCopies.ts): never sent over a newer copy they haven't seen.
    const restored = await readHeld(db);
    const changes: WireChange[] = [];
    /** The pending entry's updatedAt when the request was built, per key. */
    const pendingVersions = new Map<string, number>();
    const held: string[] = [];
    const base = utf8Length(JSON.stringify({ deviceId, cursor, changes: [] }));
    let bytes = base;
    const onlyTable = only ? tableOfKind(only) : undefined;
    const pending = onlyTable ? await db.pending.where("[table+id]").between([onlyTable, ""], [onlyTable, "￿"]).toArray() : await db.pending.toArray();
    for (const p of pending) {
      const key = keyOf(p.table, p.id);
      if (attempted.has(key) || p.stuck || heldTables.has(p.table)) continue;
      if (restored && isHeldTable(p.table) && restored[p.table][p.id] !== undefined) continue;
      if (only && changes.length >= 1) break;
      const row = (await db.table(p.table).get(p.id)) as { updatedAt?: number } | undefined;
      if (!row) {
        await db.pending.delete([p.table, p.id]); // the row is gone (e.g. replaced by a restore)
        continue;
      }
      const kind = kindOf(p.table, row);
      if (heldTables.has(kind) || (only && kind !== only)) continue;
      const updatedAt = row.updatedAt ?? p.updatedAt;
      const change: WireChange = { table: p.table, id: p.id, updatedAt, data: { ...row, id: p.id, updatedAt } };
      const own = utf8Length(JSON.stringify(change));
      const asStored = utf8Length(JSON.stringify({ t: p.table, i: p.id, u: updatedAt, d: JSON.stringify(change.data) }));
      if (base + own > MAX_REQUEST_BYTES || asStored > MAX_ROW_BYTES) {
        // Could never be sent: kept here, marked stuck (until edited again), never lost.
        await db.pending.put({ ...p, stuck: true });
        held.push(key);
        continue;
      }
      const size = own + (changes.length > 0 ? 1 : 0);
      if (changes.length >= MAX_CHANGES_PER_REQUEST) break;
      if (changes.length > 0 && bytes + size > MAX_REQUEST_BYTES) break;
      changes.push(change);
      pendingVersions.set(key, p.updatedAt);
      bytes += size;
    }
    return { changes, pendingVersions, held };
  });
}

/** Applies one response in ONE transaction. Returns how many rows were written. */
async function applyReply(
  db: HubDB,
  sentChanges: WireChange[],
  pendingVersions: Map<string, number>,
  reply: { cursor: number; hasMore: boolean; changes: WireChange[] },
  emptied: Map<string, { local: FileRow; stamp: number }>,
): Promise<number> {
  return applyUntracked(db, async () => {
    // The sent versions are answered: clear them unless the row was edited again meanwhile.
    for (const c of sentChanges) {
      const p = await db.pending.get([c.table, c.id]);
      if (p && p.updatedAt === pendingVersions.get(keyOf(c.table, c.id))) await db.pending.delete([c.table, c.id]);
    }
    let written = 0;
    /** Applied to-dos whose notes list removed photos (checked once the page is in, RM2). */
    const gone: Item[] = [];
    const hold: Hold = { held: await readHeld(db), dirty: false };
    for (const c of reply.changes) {
      // A table only a later app version knows: never fatal, so this device keeps syncing.
      // The row waits in quarantine; after the update, retryQuarantine applies it.
      if (!isSyncTable(c.table)) {
        await holdForLater(db, c, reply.cursor);
        continue;
      }
      const before = c.table === "files" && c.data.status === "purged" ? ((await db.files.get(c.id)) as FileRow | undefined) : undefined;
      if (await applyRow(db, c, reply.cursor, gone, hold)) {
        written++;
        if (before && before.status !== "purged" && before.encrypted !== true && before.data && !emptied.has(c.id)) {
          emptied.set(c.id, { local: before, stamp: c.updatedAt });
        }
      }
    }
    // Photos those to-dos list as removed but still stored here are noted, to be deleted after their
    // grace period (re-review RM2: a device that hadn't seen the removal may have put one back).
    // Only when there are any: awaiting a helper that does no IndexedDB work would commit early.
    if (gone.length) await noteGoneFromSync(db, gone);
    // The whole pull is in: every held row the server has came on one of its pages and is settled.
    // The rest (the server never had them) are sent from now on. One the server has but this
    // version can't read yet stays held (unsent) until an update reads it (retryQuarantine).
    if (!reply.hasMore && hold.held) {
      // Only a copy that came in this pull counts (fix round 1, I4): a stale quarantine row from
      // before never keeps a row held.
      const waiting = hold.held.quarantined ?? {};
      for (const t of HELD_TABLES) {
        for (const id of Object.keys(hold.held[t])) if (!waiting[t]?.[id]) delete hold.held[t][id];
      }
      hold.dirty = true;
    }
    if (hold.dirty) await writeHeld(db, hold.held);
    // Only on the last page (a page in between may hold the picture's page still in the Bin,
    // its "emptied" row on a later page), and only when needed: awaiting an async helper that
    // does no IndexedDB work would let this Dexie transaction commit early (PrematureCommitError).
    if (!reply.hasMore && emptied.size > 0) {
      await keepPicturesStillShown(db, emptied);
      emptied.clear();
    }
    // A sent item that came back with no other version won: the session ticks it carried are settled.
    const returned = new Set(reply.changes.filter((c) => c.table === "items").map((c) => c.id));
    for (const c of sentChanges) {
      if (c.table === "items" && !returned.has(c.id)) await forgetAcceptedTicks(db, c.id, c.updatedAt);
    }
    await db.syncMeta.put({ key: "cursor", value: reply.cursor });
    // Everything the server had has now been seen once: Merge and imports may run.
    if (!reply.hasMore) await db.syncMeta.put({ key: "firstPullDone", value: true });
    await db.syncMeta.put({ key: "lastSyncedAt", value: Date.now() });
    // The whole pull has landed (its last page): what "synced this session" waits for (re-review
    // R-M1), so Today's picks and the routine's suggested links never go by a part of it.
    if (!reply.hasMore) await db.syncMeta.put({ key: "lastFullSyncAt", value: Date.now() });
    return written;
  });
}

/**
 * Applies one row from the server inside the caller's untracked transaction. Returns true
 * when it was written.
 * - v1.1 F.3: a local change still waiting (made while the request was in flight, or not
 *   sent yet) that is NEWER than the row stays and is sent later. A tie stays too: only
 *   the server can break it (by deviceId), and it answers with the winner. An OLDER
 *   waiting change has already lost: the row replaces it.
 * - An old copy never replaces a newer synced local row.
 * - A row this app version cannot read goes to quarantine instead of being dropped.
 */
async function applyRow(db: HubDB, c: WireChange, cursor: number, gone: Item[], hold?: Hold): Promise<boolean> {
  // Bug #50: the server's copy of a to-do or goal a Replace restored (stamp `restored`) is here
  // (data/restoreCopies.ts). Inline, not a helper: one more awaited async layer loses Dexie's
  // transaction zone here (PrematureCommitError).
  // - A copy this version can't read waits in quarantine (below) and the row stays held.
  // - Newer than the restored stamp while she edited the row here since the Replace: the server's
  //   row is kept exactly as it is, and hers is kept on this device as an "Older copy from your
  //   backup" (unless it is the same). Nothing is merged and nothing of hers is sent.
  // - Otherwise (the server's is the backup's or older, or she hasn't touched the row): the usual
  //   rules below, so her edit over an unchanged row is sent and an untouched row takes the newer copy.
  const restored = hold?.held && isHeldTable(c.table) ? hold.held[c.table][c.id] : undefined;
  if (restored !== undefined && VALID_ROW[c.table]({ ...c.data, id: c.id, updatedAt: c.updatedAt })) {
    const table = c.table as HeldTable;
    delete hold!.held![table][c.id];
    if (hold!.held!.quarantined?.[table]) delete hold!.held!.quarantined[table]![c.id];
    hold!.dirty = true;
    const mine = (await db.table(table).get(c.id)) as Item | Goal | undefined;
    if (mine && c.updatedAt > restored && mine.updatedAt !== restored) {
      const theirs = { ...c.data, id: c.id, updatedAt: c.updatedAt } as unknown as Item | Goal;
      if (!sameRow(mine, theirs)) await keepRestoreCopy(db, { table, id: c.id, row: mine, from: "backup" });
      if (table === "items") {
        await db.syncMeta.delete(ticksKey(c.id)); // her session ticks are in the copy
        if ((theirs as Item).didPhotosGone?.length) gone.push(theirs as Item);
      }
      const q = await db.quarantine.get([c.table, c.id]);
      if (q && q.updatedAt <= c.updatedAt) await db.quarantine.delete([c.table, c.id]);
      await db.pending.delete([c.table, c.id]);
      await db.table(table).put(theirs);
      return true;
    }
  }
  const waiting = await db.pending.get([c.table, c.id]);
  // A held row's unreadable copy goes to quarantine whatever waits here. If she edited the row
  // since the Replace, it stays held, unsent, marked "waiting for an app update" (shown to her);
  // the update settles it as above, so a newer server copy wins and hers becomes a copy. There is
  // no way to send it meanwhile (fix round 2, C1/I1). A row she never edited is released: the
  // server's copy wins by the usual rules (rm1).
  if (restored !== undefined && !VALID_ROW[c.table]({ ...c.data, id: c.id, updatedAt: c.updatedAt })) {
    const t = c.table as HeldTable;
    const mine = (await db.table(t).get(c.id)) as { updatedAt?: number } | undefined;
    if (mine && mine.updatedAt !== restored) {
      const flags = (hold!.held!.quarantined ??= {});
      (flags[t] ??= {})[c.id] = true;
    } else {
      delete hold!.held![t][c.id];
      if (hold!.held!.quarantined?.[t]) delete hold!.held!.quarantined[t]![c.id];
    }
    hold!.dirty = true;
    const q = await db.quarantine.get([c.table, c.id]);
    if (!q || q.updatedAt <= c.updatedAt) {
      await db.quarantine.put({
        table: c.table, id: c.id, updatedAt: c.updatedAt, data: c.data,
        reason: "This version of the app cannot read it yet.", cursor,
      });
    }
    return false;
  }
  // Goals v2's earned record (review N1): an arriving copy is joined with the one here, entries only
  // ever added, never last-write-wins. When this device had entries the arriving copy lacks, the
  // union is written as a new local change (a newer stamp), so it goes back to the server and on to
  // every other device. (Inline: an extra async helper here lets the transaction commit early.)
  if (c.table === "prefs" && c.id === GOALS_EARNED_ID && VALID_ROW.prefs({ ...c.data, id: c.id, updatedAt: c.updatedAt })) {
    const mine = (await db.prefs.get(c.id)) as GoalsEarnedRow | undefined;
    const theirs = c.data as unknown as GoalsEarnedRow;
    const joined = unionEarned(mine, theirs);
    if (earnedCovers(theirs, joined)) {
      if (mine && typeof mine.updatedAt === "number" && mine.updatedAt > c.updatedAt && !waiting) return false;
      await db.prefs.put({ ...theirs, id: c.id, updatedAt: c.updatedAt } as GoalsEarnedRow);
      if (waiting) await db.pending.delete([c.table, c.id]);
      return true;
    }
    const stamp = Math.max(Date.now(), c.updatedAt + 1, (mine?.updatedAt ?? 0) + 1, (waiting?.updatedAt ?? 0) + 1);
    await db.prefs.put({ id: c.id, ...joined, updatedAt: stamp } as GoalsEarnedRow);
    await db.pending.put({ table: "prefs", id: c.id, updatedAt: stamp });
    return true;
  }
  if (waiting && waiting.updatedAt >= c.updatedAt) return false;
  const local = (await db.table(c.table).get(c.id)) as { updatedAt?: number } | undefined;
  if (!waiting && typeof local?.updatedAt === "number" && local.updatedAt > c.updatedAt) return false; // stale repeat
  const row = { ...c.data, id: c.id, updatedAt: c.updatedAt };
  const held = await db.quarantine.get([c.table, c.id]);
  if (!VALID_ROW[c.table](row)) {
    if (!held || held.updatedAt <= c.updatedAt) {
      await db.quarantine.put({
        table: c.table, id: c.id, updatedAt: c.updatedAt, data: c.data,
        reason: "This version of the app cannot read it yet.", cursor,
      });
    }
    return false;
  }
  // A project this device ticked sessions on, replaced by a newer row from another device:
  // its ticks go back on and the result is a new local change, sent next (I-4, sessionTicks.ts).
  // Photos on its "What I did" notes are merged too: added on either device, minus removed on
  // either (review M2, domain/whatIDid.ts mergeDidPhotos).
  if (c.table === "items") {
    const ticked = await carrySessionTicks(db, row as unknown as Item);
    // This write skips the change tracker, so carrySessionTicks has checked it as every local
    // write is (an unreadable merge is dropped there, with its notes, and the row applies as it is).
    let merged = ticked;
    const base = ticked ?? (row as unknown as Item);
    const photos = mergeDidPhotos(base, local as Item | undefined);
    if (photos) {
      const { did: _d, didPhotos: _p, didPhotosGone: _g, ...rest } = base;
      const next: Item = {
        ...rest,
        ...(photos.did ? { did: photos.did } : {}),
        ...(photos.didPhotos ? { didPhotos: photos.didPhotos } : {}),
        ...(photos.didPhotosGone ? { didPhotosGone: photos.didPhotosGone } : {}),
      };
      if (VALID_ROW.items({ ...next, updatedAt: c.updatedAt + 1 })) merged = next; // checked like any local write
    }
    if (merged) {
      const stamp = Math.max(Date.now(), c.updatedAt + 1);
      await db.items.put({ ...merged, updatedAt: stamp });
      if (merged.didPhotosGone?.length) gone.push(merged);
      await db.pending.put({ table: "items", id: c.id, updatedAt: stamp });
      if (held && held.updatedAt <= c.updatedAt) await db.quarantine.delete([c.table, c.id]);
      return true;
    }
  }
  await db.table(c.table).put(row);
  if (c.table === "items" && (row as unknown as Item).didPhotosGone?.length) gone.push(row as unknown as Item);
  if (waiting) await db.pending.delete([c.table, c.id]);
  if (held && held.updatedAt <= c.updatedAt) await db.quarantine.delete([c.table, c.id]);
  return true;
}

/** The rows a Replace restored, still waiting for their first full pull (bug #50); `dirty` once changed. */
interface Hold {
  held: Held | null;
  dirty: boolean;
}
const isHeldTable = (t: string): t is HeldTable => t === "items" || t === "goals";

/**
 * A picture another device emptied (its page was emptied from that device's Bin) is put back
 * here when a page on THIS device still shows it once the whole reply is applied: e.g. the
 * page was restored or edited here meanwhile and won, or another page here shows the same
 * picture. The kept copy is stamped newer than the emptied one and sent, so the emptied copy
 * never wins over the only copy that still has the image, and it reaches the other devices
 * again. A page that was itself emptied (purged) shows nothing. Runs once the last page of a
 * sync run is in, so a page whose own emptied row comes on a later page isn't counted. Inside applyReply's
 * untracked transaction.
 */
async function keepPicturesStillShown(db: HubDB, emptied: Map<string, { local: FileRow; stamp: number }>): Promise<void> {
  const shown = new Set<string>();
  const note = (r: { status?: string; notes?: string; didPhotos?: DidPhotos[] }) => {
    if (r.status !== "purged") shownPictureIds(r).forEach((id) => shown.add(id));
  };
  await db.items.each(note);
  await db.goals.each(note);
  for (const [id, { local, stamp }] of emptied) {
    if (!shown.has(id)) continue;
    // A later page brought a newer version of this picture: that one stands.
    const now = (await db.files.get(id)) as FileRow | undefined;
    if (!now || now.status !== "purged" || now.updatedAt !== stamp) continue;
    const updatedAt = Math.max(Date.now(), stamp + 1);
    await db.files.put({ ...local, updatedAt });
    await db.pending.put({ table: "files", id, updatedAt });
  }
}

/** Keeps a row of an unknown table in quarantine (the newest version of it only). */
async function holdForLater(db: HubDB, c: { table: string; id: string; updatedAt: number; data: Record<string, unknown> }, cursor: number) {
  const held = await db.quarantine.get([c.table, c.id]);
  if (held && held.updatedAt > c.updatedAt) return;
  await db.quarantine.put({
    table: c.table, id: c.id, updatedAt: c.updatedAt, data: c.data,
    reason: "A later version of the app syncs this.", cursor,
  });
}

/**
 * Tries every quarantined row again (after an app update it may now be readable) and
 * applies it by the usual rules; a row that is now outdated is dropped. ONE transaction.
 * A row that came from a backup (`fromBackup`) and is applied is also marked to be sent, with
 * its own stamp: the server may never have had it, and a newer copy there still wins (m5 c).
 */
async function retryQuarantine(db: HubDB): Promise<number> {
  if ((await db.quarantine.count()) === 0) return 0;
  return applyUntracked(db, async () => {
    let written = 0;
    const hold: Hold = { held: await readHeld(db), dirty: false };
    for (const q of await db.quarantine.toArray()) {
      if (!isSyncTable(q.table)) continue; // kept for a later version that knows the table
      // A held row settles only against a copy from a pull after the Replace (fix round 1, I4):
      // an older quarantine row waits, untouched, until the hold ends.
      if (hold.held && isHeldTable(q.table) && hold.held[q.table][q.id] !== undefined && !hold.held.quarantined?.[q.table]?.[q.id]) continue;
      const row = { ...q.data, id: q.id, updatedAt: q.updatedAt };
      if (!VALID_ROW[q.table](row)) continue; // still unreadable
      await db.quarantine.delete([q.table, q.id]);
      if (await applyRow(db, { table: q.table, id: q.id, updatedAt: q.updatedAt, data: q.data }, q.cursor, [], hold)) {
        written++;
        if (q.fromBackup) await db.pending.put({ table: q.table, id: q.id, updatedAt: q.updatedAt });
      }
    }
    if (hold.dirty) await writeHeld(db, hold.held);
    return written;
  });
}

/** 409 cursor_ahead (the server was reset or restored): start over, as for a new address. */
async function resetForCursorAhead(db: HubDB): Promise<void> {
  await applyUntracked(db, () => startOver(db));
}

/** 400 bad_change: pending changes stamped more than 23 h ahead (a wrong clock) become now. */
async function restampFarFuture(db: HubDB): Promise<void> {
  await applyUntracked(db, async () => {
    const now = Date.now();
    for (const p of await db.pending.toArray()) {
      if (p.updatedAt <= now + FUTURE_RESTAMP_MS) continue;
      const row = (await db.table(p.table).get(p.id)) as object | undefined;
      if (row) await db.table(p.table).put({ ...row, updatedAt: now });
      await db.pending.put({ ...p, updatedAt: now });
      if (p.table === "items") await restampTicks(db, p.id, now); // its session-tick notes too (R-2)
    }
  });
}

async function errorCode(res: Response): Promise<string | undefined> {
  try {
    const body: unknown = await res.json();
    return isObj(body) && typeof body.error === "string" ? body.error : undefined;
  } catch {
    return undefined;
  }
}

/** Retry-After as seconds or an HTTP date; a sensible default when missing or odd. */
export function retryAfterMs(header: string | null, now = Date.now()): number {
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.max(1000, seconds * 1000);
    const at = Date.parse(header);
    if (Number.isFinite(at)) return Math.max(1000, at - now);
  }
  return DEFAULT_RETRY_AFTER_MS;
}

function parseReply(body: unknown): { cursor: number; hasMore: boolean; changes: WireChange[] } {
  if (!isObj(body)) throw new Error("bad reply");
  const { cursor, hasMore, changes } = body;
  if (typeof cursor !== "number" || !Number.isSafeInteger(cursor) || cursor < 0) throw new Error("bad cursor");
  if (typeof hasMore !== "boolean" || !Array.isArray(changes)) throw new Error("bad reply");
  for (const c of changes as unknown[]) {
    if (
      !isObj(c) ||
      typeof c.table !== "string" ||
      typeof c.id !== "string" ||
      typeof c.updatedAt !== "number" ||
      !isObj(c.data)
    ) {
      throw new Error("bad change");
    }
  }
  return { cursor, hasMore, changes: changes as WireChange[] };
}
