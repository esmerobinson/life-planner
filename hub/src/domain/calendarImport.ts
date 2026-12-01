// Apple Calendar in (Meetings Phase 2, 1 Dec 2026; design: meetings-design.md 4.3–4.7). What one
// read of her calendars (on the Mac, through EventKit: native/calendar.ts) changes in Esmeworld.
// Pure: data/calendarSync.ts reads, calls planImport and writes. Her decisions (25 Nov 2026):
// - an event she accepted or made goes straight in (a meeting that points at its calendar copy);
// - an invite she hasn't answered becomes a suggestion (Accept / Edit / Dismiss on Home);
// - cancelled in the calendar: the meeting shows it (struck through, Keep it), never removed;
// - gone without a cancellation: missing from GONE_AFTER_MISSES successful reads in a row, from a
//   calendar that still gave events, before it is "gone" (the meeting stays and asks "Still on?").
// One event = one row everywhere: its id comes from its iCalendar UID (the same in every calendar
// that shows it) and, for a repeating event, the occurrence (keyOf). One writer per row: only the
// Mac writes calendar copies; it makes a meeting or suggestion only when there is none (stamped 1,
// so any change of hers, on any device, always wins: data/calendarSync.ts).

import { addDays } from "./dates";
import { isMeetingLink } from "./meetings";
import { GONE_AFTER_MISSES, isInstant, MEETSRC_LIMITS, meetingIdOf, meetsrcTombstone, suggestionIdOf } from "./meetsrc";
import type { ISODate, Meeting, MeetSrc, Suggestion } from "./types";

/** Imported: from yesterday to this many days ahead (designer's call, design 4.3). */
export const IMPORT_DAYS = 30;
/** Read further ahead than imported, so an event moved a few weeks on isn't taken for gone. */
export const READ_DAYS = 90;
/** Calendar copies of events this many days past are emptied (design 4.3). */
export const KEEP_PAST_DAYS = 30;

/** PROVISIONAL WORDING: an event with no title. */
export const UNTITLED = "Untitled event";
/** PROVISIONAL WORDING: a suggestion's label for an invite. */
export const inviteLabel = (calendar: string) => `Invite · ${calendar}`.slice(0, 60);

/** One event as the Mac app hands it over (mac/Esmeworld/main.swift CalendarBridge), checked. */
export interface CalEvent {
  /** EventKit's own id on this Mac. */
  eventId: string;
  /** The iCalendar UID (the same for one event in every calendar), when it has one. */
  uid?: string;
  calendarId: string;
  calendarTitle: string;
  title: string;
  /** A moment with its offset, or "YYYY-MM-DD" when allDay. */
  start: string;
  end?: string;
  allDay: boolean;
  location?: string;
  /** A https address the event carries (its URL, or the first one in its notes). Never the notes. */
  link?: string;
  status: "none" | "confirmed" | "tentative" | "cancelled";
  /** Her answer: "organizer" when she made it, "none" when it has no attendees (her own event). */
  my: "accepted" | "declined" | "tentative" | "pending" | "unknown" | "organizer" | "none";
  recurring: boolean;
  /** A repeating event's occurrence: its original start (stable when one occurrence is moved). */
  occurrence?: string;
  people?: string[];
}

/** The keys made from an event on the Mac (hashes: data/calendarSync.ts eventKeys). */
export interface EventKeys {
  /** "ek-<32 hex>": one per event (per occurrence of a repeating one). */
  id: string;
  /** 16 hex: which calendar. */
  cal: string;
  /** 32 hex: the UID, hashed. */
  uidHash?: string;
}

/** What makes an event's id: its UID (else EventKit's own id) and, if it repeats, the occurrence. */
export function keySource(e: Pick<CalEvent, "uid" | "eventId" | "recurring" | "occurrence">): string {
  const base = e.uid ? `uid:${e.uid}` : `eid:${e.eventId}`;
  return e.recurring ? `${base}|${e.occurrence ?? ""}` : base;
}

const RESPONSE: Record<CalEvent["my"], MeetSrc["myResponse"]> = {
  accepted: "accepted", declined: "declined", tentative: "tentative", pending: "needsAction", unknown: "needsAction",
  organizer: "organizer", none: "organizer",
};

const cut = (s: string | undefined, max: number) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max).trim() : undefined;
};

/** The day of a calendar copy's start, as written (its own offset). */
export const srcDay = (startsAt: string): ISODate => startsAt.slice(0, 10) as ISODate;

/** The calendar copy an event makes (without stamps), or null when it can't be one. */
export function srcOf(e: CalEvent, k: EventKeys): MeetSrc | null {
  const when = e.allDay ? (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) : isInstant;
  if (!when(e.start) || (e.end !== undefined && !when(e.end))) return null;
  const location = cut(e.location, MEETSRC_LIMITS.place);
  // A location that is only an address on the web is the call's link, not somewhere to go.
  const locationLink = location && /^https:\/\/\S+$/.test(location) && isMeetingLink(location) ? location : undefined;
  const link = e.link && isMeetingLink(e.link) ? e.link : locationLink;
  const people = (e.people ?? []).map((p) => cut(p, MEETSRC_LIMITS.person)).filter((p): p is string => !!p).slice(0, MEETSRC_LIMITS.people);
  return {
    id: k.id, kind: "ek",
    status: e.status === "cancelled" ? "cancelled" : "confirmed",
    title: cut(e.title, MEETSRC_LIMITS.title) ?? UNTITLED,
    startsAt: e.start,
    ...(e.end !== undefined && e.end !== e.start ? { endsAt: e.end } : {}),
    ...(e.allDay ? { allDay: true } : {}),
    calendar: cut(e.calendarTitle, MEETSRC_LIMITS.calendar) ?? "Calendar",
    cal: k.cal,
    ...(k.uidHash ? { uidHash: k.uidHash } : {}),
    ...(location && !locationLink ? { place: location } : {}),
    ...(link ? { link } : {}),
    ...(people.length ? { people } : {}),
    myResponse: RESPONSE[e.my],
  };
}

/** The same content (stamps and the miss count aside). */
function sameContent(a: MeetSrc, b: MeetSrc): boolean {
  const strip = ({ updatedAt: _u, createdAt: _c, missed: _m, ...rest }: MeetSrc) => rest;
  const sa = strip(a) as Record<string, unknown>;
  const sb = strip(b) as Record<string, unknown>;
  const keys = new Set([...Object.keys(sa), ...Object.keys(sb)]);
  return [...keys].every((k) => JSON.stringify(sa[k]) === JSON.stringify(sb[k]));
}

const going = (s: MeetSrc) => s.status === "confirmed" && (s.myResponse === "accepted" || s.myResponse === "organizer");
const invited = (s: MeetSrc) => s.status === "confirmed" && (s.myResponse === "needsAction" || s.myResponse === "tentative");
/** When two calendars show one event: the one where she said yes wins, then her own, then the first. */
const rank = (s: MeetSrc) => (s.myResponse === "accepted" ? 0 : s.myResponse === "organizer" ? 1 : s.myResponse === "tentative" ? 2 : 3);

export interface ImportInput {
  /** The events read, each with its keys. */
  events: { event: CalEvent; keys: EventKeys }[];
  /** The calendars she reads from (EventKit ids) and the same, hashed (EventKeys.cal). */
  picked: ReadonlySet<string>;
  pickedCals: ReadonlySet<string>;
  /** The read covered these days (from yesterday). */
  from: ISODate;
  to: ISODate;
  /** Her calendar date today (the Mac's). */
  today: ISODate;
  /** Every calendar copy here (Apple's: kind "ek"). */
  existing: MeetSrc[];
  /** Ids of every meetings row and suggestions row here (any status). */
  meetingIds: ReadonlySet<string>;
  suggestionIds: ReadonlySet<string>;
}

export interface ImportPlan {
  /** Calendar copies to write (new, changed, missed, gone, emptied). */
  srcs: MeetSrc[];
  /** Meetings to make (only where none is here), stamped 1. */
  meetings: Meeting[];
  /** Suggestions to make (only where none is here), stamped 1. */
  suggestions: Suggestion[];
  /** How many events were read in each calendar (hashed key): a calendar with none never marks anything missed. */
  counts: Map<string, number>;
}

export function planImport(input: ImportInput): ImportPlan {
  const { today } = input;
  const importTo = addDays(today, IMPORT_DAYS);
  const yesterday = addDays(today, -1);
  const oldest = addDays(today, -KEEP_PAST_DAYS);
  const byId = new Map(input.existing.filter((s) => s.kind === "ek").map((s) => [s.id, s]));

  // One row per event: the same UID in two calendars is one meeting.
  const read = new Map<string, MeetSrc>();
  const counts = new Map<string, number>();
  for (const { event, keys } of input.events) {
    if (!input.picked.has(event.calendarId)) continue;
    counts.set(keys.cal, (counts.get(keys.cal) ?? 0) + 1);
    const src = srcOf(event, keys);
    if (!src) continue;
    const day = srcDay(src.startsAt);
    // Read for presence up to READ_DAYS; imported only up to IMPORT_DAYS (unless already here).
    if (day > importTo && !byId.has(src.id)) continue;
    const have = read.get(src.id);
    if (!have || rank(src) < rank(have)) read.set(src.id, src);
  }

  const srcs: MeetSrc[] = [];
  for (const src of read.values()) {
    const before = byId.get(src.id);
    if (srcDay(src.startsAt) < oldest) {
      if (before && before.status !== "purged") srcs.push(meetsrcTombstone(before));
      continue;
    }
    if (before && before.status !== "purged" && sameContent(before, src) && before.missed === undefined) continue;
    srcs.push({ ...src, createdAt: before?.createdAt ?? today });
  }

  // Not in this read.
  for (const before of byId.values()) {
    if (read.has(before.id) || before.status === "purged") continue;
    const day = srcDay(before.startsAt);
    const stillPicked = before.cal !== undefined && input.pickedCals.has(before.cal);
    if (!stillPicked || day < oldest) {
      // A calendar she no longer reads, or long past: emptied (her meeting rows stay; ticking the
      // calendar again brings them back, the ids being the same).
      srcs.push(meetsrcTombstone(before));
      continue;
    }
    // Missing only counts inside what was read, from a calendar that gave events this time.
    if (day < input.from || day > input.to || (counts.get(before.cal!) ?? 0) === 0 || before.status === "gone") continue;
    const missed = (before.missed ?? 0) + 1;
    srcs.push({ ...before, missed: Math.min(missed, MEETSRC_LIMITS.missed), ...(missed >= GONE_AFTER_MISSES ? { status: "gone" as const } : {}) });
  }

  // A meeting for each event she is going to, a suggestion for each invite (only where none is here).
  const meetings: Meeting[] = [];
  const suggestions: Suggestion[] = [];
  for (const src of read.values()) {
    const day = srcDay(src.startsAt);
    if (day < yesterday || day > importTo) continue;
    const meetingId = meetingIdOf(src.id);
    if (going(src) && !input.meetingIds.has(meetingId)) {
      meetings.push({ id: meetingId, src: { table: "meetsrc", id: src.id }, areaId: "admin", status: "on", createdAt: today, updatedAt: 1 } as Meeting);
    } else if (invited(src) && day >= today && !input.meetingIds.has(meetingId) && !input.suggestionIds.has(suggestionIdOf(src.id))) {
      suggestions.push({
        id: suggestionIdOf(src.id), kind: "new", via: "invite", status: "waiting", src: { table: "meetsrc", id: src.id },
        label: inviteLabel(src.calendar), createdAt: today, updatedAt: 1,
      });
    }
  }
  return { srcs, meetings, suggestions, counts };
}
