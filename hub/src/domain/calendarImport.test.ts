import { planImport, srcOf, keySource, UNTITLED, type CalEvent, type EventKeys, type ImportInput } from "./calendarImport";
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
    const plan = planImport(input({ events: [], picked: new Set(), pickedCals: new Set(), existing: [stored(1)] }));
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
    const s = srcOf({ ...ev(1).event, location: "https://meet.example.com/x", link: undefined }, k)!;
    expect(s.link).toBe("https://meet.example.com/x");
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
    expect(keySource({ uid: "u", eventId: "e", recurring: true, occurrence: "2026-12-03T10:00:00-05:00" })).toBe("uid:u|2026-12-03T10:00:00-05:00");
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
