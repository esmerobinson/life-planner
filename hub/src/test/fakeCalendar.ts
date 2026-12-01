// A pretend Mac calendar bridge (window.webkit.messageHandlers.esmeworldCalendar) for tests:
// made-up calendars and events only. It answers as mac/Esmeworld/main.swift CalendarBridge does
// and keeps the "Esmeworld" calendar's events it was pushed.

import type { CalEvent } from "../domain/calendarImport";
import type { PushEvent } from "../domain/calendarPush";

export interface FakeCalendar {
  access: "full" | "notDetermined" | "denied";
  /** What macOS answers when asked. */
  grant: "full" | "denied";
  calendars: { id: string; title: string; source: string; kind: string; writable: boolean; esmeworld: boolean }[];
  events: CalEvent[];
  /** The Esmeworld calendar's events, by key (as they are now). */
  pushed: Map<string, PushEvent>;
  /** What Esmeworld last wrote to each (the bridge's stamp in the event's URL). */
  stamped: Map<string, string>;
  /** She changes an Esmeworld event in Calendar (her iPhone). */
  editInCalendar(key: string, p: Partial<PushEvent>): void;
  calls: { action: string; [k: string]: unknown }[];
  opened: string[];
  failEvents: boolean;
  failPush: boolean;
}

export function installFakeCalendar(p: Partial<FakeCalendar> = {}): FakeCalendar {
  const cal: FakeCalendar = {
    access: "full",
    grant: "full",
    calendars: [
      { id: "cal-home", title: "Pretend Home", source: "iCloud", kind: "icloud", writable: true, esmeworld: false },
      { id: "cal-work", title: "Pretend Work", source: "Google", kind: "google", writable: true, esmeworld: false },
      { id: "cal-holidays", title: "Pretend Holidays", source: "Other", kind: "subscribed", writable: false, esmeworld: false },
      { id: "cal-esmeworld", title: "Esmeworld", source: "iCloud", kind: "icloud", writable: true, esmeworld: true },
    ],
    events: [],
    pushed: new Map(),
    stamped: new Map(),
    editInCalendar(key, p) {
      cal.pushed.set(key, { ...cal.pushed.get(key)!, ...p });
    },
    calls: [],
    opened: [],
    failEvents: false,
    failPush: false,
    ...p,
  };
  const handler = {
    async postMessage(msg: { action: string; [k: string]: unknown }) {
      cal.calls.push(msg);
      switch (msg.action) {
        case "status": return { access: cal.access };
        case "requestAccess":
          if (cal.access === "notDetermined") cal.access = cal.grant;
          return { access: cal.access };
        case "calendars": return { calendars: cal.access === "full" ? cal.calendars : [] };
        case "events": {
          if (cal.failEvents) return { error: "read" };
          const ids = new Set(msg.calendars as string[]);
          return { events: cal.events.filter((e) => ids.has(e.calendarId)) };
        }
        case "push": {
          if (cal.access !== "full") return { error: "access" };
          if (cal.failPush) return { error: "save" };
          const want = msg.events as PushEvent[];
          const remove = new Set((msg.remove as string[] | undefined) ?? []);
          const seen = (e: PushEvent) => JSON.stringify({ t: e.title, d: e.date, s: e.start, e: e.end ?? null, p: e.place ?? null });
          let created = 0, updated = 0, removed = 0;
          const edited: unknown[] = [];
          // Only events of meetings she deleted go; nothing else is ever removed.
          for (const k of remove) if (cal.pushed.delete(k)) { cal.stamped.delete(k); removed++; }
          for (const e of want) {
            const had = cal.pushed.get(e.key);
            if (!had) {
              created++;
              cal.pushed.set(e.key, e);
              cal.stamped.set(e.key, seen(e));
              continue;
            }
            if (seen(had) === seen(e)) { cal.stamped.set(e.key, seen(e)); continue; }
            if (seen(had) !== cal.stamped.get(e.key)) {
              // She changed it in Calendar: left as she made it, and handed back.
              edited.push({ key: had.key, title: had.title, date: had.date, start: had.start, ...(had.end ? { end: had.end } : {}), ...(had.place ? { place: had.place } : {}) });
              continue;
            }
            updated++;
            cal.pushed.set(e.key, e);
            cal.stamped.set(e.key, seen(e));
          }
          return { ok: true, created, updated, removed, edited };
        }
        case "openCalendar":
          cal.opened.push(String(msg.date));
          return { ok: true };
        default:
          throw new Error("unknown action");
      }
    },
  };
  const w = window as unknown as { webkit?: { messageHandlers?: Record<string, unknown> } };
  w.webkit = { ...(w.webkit ?? {}), messageHandlers: { ...(w.webkit?.messageHandlers ?? {}), esmeworldCalendar: handler } };
  return cal;
}

export function removeFakeCalendar(): void {
  const w = window as unknown as { webkit?: { messageHandlers?: Record<string, unknown> } };
  if (w.webkit?.messageHandlers) delete w.webkit.messageHandlers.esmeworldCalendar;
}

/** A made-up event. */
export const fakeEvent = (n: number, p: Partial<CalEvent> = {}): CalEvent => ({
  eventId: `eid-${n}`, uid: `uid-${n}@example.invalid`, calendarId: "cal-home", calendarTitle: "Pretend Home", calendarSource: "iCloud", title: `Pretend event ${n}`,
  start: "2026-12-03T10:00:00-05:00", end: "2026-12-03T11:00:00-05:00", allDay: false, status: "confirmed", my: "none", recurring: false, ...p,
});
