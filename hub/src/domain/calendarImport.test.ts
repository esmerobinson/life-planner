import { looksLikePlace, planImport, srcOf, keySource, UNTITLED, type CalEvent, type EventKeys, type ImportInput } from "./calendarImport";
import { pushPlan } from "./calendarPush";
import type { Meeting, MeetSrc } from "./types";

// Made-up calendars and events only.
const TODAY = "2026-12-01";
const CAL = "cal-home";
const CALKEY = "00112233aabbccdd";
const hex = (n: number) => n.toString(16).padStart(32, "0");
const keys = (n: number, cal = CALKEY): EventKeys => ({ id: `ek-${hex(n)}`, cal });
const ev = (n: number, p: Partial<CalEvent> = {}): { event: CalEvent; keys: EventKeys } => ({
  event: {
    eventId: `eid-${n}`, uid: `uid-${n}@example.invalid`, calendarId: CAL, calendarTitle: "Pretend Home", title: `Pretend event ${n}`,
    start: "2026-12-03T10:00:00-05:00", end: "2026-12-03T11:00:00-05:00", allDay: false, status: "confirmed", my: "none", recurring: false, ...p,
  },
  keys: keys(n, p.calendarId && p.calendarId !== CAL ? "ffeeddccbbaa9988" : CALKEY),
});
const input = (p: Partial<ImportInput> = {}): ImportInput => ({
  events: [], picked: new Set([CAL]), pickedCals: new Set([CALKEY]), from: "2026-11-30", to: "2027-03-01", today: TODAY,
  existing: [], meetingIds: new Set(), suggestionIds: new Set(), ...p,
});
/** The calendar copy a first read made (as stored). */
const stored = (n: number, p: Partial<CalEvent> = {}, extra: Partial<MeetSrc> = {}): MeetSrc => ({
  ...srcOf(ev(n, p).event, ev(n, p).keys)!, createdAt: "2026-11-28", updatedAt: 5, ...extra,
});

describe("one read of her calendars", () => {
  it("an event she made goes straight in: its calendar copy and a meeting pointing at it (stamped 1)", () => {
    const plan = planImport(input({ events: [ev(1)] }));
    expect(plan.srcs).toEqual([expect.objectContaining({ id: `ek-${hex(1)}`, title: "Pretend event 1", myResponse: "organizer", status: "confirmed", createdAt: TODAY })]);
    expect(plan.meetings).toEqual([{ id: `m-ek-${hex(1)}`, src: { table: "meetsrc", id: `ek-${hex(1)}` }, areaId: "admin", status: "on", createdAt: TODAY, updatedAt: 1 }]);
    expect(plan.suggestions).toEqual([]);
  });

  it("one she accepted goes straight in too; one she declined doesn't", () => {
    expect(planImport(input({ events: [ev(1, { my: "accepted" })] })).meetings).toHaveLength(1);
    expect(planImport(input({ events: [ev(1, { my: "organizer" })] })).meetings).toHaveLength(1);
    const declined = planImport(input({ events: [ev(1, { my: "declined" })] }));
    expect(declined.meetings).toEqual([]);
    expect(declined.suggestions).toEqual([]);
  });

  it("an invite she hasn't answered becomes a suggestion (from today on), never a meeting", () => {
    const plan = planImport(input({ events: [ev(1, { my: "pending" }), ev(2, { my: "tentative" }), ev(3, { my: "unknown", start: "2026-11-30T10:00:00-05:00" })] }));
    expect(plan.meetings).toEqual([]);
    expect(plan.suggestions.map((s) => s.id)).toEqual([`s-ek-${hex(1)}`, `s-ek-${hex(2)}`]);
    expect(plan.suggestions[0]).toEqual({
      id: `s-ek-${hex(1)}`, kind: "new", via: "invite", status: "waiting", src: { table: "meetsrc", id: `ek-${hex(1)}` },
      label: "Invite · Pretend Home", createdAt: TODAY, updatedAt: 1,
    });
  });

  it("nothing is made where a meeting or suggestion is already here (whatever its state: her answer stands)", () => {
    const plan = planImport(input({
      events: [ev(1), ev(2, { my: "pending" })],
      meetingIds: new Set([`m-ek-${hex(1)}`]), suggestionIds: new Set([`s-ek-${hex(2)}`]),
    }));
    expect(plan.meetings).toEqual([]);
    expect(plan.suggestions).toEqual([]);
  });

  it("an invite she accepted here already has its meeting: no suggestion again", () => {
    expect(planImport(input({ events: [ev(1, { my: "pending" })], meetingIds: new Set([`m-ek-${hex(1)}`]) })).suggestions).toEqual([]);
  });

  it("a second read with nothing changed writes nothing", () => {
    const plan = planImport(input({ events: [ev(1)], existing: [stored(1)], meetingIds: new Set([`m-ek-${hex(1)}`]) }));
    expect(plan.srcs).toEqual([]);
    expect(plan.meetings).toEqual([]);
  });

  it("moved or renamed in the calendar: its copy changes (her meeting row is never touched)", () => {
    const plan = planImport(input({ events: [ev(1, { start: "2026-12-04T09:00:00-05:00", title: "Renamed" })], existing: [stored(1)], meetingIds: new Set([`m-ek-${hex(1)}`]) }));
    expect(plan.srcs).toEqual([expect.objectContaining({ startsAt: "2026-12-04T09:00:00-05:00", title: "Renamed", createdAt: "2026-11-28" })]);
    expect(plan.meetings).toEqual([]);
  });

  it("cancelled in the calendar: its copy says so (the meeting shows it struck through)", () => {
    const plan = planImport(input({ events: [ev(1, { status: "cancelled" })], existing: [stored(1)], meetingIds: new Set([`m-ek-${hex(1)}`]) }));
    expect(plan.srcs).toEqual([expect.objectContaining({ status: "cancelled" })]);
  });

  it("the same event in two calendars (one UID) is one row; the one where she said yes wins", () => {
    const a = ev(1, { my: "pending" });
    const b = { ...ev(1, { my: "accepted", calendarId: "cal-work", calendarTitle: "Pretend Work" }), keys: { ...keys(1), cal: "ffeeddccbbaa9988" } };
    const plan = planImport(input({ events: [a, b], picked: new Set([CAL, "cal-work"]), pickedCals: new Set([CALKEY, "ffeeddccbbaa9988"]) }));
    expect(plan.srcs).toHaveLength(1);
    expect(plan.srcs[0]).toMatchObject({ myResponse: "accepted", calendar: "Pretend Work" });
    expect(plan.meetings).toHaveLength(1);
    expect(plan.suggestions).toEqual([]);
  });

  it("only from the calendars she picked", () => {
    expect(planImport(input({ events: [ev(1, { calendarId: "cal-other" })] })).srcs).toEqual([]);
  });

  describe("gone without a cancellation", () => {
    const existing = [stored(1), stored(2)];
    it("missing once: counted, nothing else; missing twice: gone (the meeting stays and asks Still on?)", () => {
      const once = planImport(input({ events: [ev(2)], existing, meetingIds: new Set([`m-ek-${hex(1)}`, `m-ek-${hex(2)}`]) }));
      expect(once.srcs).toEqual([expect.objectContaining({ id: `ek-${hex(1)}`, missed: 1, status: "confirmed" })]);
      const twice = planImport(input({ events: [ev(2)], existing: [{ ...stored(1), missed: 1 }, stored(2)], meetingIds: new Set() }));
      expect(twice.srcs).toEqual([expect.objectContaining({ id: `ek-${hex(1)}`, missed: 2, status: "gone" })]);
    });
    it("back again: confirmed, the count cleared", () => {
      const plan = planImport(input({ events: [ev(1), ev(2)], existing: [{ ...stored(1), missed: 1 }, stored(2)] }));
      expect(plan.srcs).toEqual([expect.objectContaining({ id: `ek-${hex(1)}`, status: "confirmed" })]);
      expect(plan.srcs[0]!.missed).toBeUndefined();
    });
    it("never when its calendar gave no events at all this time (a glitch is not a deletion)", () => {
      expect(planImport(input({ events: [], existing })).srcs).toEqual([]);
    });
    it("never for one outside the days read", () => {
      const far = stored(1, { start: "2027-06-01T10:00:00-05:00" });
      expect(planImport(input({ events: [ev(2)], existing: [far, stored(2)] })).srcs).toEqual([]);
    });
    it("moved weeks ahead (still read): updated, not gone", () => {
      const plan = planImport(input({ events: [ev(1, { start: "2027-02-01T10:00:00-05:00" }), ev(2)], existing }));
      expect(plan.srcs).toEqual([expect.objectContaining({ id: `ek-${hex(1)}`, startsAt: "2027-02-01T10:00:00-05:00", status: "confirmed" })]);
    });
  });

  it("a calendar she stops reading: its copies are emptied (her meetings come back if she ticks it again)", () => {
    const plan = planImport(input({ events: [], picked: new Set(), pickedCals: new Set(), unpickedCals: new Set([CALKEY]), existing: [stored(1)] }));
    expect(plan.srcs).toEqual([{ id: `ek-${hex(1)}`, kind: "ek", status: "purged", createdAt: "2026-11-28" }]);
  });

  it("long past (over 30 days): emptied", () => {
    const old = stored(1, { start: "2026-10-01T10:00:00-05:00", end: undefined });
    expect(planImport(input({ events: [ev(2)], existing: [old, stored(2)] })).srcs).toEqual([{ id: `ek-${hex(1)}`, kind: "ek", status: "purged", createdAt: "2026-11-28" }]);
  });

  it("read further ahead than imported: an event more than 30 days on isn't imported yet", () => {
    expect(planImport(input({ events: [ev(1, { start: "2027-01-15T10:00:00-05:00" })] })).srcs).toEqual([]);
  });

  it("no meeting for an event already over (before yesterday)", () => {
    const plan = planImport(input({ events: [ev(1, { start: "2026-11-25T10:00:00-05:00" })] }));
    expect(plan.srcs).toHaveLength(1);
    expect(plan.meetings).toEqual([]);
  });
});

describe("an event's calendar copy", () => {
  const k = keys(1);
  it("never its notes: only a https link it carries; a web address as its location is the link", () => {
    const s = srcOf({ ...ev(1).event, location: "https://meet.google.com/abc-defg-hij", link: undefined }, k)!;
    expect(s.link).toBe("https://meet.google.com/abc-defg-hij");
    expect(s.place).toBeUndefined();
    expect(srcOf({ ...ev(1).event, link: "http://insecure.example.com" }, k)!.link).toBeUndefined();
  });
  it("no title: a plain placeholder; long words cut to fit", () => {
    expect(srcOf({ ...ev(1).event, title: "  " }, k)!.title).toBe(UNTITLED);
    expect(srcOf({ ...ev(1).event, title: "t".repeat(300) }, k)!.title).toHaveLength(120);
    expect(srcOf({ ...ev(1).event, people: Array(12).fill("Bea") }, k)!.people).toHaveLength(8);
  });
  it("all day keeps days; an odd time is refused", () => {
    expect(srcOf({ ...ev(1).event, allDay: true, start: "2026-12-05", end: "2026-12-06" }, k)).toMatchObject({ allDay: true, startsAt: "2026-12-05" });
    expect(srcOf({ ...ev(1).event, start: "tomorrow" }, k)).toBeNull();
  });
  it("its id: the UID (else EventKit's id), and the occurrence when it repeats", () => {
    expect(keySource({ uid: "u", eventId: "e", recurring: false })).toBe("uid:u");
    expect(keySource({ eventId: "e", recurring: false })).toBe("eid:e");
    expect(keySource({ uid: "u", eventId: "e", recurring: true, occurrence: "2026-12-03T10:00:00-05:00" })).toBe("uid:u|2026-12-03T15:00:00.000Z");
  });
});

describe("the Esmeworld calendar holds the meetings made here", () => {
  const typed = (id: string, p: Partial<Meeting> = {}): Meeting => ({
    id, title: `Pretend ${id}`, date: "2026-12-03", start: "11:00", how: "in-person", place: "Pretend Clinic", areaId: "admin", status: "on", createdAt: TODAY, ...p,
  });
  it("typed ones from yesterday on; not imported ones (already in a calendar), binned or past ones", () => {
    const plan = pushPlan([
      typed("a"),
      typed("b", { how: "call", link: "https://meet.example.com/b", place: undefined, end: "11:30", tz: "Europe/London" }),
      typed("imported", { src: { table: "meetsrc", id: "ek-x" } }),
      typed("binned", { status: "deleted" }),
      typed("old", { date: "2026-11-20" }),
      typed("yesterday", { date: "2026-11-30" }),
    ], TODAY);
    expect(plan.from).toBe("2026-11-30");
    expect(plan.to).toBe("2028-11-30"); // 730 days (2028 is a leap year)
    expect(plan.events).toEqual([
      { key: "yesterday", title: "Pretend yesterday", date: "2026-11-30", start: "11:00", place: "Pretend Clinic" },
      { key: "a", title: "Pretend a", date: "2026-12-03", start: "11:00", place: "Pretend Clinic" },
      { key: "b", title: "Pretend b", date: "2026-12-03", start: "11:00", end: "11:30", tz: "Europe/London", link: "https://meet.example.com/b" },
    ]);
  });
  it("never a meeting further ahead than the days the Mac looks at (it would be made again each time)", () => {
    expect(pushPlan([typed("far", { date: "2029-01-01" })], TODAY).events).toEqual([]);
  });
});

// ---- Fix round 1 (review, 1 Dec 2026) ---------------------------------------------------------

describe("fix round 1: cancelled then deleted (C1)", () => {
  it("a cancelled copy that goes missing stays cancelled: never gone, never Still on?", () => {
    const cancelled = stored(1, { status: "cancelled" });
    const once = planImport(input({ events: [ev(2)], existing: [cancelled, stored(2)] }));
    expect(once.srcs).toEqual([]);
    const declined = stored(3, { my: "declined" });
    expect(planImport(input({ events: [ev(2)], existing: [declined, stored(2)] })).srcs).toEqual([]);
  });
});

describe("fix round 1: in person only at a real place (C2)", () => {
  it.each([
    ["Room 4.02", false],
    ["Rm 12", false],
    ["Meeting room B", false],
    ["Floor 3", false],
    ["Desk 14", false],
    ["Sala 3", false],
    ["Zoom", false],
    ["Microsoft Teams Meeting", false],
    ["https://meet.google.com/abc-defg-hij", false],
    ["https://docs.example.com/agenda", false],
    ["Office", false],
    ["", false],
    // Esme, 2 Dec 2026 (re-review R-I2): a named place with no street address is somewhere to go.
    ["Smile Clinic", true],
    ["Hospital da Luz", true],
    ["Pret Oxford Circus", true],
    ["12 Pretend Street, Springfield", true],
    ["Rua Inventada 45, Rio", true],
    ["https://maps.apple.com/?q=Pretend+Clinic", true],
    ["https://www.google.com/maps/place/Pretend", true],
  ])("%s → in person %s", (location, want) => {
    expect(looksLikePlace(location, new Set())).toBe(want);
  });
  it("a place she has switched to in person before counts, even a room", () => {
    expect(looksLikePlace("Room 9", new Set(["room 9"]))).toBe(true);
  });
  it("the copy says so (inPerson) and keeps the words as its place", () => {
    const k = keys(1);
    expect(srcOf({ ...ev(1).event, location: "Room 4.02" }, k)).toMatchObject({ place: "Room 4.02" });
    expect(srcOf({ ...ev(1).event, location: "Room 4.02" }, k)!.inPerson).toBeUndefined();
    expect(srcOf({ ...ev(1).event, location: "12 Pretend Street, Springfield" }, k)!.inPerson).toBe(true);
    expect(srcOf({ ...ev(1).event, location: "Smile Clinic" }, k)!.inPerson).toBe(true);
    expect(srcOf({ ...ev(1).event, location: "Room 9" }, k, { knownPlaces: new Set(["room 9"]) })!.inPerson).toBe(true);
  });
});

describe("fix round 1: only a known meeting link is kept (privacy)", () => {
  const k = keys(1);
  it.each([
    ["https://zoom.us/j/123", true],
    ["https://pretend.zoom.us/j/123", true],
    ["https://meet.google.com/abc-defg-hij", true],
    ["https://teams.microsoft.com/l/meetup-join/x", true],
    ["https://teams.live.com/meet/x", true],
    ["https://facetime.apple.com/join#v=1", true],
    ["https://pretend.webex.com/meet/x", true],
    ["https://whereby.com/pretend", true],
    ["https://docs.example.com/agenda?token=secret", false],
    ["https://zoom.us.example.com/j/1", false],
  ])("%s kept: %s", (link, kept) => {
    expect(srcOf({ ...ev(1).event, link }, k)!.link).toBe(kept ? link : undefined);
  });
});

describe("fix round 1: a repeating event's id never depends on the Mac's time zone (I1)", () => {
  it("the same occurrence read in New York and in Rio has one id", () => {
    const a = keySource({ uid: "u", eventId: "e", recurring: true, occurrence: "2026-12-03T10:00:00-05:00" });
    const b = keySource({ uid: "u", eventId: "e", recurring: true, occurrence: "2026-12-03T12:00:00-03:00" });
    const c = keySource({ uid: "u", eventId: "e", recurring: true, occurrence: "2026-12-03T15:00:00Z" });
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(keySource({ uid: "u", eventId: "e", recurring: true, occurrence: "2026-12-05" })).toBe("uid:u|2026-12-05");
  });
});

describe("fix round 1: a calendar is never emptied by accident (I2)", () => {
  it("copies of a calendar not read this time (its id changed, another Mac's) are left alone", () => {
    const plan = planImport(input({ events: [], picked: new Set(), pickedCals: new Set(), existing: [stored(1)] }));
    expect(plan.srcs).toEqual([]);
  });
  it("only one she unticked herself is emptied", () => {
    const plan = planImport(input({ events: [], picked: new Set(), pickedCals: new Set(), unpickedCals: new Set([CALKEY]), existing: [stored(1)] }));
    expect(plan.srcs).toEqual([{ id: `ek-${hex(1)}`, kind: "ek", status: "purged", createdAt: "2026-11-28" }]);
  });
});

describe("fix round 1: a series split 'this and future' (I3)", () => {
  const series = (e: { event: CalEvent; keys: EventKeys }, h: string) => ({ ...e, keys: { ...e.keys, uidHash: h.repeat(32) } });
  const occ = (n: number, day: string, p: Partial<CalEvent> = {}) =>
    series(ev(n, { uid: "old-series", recurring: true, title: "Pretend class", start: `${day}T10:00:00-05:00`, end: undefined, occurrence: `${day}T15:00:00Z`, ...p }), "a");
  it("the old series' occurrences from the split on are replaced (no alerts, no Still on?); a lone deleted one is gone", () => {
    const existing = [occ(1, "2026-12-03"), occ(2, "2026-12-10"), occ(3, "2026-12-17")].map(({ event, keys: k }) => ({ ...srcOf(event, k)!, createdAt: "2026-11-28" }));
    // Split from the 10th: the old series keeps the 3rd; a new series (new UID) at 11:00 from the 10th.
    const newer = [series(ev(20, { uid: "new-series", recurring: true, title: "Pretend class", start: "2026-12-10T11:00:00-05:00", end: undefined, occurrence: "2026-12-10T16:00:00Z" }), "b"),
      series(ev(21, { uid: "new-series", recurring: true, title: "Pretend class", start: "2026-12-17T11:00:00-05:00", end: undefined, occurrence: "2026-12-17T16:00:00Z" }), "b")];
    // First read: only missed (alerts kept); the second read in a row confirms it (re-review R-I1).
    const first = planImport(input({ events: [occ(1, "2026-12-03"), ...newer], existing }));
    const once = new Map(first.srcs.map((s) => [s.id, s]));
    expect(once.get(`ek-${hex(2)}`)).toMatchObject({ status: "confirmed", missed: 1 });
    expect(once.get(`ek-${hex(3)}`)).toMatchObject({ status: "confirmed", missed: 1 });
    const after = existing.map((e) => once.get(e.id) ?? e);
    const second = planImport(input({ events: [occ(1, "2026-12-03"), ...newer], existing: after }));
    const byId = new Map(second.srcs.map((s) => [s.id, s]));
    expect(byId.get(`ek-${hex(2)}`)).toMatchObject({ status: "replaced" });
    expect(byId.get(`ek-${hex(3)}`)).toMatchObject({ status: "replaced" });
    expect(byId.has(`ek-${hex(1)}`)).toBe(false);
  });
  it("without a new series like it, a missing occurrence is only missed (then gone, asking Still on?)", () => {
    const existing = [occ(1, "2026-12-03"), occ(2, "2026-12-10")].map(({ event, keys: k }) => ({ ...srcOf(event, k)!, createdAt: "2026-11-28" }));
    const plan = planImport(input({ events: [occ(1, "2026-12-03")], existing }));
    expect(plan.srcs).toEqual([expect.objectContaining({ id: `ek-${hex(2)}`, missed: 1, status: "confirmed" })]);
  });
});

describe("fix round 1: private on Due by calendar", () => {
  it("a calendar she marked private: its copies say so", () => {
    expect(planImport(input({ events: [ev(1)], privateCals: new Set([CALKEY]) })).srcs[0]).toMatchObject({ privateOnDue: true });
    expect(planImport(input({ events: [ev(1)] })).srcs[0]!.privateOnDue).toBeUndefined();
  });
});

describe("fix round 1: one event in two calendars never flip-flops (M4)", () => {
  it("the same rank: the calendar with the lower key wins, whatever the order read", () => {
    const a = { ...ev(1, { calendarId: "cal-work" }), keys: { ...keys(1), cal: "ffeeddccbbaa9988" } };
    const b = ev(1);
    const both = { picked: new Set([CAL, "cal-work"]), pickedCals: new Set([CALKEY, "ffeeddccbbaa9988"]) };
    expect(planImport(input({ events: [a, b], ...both })).srcs[0]!.cal).toBe(CALKEY);
    expect(planImport(input({ events: [b, a], ...both })).srcs[0]!.cal).toBe(CALKEY);
  });
});

describe("fix round 2: two series with one title (re-review R-I1)", () => {
  // "Therapy" on Mondays (series A) and Thursdays (series B), in one calendar.
  const series = (e: { event: CalEvent; keys: EventKeys }, h: string) => ({ ...e, keys: { ...e.keys, uidHash: h.repeat(32) } });
  const mon = ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"].map((d, i) =>
    series(ev(30 + i, { uid: "a", recurring: true, title: "Therapy", start: `${d}T10:00:00-05:00`, end: undefined, occurrence: `${d}T15:00:00Z` }), "a"));
  const thu = ["2026-12-03", "2026-12-10", "2026-12-17", "2026-12-24"].map((d, i) =>
    series(ev(40 + i, { uid: "b", recurring: true, title: "Therapy", start: `${d}T10:00:00-05:00`, end: undefined, occurrence: `${d}T15:00:00Z` }), "b"));
  const stored = [...mon, ...thu].map(({ event, keys: k }) => ({ ...srcOf(event, k)!, createdAt: "2026-11-28" }));

  it("one partial read without the Monday series: never replaced, only missed (alerts kept)", () => {
    const plan = planImport(input({ events: thu, existing: stored }));
    expect(plan.srcs).toHaveLength(4);
    expect(plan.srcs.every((s) => s.status === "confirmed" && s.missed === 1)).toBe(true);
  });

  it("the next good read brings everything back as it was", () => {
    const once = planImport(input({ events: thu, existing: stored }));
    const after = stored.map((e) => once.srcs.find((s) => s.id === e.id) ?? e);
    const plan = planImport(input({ events: [...mon, ...thu], existing: after }));
    expect(plan.srcs).toHaveLength(4);
    expect(plan.srcs.every((s) => s.status === "confirmed" && s.missed === undefined)).toBe(true);
  });
});

describe("fix round 3: an address is in person even when it names a floor, room or office (F-I2)", () => {
  it.each([
    ["Clínica Dentária, Av. da Liberdade 110, 3º andar", true],
    ["Consultório, Rua X 12, sala 305", true],
    ["Rua X 12, sala 305", true],
    ["Dr Smith's Office, 12 Main St", true],
    ["Escritório de Advogados, Rua Augusta 5", true],
    ["Post Office, High St 5", true],
    ["Meet & Greet Café", true],
    ["https://maps.apple.com/?q=Pretend+Office", true],
    // Room-like text without an address is still a call.
    ["Room 4.02", false],
    ["Room 4, Building B", false],
    ["Sala 305", false],
    ["3º andar", false],
    ["Office", false],
    ["Microsoft Teams Meeting", false],
    ["Google Meet", false],
  ])("%s → in person %s", (location, want) => {
    expect(looksLikePlace(location, new Set())).toBe(want);
  });
});
