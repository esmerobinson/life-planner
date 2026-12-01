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
import { keySource, planImport, READ_DAYS, type CalEvent, type EventKeys } from "../domain/calendarImport";
import { pushPlan } from "../domain/calendarPush";
import type { ISODate, MeetSrc } from "../domain/types";
import {
  calendarAccess, CALENDAR_CHANGED_EVENT, hasCalendarBridge, listCalendars, pushEvents, readEvents, type CalendarAccess, type CalendarInfo,
} from "../native/calendar";

export const CALENDAR_SETTINGS_KEY = "esmeworld.calendars";
/** Every 15 minutes while the app is open (her brief, 1 Dec 2026). */
export const CALENDAR_INTERVAL_MS = 15 * 60_000;
/** Coming back to the app, or a change in Calendar: at most this often. */
export const CALENDAR_MIN_GAP_MS = 60_000;
/** A meeting changed here: the push waits this long for more changes. */
export const PUSH_DEBOUNCE_MS = 3_000;

export interface CalendarSettings {
  /** The calendars she reads from (EventKit ids). Absent until first chosen (then her usual ones). */
  picked?: string[];
  /** The last run, for the Calendars card. */
  last?: { at: number; ok: boolean; read?: number; pushed?: number; problem?: "access" | "read" | "push" };
}

export function loadCalendarSettings(): CalendarSettings {
  try {
    const raw = localStorage.getItem(CALENDAR_SETTINGS_KEY);
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
    const o = v as Record<string, unknown>;
    const picked = Array.isArray(o.picked) ? o.picked.filter((x): x is string => typeof x === "string").slice(0, 100) : undefined;
    const last = typeof o.last === "object" && o.last !== null ? (o.last as CalendarSettings["last"]) : undefined;
    return { ...(picked ? { picked } : {}), ...(last ? { last } : {}) };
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

/**
 * Her usual calendars, ticked the first time: the ones she can write to (her own iCloud, Google,
 * Exchange and On My Mac calendars). Birthdays, holidays and other subscribed (read-only) calendars
 * stay off unless she ticks them (design 4.7); Esmeworld's own calendar is never read.
 */
export function defaultPicks(calendars: CalendarInfo[]): string[] {
  return calendars.filter((c) => c.writable && !c.esmeworld && c.kind !== "subscribed" && c.kind !== "birthdays").map((c) => c.id);
}

/** The calendars she reads from now (her choice, else her usual ones), never Esmeworld's own. */
export function pickedOf(settings: CalendarSettings, calendars: CalendarInfo[]): string[] {
  const own = new Set(calendars.filter((c) => !c.esmeworld).map((c) => c.id));
  return (settings.picked ?? defaultPicks(calendars)).filter((id) => own.has(id));
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** An event's keys (hashes, so no calendar id or UID is ever synced as it is). */
export async function eventKeys(e: CalEvent): Promise<EventKeys> {
  const [id, cal, uid] = await Promise.all([
    sha256Hex(`esmeworld-event|${keySource(e)}`),
    calKeyOf(e.calendarId),
    e.uid ? sha256Hex(`esmeworld-uid|${e.uid}`) : Promise.resolve(undefined),
  ]);
  return { id: `ek-${id.slice(0, 32)}`, cal, ...(uid ? { uidHash: uid.slice(0, 32) } : {}) };
}

/** A calendar's key (16 hex). */
export async function calKeyOf(calendarId: string): Promise<string> {
  return (await sha256Hex(`esmeworld-cal|${calendarId}`)).slice(0, 16);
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

/** Reads her calendars and brings Esmeworld up to date (step 1). */
export async function importCalendars(now = new Date()): Promise<CalendarRun> {
  const access = await calendarAccess();
  if (access !== "full") return { kind: "no-access", access };
  const calendars = await listCalendars();
  if (!calendars) return { kind: "error", problem: "read" };
  const settings = loadCalendarSettings();
  const picked = pickedOf(settings, calendars);
  if (settings.picked === undefined) saveCalendarSettings({ ...settings, picked });
  const today = calendarToday(now);
  const from = addDays(today, -1);
  const to = addDays(today, READ_DAYS);
  const events = picked.length ? await readEvents(from, READ_DAYS + 2, picked) : [];
  if (!events) return { kind: "error", problem: "read" };
  const keyed = await Promise.all(events.map(async (event) => ({ event, keys: await eventKeys(event) })));
  const pickedCals = new Set(await Promise.all(picked.map(calKeyOf)));
  const [existing, meetingIds, suggestionIds] = await Promise.all([
    db.meetsrc.where("id").startsWith("ek-").toArray() as Promise<MeetSrc[]>,
    db.meetings.toCollection().primaryKeys(),
    db.suggestions.toCollection().primaryKeys(),
  ]);
  const plan = planImport({
    events: keyed, picked: new Set(picked), pickedCals, from, to, today, existing,
    meetingIds: new Set(meetingIds), suggestionIds: new Set(suggestionIds),
  });
  const { made, suggested } = await applyPlan(plan);
  return { kind: "ok", read: events.length, written: plan.srcs.length, made, suggested };
}

/** The meetings to push now, and their signature (a push is skipped when it hasn't changed). */
async function currentPush(now: Date) {
  const plan = pushPlan(await db.meetings.toArray(), calendarToday(now));
  return { plan, signature: JSON.stringify(plan) };
}

/** Makes the Esmeworld calendar hold the meetings made here (step 2). */
export async function pushCalendar(now = new Date()): Promise<{ ok: boolean; pushed: number; signature: string }> {
  const { plan, signature } = await currentPush(now);
  const r = await pushEvents(plan.from, plan.to, plan.events);
  return { ok: r.kind === "ok", pushed: plan.events.length, signature };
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

/** The push alone, only when the meetings to push changed since the last one. */
export async function pushIfChanged(now = new Date()): Promise<boolean> {
  if ((await calendarAccess()) !== "full") return false;
  const { signature } = await currentPush(now);
  if (signature === lastPushSignature) return false;
  const r = await pushCalendar(now);
  if (r.ok) lastPushSignature = r.signature;
  return r.ok;
}

/** For tests: forget the last push. */
export function resetCalendarSyncForTests(): void {
  lastPushSignature = null;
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
  pushSoon(): void {
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      if (this.running) return; // the run in flight pushes too
      void this.push().catch(() => false);
    }, PUSH_DEBOUNCE_MS);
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
