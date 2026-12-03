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
  /** Its account's name ("iCloud", a Google address): with the title, a calendar's stable key. */
  calendarSource?: string;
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

/**
 * What makes an event's id: its UID (else EventKit's own id) and, if it repeats, the occurrence,
 * always as the UTC moment (review I1: never the Mac's own offset, so travelling changes nothing).
 * An all-day occurrence is its day.
 */
export function keySource(e: Pick<CalEvent, "uid" | "eventId" | "recurring" | "occurrence">): string {
  const base = e.uid ? `uid:${e.uid}` : `eid:${e.eventId}`;
  if (!e.recurring) return base;
  const occ = e.occurrence ?? "";
  const ms = /T/.test(occ) ? Date.parse(occ) : NaN;
  return `${base}|${Number.isFinite(ms) ? new Date(ms).toISOString() : occ}`;
}

/** A calendar's stable key: its account and its name (review I2: EventKit's own id can change). */
export const stableCalendarKey = (source: string | undefined, title: string) => `${(source ?? "").trim()}|${title.trim()}`;

/** The only links kept from an event: a known video-call service (privacy: never another address). */
const CALL_HOSTS = ["zoom.us", "meet.google.com", "teams.microsoft.com", "teams.live.com", "facetime.apple.com", "webex.com", "whereby.com"];
export function isCallLink(link: string): boolean {
  if (!isMeetingLink(link)) return false;
  let host: string;
  try {
    host = new URL(link).hostname.toLowerCase();
  } catch {
    return false;
  }
  return CALL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

const MAP_LINK = /^https:\/\/(maps\.apple\.com|maps\.google\.[a-z.]+|(www\.)?google\.[a-z.]+\/maps|goo\.gl\/maps|maps\.app\.goo\.gl)(\/|\?|$)/i;
/** Room-like names and calls (re-review R-I2, Esme 2 Dec): not somewhere to travel to. */
const NOT_A_PLACE = /(^|[^\p{L}])(room|rm|sala|conf(erence)?|meeting room|floor|andar|desk|mesa|zoom|teams|google meet|webex|whereby|facetime|skype|call|phone|online|virtual|remote|tbd|tba|office|escrit[oó]rio)([^\p{L}]|$)/iu;
/** A street word (fix round 3, F-I2): with a number, an address. */
const STREET = /(^|[^\p{L}])(street|st|road|rd|avenue|ave|av|avenida|lane|ln|boulevard|blvd|way|drive|dr|square|sq|place|pl|terrace|close|court|ct|crescent|hill|rua|r|pra[cç]a|travessa|estrada|alameda|largo|rodovia|calle|via)\.?([^\p{L}]|$)/iu;

/**
 * There is a street address in it (fix round 3, F-I2): a part (between commas) with a number and a
 * street word, or a part with a number and nothing room-like in it ("Av. da Liberdade 110",
 * "12 Main St", "High St 5"), next to whatever else is said ("3º andar", "sala 305", "Office").
 */
export function hasAddress(location: string): boolean {
  const parts = location.split(/[,;\n]/).map((p) => p.trim()).filter(Boolean);
  if (parts.some((p) => /\d/.test(p) && STREET.test(p))) return true;
  return parts.length > 1 && parts.some((p) => /\d/.test(p) && !NOT_A_PLACE.test(p));
}

/**
 * A location that is somewhere to go to (review C2; Esme, 2 Dec 2026, re-review R-I2): any named
 * place ("Smile Clinic", a street address), a map link, or a place she has switched to in person
 * before (`known`, lower-case), and a street address even when it also names a floor, room or
 * office ("Av. da Liberdade 110, 3º andar": fix round 3, F-I2). Only room-like names WITHOUT an
 * address (Room, Rm, Meeting room, Office, Floor, Desk, Sala…), a video or call, another web
 * address, or nothing make it a call (one alert), until she switches it to in person.
 */
export function looksLikePlace(location: string | undefined, known: ReadonlySet<string>): boolean {
  const l = (location ?? "").trim();
  if (!l) return false;
  if (known.has(l.toLowerCase())) return true;
  if (/^https?:\/\//i.test(l)) return MAP_LINK.test(l);
  // A street address is somewhere to go, whatever floor, room or office it also names (F-I2).
  if (hasAddress(l)) return true;
  return !NOT_A_PLACE.test(l);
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
export function srcOf(e: CalEvent, k: EventKeys, opts: { knownPlaces?: ReadonlySet<string>; privateCal?: boolean } = {}): MeetSrc | null {
  const when = e.allDay ? (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) : isInstant;
  if (!when(e.start) || (e.end !== undefined && !when(e.end))) return null;
  const location = cut(e.location, MEETSRC_LIMITS.place);
  // A location that is only a call's address is the call's link, not somewhere to go.
  const locationLink = location && /^https:\/\/\S+$/.test(location) && isCallLink(location) ? location : undefined;
  const link = e.link && isCallLink(e.link) ? e.link : locationLink;
  const inPerson = looksLikePlace(location, opts.knownPlaces ?? new Set());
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
    ...(inPerson ? { inPerson: true } : {}),
    ...(link ? { link } : {}),
    ...(people.length ? { people } : {}),
    myResponse: RESPONSE[e.my],
    ...(e.recurring ? { recurring: true } : {}),
    ...(opts.privateCal ? { privateOnDue: true } : {}),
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
/** When two calendars show one event: the one where she said yes wins, then her own, then the lower calendar key (never the order read: M4). */
const rank = (s: MeetSrc) => (s.myResponse === "accepted" ? 0 : s.myResponse === "organizer" ? 1 : s.myResponse === "tentative" ? 2 : 3);
const better = (a: MeetSrc, b: MeetSrc) => rank(a) < rank(b) || (rank(a) === rank(b) && (a.cal ?? "") < (b.cal ?? ""));
/** A copy that stays as it is when it goes missing: cancelled, declined or replaced (review C1). */
const settled = (s: MeetSrc) => s.status === "cancelled" || s.status === "replaced" || s.myResponse === "declined";
const titleKey = (t: string | undefined) => (t ?? "").trim().replace(/\s+/g, " ").toLowerCase();

export interface ImportInput {
  /** The events read, each with its keys. */
  events: { event: CalEvent; keys: EventKeys }[];
  /** The calendars she reads from (EventKit ids) and the same, hashed (EventKeys.cal). */
  picked: ReadonlySet<string>;
  pickedCals: ReadonlySet<string>;
  /** Calendars she unticked herself (hashed): only their copies are emptied (review I2). */
  unpickedCals?: ReadonlySet<string>;
  /** Calendars she made private on Due (hashed). */
  privateCals?: ReadonlySet<string>;
  /** Places she has marked in person (lower-case): a location there is in person. */
  knownPlaces?: ReadonlySet<string>;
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
  const laterSeries: MeetSrc[] = [];
  const counts = new Map<string, number>();
  for (const { event, keys } of input.events) {
    if (!input.picked.has(event.calendarId)) continue;
    counts.set(keys.cal, (counts.get(keys.cal) ?? 0) + 1);
    const src = srcOf(event, keys, { knownPlaces: input.knownPlaces, privateCal: input.privateCals?.has(keys.cal) });
    if (!src) continue;
    const day = srcDay(src.startsAt);
    // Read for presence up to READ_DAYS; imported only up to IMPORT_DAYS (unless already here).
    if (day > importTo && !byId.has(src.id)) {
      if (src.recurring && src.uidHash) laterSeries.push(src); // for spotting a series split
      continue;
    }
    const have = read.get(src.id);
    if (!have || better(src, have)) read.set(src.id, src);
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
  const missing: MeetSrc[] = [];
  for (const before of byId.values()) {
    if (read.has(before.id) || before.status === "purged") continue;
    const day = srcDay(before.startsAt);
    if (before.cal !== undefined && input.unpickedCals?.has(before.cal)) {
      // A calendar she unticked herself: emptied (her meeting rows stay; ticking it again brings
      // them back, the ids being the same). Never for a calendar merely not read this time (its
      // id changed, or another Mac's): review I2.
      srcs.push(meetsrcTombstone(before));
      continue;
    }
    if (day < oldest) {
      srcs.push(meetsrcTombstone(before));
      continue;
    }
    // Cancelled, declined or replaced: it stays so when it goes (review C1).
    if (settled(before)) continue;
    // Missing only counts inside what was read, from a calendar read this time that gave events.
    if (day < input.from || day > input.to || before.cal === undefined || (counts.get(before.cal) ?? 0) === 0 || before.status === "gone") continue;
    missing.push(before);
  }

  // A repeating series edited "this and future" (review I3): the old series' occurrences from the
  // split on all vanish, and a new series with the same title starts then in the same calendar.
  // Those are replaced: never shown, never alerted, never "Still on?".
  const replaced = new Set<string>();
  const present = [...read.values(), ...laterSeries];
  const bySeries = new Map<string, MeetSrc[]>();
  for (const m of missing) if (m.recurring && m.uidHash) bySeries.set(m.uidHash, [...(bySeries.get(m.uidHash) ?? []), m]);
  for (const [series, gone] of bySeries) {
    const from = gone.map((g) => srcDay(g.startsAt)).sort()[0]!;
    const stillLater = present.some((p) => p.uidHash === series && srcDay(p.startsAt) > from);
    if (stillLater) continue; // one occurrence deleted, the series goes on: only that one is missed
    const title = titleKey(gone[0]!.title);
    const successor = present.some(
      (p) => p.recurring && p.uidHash !== series && p.cal === gone[0]!.cal && titleKey(p.title) === title && srcDay(p.startsAt) >= addDays(from, -1),
    );
    // Only on the second read in a row that shows it (re-review R-I1), as "gone" needs: a partial
    // read never hides a real meeting. Until then they are only missed, and keep their alerts.
    if (successor) gone.forEach((g) => (g.missed ?? 0) >= 1 && replaced.add(g.id));
  }
  for (const before of missing) {
    if (replaced.has(before.id)) {
      srcs.push({ ...before, status: "replaced" });
      continue;
    }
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
