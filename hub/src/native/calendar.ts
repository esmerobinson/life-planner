// The Mac app's calendar bridge (Meetings Phase 2, 1 Dec 2026; mac/Esmeworld/main.swift
// CalendarBridge, "esmeworldCalendar"): Apple Calendar through EventKit. Reads events from the
// calendars she picks (Google accounts added to Apple Calendar too), keeps an "Esmeworld" calendar
// of the meetings made here, and opens Calendar on a day. Only the app's own page can call it, and
// it checks everything sent. Every answer is checked here too (a reply is never trusted). In a
// browser or on the iPhone there is no bridge: every call here is a no-op.

import type { CalEvent } from "../domain/calendarImport";
import type { PushEvent } from "../domain/calendarPush";
import type { ISODate } from "../domain/types";

export const CALENDAR_HANDLER = "esmeworldCalendar";
/** The Mac app tells the page that something changed in her calendars. */
export const CALENDAR_CHANGED_EVENT = "esmeworld-calendar-changed";

interface ReplyHandler {
  postMessage(message: unknown): Promise<unknown>;
}

function handler(): ReplyHandler | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { webkit?: { messageHandlers?: Record<string, ReplyHandler | undefined> } };
  return w.webkit?.messageHandlers?.[CALENDAR_HANDLER] ?? null;
}

/** True inside a Mac app that can read Apple Calendar. */
export function hasCalendarBridge(): boolean {
  return handler() !== null;
}

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown, max = 2000): string | undefined => (typeof v === "string" && v.length <= max ? v : undefined);

async function ask(message: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const h = handler();
  if (!h) return null;
  try {
    return obj(await h.postMessage(message));
  } catch {
    return null;
  }
}

/**
 * "full": she allowed it; "none": not asked yet; "denied": she said no (or it is restricted);
 * "write-only": macOS gave only adding (it can't read); "unavailable": not on the Mac;
 * "self-test": the Mac app's self-test (never asks).
 */
export type CalendarAccess = "full" | "none" | "denied" | "write-only" | "unavailable" | "self-test";

function accessOf(r: Record<string, unknown> | null): CalendarAccess {
  switch (r?.access) {
    case "full": return "full";
    case "notDetermined": return "none";
    case "denied": case "restricted": return "denied";
    case "writeOnly": return "write-only";
    case "selfTest": return "self-test";
    default: return "unavailable";
  }
}

export async function calendarAccess(): Promise<CalendarAccess> {
  return hasCalendarBridge() ? accessOf(await ask({ action: "status" })) : "unavailable";
}

/** macOS's own question, once (only while not yet asked). */
export async function askCalendarAccess(): Promise<CalendarAccess> {
  return hasCalendarBridge() ? accessOf(await ask({ action: "requestAccess" })) : "unavailable";
}

export interface CalendarInfo {
  id: string;
  title: string;
  /** Its account ("iCloud", "Google", "On My Mac"…). */
  source: string;
  /** "icloud" | "google" | "exchange" | "local" | "subscribed" | "birthdays" | "other". */
  kind: string;
  writable: boolean;
  /** Esmeworld's own calendar (never read: its events came from here). */
  esmeworld: boolean;
}

export async function listCalendars(): Promise<CalendarInfo[] | null> {
  const r = await ask({ action: "calendars" });
  if (!r || !Array.isArray(r.calendars)) return null;
  return r.calendars.flatMap((c): CalendarInfo[] => {
    const o = obj(c);
    const id = str(o?.id, 256);
    const title = str(o?.title, 200);
    if (!o || !id || title === undefined) return [];
    return [{ id, title, source: str(o.source, 200) ?? "", kind: str(o.kind, 20) ?? "other", writable: o.writable === true, esmeworld: o.esmeworld === true }];
  });
}

const MYS = ["accepted", "declined", "tentative", "pending", "unknown", "organizer", "none"] as const;
const STATUSES = ["none", "confirmed", "tentative", "cancelled"] as const;

/** One event from the bridge, checked (anything odd: left out). */
export function eventOf(v: unknown): CalEvent | null {
  const o = obj(v);
  if (!o) return null;
  const eventId = str(o.eventId, 512);
  const calendarId = str(o.calendarId, 256);
  const start = str(o.start, 40);
  if (!eventId || !calendarId || !start) return null;
  const my = MYS.includes(o.my as (typeof MYS)[number]) ? (o.my as CalEvent["my"]) : "none";
  const status = STATUSES.includes(o.status as (typeof STATUSES)[number]) ? (o.status as CalEvent["status"]) : "none";
  const people = Array.isArray(o.people) ? o.people.flatMap((p) => (typeof p === "string" && p.length <= 200 ? [p] : [])).slice(0, 8) : undefined;
  return {
    eventId, calendarId, start, my, status,
    calendarTitle: str(o.calendarTitle, 200) ?? "",
    ...(str(o.calendarSource, 200) ? { calendarSource: str(o.calendarSource, 200) } : {}),
    title: str(o.title, 1000) ?? "",
    allDay: o.allDay === true,
    recurring: o.recurring === true,
    ...(str(o.uid, 1024) ? { uid: str(o.uid, 1024) } : {}),
    ...(str(o.end, 40) ? { end: str(o.end, 40) } : {}),
    ...(str(o.location, 1000) ? { location: str(o.location, 1000) } : {}),
    ...(str(o.link) ? { link: str(o.link) } : {}),
    ...(str(o.occurrence, 40) ? { occurrence: str(o.occurrence, 40) } : {}),
    ...(people?.length ? { people } : {}),
  };
}

/** The events in her chosen calendars from `from`, over `days` days. Null when the read failed. */
export async function readEvents(from: ISODate, days: number, calendars: string[]): Promise<CalEvent[] | null> {
  const r = await ask({ action: "events", from, days, calendars });
  if (!r || !Array.isArray(r.events)) return null;
  return r.events.map(eventOf).filter((e): e is CalEvent => e !== null);
}

/** A change she made in Calendar to an Esmeworld event (her iPhone too): it becomes her change. */
export interface CalendarEdit {
  key: string;
  /** As she typed it (up to 500 characters; the meeting keeps 120). */
  title: string;
  date: ISODate;
  start: string;
  end?: string;
  place?: string;
  /** She made it all-day. */
  allDay?: boolean;
  /** Its end is on a later day than its start (the meeting keeps 23:59). */
  endNextDay?: boolean;
}

export type PushResult =
  | { kind: "ok"; created: number; updated: number; removed: number; edited: CalendarEdit[] }
  | { kind: "no-access" }
  | { kind: "error" }
  | { kind: "unavailable" };

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** One edit from the bridge, checked. */
export function editOf(v: unknown): CalendarEdit | null {
  const o = obj(v);
  const key = str(o?.key, 128);
  const title = str(o?.title, 500)?.trim();
  const date = str(o?.date, 10);
  const start = str(o?.start, 5);
  if (!o || !key || !title || !date || !DAY_RE.test(date) || !start || !HTTP_TIME(start)) return null;
  const end = str(o.end, 5);
  const place = str(o.place, 500)?.trim();
  return {
    key, title, date: date as ISODate, start, ...(end && HTTP_TIME(end) ? { end } : {}), ...(place ? { place } : {}),
    ...(o.allDay === true ? { allDay: true } : {}), ...(o.endNextDay === true ? { endNextDay: true } : {}),
  };
}
const HTTP_TIME = (t: string) => HHMM_RE.test(t);

/**
 * Makes the Esmeworld calendar hold these events over these days (made if missing), and removes the
 * events of `remove` (meetings she deleted). Never removes anything else. Events she changed in
 * Calendar are left as she made them and come back in `edited`.
 */
export async function pushEvents(from: ISODate, to: ISODate, events: (PushEvent & { write?: boolean })[], remove: string[] = []): Promise<PushResult> {
  if (!hasCalendarBridge()) return { kind: "unavailable" };
  const r = await ask({ action: "push", from, to, events, remove });
  if (!r) return { kind: "error" };
  if (r.error === "access") return { kind: "no-access" };
  if (r.ok !== true) return { kind: "error" };
  const n = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0);
  const edited = Array.isArray(r.edited) ? r.edited.map(editOf).filter((e): e is CalendarEdit => e !== null) : [];
  return { kind: "ok", created: n(r.created), updated: n(r.updated), removed: n(r.removed), edited };
}

/** On the Mac: Calendar opens on that day. False when it couldn't. */
export async function openCalendarOn(date: ISODate): Promise<boolean> {
  const r = await ask({ action: "openCalendar", date });
  return r?.ok === true;
}

/**
 * On the iPhone: a link that opens the Calendar app on that day (iOS's own calshow: address,
 * seconds since 1 January 2001). Not run on a phone in this session: see the build report.
 */
export function calshowLink(date: ISODate): string {
  const [y, m, d] = date.split("-").map(Number);
  const local = new Date(y!, m! - 1, d!, 9, 0, 0).getTime();
  return `calshow:${Math.round((local - Date.UTC(2001, 0, 1)) / 1000)}`;
}

/** This page is on an iPhone or iPad (where calshow: opens Calendar). */
export function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
