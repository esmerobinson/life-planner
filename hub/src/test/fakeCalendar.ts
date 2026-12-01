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
  /** The Esmeworld calendar's events, by key. */
  pushed: Map<string, PushEvent>;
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
          let created = 0, updated = 0, removed = 0;
          const keys = new Set(want.map((e) => e.key));
          for (const k of [...cal.pushed.keys()]) if (!keys.has(k)) { cal.pushed.delete(k); removed++; }
          for (const e of want) {
            const had = cal.pushed.get(e.key);
            if (!had) created++;
            else if (JSON.stringify(had) !== JSON.stringify(e)) updated++;
            cal.pushed.set(e.key, e);
          }
          return { ok: true, created, updated, removed };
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
  eventId: `eid-${n}`, uid: `uid-${n}@example.invalid`, calendarId: "cal-home", calendarTitle: "Pretend Home", title: `Pretend event ${n}`,
  start: "2026-12-03T10:00:00-05:00", end: "2026-12-03T11:00:00-05:00", allDay: false, status: "confirmed", my: "none", recurring: false, ...p,
});
