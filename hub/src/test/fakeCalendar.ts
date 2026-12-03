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
  pushed: Map<string, FakeEsmeEvent>;
  /** The stamp in each event's URL (its content when Esmeworld last wrote or saw it). */
  stamped: Map<string, string>;
  /** She changes an Esmeworld event in Calendar (her iPhone). */
  editInCalendar(key: string, p: Partial<FakeEsmeEvent>): void;
  /** Every write to the Esmeworld calendar (made, changed, re-stamped). */
  writes: number;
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
    writes: 0,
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
          const want = msg.events as (PushEvent & { write?: boolean })[];
          const remove = new Set((msg.remove as string[] | undefined) ?? []);
          let created = 0, updated = 0, removed = 0;
          const edited: unknown[] = [];
          // Only events of meetings she deleted go; nothing else is ever removed.
          for (const k of remove) if (cal.pushed.delete(k)) { cal.stamped.delete(k); removed++; cal.writes++; }
          for (const item of want) {
            const had = cal.pushed.get(item.key);
            if (!had) {
              const e = eventOf(item);
              cal.pushed.set(item.key, e);
              cal.stamped.set(item.key, contentOf(e));
              created++;
              cal.writes++;
              continue;
            }
            if (contentOf(had) !== cal.stamped.get(item.key)) {
              // She changed it in Calendar: left as she made it, handed back once, and re-stamped
              // as seen, so the next read is a no-op (as the Mac app does).
              edited.push({
                key: item.key, title: had.title, date: had.date, start: had.start,
                ...(had.end ? { end: had.end } : {}), ...(had.place ? { place: had.place } : {}),
                ...(had.allDay ? { allDay: true } : {}), ...(had.endNextDay ? { endNextDay: true } : {}),
              });
              cal.stamped.set(item.key, contentOf(had));
              cal.writes++;
              continue;
            }
            if (item.write === false) continue; // her meeting hasn't changed since the last push
            const e = eventOf(item);
            if (contentOf(e) === contentOf(had)) continue;
            cal.pushed.set(item.key, e);
            cal.stamped.set(item.key, contentOf(e));
            updated++;
            cal.writes++;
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

/** An event in the pretend Esmeworld calendar. */
export interface FakeEsmeEvent {
  key: string;
  title: string;
  date: string;
  start: string;
  end?: string;
  place?: string;
  allDay?: boolean;
  /** Its end is on a later day (the meeting can't hold that). */
  endNextDay?: boolean;
}

const eventOf = (e: PushEvent & { allDay?: boolean }): FakeEsmeEvent => ({
  key: e.key, title: e.title, date: e.date, start: e.allDay ? "00:00" : e.start,
  ...(e.end && !e.allDay ? { end: e.end } : {}), ...(e.place ? { place: e.place } : {}), ...(e.allDay ? { allDay: true } : {}),
});
const contentOf = (e: FakeEsmeEvent) =>
  JSON.stringify([e.title, e.date, e.start, e.end ?? null, e.place ?? null, e.allDay === true, e.endNextDay === true]);

export function removeFakeCalendar(): void {
  const w = window as unknown as { webkit?: { messageHandlers?: Record<string, unknown> } };
  if (w.webkit?.messageHandlers) delete w.webkit.messageHandlers.esmeworldCalendar;
}

/** A made-up event. */
export const fakeEvent = (n: number, p: Partial<CalEvent> = {}): CalEvent => ({
  eventId: `eid-${n}`, uid: `uid-${n}@example.invalid`, calendarId: "cal-home", calendarTitle: "Pretend Home", calendarSource: "iCloud", title: `Pretend event ${n}`,
  start: "2026-12-03T10:00:00-05:00", end: "2026-12-03T11:00:00-05:00", allDay: false, status: "confirmed", my: "none", recurring: false, ...p,
});
