import { vi } from "vitest";
import { db } from "./db";
import { leaveByTime, meetingRows, meetingWhere } from "../domain/meetings";
import {
  calendarToday, CalendarRunner, defaultPicks, loadCalendarSettings, pickedOf, pushIfChanged, resetCalendarSyncForTests, runCalendarSync,
  saveCalendarSettings, setCalendarPicked, setCalendarPrivate, CALENDAR_SETTINGS_KEY, PUSH_STATE_KEY, pushRetryAfterMs,
  clampPushDelay, forcePushRetryForTests,
} from "./calendarSync";
import { acceptSuggestion, dismissSuggestion, listWaitingSuggestions, undoDismissSuggestion } from "./suggestionsRepo";
import { createMeeting, deleteMeeting, getMeeting, keepMeeting, listMeetings, stillOnMeeting, updateMeeting } from "./meetingsRepo";
import { fakeEvent, installFakeCalendar, removeFakeCalendar, type FakeCalendar } from "../test/fakeCalendar";

// Wednesday 2 December 2026, 9am on the Mac (made-up calendars and events only).
const NOW = new Date(2026, 11, 2, 9, 0, 0);
const TODAY = calendarToday(NOW);
const ZONE = "America/New_York";
let cal: FakeCalendar;

beforeEach(async () => {
  for (const t of [db.meetings, db.meetsrc, db.suggestions, db.pending, db.quarantine]) await t.clear();
  localStorage.removeItem(CALENDAR_SETTINGS_KEY);
  resetCalendarSyncForTests();
  cal = installFakeCalendar();
});
afterEach(() => removeFakeCalendar());

const run = () => runCalendarSync(NOW);
const meetings = () => listMeetings(ZONE);

describe("Apple Calendar in", () => {
  it("first time: her usual calendars are read (not subscribed ones, never Esmeworld's own)", async () => {
    expect(defaultPicks(cal.calendars)).toEqual(["cal-home", "cal-work"]);
    await run();
    const read = cal.calls.find((c) => c.action === "events")!;
    expect(read).toMatchObject({ from: "2026-12-01", calendars: ["cal-home", "cal-work"] });
  });

  it("an event she made appears as a meeting (on her clock), waiting to sync; its rows are stamped as designed", async () => {
    cal.events = [fakeEvent(1, { location: "Pretend Clinic, 2 Made-up Road" })];
    const r = await run();
    expect(r).toMatchObject({ kind: "ok", read: 1, made: 1, suggested: 0 });
    const [m] = await meetings();
    expect(m).toMatchObject({ title: "Pretend event 1", date: "2026-12-03", start: "10:00", end: "11:00", how: "in-person", place: "Pretend Clinic, 2 Made-up Road", from: { calendar: "Pretend Home" } });
    const src = (await db.meetsrc.toArray())[0]!;
    expect(src.id).toMatch(/^ek-[0-9a-f]{32}$/);
    expect(JSON.stringify(src)).not.toContain("uid-1@example.invalid"); // the UID only hashed
    expect(src.updatedAt).toBeGreaterThan(1);
    const row = (await db.meetings.toArray())[0]!;
    expect(row.updatedAt).toBe(1); // her changes, on any device, always win
    expect(await db.pending.get(["meetings", row.id])).toMatchObject({ updatedAt: 1 });
    expect(await db.pending.get(["meetsrc", src.id])).toBeTruthy();
  });

  it("a second run with nothing changed writes nothing", async () => {
    cal.events = [fakeEvent(1)];
    await run();
    await db.pending.clear();
    await run();
    expect(await db.pending.count()).toBe(0);
  });

  it("her edit of an imported meeting stores only what she changed; the calendar's later changes still come in", async () => {
    cal.events = [fakeEvent(1)];
    await run();
    const [m] = await meetings();
    await updateMeeting(m!.id, { ...m!, title: "My title", travelMin: 10 } as never, TODAY, ZONE);
    const row = (await db.meetings.get(m!.id))!;
    expect(row).toMatchObject({ title: "My title", travelMin: 10 });
    expect(row.start).toBeUndefined();
    expect(row.date).toBeUndefined();
    expect(row).not.toHaveProperty("from"); // a view's extras are never stored
    expect(row).not.toHaveProperty("cal");
    cal.events = [fakeEvent(1, { start: "2026-12-03T14:00:00-05:00", end: "2026-12-03T15:00:00-05:00" })];
    await run();
    expect((await meetings())[0]).toMatchObject({ title: "My title", start: "14:00", travelMin: 10 });
    // A meeting run of the Mac never writes her row again.
    expect((await db.meetings.get(m!.id))!.title).toBe("My title");
  });

  it("cancelled in the calendar: shown cancelled until Keep it", async () => {
    cal.events = [fakeEvent(1)];
    await run();
    cal.events = [fakeEvent(1, { status: "cancelled" })];
    await run();
    const [m] = await meetings();
    expect(m).toMatchObject({ status: "cancelled", upstream: "cancelled" });
    await keepMeeting(m!.id);
    expect((await meetings())[0]).toMatchObject({ status: "on" });
  });

  it("gone (missing twice): still on, asking; Still on stops asking; Remove bins it and the calendar never brings it back", async () => {
    cal.events = [fakeEvent(1), fakeEvent(2)];
    await run();
    cal.events = [fakeEvent(2)];
    await run();
    expect((await meetings()).find((m) => m.title === "Pretend event 1")!.upstream).toBeUndefined();
    await run();
    const gone = (await meetings()).find((m) => m.title === "Pretend event 1")!;
    expect(gone).toMatchObject({ status: "on", upstream: "gone" });
    await stillOnMeeting(gone.id);
    expect((await getMeeting(gone.id, ZONE))!.upstream).toBeUndefined();
    await deleteMeeting(gone.id, TODAY);
    cal.events = [fakeEvent(1), fakeEvent(2)];
    await run();
    expect((await meetings()).map((m) => m.title)).toEqual(["Pretend event 2"]);
  });

  it("a calendar she unticks: its meetings leave; ticking it again brings them back", async () => {
    cal.events = [fakeEvent(1)];
    await run();
    setCalendarPicked(cal.calendars[0]!, false);
    await run();
    expect(await meetings()).toEqual([]);
    setCalendarPicked(cal.calendars[0]!, true);
    await run();
    expect((await meetings()).map((m) => m.title)).toEqual(["Pretend event 1"]);
  });

  it("no access: nothing read, nothing written, and it says so calmly", async () => {
    cal.access = "denied";
    cal.events = [fakeEvent(1)];
    expect(await run()).toEqual({ kind: "no-access", access: "denied" });
    expect(await db.meetsrc.count()).toBe(0);
    expect(loadCalendarSettings().last).toMatchObject({ ok: false, problem: "access" });
  });

  it("a read that fails changes nothing (nothing is taken for gone)", async () => {
    cal.events = [fakeEvent(1)];
    await run();
    cal.failEvents = true;
    await run();
    await run();
    expect((await meetings())[0]!.upstream).toBeUndefined();
    expect((await db.meetsrc.toArray())[0]!.missed).toBeUndefined();
  });
});

describe("invites she hasn't answered: suggestions", () => {
  beforeEach(async () => {
    cal.events = [fakeEvent(1, { my: "pending", calendarId: "cal-work", calendarTitle: "Pretend Work", link: "https://meet.google.com/abc-defg-hij" })];
    await run();
  });

  it("wait on Home with what the calendar says; never a meeting by themselves", async () => {
    expect(await meetings()).toEqual([]);
    const [w] = await listWaitingSuggestions(TODAY, ZONE);
    expect(w!.suggestion).toMatchObject({ via: "invite", status: "waiting", label: "Invite · Pretend Work" });
    expect(w!.view).toMatchObject({ title: "Pretend event 1", date: "2026-12-03", start: "10:00", how: "call", link: "https://meet.google.com/abc-defg-hij" });
  });

  it("Accept makes the meeting (the same id the Mac would give it), once", async () => {
    const [w] = await listWaitingSuggestions(TODAY, ZONE);
    const id = await acceptSuggestion(w!.suggestion.id, TODAY, {}, ZONE);
    expect(id).toBe(`m-${w!.suggestion.src!.id}`);
    expect((await meetings()).map((m) => m.title)).toEqual(["Pretend event 1"]);
    expect(await listWaitingSuggestions(TODAY, ZONE)).toEqual([]);
    expect((await db.suggestions.get(w!.suggestion.id))!).toMatchObject({ status: "accepted", meetingId: id, decidedAt: TODAY });
    // Later she accepts it in Calendar too: still one meeting.
    cal.events = [fakeEvent(1, { my: "accepted", calendarId: "cal-work", calendarTitle: "Pretend Work" })];
    await run();
    expect(await meetings()).toHaveLength(1);
  });

  it("Edit, then save: her changes are kept as hers", async () => {
    const [w] = await listWaitingSuggestions(TODAY, ZONE);
    await acceptSuggestion(w!.suggestion.id, TODAY, { ...w!.view, title: "Edited", notes: "Bring the pretend card" } as never, ZONE);
    const row = (await db.meetings.toArray())[0]!;
    expect(row).toMatchObject({ title: "Edited", notes: "Bring the pretend card", fromSuggestion: w!.suggestion.id, id: `m-${w!.suggestion.src!.id}` });
    expect(row.start).toBeUndefined();
    expect(row).not.toHaveProperty("from");
    expect(row).not.toHaveProperty("cal");
    expect(row).not.toHaveProperty("link"); // the same as the calendar's: not hers
  });

  it("Dismiss: it leaves Home and isn't suggested again; Undo brings it back", async () => {
    const [w] = await listWaitingSuggestions(TODAY, ZONE);
    await dismissSuggestion(w!.suggestion.id, TODAY);
    expect(await listWaitingSuggestions(TODAY, ZONE)).toEqual([]);
    await run();
    expect(await listWaitingSuggestions(TODAY, ZONE)).toEqual([]);
    await undoDismissSuggestion(w!.suggestion.id);
    expect(await listWaitingSuggestions(TODAY, ZONE)).toHaveLength(1);
  });

  it("dismissed, then accepted in Calendar: imported as usual", async () => {
    const [w] = await listWaitingSuggestions(TODAY, ZONE);
    await dismissSuggestion(w!.suggestion.id, TODAY);
    cal.events = [fakeEvent(1, { my: "accepted", calendarId: "cal-work", calendarTitle: "Pretend Work" })];
    await run();
    expect(await meetings()).toHaveLength(1);
  });

  it("its day over: it no longer waits (it expires by itself)", async () => {
    expect(await listWaitingSuggestions("2026-12-04", ZONE)).toEqual([]);
  });
});

describe("the Esmeworld calendar (Apple Calendar out)", () => {
  it("a meeting made here is pushed; edits and deletes follow; imported ones never are", async () => {
    cal.events = [fakeEvent(1)];
    const m = await createMeeting({ title: "Pretend lunch", date: "2026-12-04", start: "12:30", how: "in-person", place: "Pretend Cafe", tz: ZONE }, TODAY);
    await run();
    expect([...cal.pushed.values()]).toEqual([{ key: m.id, title: "Pretend lunch", date: "2026-12-04", start: "12:30", place: "Pretend Cafe" }]);
    expect(cal.calls.find((c) => c.action === "push")!.events).toEqual([expect.objectContaining({ key: m.id, tz: ZONE, write: true })]);
    await updateMeeting(m.id, { start: "13:00" }, TODAY);
    const later = new Date(NOW.getTime() + 61_000);
    expect(await pushIfChanged(later)).toBe(true);
    expect(cal.pushed.get(m.id)!.start).toBe("13:00");
    expect(await pushIfChanged(later)).toBe(false); // nothing changed: no push
    await deleteMeeting(m.id, TODAY);
    expect(await pushIfChanged(later)).toBe(true);
    expect(cal.pushed.size).toBe(0);
  });

  it("a push that fails is tried again on the next change or run", async () => {
    cal.failPush = true;
    await createMeeting({ title: "Pretend lunch", date: "2026-12-04", start: "12:30", how: "call" }, TODAY);
    expect(await run()).toEqual({ kind: "error", problem: "push" });
    cal.failPush = false;
    expect(await pushIfChanged(NOW)).toBe(true);
    expect(cal.pushed.size).toBe(1);
  });
});

describe("when runs happen", () => {
  it("one at a time; one asked for meanwhile runs once after; coming back at most once a minute", async () => {
    let t = 0;
    let runs = 0;
    let release!: () => void;
    const runner = new CalendarRunner(
      () => new Promise((r) => { runs++; release = () => r({ kind: "ok", read: 0, written: 0, made: 0, suggested: 0 }); }),
      async () => false,
      () => t,
    );
    const first = runner.runNow();
    void runner.runNow();
    void runner.runNow();
    expect(runs).toBe(1);
    release();
    await first;
    await new Promise((r) => setTimeout(r, 0));
    expect(runs).toBe(2);
    release();
    await new Promise((r) => setTimeout(r, 0));
    t = 30_000;
    runner.runSoon();
    expect(runs).toBe(2);
    t = 200_000;
    runner.runSoon();
    expect(runs).toBe(3);
    release();
  });

  it("does nothing off the Mac (no bridge)", () => {
    removeFakeCalendar();
    const runner = new CalendarRunner(async () => { throw new Error("never"); });
    const stop = runner.start();
    stop();
  });
});

// ---- Fix round 1 (review, 1 Dec 2026) ---------------------------------------------------------

describe("fix round 1: calendars are matched by account and name (I2)", () => {
  it("a calendar whose EventKit id changes keeps its meetings (no emptying, same rows)", async () => {
    cal.events = [fakeEvent(1)];
    await run();
    const before = (await db.meetsrc.toArray())[0]!;
    cal.calendars[0] = { ...cal.calendars[0]!, id: "cal-home-new-id" };
    cal.events = [fakeEvent(1, { calendarId: "cal-home-new-id" })];
    await run();
    await run();
    const after = await db.meetsrc.toArray();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: before.id, cal: before.cal, status: "confirmed" });
    expect((await meetings()).map((m) => m.title)).toEqual(["Pretend event 1"]);
  });

  it("a second Mac without that calendar never empties it", async () => {
    cal.events = [fakeEvent(1)];
    await run();
    // The other Mac: no "Pretend Home" at all.
    cal.calendars = cal.calendars.filter((c) => c.id !== "cal-home");
    cal.events = [fakeEvent(2, { calendarId: "cal-work", calendarTitle: "Pretend Work", calendarSource: "Google" })];
    await run();
    await run();
    expect((await meetings()).map((m) => m.title).sort()).toEqual(["Pretend event 1", "Pretend event 2"]);
  });

  it("a calendar added later is read like her usual ones (M13); one she ticked stays ticked", () => {
    const later = { id: "cal-new", title: "Pretend New", source: "iCloud", kind: "icloud", writable: true, esmeworld: false };
    expect(pickedOf({}, [...cal.calendars, later])).toContain("cal-new");
    setCalendarPicked(cal.calendars[2]!, true); // holidays
    expect(pickedOf(loadCalendarSettings(), cal.calendars)).toContain("cal-holidays");
  });
});

describe("fix round 1: the Esmeworld calendar never loses what she did (I6)", () => {
  it("nothing is removed before a whole sync pull, even with no meetings here", async () => {
    cal.pushed.set("someone", { key: "someone", title: "Pretend lunch", date: "2026-12-04", start: "12:30" });
    await db.syncMeta.put({ key: "serverUrl", value: "https://sync.example.test" });
    await run();
    expect(cal.pushed.has("someone")).toBe(true);
    const push = cal.calls.filter((c) => c.action === "push").at(-1)!;
    expect(push.remove).toEqual([]);
  });

  it("only a meeting she deleted removes its event, and only after a whole sync", async () => {
    const m = await createMeeting({ title: "Pretend lunch", date: "2026-12-04", start: "12:30", how: "call" }, TODAY);
    await db.syncMeta.put({ key: "serverUrl", value: "https://sync.example.test" });
    await run();
    await deleteMeeting(m.id, TODAY);
    expect(await pushIfChanged(NOW)).toBe(true);
    expect(cal.pushed.has(m.id)).toBe(true); // not synced yet: kept
    await db.syncMeta.put({ key: "firstPullDone", value: true });
    expect(await pushIfChanged(NOW)).toBe(true);
    expect(cal.pushed.has(m.id)).toBe(false);
  });

  it("she moves an Esmeworld event on her iPhone: it becomes her change, never put back", async () => {
    const m = await createMeeting({ title: "Pretend dentist", date: "2026-12-04", start: "15:00", how: "in-person", place: "Pretend Clinic" }, TODAY);
    await run();
    cal.editInCalendar(m.id, { start: "16:00", title: "Pretend dentist (moved)" });
    await run();
    expect(await db.meetings.get(m.id)).toMatchObject({ start: "16:00", title: "Pretend dentist (moved)" });
    expect(cal.pushed.get(m.id)).toMatchObject({ start: "16:00", title: "Pretend dentist (moved)" });
    await run();
    expect(cal.pushed.get(m.id)!.start).toBe("16:00");
  });
});

describe("fix round 1: in person and private on Due", () => {
  it("a room name is a call; a named place is in person (Esme, 2 Dec)", async () => {
    cal.events = [fakeEvent(1, { location: "Room 4.02" }), fakeEvent(2, { location: "Smile Clinic", start: "2026-12-04T10:00:00-05:00" })];
    await run();
    const list = await meetings();
    expect(list.find((m) => m.title === "Pretend event 1")).toMatchObject({ how: "call", place: "Room 4.02" });
    expect(list.find((m) => m.title === "Pretend event 2")).toMatchObject({ how: "in-person" });
  });

  it("a room she switched to in person counts next time; a typed meeting there never does (re-review R-M8)", async () => {
    await createMeeting({ title: "Pretend typed", date: "2026-11-20", start: "09:00", how: "in-person", place: "Room 4.02" }, TODAY);
    cal.events = [fakeEvent(1, { location: "Room 4.02" })];
    await run();
    const [m] = (await meetings()).filter((x) => x.title === "Pretend event 1");
    expect(m!.how).toBe("call");
    await updateMeeting(m!.id, { ...m!, how: "in-person" } as never, TODAY, ZONE);
    cal.events = [fakeEvent(1, { location: "Room 4.02" }), fakeEvent(2, { location: "Room 4.02", start: "2026-12-04T10:00:00-05:00" })];
    await run();
    expect((await meetings()).find((x) => x.title === "Pretend event 2")!.how).toBe("in-person");
  });

  it("a calendar she made private: its meetings are private on Due (her own choice still wins)", async () => {
    setCalendarPrivate(cal.calendars[0]!, true);
    cal.events = [fakeEvent(1)];
    await run();
    const [m] = await meetings();
    expect(m!.privateOnDue).toBe(true);
    await updateMeeting(m!.id, { privateOnDue: false } as never, TODAY, ZONE);
    expect((await meetings())[0]!.privateOnDue).toBe(false);
  });
});

// ---- Fix round 2 (re-review R-C1): never a push loop ----------------------------------------------

describe("fix round 2: an edit in Calendar is imported once, then everything is quiet (R-C1)", () => {
  const settle = async () => {
    for (let i = 0; i < 3; i++) await run();
    for (let i = 0; i < 3; i++) await pushIfChanged(NOW);
  };
  const quiet = async (key: string) => {
    const before = { writes: cal.writes, stamp: (await db.meetings.get(key))!.updatedAt, pushes: cal.calls.filter((c) => c.action === "push").length };
    expect(await pushIfChanged(NOW)).toBe(false);
    for (let i = 0; i < 3; i++) await run();
    expect(cal.writes).toBe(before.writes); // nothing written to Calendar again
    expect((await db.meetings.get(key))!.updatedAt).toBe(before.stamp); // her meeting not written again (no sync, no Due run)
    expect(await pushIfChanged(NOW)).toBe(false);
    return before;
  };
  it.each([
    ["the end dragged past midnight", { end: undefined, endNextDay: true }, { end: "23:59" }],
    ["made all-day", { allDay: true, start: "00:00", end: undefined }, { allDay: true, start: "00:00", end: undefined }],
    ["a title over 120 characters", { title: "T".repeat(200) }, { title: "T".repeat(120) }],
    ["a place over 200 characters", { place: "P".repeat(300) }, { place: "P".repeat(200) }],
    ["zero length (the end at the start)", { end: "21:00" }, { end: undefined }],
    ["moved and renamed", { start: "20:00", end: "20:30", title: "Pretend late dinner" }, { start: "20:00", end: "20:30", title: "Pretend late dinner" }],
  ] as const)("%s", async (_name, edit, want) => {
    const m = await createMeeting({ title: "Pretend dinner", date: "2026-12-04", start: "21:00", end: "22:00", how: "in-person", place: "Pretend Bistro" }, TODAY);
    await run();
    const created = cal.writes;
    cal.editInCalendar(m.id, edit as never);
    await run(); // the one import of her edit
    const row = (await db.meetings.get(m.id))!;
    for (const [k, v] of Object.entries(want)) expect(row[k as keyof typeof row]).toEqual(v);
    expect(cal.writes).toBe(created + 1); // only the stamp: "seen"
    await settle();
    await quiet(m.id);
  });

  it("only a change of HER meeting is pushed; a Calendar change is never pushed back", async () => {
    const m = await createMeeting({ title: "Pretend dinner", date: "2026-12-04", start: "21:00", how: "call" }, TODAY);
    await run();
    cal.editInCalendar(m.id, { start: "21:30" });
    await run();
    const writes = cal.writes;
    await updateMeeting(m.id, { title: "Pretend dinner with Bea" }, TODAY);
    expect(await pushIfChanged(new Date(NOW.getTime() + 61_000))).toBe(true);
    expect(cal.pushed.get(m.id)).toMatchObject({ title: "Pretend dinner with Bea", start: "21:30" });
    expect(cal.writes).toBe(writes + 1);
  });

  it("a hard limit: one write per event a minute, 20 a day (logged)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const m = await createMeeting({ title: "Pretend dinner", date: "2026-12-04", start: "21:00", how: "call" }, TODAY);
    await run(); // made at NOW
    await updateMeeting(m.id, { start: "21:05" }, TODAY);
    await pushIfChanged(NOW); // the same minute: held back
    expect(cal.pushed.get(m.id)!.start).toBe("21:00");
    expect(warn).toHaveBeenCalledWith("calendar_push_rate_limit");
    expect(pushRetryAfterMs()).toBeGreaterThan(0);
    const later = new Date(NOW.getTime() + 61_000);
    await pushIfChanged(later);
    expect(cal.pushed.get(m.id)!.start).toBe("21:05");
    // 20 writes in a day, then no more that day.
    for (let i = 2; i <= 25; i++) {
      await updateMeeting(m.id, { start: `21:${String(5 + i).padStart(2, "0")}` }, TODAY);
      await pushIfChanged(new Date(NOW.getTime() + i * 61_000));
    }
    const writes = (JSON.parse(localStorage.getItem(PUSH_STATE_KEY)!) as { writes: Record<string, number[]> }).writes[m.id]!;
    expect(writes.length).toBe(20);
    warn.mockRestore();
  });
});

describe("fix round 3: the Mac clock goes back (F-I1)", () => {
  it("write times in the future are ignored: no hold for days, no burst, and the change reaches Calendar at once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const m = await createMeeting({ title: "Pretend dinner", date: "2026-12-04", start: "21:00", how: "call" }, TODAY);
    await run(); // written at NOW
    const back = new Date(NOW.getTime() - 30 * 86_400_000); // the clock put back 30 days
    await updateMeeting(m.id, { start: "21:30" }, TODAY);
    const pushes = () => cal.calls.filter((c) => c.action === "push").length;
    const before = pushes();
    expect(await pushIfChanged(back)).toBe(true);
    expect(cal.pushed.get(m.id)!.start).toBe("21:30");
    expect(pushRetryAfterMs()).toBeNull();
    expect(await pushIfChanged(back)).toBe(false);
    expect(pushes()).toBe(before + 1);
    // The future write time is gone from the record (only real past writes count).
    const writes = (JSON.parse(localStorage.getItem(PUSH_STATE_KEY)!) as { writes: Record<string, number[]> }).writes[m.id]!;
    expect(writes.every((w) => w <= back.getTime())).toBe(true);
    warn.mockRestore();
  });

  it("a hold right after a write waits at most 61 seconds", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const m = await createMeeting({ title: "Pretend dinner", date: "2026-12-04", start: "21:00", how: "call" }, TODAY);
    await run();
    await updateMeeting(m.id, { start: "21:30" }, TODAY);
    await pushIfChanged(new Date(NOW.getTime() + 5_000));
    expect(pushRetryAfterMs()).toBeGreaterThan(0);
    expect(pushRetryAfterMs()).toBeLessThanOrEqual(61_000);
    warn.mockRestore();
  });

  it("the runner never schedules a timer that is negative or huge", () => {
    expect(clampPushDelay(-5)).toBe(1_000);
    expect(clampPushDelay(Number.NaN)).toBe(1_000);
    expect(clampPushDelay(2_592_061_000)).toBe(61_000);
    expect(clampPushDelay(3_000)).toBe(3_000);
  });

  it("a runner whose pushes stay held never spins (at most one push a minute)", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const runner = new CalendarRunner(async () => ({ kind: "ok", read: 0, written: 0, made: 0, suggested: 0 }), async () => { calls++; return false; });
    forcePushRetryForTests(2_592_061_000); // as a clock set back 30 days once made it
    runner.pushSoon();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toBeLessThanOrEqual(3);
    forcePushRetryForTests(null);
    vi.useRealTimers();
  });
});

describe("fix round 3: an address with a floor or room is in person on Home and in This week (F-I2)", () => {
  it("imported with its address, in person: the address shows and when to leave; This week shows the address", async () => {
    cal.events = [fakeEvent(1, { location: "Clínica Dentária, Av. da Liberdade 110, 3º andar" })];
    await run();
    const [m] = await meetings();
    expect(m).toMatchObject({ how: "in-person", place: "Clínica Dentária, Av. da Liberdade 110, 3º andar" });
    expect(meetingWhere(m!)).toEqual({ place: "Clínica Dentária, Av. da Liberdade 110, 3º andar" });
    expect(leaveByTime(m!)).toBe("09:35");
    expect(meetingRows([m!], "2026-11-30", TODAY)[0]!.detail).toBe("Clínica Dentária, Av. da Liberdade 110, 3º andar");
  });
});
