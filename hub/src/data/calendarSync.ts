// Apple Calendar, in and out, on the Mac (Meetings Phase 2, 1 Dec 2026). One run:
//  1. read the events of the calendars she picked (native/calendar.ts readEvents), from yesterday
//     READ_DAYS ahead, and bring Esmeworld up to date (domain/calendarImport.ts planImport): calendar
//     copies (only this Mac writes them), and a meeting or a suggestion for each new event;
//  2. make the "Esmeworld" calendar hold the meetings made here (domain/calendarPush.ts).
// The phone never runs this: it sees what the Mac imported through normal sync.
// When (CalendarRunner): on launch, when the app comes back, every 15 minutes while open, soon after
// macOS says her calendars changed; and the push alone soon after a meeting changes here or arrives
// by sync, when the meetings to push differ from the last push.
// Which calendars she reads is this Mac's own setting (localStorage): calendar ids mean nothing on
// another device.

import { keepOwnStamps, onLocalWrite } from "./changeTracking";
import { db } from "./db";
import { addDays } from "../domain/dates";
import { keySource, planImport, READ_DAYS, stableCalendarKey, type CalEvent, type EventKeys } from "../domain/calendarImport";
import { pushPlan, type PushEvent } from "../domain/calendarPush";
import type { ISODate, Meeting, MeetSrc } from "../domain/types";
import {
  calendarAccess, CALENDAR_CHANGED_EVENT, hasCalendarBridge, listCalendars, pushEvents, readEvents, type CalendarAccess, type CalendarEdit,
  type CalendarInfo,
} from "../native/calendar";

export const CALENDAR_SETTINGS_KEY = "esmeworld.calendars";
/** Every 15 minutes while the app is open (her brief, 1 Dec 2026). */
export const CALENDAR_INTERVAL_MS = 15 * 60_000;
/** Coming back to the app, or a change in Calendar: at most this often. */
export const CALENDAR_MIN_GAP_MS = 60_000;
/** A meeting changed here: the push waits this long for more changes. */
export const PUSH_DEBOUNCE_MS = 3_000;

/**
 * Her choices on this Mac, by each calendar's STABLE key (its account and name: review I2, as
 * EventKit's own id can change, and another Mac has other ids). A calendar she hasn't chosen
 * either way follows the usual rule (defaultPick), so a calendar added later is read too (M13).
 */
export interface CalendarSettings {
  /** Calendars she ticked that aren't usual (a holidays calendar…). */
  on?: string[];
  /** Calendars she unticked: only their copies are ever emptied. */
  off?: string[];
  /** Calendars private on Due by default (Due sees "Meeting"). Off unless she ticks it. */
  private?: string[];
  /** The last run, for the Calendars card. */
  last?: { at: number; ok: boolean; read?: number; pushed?: number; problem?: "access" | "read" | "push" };
}

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length <= 600).slice(0, 200) : undefined);

export function loadCalendarSettings(): CalendarSettings {
  try {
    const raw = localStorage.getItem(CALENDAR_SETTINGS_KEY);
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
    const o = v as Record<string, unknown>;
    const out: CalendarSettings = {};
    for (const k of ["on", "off", "private"] as const) {
      const list = strings(o[k]);
      if (list) out[k] = list;
    }
    if (typeof o.last === "object" && o.last !== null) out.last = o.last as CalendarSettings["last"];
    return out;
  } catch {
    return {};
  }
}

export function saveCalendarSettings(s: CalendarSettings): void {
  try {
    localStorage.setItem(CALENDAR_SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // never fatal: the choice is asked again
  }
}

/** A calendar's stable key (account and name). */
export const keyOfCalendar = (c: Pick<CalendarInfo, "source" | "title">) => stableCalendarKey(c.source, c.title);

/**
 * Her usual calendars: the ones she can write to (her own iCloud, Google, Exchange and On My Mac
 * calendars). Birthdays, holidays and other subscribed (read-only) calendars stay off unless she
 * ticks them (design 4.7); Esmeworld's own calendar is never read.
 */
export const defaultPick = (c: CalendarInfo) => c.writable && !c.esmeworld && c.kind !== "subscribed" && c.kind !== "birthdays";

/** The usual calendars' ids. */
export function defaultPicks(calendars: CalendarInfo[]): string[] {
  return calendars.filter(defaultPick).map((c) => c.id);
}

/** The calendars she reads from now (EventKit ids), never Esmeworld's own. */
export function pickedOf(settings: CalendarSettings, calendars: CalendarInfo[]): string[] {
  const on = new Set(settings.on ?? []);
  const off = new Set(settings.off ?? []);
  return calendars
    .filter((c) => !c.esmeworld && (on.has(keyOfCalendar(c)) || (defaultPick(c) && !off.has(keyOfCalendar(c)))))
    .map((c) => c.id);
}

/** She ticks or unticks a calendar on the Calendars card. */
export function setCalendarPicked(c: CalendarInfo, picked: boolean): CalendarSettings {
  const s = loadCalendarSettings();
  const key = keyOfCalendar(c);
  const on = (s.on ?? []).filter((k) => k !== key);
  const off = (s.off ?? []).filter((k) => k !== key);
  if (picked && !defaultPick(c)) on.push(key);
  if (!picked) off.push(key);
  const next = { ...s, on, off };
  saveCalendarSettings(next);
  return next;
}

/** She makes a calendar private on Due by default (or not). */
export function setCalendarPrivate(c: CalendarInfo, priv: boolean): CalendarSettings {
  const s = loadCalendarSettings();
  const key = keyOfCalendar(c);
  const list = (s.private ?? []).filter((k) => k !== key);
  if (priv) list.push(key);
  const next = { ...s, private: list };
  saveCalendarSettings(next);
  return next;
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** An event's keys (hashes, so no calendar id or UID is ever synced as it is). */
export async function eventKeys(e: CalEvent): Promise<EventKeys> {
  const [id, cal, uid] = await Promise.all([
    sha256Hex(`esmeworld-event|${keySource(e)}`),
    calKeyOf(stableCalendarKey(e.calendarSource, e.calendarTitle)),
    e.uid ? sha256Hex(`esmeworld-uid|${e.uid}`) : Promise.resolve(undefined),
  ]);
  return { id: `ek-${id.slice(0, 32)}`, cal, ...(uid ? { uidHash: uid.slice(0, 32) } : {}) };
}

/** A calendar's key (16 hex), from its stable key (account and name), so the same on every Mac. */
export async function calKeyOf(stableKey: string): Promise<string> {
  return (await sha256Hex(`esmeworld-cal|${stableKey}`)).slice(0, 16);
}

/** Her calendar date on this Mac (not the 3am day: calendars go by the clock). */
export function calendarToday(now = new Date()): ISODate {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}` as ISODate;
}

export type CalendarRun =
  | { kind: "ok"; read: number; written: number; made: number; suggested: number; pushed?: number }
  | { kind: "no-access"; access: CalendarAccess }
  | { kind: "error"; problem: "read" | "push" };

/** Applies an import plan: calendar copies as usual; new meetings and suggestions only where none is here, stamped 1. */
async function applyPlan(plan: ReturnType<typeof planImport>): Promise<{ made: number; suggested: number }> {
  if (plan.srcs.length) await db.transaction("rw", db.meetsrc, () => db.meetsrc.bulkPut(plan.srcs));
  if (!plan.meetings.length && !plan.suggestions.length) return { made: 0, suggested: 0 };
  return db.transaction("rw", db.meetings, db.suggestions, async () => {
    // Their own stamp (1): any change she made on any device is newer, so it always wins on the server.
    keepOwnStamps();
    const haveM = new Set(await db.meetings.where("id").anyOf(plan.meetings.map((m) => m.id)).primaryKeys());
    const haveS = new Set(await db.suggestions.where("id").anyOf(plan.suggestions.map((s) => s.id)).primaryKeys());
    const meetings = plan.meetings.filter((m) => !haveM.has(m.id));
    const suggestions = plan.suggestions.filter((s) => !haveS.has(s.id));
    if (meetings.length) await db.meetings.bulkAdd(meetings);
    if (suggestions.length) await db.suggestions.bulkAdd(suggestions);
    return { made: meetings.length, suggested: suggestions.length };
  });
}

/**
 * Places she has switched to in person (lower-case): an imported meeting whose How she set to in
 * person herself. An event there is in person too, even a room. Typed meetings never count: they
 * are in person by default, so a typed "Room 4.02" would bring room alerts back (re-review R-M8).
 */
export function knownPlacesOf(meetings: Meeting[], srcs: MeetSrc[]): Set<string> {
  const byId = new Map(srcs.map((s) => [s.id, s]));
  const out = new Set<string>();
  for (const m of meetings) {
    if (m.status === "purged" || m.how !== "in-person" || !m.src) continue;
    const place = m.place ?? byId.get(m.src.id)?.place;
    if (place?.trim()) out.add(place.trim().toLowerCase());
  }
  return out;
}

/** Reads her calendars and brings Esmeworld up to date (step 1). */
export async function importCalendars(now = new Date()): Promise<CalendarRun> {
  const access = await calendarAccess();
  if (access !== "full") return { kind: "no-access", access };
  const calendars = await listCalendars();
  if (!calendars) return { kind: "error", problem: "read" };
  const settings = loadCalendarSettings();
  const picked = pickedOf(settings, calendars);
  const today = calendarToday(now);
  const from = addDays(today, -1);
  const to = addDays(today, READ_DAYS);
  const events = picked.length ? await readEvents(from, READ_DAYS + 2, picked) : [];
  if (!events) return { kind: "error", problem: "read" };
  const keyed = await Promise.all(events.map(async (event) => ({ event, keys: await eventKeys(event) })));
  const hashAll = (keys: string[]) => Promise.all(keys.map(calKeyOf)).then((h) => new Set(h));
  const byId = new Map(calendars.map((c) => [c.id, c]));
  const [pickedCals, unpickedCals, privateCals] = await Promise.all([
    hashAll(picked.map((id) => keyOfCalendar(byId.get(id)!))),
    hashAll(settings.off ?? []),
    hashAll(settings.private ?? []),
  ]);
  const [existing, meetingRows, suggestionIds] = await Promise.all([
    db.meetsrc.where("id").startsWith("ek-").toArray() as Promise<MeetSrc[]>,
    db.meetings.toArray(),
    db.suggestions.toCollection().primaryKeys(),
  ]);
  const plan = planImport({
    events: keyed, picked: new Set(picked), pickedCals, unpickedCals, privateCals, from, to, today, existing,
    knownPlaces: knownPlacesOf(meetingRows, existing),
    meetingIds: new Set(meetingRows.map((m) => m.id)), suggestionIds: new Set(suggestionIds),
  });
  const { made, suggested } = await applyPlan(plan);
  return { kind: "ok", read: events.length, written: plan.srcs.length, made, suggested };
}

/**
 * A device may remove events only once it has every meeting the server has (review I6): after a
 * whole sync pull, or when it doesn't sync at all. A fresh Mac, or one waiting for its passphrase,
 * never removes anything.
 */
async function mayRemove(): Promise<boolean> {
  const server = (await db.syncMeta.get("serverUrl"))?.value;
  if (!server) return true;
  return (await db.syncMeta.get("firstPullDone"))?.value === true;
}

/** What the Mac last pushed for each meeting, and when it wrote each (this Mac's own record). */
export const PUSH_STATE_KEY = "esmeworld.calendarPush";
/** Hard limits on writes to one Esmeworld event (re-review R-C1): never a loop. */
export const PUSH_MIN_GAP_MS = 60_000;
export const PUSH_MAX_A_DAY = 20;

interface PushState {
  /** Per meeting: the fingerprint of what Esmeworld last wrote (or took from Calendar). */
  fp: Record<string, string>;
  /** Per meeting: when Esmeworld wrote its event (ms), the last day's only. */
  writes: Record<string, number[]>;
}

function loadPushState(): PushState {
  try {
    const v = JSON.parse(localStorage.getItem(PUSH_STATE_KEY) ?? "{}") as Partial<PushState>;
    return { fp: typeof v.fp === "object" && v.fp ? v.fp : {}, writes: typeof v.writes === "object" && v.writes ? v.writes : {} };
  } catch {
    return { fp: {}, writes: {} };
  }
}

function savePushState(s: PushState): void {
  try {
    localStorage.setItem(PUSH_STATE_KEY, JSON.stringify(s));
  } catch {
    // never fatal: at worst one more write
  }
}

const fingerprint = (e: PushEvent) => JSON.stringify(e);

/** The meetings to push now, and their signature (a push is skipped when it hasn't changed). */
async function currentPush(now: Date) {
  const plan = pushPlan(await db.meetings.toArray(), calendarToday(now));
  const remove = (await mayRemove()) ? plan.remove : [];
  const state = loadPushState();
  // Her meeting changed since the last push (or was never pushed): only then is its event written.
  const pending = plan.events.filter((e) => state.fp[e.key] !== fingerprint(e)).map((e) => e.key);
  return { plan, remove, pending, signature: JSON.stringify({ events: plan.events, remove }) };
}

/**
 * Her change in Calendar, as a meeting can hold it (both sides normalised the same way: re-review
 * R-C1): the title cut to 120, the place to 200; all-day as all-day; an end on a later day clamped
 * to 23:59; an end not after the start dropped.
 */
export function normaliseEdit(e: CalendarEdit): Pick<Meeting, "title" | "date" | "start"> & Partial<Pick<Meeting, "end" | "place" | "allDay">> {
  const title = e.title.trim().slice(0, 120).trim();
  const place = e.place?.trim().slice(0, 200).trim();
  if (e.allDay) return { title, date: e.date, start: "00:00", allDay: true, ...(place ? { place } : {}) };
  const end = e.endNextDay ? "23:59" : e.end && e.end > e.start ? e.end : undefined;
  return { title, date: e.date, start: e.start, ...(end && end > e.start ? { end } : {}), ...(place ? { place } : {}) };
}

/**
 * Her changes in Calendar to Esmeworld events (her iPhone too) become her changes to the meetings
 * (review I6), normalised (normaliseEdit). A meeting already as she made it is not written again
 * (re-review R-C1). Only for a meeting made here that is on. Returns the meetings changed.
 */
export async function applyCalendarEdits(edits: CalendarEdit[], _today: ISODate): Promise<string[]> {
  const changed: string[] = [];
  for (const e of edits) {
    const next = normaliseEdit(e);
    if (!next.title) continue;
    const done = await db.transaction("rw", db.meetings, async () => {
      const m = await db.meetings.get(e.key);
      if (!m || m.src || m.status !== "on") return false;
      const fields = ["title", "date", "start", "end", "place", "allDay"] as const;
      const want = { ...next, allDay: next.allDay === true ? true : undefined, place: next.place ?? (m.how === "in-person" ? undefined : m.place) };
      if (fields.every((k) => (m[k] ?? undefined) === (want[k] ?? undefined))) return false;
      const { updatedAt: _u, ...rest } = m;
      const row: Record<string, unknown> = { ...rest };
      for (const k of fields) {
        if (want[k] === undefined) delete row[k];
        else row[k] = want[k];
      }
      await db.meetings.put(row as unknown as Meeting);
      return true;
    });
    if (done) changed.push(e.key);
  }
  return changed;
}

/**
 * Makes the Esmeworld calendar hold the meetings made here (step 2). An event is written only
 * when HER meeting changed since the last push (a stored fingerprint), at most once a minute and
 * 20 times a day per event (logged); never because of a change that came from Calendar.
 */
export async function pushCalendar(now = new Date()): Promise<{ ok: boolean; pushed: number; edited: number; signature: string }> {
  const { plan, remove, pending } = await currentPush(now);
  const state = loadPushState();
  const t = now.getTime();
  const allowed = new Set<string>();
  retryPushAfterMs = null;
  // Write times later than now (the Mac's clock went back: fix round 3, F-I1) are forgotten:
  // only real past writes count, so a held change never waits days, and nothing spins.
  for (const key of Object.keys(state.writes)) state.writes[key] = state.writes[key]!.filter((w) => w <= t && t - w < 86_400_000);
  for (const key of pending) {
    const recent = state.writes[key] ?? [];
    if (recent.length >= PUSH_MAX_A_DAY) {
      console.warn("calendar_push_rate_limit");
      continue; // the day's limit: it waits for tomorrow (or the next 15-minute run after)
    }
    const last = Math.max(-Infinity, ...recent);
    if (t - last < PUSH_MIN_GAP_MS) {
      console.warn("calendar_push_rate_limit");
      // Held by the one-a-minute limit: the runner tries again once it has passed.
      retryPushAfterMs = clampPushDelay(Math.max(retryPushAfterMs ?? 0, PUSH_MIN_GAP_MS - (t - last) + 1000));
      continue;
    }
    allowed.add(key);
  }
  const r = await pushEvents(plan.from, plan.to, plan.events.map((e) => ({ ...e, write: allowed.has(e.key) })), remove);
  if (r.kind !== "ok") return { ok: false, pushed: plan.events.length, edited: 0, signature: "" };
  const handedBack = new Set(r.edited.map((e) => e.key));
  for (const e of plan.events) {
    if (!allowed.has(e.key) || handedBack.has(e.key)) continue;
    state.fp[e.key] = fingerprint(e);
    state.writes[e.key] = [...(state.writes[e.key] ?? []), t];
  }
  const changed = r.edited.length ? await applyCalendarEdits(r.edited, calendarToday(now)) : [];
  // Her Calendar edits are in the meetings now, and the events already show them: never pushed back.
  const after = await currentPush(now);
  for (const e of after.plan.events) if (handedBack.has(e.key)) state.fp[e.key] = fingerprint(e);
  for (const key of Object.keys(state.fp)) if (!after.plan.events.some((e) => e.key === key)) delete state.fp[key];
  savePushState(state);
  return { ok: true, pushed: plan.events.length, edited: changed.length, signature: after.signature };
}

/** One whole run (import, then push). Never throws. */
export async function runCalendarSync(now = new Date()): Promise<CalendarRun> {
  let result: CalendarRun;
  try {
    result = await importCalendars(now);
  } catch {
    result = { kind: "error", problem: "read" };
  }
  if (result.kind === "no-access") {
    saveCalendarSettings({ ...loadCalendarSettings(), last: { at: now.getTime(), ok: false, problem: "access" } });
    return result;
  }
  let pushed: Awaited<ReturnType<typeof pushCalendar>> | null = null;
  try {
    pushed = await pushCalendar(now);
  } catch {
    pushed = null;
  }
  const pushOk = pushed?.ok === true;
  if (pushOk) lastPushSignature = pushed!.signature;
  const ok = result.kind === "ok" && pushOk;
  saveCalendarSettings({
    ...loadCalendarSettings(),
    last: {
      at: now.getTime(), ok, ...(result.kind === "ok" ? { read: result.read } : {}), ...(pushed ? { pushed: pushed.pushed } : {}),
      ...(ok ? {} : { problem: result.kind === "error" ? result.problem : "push" }),
    },
  });
  if (result.kind === "ok" && !pushOk) return { kind: "error", problem: "push" };
  return result.kind === "ok" ? { ...result, ...(pushed ? { pushed: pushed.pushed } : {}) } : result;
}

/** The last push's signature (this page's): a push with the same meetings is skipped. */
let lastPushSignature: string | null = null;
/** A write held by the one-a-minute limit: try again after this long (the runner does). */
let retryPushAfterMs: number | null = null;
export const pushRetryAfterMs = () => retryPushAfterMs;
/** For tests: as if a push had been held this long. */
export function forcePushRetryForTests(ms: number | null): void {
  retryPushAfterMs = ms;
}

/**
 * A push timer's wait: never negative, never more than the one-a-minute limit plus a second
 * (fix round 3, F-I1: a wait over 2^31 ms runs at once in browsers, which would spin).
 */
export function clampPushDelay(ms: number): number {
  if (!Number.isFinite(ms)) return 1_000;
  return Math.min(Math.max(Math.round(ms), 1_000), PUSH_MIN_GAP_MS + 1_000);
}

/** The push alone, only when the meetings to push changed since the last one. */
export async function pushIfChanged(now = new Date()): Promise<boolean> {
  if ((await calendarAccess()) !== "full") return false;
  const { signature, pending } = await currentPush(now);
  if (signature === lastPushSignature && pending.length === 0) return false;
  const r = await pushCalendar(now);
  if (r.ok) lastPushSignature = r.signature;
  return r.ok;
}

/** For tests: forget the last push. */
export function resetCalendarSyncForTests(): void {
  lastPushSignature = null;
  try {
    localStorage.removeItem(PUSH_STATE_KEY);
  } catch {
    // nothing to forget
  }
}

/** The parts of the sync controller the runner watches. */
export interface SyncWatch {
  getState(): { status: string; lastSyncedAt: number | null };
  subscribe(fn: () => void): () => void;
}

/**
 * When calendar runs happen, on the Mac only (does nothing without the bridge). One run at a time;
 * a run asked for during one happens once it ends. Holds the last outcome for the screens.
 */
export class CalendarRunner {
  private running: Promise<CalendarRun> | null = null;
  private again = false;
  private lastStart = -Infinity;
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private changedTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<() => void>();
  last: CalendarRun | null = null;

  constructor(
    private readonly run: () => Promise<CalendarRun> = () => runCalendarSync(),
    private readonly push: () => Promise<boolean> = () => pushIfChanged(),
    private readonly clock: () => number = () => Date.now(),
  ) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** A whole run now (Check now, launch, the timer). */
  runNow(): Promise<CalendarRun> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.lastStart = this.clock();
    const p = (async () => {
      let out: CalendarRun;
      try {
        out = await this.run();
      } catch {
        out = { kind: "error", problem: "read" };
      }
      this.last = out;
      this.listeners.forEach((fn) => fn());
      return out;
    })();
    this.running = p;
    void p.finally(() => {
      this.running = null;
      if (this.again) {
        this.again = false;
        void this.runNow();
      }
    });
    return p;
  }

  /** At most once a minute (coming back to the app, a change in Calendar). */
  runSoon(): void {
    if (this.clock() - this.lastStart < CALENDAR_MIN_GAP_MS) return;
    void this.runNow();
  }

  /** A meeting changed here or arrived by sync: push soon (only if the meetings to push changed). */
  pushSoon(delay = PUSH_DEBOUNCE_MS): void {
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      if (this.running) return; // the run in flight pushes too
      void this.push()
        .catch(() => false)
        .then(() => {
          // A write held by the one-a-minute limit goes once that minute has passed (only that limit:
          // the day's limit never retries by itself).
          const retry = pushRetryAfterMs();
          if (retry !== null) this.pushSoon(clampPushDelay(retry));
        });
    }, clampPushDelay(delay));
  }

  /** Starts watching (the Mac only). Returns the stop. */
  start(sync?: SyncWatch): () => void {
    if (!hasCalendarBridge()) return () => undefined;
    void this.runNow(); // launch
    const timer = setInterval(() => void this.runNow(), CALENDAR_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") this.runSoon();
    };
    const onChanged = () => {
      if (this.changedTimer) clearTimeout(this.changedTimer);
      this.changedTimer = setTimeout(() => {
        this.changedTimer = null;
        this.runSoon();
      }, PUSH_DEBOUNCE_MS);
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener(CALENDAR_CHANGED_EVENT, onChanged);
    const offWrite = onLocalWrite(db, () => this.pushSoon());
    let seen = sync?.getState().lastSyncedAt ?? null;
    const offSync = sync?.subscribe(() => {
      const s = sync.getState();
      if (s.status === "syncing" || s.lastSyncedAt === seen) return;
      seen = s.lastSyncedAt;
      this.pushSoon(); // a meeting added on her phone reaches the Esmeworld calendar
    });
    return () => {
      clearInterval(timer);
      if (this.pushTimer) clearTimeout(this.pushTimer);
      if (this.changedTimer) clearTimeout(this.changedTimer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener(CALENDAR_CHANGED_EVENT, onChanged);
      offWrite();
      offSync?.();
    };
  }
}

export const calendarRunner = new CalendarRunner();
