// The Together sender: signs in, refreshes, and logs the Mental health exercise and Daily
// check-in days in her existing Together challenge ("BPD research", renamed once to "Mental
// Health Work"; challenge brief, Esme 2026-11-09): one `challenge_days` row per day, its note
// holding both parts (journalNotes.ts). Each row counts towards the challenge exactly like a
// "Log today" she made by hand. None of her own to-dos or habits go. The one thing read back:
// the to-dos Oliver gives her (todos.ts, Esme 2026-12-01), which come into her Inbox, and whose
// ticks go both ways (only `done_at` is ever written to one of them).
//
// Sending is manual (Esme, 2026-11-09): only "Send now" sends (mode "send"). Every day up to and
// including today with anything new or changed goes at once, with her answers and research
// notes, except a part she ticked private (titles and questions only, the tick read again right
// before each write). A big press goes in batches until done. The automatic runs (after a sync
// finishes, on opening; mode "hide") only ever take words out, as soon as possible: a private
// tick made after sending, a day with nothing left, an earlier build's clean-up. What is read
// is read under the sync lock (never halfway through a sync run); one tab at a time (a Web Lock).
// After a Replace, answers wait until sync has caught up (or 24 h with sync off): the journal
// here may be missing a tick made after the backup.
//
// - The note can be overwritten (challenge_days: only `note` and `deleted_at` change), so a
//   private tick or an edit after sending really replaces the text there.
// - Every row's id is fixed (ids.ts). created_at / updated_at / by are never sent.
// - One row per day (unique challenge and day). A day she already logged by hand in Together is
//   left exactly as she wrote it, and never tried again.
// - A record per day (store.ts) says what went, so a press sends only what changed (a replay
//   sends nothing). MAX_WRITES_PER_RUN rows per batch.
// - Offline or a server error: stop, try again next run. One row refused: set aside (counted on
//   the box), the rest goes on. A 401: one refresh is tried; if that fails too, or a refresh is
//   refused, stop, forget the tokens and ask her to sign in again. Nothing else is affected.
// - What an earlier build made (two habit to-dos and their tallies) is marked deleted once, then
//   forgotten. To-dos are never made or deleted; only Oliver's to-dos' `done_at` (todos.ts).

import { db as appDb, type HubDB } from "../data/db";
import { listDayLogs, readSharePrivate } from "../data/repo";
import { hideRoutineDays, SEND_ROUTINE_CHALLENGES, sendRoutineChallenges } from "./routineChallenges";
import { readSyncGate, withSyncLock } from "../data/syncGate";
import { formerDeviceIds } from "../data/deviceIds";
import { getDeviceId } from "../sync/engine";
import { addDays, todayISO } from "../domain/dates";
import type { ISODate } from "../domain/types";
import type { JournalKey } from "../journal/crypto";
import { loadJournalKey } from "../journal/keyStore";
import { coupleOf, normaliseTogetherUrl, refreshSession, rest, signInWithPassword, validTogetherUrl, type CallResult, type Fetch } from "./client";
import { togetherId } from "./ids";
import { noteTodoStatus, SYNC_OLIVER_TODOS, syncOliverTodos, type TodoLink, type TodoSummary, type TogetherTodos } from "./todos";
import { dayNote, exerciseTitlesKeeping, PART_HEADINGS, PART_SUMMARY, PARTS, readJournalDays, type DayNote, type DayNotes, type JournalDays, type Part } from "./journalNotes";
import {
  readAuth, readSent, saveSent, TOGETHER_META, TOGETHER_SENT_META, withTogetherLock,
  type SentDay, type TogetherAuth, type TogetherSent,
} from "./store";

/**
 * After a Replace with sync off, how long answers wait for anything to arrive (restoreHold).
 * (Earlier builds also held each day's answers this long after it ended; sending is manual now.)
 */
export const ANSWERS_DELAY_MS = 24 * 60 * 60 * 1000;

/** The challenge's name once renamed (Esme, 2026-11-09). */
export const CHALLENGE_NAME = "Mental Health Work";
/** Her challenge, found by name (trimmed, any case) or by its id. */
const CHALLENGE_NAMES = ["bpd research", "mental health work"];
const CHALLENGE_IDS = ["bpd-research"];

/** At most this many day rows written in one run (Together polls every 5 s; Supabase isn't flooded). */
export const MAX_WRITES_PER_RUN = 50;

/** Refresh this long before the access token runs out. */
const REFRESH_MARGIN_MS = 60_000;

export type SendOutcome =
  | { kind: "off" }
  | { kind: "needs-sign-in" }
  /** Another tab is sending right now. */
  | { kind: "busy" }
  | { kind: "offline" }
  | { kind: "ok"; sent: number; refused: number };

export interface SendEnv {
  fetch: Fetch;
  now?: () => number;
  /** "Send now": rows set aside are tried again. */
  retryRefused?: boolean;
  /**
   * "send" (only ever from "Send now", Esme 2026-11-09: sending is manual): every day up to and
   * including today with anything new or changed goes at once, answers and research notes too,
   * unless ticked private. "hide" (the automatic runs: after a sync, on opening): only words
   * taken out, as soon as possible: a private tick, a day removed, an earlier build's clean-up.
   */
  mode?: "send" | "hide" | "todos";
  /** The pause between batches of a big press (tests: 0). */
  batchPauseMs?: number;
  /** The daily log's two challenges (routineChallenges.ts); default SEND_ROUTINE_CHALLENGES. */
  routineChallenges?: boolean;
  /** Oliver's to-dos (todos.ts); default SYNC_OLIVER_TODOS. */
  oliverTodos?: boolean;
}

class Stop extends Error {
  constructor(readonly why: "auth" | "transient") {
    super(why);
  }
}

// ---- the run in flight (bug #44) -----------------------------------------------------------------

/** The send in flight on this tab, so Stop and Sign in never wait behind a hung request. */
let running: AbortController | null = null;

/** Gives up the send in flight on this tab (its requests end at once, the run stops). */
function abortRunning(): void {
  running?.abort();
}

/** `fetchFn` with this run's abort signal joined to every request's own (its time limit). */
function withSignal(fetchFn: Fetch, signal: AbortSignal): Fetch {
  return (input, init = {}) => {
    const own = init.signal;
    if (!own) return fetchFn(input, { ...init, signal });
    const both = new AbortController();
    for (const s of [own, signal]) {
      if (s.aborted) both.abort();
      else s.addEventListener("abort", () => both.abort(), { once: true });
    }
    return fetchFn(input, { ...init, signal: both.signal });
  };
}

// ---- sign in / out ----------------------------------------------------------------------------

export type SignInResult = { kind: "ok" } | { kind: "error"; message: string };

/** Provisional wording (Esme may reword). */
export const SIGN_IN_MESSAGES = {
  badAddress: "That Together address doesn't look right. It starts with https://.",
  refused: "Together didn't accept that email and password.",
  offline: "Couldn't reach Together. Check the connection and try again.",
  noCouple: "That Together login isn't part of a couple yet.",
  busy: "Together is busy in another tab. Try again in a moment.",
};

/** Provisional wording (Esme may reword). */
export const NEEDS_SIGN_IN = "Sign in to Together again";
export const notRemoved = (n: number) =>
  `${n === 1 ? "1 thing" : `${n} things`} couldn't be removed from Together. Try again, or stop without removing them.`;

/**
 * Signs in with her Together email and password. The password is used for this one request and
 * never kept. Stores only the address, anon key, her user and couple ids and the tokens.
 */
export async function signInToTogether(
  env: SendEnv, form: { url: string; anonKey: string; email: string; password: string },
): Promise<SignInResult> {
  if (!validTogetherUrl(form.url)) return { kind: "error", message: SIGN_IN_MESSAGES.badAddress };
  const url = normaliseTogetherUrl(form.url);
  const anonKey = form.anonKey.trim();
  const now = env.now ?? Date.now;
  const db = appDb;
  abortRunning(); // a send stuck on Together never keeps her from signing in
  const out = await withTogetherLock(db, async (): Promise<SignInResult> => {
    const s = await signInWithPassword(env.fetch, url, anonKey, form.email.trim(), form.password, now());
    if (s.kind === "transient") return { kind: "error", message: SIGN_IN_MESSAGES.offline };
    if (s.kind === "refused") return { kind: "error", message: SIGN_IN_MESSAGES.refused };
    const c = await coupleOf(env.fetch, { url, anonKey, accessToken: s.session.accessToken }, s.session.userId);
    if (c.kind === "transient") return { kind: "error", message: SIGN_IN_MESSAGES.offline };
    if (!c.coupleId) return { kind: "error", message: c.kind === "refused" && c.code === "no-couple" ? SIGN_IN_MESSAGES.noCouple : SIGN_IN_MESSAGES.refused };
    const auth: TogetherAuth = {
      url, anonKey, userId: s.session.userId, coupleId: c.coupleId,
      accessToken: s.session.accessToken, refreshToken: s.session.refreshToken, expiresAt: s.session.expiresAt,
    };
    // This install's device id exists from now on, so a later Replace always leaves a former id
    // behind: the sign of a restored journal that sync hasn't caught up with (bug #58).
    await getDeviceId(db);
    await db.transaction("rw", db.syncMeta, async () => {
      await db.syncMeta.put({ key: TOGETHER_META, value: auth });
      const sent = await readSent(db);
      if (!sent || sent.userId !== auth.userId) {
        await saveSent(db, { ...freshSent(auth.userId, now()), formerSeen: (await formerDeviceIds(db.syncMeta)).length });
      }
    });
    return { kind: "ok" };
  });
  return out ?? { kind: "error", message: SIGN_IN_MESSAGES.busy };
}

function freshSent(userId: string, now: number): TogetherSent {
  const salt = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { userId, since: todayISO(new Date(now)), salt, days: {}, refused: {} };
}

export type StopResult = { kind: "ok" } | { kind: "error"; message: string };

/**
 * "Stop copying to Together": forgets the sign-in on this device. With `markDeleted`, first marks
 * every day logged in her challenge deleted in Together (never the challenge itself, which is
 * hers). The record is kept, its days marked deleted, so signing in again later brings those
 * same rows back (24 h after that sign-in), never taking them for entries she deleted herself in
 * Together. If anything can't be removed, the sign-in is kept and she is told how many (review
 * M2), so she can try again or stop without removing.
 */
export async function stopTogether(env: SendEnv, opts: { markDeleted: boolean }): Promise<StopResult> {
  const db = appDb;
  const now = env.now ?? Date.now;
  abortRunning(); // a send in flight stops now, and never sends again after this
  if (!opts.markDeleted) {
    // Needs no request, so it never waits behind one (bug #44).
    await db.syncMeta.delete(TOGETHER_META);
    return { kind: "ok" };
  }
  const out = await withTogetherLock(db, async (): Promise<StopResult> => {
    // Paused first, durably (bug #53): if this is cut off, no run puts anything back.
    const rec = await readSent(db);
    if (rec && !rec.removing) await saveSent(db, { ...rec, removing: true });
    try {
      const auth = await freshAuth(db, env.fetch, now());
      const sent = await readSent(db);
      if (auth && sent && sent.userId === auth.userId) {
        const failed = await markAllDeleted(new Ctx(db, env, auth, upgraded(sent, now()), null));
        if (failed > 0) return { kind: "error", message: notRemoved(failed) };
      }
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      return { kind: "error", message: e.why === "auth" ? NEEDS_SIGN_IN : SIGN_IN_MESSAGES.offline };
    }
    const done = await readSent(db);
    if (done) {
      const { removing: _r, ...rest } = done;
      await saveSent(db, rest);
    }
    await db.syncMeta.delete(TOGETHER_META);
    return { kind: "ok" };
  });
  return out ?? { kind: "error", message: SIGN_IN_MESSAGES.busy };
}

/** Cancels a paused "Stop copying" with removing: copying carries on from the next run. */
export async function cancelStopRemoving(): Promise<void> {
  const db = appDb;
  await withTogetherLock(db, async () => {
    const rec = await readSent(db);
    if (rec?.removing) {
      const { removing: _r, ...rest } = rec;
      await saveSent(db, rest);
    }
  });
}

/**
 * A record from an earlier build, brought up to date: a day record; the holds and timers of
 * earlier builds forgotten (sending is manual now). Its habits and tallies stay until they have
 * been cleaned up.
 */
function upgraded(sent: TogetherSent, _now: number): TogetherSent {
  sent.days ??= {};
  const old = sent as unknown as Record<string, unknown>;
  for (const k of ["pastBefore", "pastUntil", "pastWaiting", "unsent", "earlyUpTo", "earlyAt", "held"]) delete old[k];
  return sent;
}

// ---- after a Replace (bugs #58, #64, #65) ------------------------------------------------------

/**
 * Whether answers are held because a backup was restored (Replace) here and the journal may be
 * missing what was written or ticked after the backup. Held until sync has pulled everything
 * again; with sync off on this device, for ANSWERS_DELAY_MS after the Replace was first noticed
 * (nothing can arrive to wait for, so answers then go as usual). Saved in the record, for the box.
 */
async function restoreHold(db: HubDB, sent: TogetherSent, now: number): Promise<boolean> {
  const former = (await formerDeviceIds(db.syncMeta)).length;
  if (sent.formerSeen === undefined) sent.formerSeen = former;
  else if (former > sent.formerSeen) {
    sent.formerSeen = former;
    sent.restoredAt = now;
  }
  let held = false;
  if (sent.restoredAt !== undefined) {
    const gate = await readSyncGate(db.syncMeta);
    held = gate.syncOn ? !gate.firstPullDone : now < sent.restoredAt + ANSWERS_DELAY_MS;
    if (!held) delete sent.restoredAt;
  }
  sent.waitingRestore = held;
  return held;
}

// ---- tokens -----------------------------------------------------------------------------------

/**
 * Signed in with tokens that still work (refreshed when near expiry, or when `force`d after a
 * 401), or null when there's no sign-in at all.
 */
async function freshAuth(db: HubDB, fetchFn: Fetch, now: number, force = false): Promise<Required<TogetherAuth> | null> {
  const auth = await readAuth(db);
  if (!auth) return null;
  if (!auth.accessToken || !auth.refreshToken || auth.expiresAt === undefined) throw new Stop("auth");
  if (!force && auth.expiresAt - REFRESH_MARGIN_MS > now) return auth as Required<TogetherAuth>;
  const used = auth.refreshToken;
  const r = await refreshSession(fetchFn, auth.url, auth.anonKey, used, now);
  if (r.kind === "transient") throw new Stop("transient");
  if (r.kind === "refused" || r.session.userId !== auth.userId) {
    await forgetTokens(db);
    throw new Stop("auth");
  }
  // The refresh token is single use: the new pair is saved before it is used.
  const saved = await db.transaction("rw", db.syncMeta, async () => {
    const cur = await readAuth(db);
    if (!cur || cur.refreshToken !== used) return null;
    const next: TogetherAuth = { ...cur, accessToken: r.session.accessToken, refreshToken: r.session.refreshToken, expiresAt: r.session.expiresAt };
    await db.syncMeta.put({ key: TOGETHER_META, value: next });
    return next as Required<TogetherAuth>;
  });
  if (!saved) throw new Stop("transient"); // signed out or in again meanwhile: next run uses that
  return saved;
}

/** Keeps the address, anon key and ids (for signing in again) but no token. */
async function forgetTokens(db: HubDB): Promise<void> {
  await db.transaction("rw", db.syncMeta, async () => {
    const cur = await readAuth(db);
    if (!cur) return;
    const { accessToken: _a, refreshToken: _r, expiresAt: _e, ...rest } = cur;
    await db.syncMeta.put({ key: TOGETHER_META, value: rest });
  });
}

// ---- one run ----------------------------------------------------------------------------------

/** Sends whatever changed. At most one run at a time on this device (any tab). */
export async function sendToTogether(env: SendEnv): Promise<SendOutcome> {
  const db = appDb;
  const out = await withTogetherLock(
    db,
    async () => {
      const ctrl = new AbortController();
      running = ctrl;
      try {
        return await run(db, { ...env, fetch: withSignal(env.fetch, ctrl.signal) });
      } finally {
        if (running === ctrl) running = null;
      }
    },
    { ifAvailable: true },
  );
  return out ?? { kind: "busy" };
}

/**
 * One run: her journal days first, exactly as before; then, only once they are done, Oliver's
 * to-dos (todos.ts; fix round 5). The to-dos part never stops, delays or changes the journal
 * run: everything it meets (offline, sign-in, a fault) is caught and kept as its own status, and
 * it never touches lastSent. Mode "todos" (the runner's own runs) does only the to-dos part.
 */
async function run(db: HubDB, env: SendEnv): Promise<SendOutcome> {
  if (env.mode === "todos") return runTodosOnly(db, env);
  const holder: { ctx?: Ctx } = {};
  const out = await runJournal(db, env, holder);
  if (out.kind === "ok" && holder.ctx && !holder.ctx.sent.removing && (env.oliverTodos ?? SYNC_OLIVER_TODOS.on)) await todosPart(holder.ctx);
  return out;
}

/** The to-dos part, on a run's own requests; never throws. */
async function todosPart(ctx: Ctx): Promise<void> {
  let kind: NonNullable<TogetherTodos["status"]>["kind"] = "ok";
  try {
    ctx.todos = await syncOliverTodos(ctx.todoLink(), { retryRefused: ctx.env.retryRefused });
    if (ctx.todos.unreadable) kind = "error";
  } catch (e) {
    kind = e instanceof Stop ? (e.why === "auth" ? "needs-sign-in" : "offline") : "error";
    ctx.todos = null;
  }
  await noteTodoStatus(ctx.db, ctx.auth.userId, kind, ctx.now()).catch(() => undefined);
}

/** A run of the to-dos part alone: no journal request, and her journal record is never saved. */
async function runTodosOnly(db: HubDB, env: SendEnv): Promise<SendOutcome> {
  const now = env.now ?? Date.now;
  if (!(await readAuth(db))) return { kind: "off" };
  if (!(env.oliverTodos ?? SYNC_OLIVER_TODOS.on)) return { kind: "ok", sent: 0, refused: 0 };
  let auth: Required<TogetherAuth>;
  try {
    auth = (await freshAuth(db, env.fetch, now()))!;
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    return e.why === "auth" ? { kind: "needs-sign-in" } : { kind: "offline" };
  }
  const sent = await readSent(db);
  if (sent?.removing) return { kind: "ok", sent: 0, refused: 0 }; // copying is paused
  // A copy of her record only for the context: it is never saved here.
  const ctx = new Ctx(db, env, auth, structuredClone(sent ?? freshSent(auth.userId, now())), null);
  await todosPart(ctx);
  return { kind: "ok", sent: ctx.sentCount, refused: 0 };
}

async function runJournal(db: HubDB, env: SendEnv, holder: { ctx?: Ctx }): Promise<SendOutcome> {
  const now = env.now ?? Date.now;
  if (!(await readAuth(db))) return { kind: "off" };
  try {
    const auth = (await freshAuth(db, env.fetch, now()))!;
    let sent = await readSent(db);
    if (!sent || sent.userId !== auth.userId) {
      sent = freshSent(auth.userId, now());
      await saveSent(db, sent);
    }
    upgraded(sent, now());
    if (env.retryRefused) sent.refused = {};
    const ctx = new Ctx(db, env, auth, sent, null);
    holder.ctx = ctx;
    const done = async (copied: boolean) => {
      sent.lastSentAt = now();
      if (copied && ctx.mode === "send") sent.lastCopiedAt = sent.lastSentAt;
      await ctx.save();
      return { kind: "ok" as const, sent: ctx.sentCount, refused: Object.keys(sent.refused).length };
    };
    // A "Stop copying" with removing that didn't finish: only carry on removing (bug #53).
    if (sent.removing) {
      await markAllDeleted(ctx);
      return done(false);
    }
    // What an earlier build made (habits, tallies) is marked deleted, once; needs no journal key.
    await cleanUpHabits(ctx);
    // Her challenge is looked up (and renamed) only on a press; a hide needs only days sent before.
    const challengeId = ctx.mode === "send" ? await findChallenge(ctx) : (sent.challenge?.id ?? null);
    if (!challengeId) return done(false);
    const today = todayISO(new Date(now()));
    // Read under the sync lock, so nothing is read halfway through a sync run.
    const snap = await withSyncLock(db, async () => {
      const jk = await loadJournalKey(db).catch(() => undefined);
      // Today too: a press sends it like any other day.
      const journal = jk ? await readJournalDays(jk, addDays(today, 1)).catch(() => null) : null;
      // The daily logs (only days before today can be final; null: couldn't be read, nothing goes).
      const logs = jk && ctx.mode === "send" && (env.routineChallenges ?? SEND_ROUTINE_CHALLENGES.on) ? await listDayLogs(jk, today).catch(() => null) : null;
      return { jk, journal, logs };
    });
    ctx.challengeId = challengeId;
    if (!snap.jk) {
      // No journal key here: no tick can be read, so a day that may hold answers we can't vouch
      // for (a write cut off) is marked deleted; it comes back once the journal is unlocked.
      await hideUnknownDays(ctx);
    } else {
      ctx.jk = snap.jk;
      if (snap.journal?.earliest && snap.journal.earliest < sent.since) sent.since = snap.journal.earliest;
      ctx.restoredUnpulled = await restoreHold(db, sent, now());
      await sendDays(ctx, snap.journal);
      // Daily-log days sent before and now ticked private: hidden (any run, switch on or off).
      await hideRoutineDays(ctx);
      if (ctx.mode === "send" && (env.routineChallenges ?? SEND_ROUTINE_CHALLENGES.on) && snap.logs) {
        await sendRoutineChallenges(ctx, snap.logs, ANSWERS_DELAY_MS, {
          maxWrites: MAX_WRITES_PER_RUN,
          between: () => pause(env.batchPauseMs ?? BATCH_PAUSE_MS),
        });
      }
    }
    return done(true);
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    if (e.why === "auth") {
      await forgetTokens(db);
      return { kind: "needs-sign-in" };
    }
    return { kind: "offline" };
  }
}

class Ctx {
  sentCount = 0;
  /** Day rows written this run (MAX_WRITES_PER_RUN). */
  writes = 0;
  /** A Replace happened and sync hasn't pulled everything since (bug #58). */
  restoredUnpulled = false;
  /** What this run may do (SendEnv.mode). */
  get mode(): "send" | "hide" {
    return this.env.mode === "hide" || this.env.mode === "todos" ? "hide" : "send";
  }
  challengeId = "";
  /** What Oliver's to-dos did this run (null: a fault; undefined: didn't run). */
  todos?: TodoSummary | null;
  private refreshedAfter401 = false;
  constructor(
    readonly db: HubDB,
    readonly env: SendEnv,
    public auth: Required<TogetherAuth>,
    readonly sent: TogetherSent,
    public jk: JournalKey | null,
  ) {}

  get days(): Record<ISODate, SentDay> {
    return (this.sent.days ??= {});
  }

  now(): number {
    return (this.env.now ?? Date.now)();
  }

  nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  save(): Promise<void> {
    return saveSent(this.db, this.sent);
  }

  /** What Oliver's to-dos need: her ids, the clock and this run's requests. */
  todoLink(): TodoLink {
    return {
      db: this.db,
      userId: this.auth.userId,
      coupleId: this.auth.coupleId,
      now: () => this.now(),
      call: (method, path, body, prefer) => this.call(method, path, body, prefer),
    };
  }

  async hash(text: string): Promise<string> {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${this.sent.salt}|${text}`)));
    return [...bytes.subarray(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  /** One request. On a 401, one refresh and one retry (review M4); then stop. Offline stops. */
  async call(method: "GET" | "POST" | "PATCH", path: string, body: unknown, prefer = "return=minimal"): Promise<CallResult & { kind: "ok" | "refused" }> {
    let r = await rest(this.env.fetch, this.auth, method, path, body, prefer);
    if (r.kind === "auth" && !this.refreshedAfter401) {
      this.refreshedAfter401 = true;
      this.auth = (await freshAuth(this.db, this.env.fetch, this.now(), true))!;
      r = await rest(this.env.fetch, this.auth, method, path, body, prefer);
    }
    if (r.kind === "auth") throw new Stop("auth");
    if (r.kind === "transient") throw new Stop("transient");
    if (r.kind === "ok" && method !== "GET") this.sentCount++;
    return r;
  }

  /** PATCH rows matched by `filter`; refused ("no-row") when Together has no such row for her. */
  async patch(table: string, filter: string, body: Record<string, unknown>) {
    const r = await this.call("PATCH", `${table}?${filter}&select=id`, body, "return=representation");
    if (r.kind === "ok" && !(Array.isArray(r.body) && r.body.length === 1)) return { kind: "refused" as const, status: 200, code: "no-row" };
    return r;
  }

  /** PATCH our row for a day, by its fixed id, in her couple (with `liveOnly`, only if not deleted). */
  patchDay(id: string, body: Record<string, unknown>, opts: { liveOnly?: boolean } = {}) {
    this.writes++;
    return this.patch("challenge_days", `couple_id=eq.${enc(this.auth.coupleId)}&id=eq.${enc(id)}${opts.liveOnly ? "&deleted_at=is.null" : ""}`, body);
  }
}

const enc = encodeURIComponent;

/** Already there: the same id, or (challenge_days) a row for that day already (not "no such challenge", also a 409). */
const isDuplicate = (r: CallResult) => r.kind === "refused" && (r.code === "23505" || (r.status === 409 && r.code !== "23503"));

/** Our fixed id for a day of her challenge. */
const dayId = (challengeId: string, date: ISODate) => togetherId("day", `${challengeId}:${date}`, 1);

// ---- her challenge ----------------------------------------------------------------------------

/**
 * Her challenge's id: found once (by name, or its known id), never one that is Oliver's, and
 * renamed once to CHALLENGE_NAME. null when there is none: nothing goes, and the box says so.
 */
async function findChallenge(ctx: Ctx): Promise<string | null> {
  const { sent } = ctx;
  if (!sent.challenge) {
    const r = await ctx.call("GET", `challenges?couple_id=eq.${enc(ctx.auth.coupleId)}&select=id,name,for_user`, undefined, "");
    const rows = r.kind === "ok" && Array.isArray(r.body) ? (r.body as { id?: unknown; name?: unknown; for_user?: unknown }[]) : [];
    // Its known id or its name, on one that is hers or no one's (never someone else's: review M1).
    const mine = rows.filter(
      (c) =>
        typeof c.id === "string" &&
        (CHALLENGE_IDS.includes(c.id) || (typeof c.name === "string" && CHALLENGE_NAMES.includes(c.name.trim().toLowerCase()))) &&
        (c.for_user === undefined || c.for_user === null || c.for_user === ctx.auth.userId),
    );
    // Its known id first, then one already renamed, then her own, then by id (always the same pick).
    const rank = (c: (typeof mine)[number]) =>
      (CHALLENGE_IDS.includes(c.id as string) ? 0 : 4) + (typeof c.name === "string" && c.name.trim() === CHALLENGE_NAME ? 0 : 2) + (c.for_user === ctx.auth.userId ? 0 : 1);
    mine.sort((a, b) => rank(a) - rank(b) || String(a.id).localeCompare(String(b.id)));
    const pick = mine[0];
    if (!pick) {
      sent.challengeMissing = true;
      await ctx.save();
      return null;
    }
    sent.challenge = { id: pick.id as string, ...(pick.name === CHALLENGE_NAME ? { renamed: true } : {}) };
    delete sent.challengeMissing;
    await ctx.save();
  }
  const ch = sent.challenge;
  if (!ch.renamed) {
    // Once: tried again only if Together couldn't be reached.
    await ctx.patch("challenges", `couple_id=eq.${enc(ctx.auth.coupleId)}&id=eq.${enc(ch.id)}`, { name: CHALLENGE_NAME });
    ch.renamed = true;
    await ctx.save();
  }
  return ch.id;
}

// ---- the days ---------------------------------------------------------------------------------

/** One part of a day as read here: its note, or "unknown" (it wouldn't open), or absent. */
type PartView = { note: DayNote; partial: boolean } | "unknown" | null;

function view(kind: DayNotes | null, date: ISODate, recorded: boolean): PartView {
  // A whole kind that couldn't be read: a recorded day of it is unknown (nothing new goes).
  if (!kind) return recorded ? "unknown" : null;
  if (kind.unknown.has(date)) return "unknown";
  const note = kind.notes.get(date);
  if (!note) return null;
  return { note, partial: kind.partial.has(date) };
}

const hasAnswers = (rec: SentDay | undefined) => !!rec && PARTS.some((p) => rec.parts[p] === "answers");

async function sendDays(ctx: Ctx, journal: JournalDays | null): Promise<void> {
  const { sent } = ctx;
  const ex = journal?.exercise ?? null;
  const ci = journal?.checkin ?? null;
  const dates = new Set<ISODate>(Object.keys(ctx.days));
  for (const k of [ex, ci]) if (k) for (const d of [...k.notes.keys(), ...k.unknown, ...k.partial]) dates.add(d);
  // A day that holds her answers first (a private tick or an edit never waits behind a backfill).
  const order = [...dates].sort((a, b) => Number(hasAnswers(ctx.days[b])) - Number(hasAnswers(ctx.days[a])) || a.localeCompare(b));
  const views = (date: ISODate): Record<Part, PartView> => {
    const rec = ctx.days[date];
    const recorded = (p: Part) => !!rec?.live && !!rec.parts[p];
    return { exercise: view(ex, date, recorded("exercise")), checkin: view(ci, date, recorded("checkin")) };
  };
  // A press: what it will send (every day with something new or changed), for "Sent N of M days".
  const pending = new Set<ISODate>();
  if (ctx.mode === "send") {
    for (const date of order) if (!sent.byHand?.[date] && (await notAllSent(ctx, date, views(date)))) pending.add(date);
    sent.progress = { done: 0, total: pending.size };
    await ctx.save();
  }
  sent.backlog = false;
  for (const date of order) {
    if (ctx.writes >= MAX_WRITES_PER_RUN) {
      if (ctx.mode === "hide") {
        sent.backlog = true; // the rest on the next automatic run
        break;
      }
      // A press keeps going, in batches, with a pause between them (Together polls every 5 s).
      await ctx.save();
      await pause(ctx.env.batchPauseMs ?? BATCH_PAUSE_MS);
      ctx.writes = 0;
    }
    if (sent.byHand?.[date]) continue;
    await sendDay(ctx, date, views(date));
    if (pending.has(date) && sent.progress) {
      sent.progress.done++;
      await ctx.save();
    }
  }
}

/** Between batches of a big press. */
export const BATCH_PAUSE_MS = 1000;
const pause = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

/**
 * Whether a press would change this day in Together: what it would send (every part with answers
 * unless ticked private) isn't what's there. Never for a day that can't be built here, or while
 * answers are held after a Replace (it wouldn't send them either).
 */
async function notAllSent(ctx: Ctx, date: ISODate, parts: Record<Part, PartView>): Promise<boolean> {
  if (ctx.restoredUnpulled || PARTS.some((p) => parts[p] === "unknown")) return false;
  const ticks = await readSharePrivate(ctx.jk!, date);
  const out: { summary: string; text: string }[] = [];
  for (const p of PARTS) {
    const v = parts[p];
    if (!v || v === "unknown") continue;
    const text = !ticks[p] && !v.partial ? v.note.full : v.note.titles;
    if (text) out.push({ summary: v.note.summary, text });
  }
  if (out.length === 0) return false;
  const rec = ctx.days[date];
  return !rec?.live || rec.hash !== (await ctx.hash(dayNote(out)));
}

type Want = { note: string; parts: SentDay["parts"]; freeform?: string[] } | null | "skip";

async function sendDay(ctx: Ctx, date: ISODate, parts: Record<Part, PartView>): Promise<void> {
  const { sent } = ctx;
  const rec = ctx.days[date];
  const partial = (p: Part) => (parts[p] as { partial?: boolean } | null)?.partial === true;
  // Only ever hidden, never built up: a part that wouldn't open here, or one that only partly
  // opens and already went with answers (bug #59: left as it is unless ticked private); after a
  // Replace until sync has caught up, a day already sent with answers (bug #64) or missing from
  // the restored journal (bug #67). A part that only partly opens otherwise goes titles-only.
  const constrained =
    PARTS.some((p) => parts[p] === "unknown" || (partial(p) && rec?.live && rec.parts[p] === "answers")) ||
    (ctx.restoredUnpulled && !!rec?.live && (hasAnswers(rec) || PARTS.every((p) => parts[p] === null)));

  /** The exercise part's freeform work now: each entry's key (card id and title) and its hash. */
  const freeformHashes = async (): Promise<Map<string, string>> => {
    const ex = parts.exercise;
    const keys = ex && ex !== "unknown" ? (ex.note.freeform?.keys ?? []) : [];
    return new Map(await Promise.all(keys.map(async (k) => [k, await ctx.hash(k)] as const)));
  };
  const freeformNow = async (): Promise<string[]> => [...(await freeformHashes()).values()].sort();

  /**
   * Every part with titles and questions only (a part that wouldn't open: its heading). Only ever
   * takes words out: each freeform entry's title goes only if Together already has it (its title
   * is her own words); an exercise part with nothing else left keeps its heading, so the day stays.
   */
  const titlesOnly = async (): Promise<Want> => {
    const out: { summary: string; text: string }[] = [];
    const held: SentDay["parts"] = {};
    let freeform: string[] = [];
    for (const p of PARTS) {
      const v = parts[p];
      let known = v && v !== "unknown" ? { titles: v.note.titles, summary: v.note.summary } : null;
      const ff = v && v !== "unknown" ? v.note.freeform : undefined;
      if (ff) {
        const hashes = await freeformHashes();
        const had = new Set(rec?.freeform ?? []);
        const keep = (k: string) => had.has(hashes.get(k) ?? "");
        freeform = ff.keys.filter(keep).map((k) => hashes.get(k)!).sort();
        if (freeform.length !== ff.keys.length) {
          known = exerciseTitlesKeeping(ff, keep);
          if (!known.titles) known = { titles: PART_HEADINGS[p], summary: PART_SUMMARY[p] };
        }
      }
      const text = known ? known.titles : v === "unknown" && rec?.parts[p] ? PART_HEADINGS[p] : "";
      if (text) {
        out.push({ summary: known?.summary || PART_SUMMARY[p], text });
        held[p] = "titles";
      }
    }
    return out.length ? { note: dayNote(out), parts: held, ...(freeform.length ? { freeform } : {}) } : null;
  };

  /**
   * Weekly review v2 (Esme, 23 Nov 2026: Oliver sees only that it was done): a day whose note in
   * Together is exactly what an earlier build sent with the first weekly review's questions (and
   * answers) in it gets the same note with only "Weekly review done" instead. Recognised only by
   * its hash, built from what is here now, so everything else in it is unchanged: it only takes
   * words out. null: not such a day.
   */
  const earlierReview = async (): Promise<Want> => {
    const ex = parts.exercise;
    if (!rec?.live || rec.hash === "" || !ex || ex === "unknown" || !ex.note.earlier) return null;
    const ci = parts.checkin;
    const checkins: (string | null)[] = ci && ci !== "unknown" ? [ci.note.full, ci.note.titles, null] : [null];
    for (const old of ex.note.earlier) {
      for (const c of checkins) {
        const with_ = (exText: string, exSummary: string) => [
          { summary: exSummary, text: exText },
          ...(c !== null && ci && ci !== "unknown" ? [{ summary: ci.note.summary, text: c }] : []),
        ];
        if ((await ctx.hash(dayNote(with_(old.text, old.summary)))) !== rec.hash) continue;
        const now = old.answers ? ex.note.full : ex.note.titles;
        return { note: dayNote(with_(now, ex.note.summary)), parts: { ...rec.parts }, ...(rec.freeform ? { freeform: rec.freeform } : {}) };
      }
    }
    return null;
  };

  /** Freeform work in Together's note is no longer in the day as it went (deleted, or retitled). */
  const freeformGone = async (): Promise<boolean> => {
    if (!rec?.live || !rec.freeform?.length || parts.exercise === "unknown") return false;
    const now = new Set(await freeformNow());
    return rec.freeform.some((h) => !now.has(h));
  };

  /** The note that may go right now (the ticks are read again each time: bug #42). */
  const want = async (): Promise<Want> => {
    const ticks = await readSharePrivate(ctx.jk!, date);
    const hide = !!rec?.live && PARTS.some((p) => rec.parts[p] === "answers" && ticks[p]);
    // Only ever hidden, never built up. A removal needs nothing opened: freeform work or a trigger
    // gone or changed since it went (a trigger's key changes when ANY day carrying its words is
    // ticked private, not only this one: trigger review I1) takes the words out even here.
    if (constrained) return hide || (await freeformGone()) ? await titlesOnly() : "skip";
    if (ctx.mode === "hide") {
      // An automatic run only takes words out: a private tick (titles and questions only), a day
      // with nothing left (marked deleted), or an earlier build's weekly review words. Anything
      // new waits for "Send now".
      if (!rec?.live) return "skip";
      if (PARTS.every((p) => parts[p] === null)) return null;
      // Freeform work that went with her answers and has been deleted since: the day's answers
      // come out now (titles only; Send now puts the rest back), never waiting for a press.
      return hide || (await freeformGone()) ? await titlesOnly() : ((await earlierReview()) ?? "skip");
    }
    // A press: answers at once (after a Replace, only once sync has caught up).
    const due = !ctx.restoredUnpulled;
    const out: { summary: string; text: string }[] = [];
    const sentParts: SentDay["parts"] = {};
    for (const p of PARTS) {
      const v = parts[p];
      if (!v || v === "unknown") continue;
      // Never answers from a part that only partly opens.
      const full = due && !ticks[p] && !v.partial;
      const text = full ? v.note.full : v.note.titles;
      if (!text) continue;
      out.push({ summary: v.note.summary, text });
      sentParts[p] = full && v.note.full !== v.note.titles ? "answers" : "titles";
    }
    // One summary line first (titles only, kept on a private day), then the parts.
    // Whether with answers or titles only, every freeform title of the day is in it.
    const freeform = sentParts.exercise ? await freeformNow() : [];
    return out.length ? { note: dayNote(out), parts: sentParts, ...(freeform.length ? { freeform } : {}) } : null;
  };

  const first = await want();
  if (first === "skip") return;
  if (first === null) {
    // Nothing of the day is left (a card un-ticked, say): our row is marked deleted.
    if (!rec?.live) return;
    const r = await ctx.patchDay(await dayId(ctx.challengeId, date), { deleted_at: ctx.nowIso() });
    if (r.kind === "ok" || r.code === "no-row") {
      rec.live = false;
      delete sent.refused[date];
    } else sent.refused[date] = { hash: "gone", what: "hide" };
    await ctx.save();
    return;
  }
  const h = await ctx.hash(first.note);
  if (rec?.live && rec.hash === h) return;
  // Set aside until it changes or Send now; but hiding answers is tried again every run.
  if (sent.refused[date]?.hash === h && sent.refused[date].what !== "hide") return;
  const id = await dayId(ctx.challengeId, date);
  const record = async (w: { note: string; parts: SentDay["parts"]; freeform?: string[] }) => {
    ctx.days[date] = { hash: await ctx.hash(w.note), live: true, parts: w.parts, ...(w.freeform?.length ? { freeform: w.freeform } : {}) };
    delete sent.refused[date];
    await ctx.save();
  };
  const setAside = async (what: "copy" | "hide") => {
    sent.refused[date] = { hash: h, what };
    await ctx.save();
  };
  /**
   * Deleted in Together (by her, most likely): left alone from now on and counted in the box, like
   * a day she logged by hand (review I3). Answers that may be in it are taken out first: that
   * only removes text.
   */
  const leaveAlone = async (scrub: boolean) => {
    const t = scrub ? await titlesOnly() : null;
    if (t && t !== "skip") await ctx.patchDay(id, { note: t.note });
    delete ctx.days[date];
    (sent.byHand ??= {})[date] = true;
    delete sent.refused[date];
    await ctx.save();
  };

  if (rec) {
    // Our row is (or may be) there: its note is overwritten.
    const w = await want();
    if (w === "skip" || w === null) return; // changed meanwhile: next run
    // Its content is unknown while the overwrite is on its way (a reply lost: it may have gone in).
    const before: SentDay = { ...rec, parts: { ...rec.parts } };
    ctx.days[date] = { hash: "", live: true, parts: { exercise: "answers", checkin: "answers" } };
    await ctx.save();
    // Shown again: a row we marked deleted ourselves (a card un-ticked, Stop with removing).
    // Taken back to titles: may go to a deleted row (it only removes text). Anything else adds or
    // changes words, so only ever into a row that isn't deleted (review I3).
    const reviving = !before.live;
    const removal = !reviving && before.hash !== "" && PARTS.some((p) => before.parts[p] === "answers" && w.parts[p] !== "answers") && !PARTS.some((p) => w.parts[p] === "answers");
    const r = reviving
      ? await ctx.patchDay(id, { note: w.note, deleted_at: null })
      : await ctx.patchDay(id, { note: w.note }, { liveOnly: !removal });
    if (r.kind === "ok") return record(w);
    if (r.code !== "no-row") {
      ctx.days[date] = before; // refused: unchanged in Together
      return setAside(before.live && hasAnswers(before) ? "hide" : "copy");
    }
    if (!reviving && !removal && before.hash !== "") return leaveAlone(hasAnswers(before));
    // Never reached Together (a cut-off insert), or not there at all: inserted below.
    delete ctx.days[date];
  }
  if (constrained || ctx.mode === "hide") return; // only ever hidden: nothing new goes
  const w = await want();
  if (w === "skip" || w === null) return;
  // Written down before it goes (bug #49): if this request is cut off, it may still be in Together.
  ctx.days[date] = { hash: "", live: true, parts: { exercise: "answers", checkin: "answers" } };
  await ctx.save();
  ctx.writes++;
  const r = await ctx.call("POST", "challenge_days", { id, couple_id: ctx.auth.coupleId, challenge_id: ctx.challengeId, day: date, note: w.note });
  if (r.kind === "ok") return record(w);
  if (isDuplicate(r)) {
    // Ours from an earlier run (its content unknown), a day she logged by hand, or ours that she
    // deleted in Together: only a row of ours that isn't deleted is overwritten.
    const again = await want();
    if (again !== "skip" && again !== null) {
      const p = await ctx.patchDay(id, { note: again.note }, { liveOnly: true });
      if (p.kind === "ok") return record(again);
      if (p.code === "no-row") return leaveAlone(true); // hers, or deleted by her: left exactly as it is
    }
    return; // still recorded as maybe there: the next run overwrites it
  }
  delete ctx.days[date]; // refused: it never went in
  await setAside("copy");
}

/** Marks deleted every day whose note is unknown (a write cut off: it may hold answers). */
async function hideUnknownDays(ctx: Ctx): Promise<void> {
  for (const [date, d] of Object.entries(ctx.days)) {
    if (!d.live || d.hash !== "") continue;
    if (ctx.writes >= MAX_WRITES_PER_RUN) {
      ctx.sent.backlog = true;
      return;
    }
    const r = await ctx.patchDay(await dayId(ctx.challengeId, date), { deleted_at: ctx.nowIso() });
    if (r.kind === "ok" || r.code === "no-row") {
      d.live = false;
      delete ctx.sent.refused[date];
    } else ctx.sent.refused[date] = { hash: "gone", what: "hide" };
    await ctx.save();
  }
}

// ---- an earlier build's habits ---------------------------------------------------------------

const LEGACY_KINDS: Part[] = ["exercise", "checkin"];

/**
 * Marks what an earlier build made in Together deleted (its two habit to-dos, their tallies and
 * any tally that may have gone in), then forgets them. Safe to repeat: one already deleted counts
 * as done. Returns how many couldn't be (kept, and tried again next run or on Send now).
 */
async function cleanUpHabits(ctx: Ctx, force = false): Promise<number> {
  const { sent } = ctx;
  if (!sent.habits && !sent.tallies && !sent.maybe) return 0;
  if (sent.refused["habits"] && !ctx.env.retryRefused && !force) return 1;
  let failed = 0;
  // A tally already deleted (P0001 "stays undone") or not there counts as done.
  const tallyGone = async (id: string) => {
    const r = await ctx.patch("todo_events", `id=eq.${enc(id)}`, { deleted_at: ctx.nowIso() });
    return r.kind === "ok" || r.code === "P0001" || r.code === "no-row";
  };
  for (const [id] of Object.entries(sent.maybe ?? {})) {
    if (await tallyGone(id)) delete sent.maybe![id];
    else failed++;
    await ctx.save();
  }
  for (const [key, t] of Object.entries(sent.tallies ?? {})) {
    if (t.live && !(await tallyGone(await togetherId("tally", key, t.v)))) {
      failed++;
      continue;
    }
    delete sent.tallies![key];
    await ctx.save();
  }
  for (const kind of LEGACY_KINDS) {
    const h = sent.habits?.[kind];
    if (!h) continue;
    if (!h.deleted) {
      // By its fixed id. Deleting one already deleted is fine.
      const r = await ctx.patch("todos", `id=eq.${enc(await togetherId("habit", kind, 1))}`, { deleted_at: ctx.nowIso() });
      if (!(r.kind === "ok" || r.code === "no-row" || r.code === "P0001")) {
        failed++;
        continue;
      }
    }
    delete sent.habits![kind];
    await ctx.save();
  }
  if (failed === 0) {
    delete sent.habits;
    delete sent.tallies;
    delete sent.maybe;
    delete sent.refused["habits"];
  } else sent.refused["habits"] = { hash: "habits", what: "hide" };
  await ctx.save();
  return failed;
}

// ---- stop: mark everything deleted -------------------------------------------------------------

/**
 * Marks every day of ours in her challenge deleted (and anything an earlier build left). Never
 * the challenge, and never a day she logged by hand. Returns how many couldn't be.
 */
async function markAllDeleted(ctx: Ctx): Promise<number> {
  const { sent } = ctx;
  let failed = await cleanUpHabits(ctx, true);
  failed += await hideRoutineDays(ctx, { all: true }); // the daily log's days too
  const challengeId = sent.challenge?.id;
  for (const [date, d] of Object.entries(ctx.days)) {
    if (!d.live || !challengeId) continue;
    const r = await ctx.patchDay(await dayId(challengeId, date), { deleted_at: ctx.nowIso() });
    if (r.kind === "ok" || r.code === "no-row") d.live = false;
    else failed++;
    await ctx.save();
  }
  return failed;
}
