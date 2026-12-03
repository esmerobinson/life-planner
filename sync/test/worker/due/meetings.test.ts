import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_DUE_PREFS, type DuePrefs } from "../../../src/due/prefs";
import { keyOf, versionId } from "../../../src/due/reconcile";
import { dueMeetingOf, MAX_MEETING_ALERTS, type DueMeeting } from "../../../src/due/meetings";
import { VIEW_CASES } from "../../../shared/meetingViewCases";
import { MAX_TITLE, wantedReminders, type DueItem, type Wanted } from "../../../src/due/rules";
import type { Env } from "../../../src/env";
import { scheduled } from "../../../src/index";
import { change, DEVICE_A, syncOk } from "../helpers";
import { FAKE_DUE_TOKEN, FAKE_DUE_URL, FakeDue } from "./fakeDue";

// Monday 16 November 2026, New York (UTC-5).
const at = (local: string) => Date.parse(`${local}-05:00`);
const MORNING = at("2026-11-16T08:00:00");
const prefs = (p: Partial<DuePrefs> = {}): DuePrefs => ({ ...DEFAULT_DUE_PREFS, on: true, leadMinutes: 15, ...p });
const meeting = (id: string, p: Partial<DueMeeting> = {}): DueMeeting => ({
  id, title: `Pretend ${id}`, date: "2026-11-16", start: "11:00", how: "in-person", status: "on", ...p,
});
const run = (meetings: DueMeeting[], now = MORNING, items: DueItem[] = [], p: Partial<DuePrefs> = {}) =>
  wantedReminders({ items, meetings, prefs: prefs(p), now });
const mine = (list: Wanted[]) => list.filter((r) => r.kind === "meeting");

describe("Due: meetings (Meetings Phase 1)", () => {
  describe("in person: Get ready, then Leave now", () => {
    it("leave by = start − travel − 5 minutes; Get ready its own lead before that", () => {
      const list = mine(run([meeting("dentist", { travelMin: 25, readyMin: 45 })]));
      // 11:00 − 25 − 5 = 10:30 leave; 10:30 − 45 = 9:45 get ready.
      expect(list).toEqual([
        expect.objectContaining({ key: "esmeworld-20261116-m-dentist-a", title: "Get ready: Pretend dentist, leave at 10:30am", at: at("2026-11-16T09:45:00") }),
        expect.objectContaining({ key: "esmeworld-20261116-m-dentist-b", title: "Leave now for Pretend dentist (11:00am)", at: at("2026-11-16T10:30:00") }),
      ]);
    });

    it("defaults: 20 minutes' travel and 45 minutes to get ready", () => {
      const list = mine(run([meeting("x")]));
      expect(list.map((r) => r.at)).toEqual([at("2026-11-16T09:50:00"), at("2026-11-16T10:35:00")]);
    });

    it("no get-ready time (0): only Leave now", () => {
      expect(mine(run([meeting("x", { readyMin: 0 })])).map((r) => r.key)).toEqual(["esmeworld-20261116-m-x-b"]);
    });

    it("no travel (0): one alert its lead before, like a call", () => {
      const list = mine(run([meeting("home", { travelMin: 0 })]));
      expect(list).toEqual([expect.objectContaining({ key: "esmeworld-20261116-m-home-a", title: "Pretend home at 11:00am", at: at("2026-11-16T10:45:00") })]);
    });
  });

  it("a call or video: one alert 15 minutes before (her lead setting)", () => {
    expect(mine(run([meeting("ana", { how: "call", start: "15:00" })]))).toEqual([
      expect.objectContaining({ key: "esmeworld-20261116-m-ana-a", title: "Pretend ana at 3:00pm", at: at("2026-11-16T14:45:00") }),
    ]);
    expect(mine(run([meeting("ana", { how: "call", start: "15:00" })], MORNING, [], { leadMinutes: 10 }))[0]!.at).toBe(at("2026-11-16T14:50:00"));
  });

  it("never for a cancelled, deleted or purged meeting, or one with alerts off", () => {
    const list = run([
      meeting("c", { status: "cancelled" }), meeting("d", { status: "deleted" }), meeting("p", { status: "purged" }), meeting("o", { alerts: "off" }),
    ]);
    expect(mine(list)).toEqual([]);
  });

  it("only today's (her 3am day) and the early hours of tomorrow's; nothing for other days", () => {
    const list = mine(run([meeting("tomorrow", { date: "2026-11-17", start: "10:00" }), meeting("late", { date: "2026-11-17", start: "01:00", how: "call" }), meeting("before", { date: "2026-11-15" })]));
    expect(list.map((r) => r.key)).toEqual(["esmeworld-20261117-m-late-a"]);
  });

  it("an alert before 3am for a meeting just after it is tonight's, under the meeting's own date", () => {
    const list = mine(run([meeting("early", { date: "2026-11-17", start: "03:30", travelMin: 20, readyMin: 45 })], at("2026-11-16T23:00:00")));
    // Leave 03:05 (tomorrow's day); get ready 02:20 (still tonight).
    expect(list.map((r) => r.key)).toEqual(["esmeworld-20261117-m-early-a"]);
  });

  it("added late: what has passed goes off a minute from now, once; nothing once the meeting has started", () => {
    // 10:40: get ready (9:50) and leave (10:35) have both passed; the meeting is at 11:00.
    const now = at("2026-11-16T10:40:00");
    const list = mine(run([meeting("x")], now));
    expect(list).toEqual([expect.objectContaining({ key: "esmeworld-20261116-m-x-b", sendAt: now + 60_000 })]);
    // 10:00: get ready has passed, leave hasn't.
    const ten = at("2026-11-16T10:00:00");
    expect(mine(run([meeting("x")], ten)).map((r) => [r.key, r.sendAt])).toEqual([
      ["esmeworld-20261116-m-x-a", ten + 60_000],
      ["esmeworld-20261116-m-x-b", undefined],
    ]);
    expect(mine(run([meeting("x")], at("2026-11-16T10:59:30")))).toEqual([]);
  });

  it("no floods: alerts of different meetings within 10 minutes become one", () => {
    const list = mine(run([
      meeting("dentist", { start: "11:00", travelMin: 20, readyMin: 0 }), // leave 10:35
      meeting("ana", { start: "11:05", travelMin: 20, readyMin: 0 }), // leave 10:40
    ]));
    expect(list).toEqual([expect.objectContaining({ title: "Leave now: Pretend dentist 11:00am and Pretend ana 11:05am", at: at("2026-11-16T10:35:00") })]);
  });

  // Review fix (30 Nov 2026): once a joined alert had gone off, the next run split it up, so Due
  // was sent the first meeting's alert again under its own words and the other's on its own.
  it("a joined alert stays one, the same version, after it has gone off (nothing sent again)", () => {
    const two = [
      meeting("dentist", { start: "11:00", travelMin: 20, readyMin: 0 }), // leave 10:35
      meeting("ana", { start: "11:05", travelMin: 20, readyMin: 0 }), // leave 10:40
    ];
    const before = mine(run(two));
    for (const later of ["10:36", "10:41", "10:58"]) {
      const after = mine(run(two, at(`2026-11-16T${later}:00`)));
      expect(after.map((r) => [r.key, r.title, r.at])).toEqual(before.map((r) => [r.key, r.title, r.at]));
      expect(versionId(after[0]!)).toBe(versionId(before[0]!));
    }
    // Both started: nothing more.
    expect(mine(run(two, at("2026-11-16T11:05:00")))).toEqual([]);
  });

  it("one started, the other not: their joined alert is still the same one", () => {
    const two = [
      meeting("dentist", { start: "11:00", travelMin: 20, readyMin: 0 }), // leave 10:35
      meeting("ana", { start: "11:40", travelMin: 50, readyMin: 0 }), // leave 10:45
    ];
    const before = mine(run(two));
    expect(before).toHaveLength(1);
    expect(mine(run(two, at("2026-11-16T11:01:00"))).map(versionId)).toEqual(before.map(versionId));
  });

  it("added late: only its latest passed alert goes off, a minute from now", () => {
    const now = at("2026-11-16T10:00:00");
    const list = mine(run([meeting("late", { start: "10:30" })], now)); // get ready 9:20, leave 10:05
    expect(list).toEqual([expect.objectContaining({ key: "esmeworld-20261116-m-late-a", at: at("2026-11-16T09:20:00"), sendAt: now + 60_000 }),
      expect.objectContaining({ key: "esmeworld-20261116-m-late-b", at: at("2026-11-16T10:05:00") })]);
    const later = mine(run([meeting("late", { start: "10:30" })], at("2026-11-16T10:10:00")));
    expect(later.map((r) => r.key)).toEqual(["esmeworld-20261116-m-late-b"]);
  });

  it(`the ${MAX_MEETING_ALERTS} a day are counted over the whole day: ones gone off never let a later one in`, () => {
    const many = Array.from({ length: 14 }, (_, i) => meeting(`c${i}`, { how: "call", start: `${String(8 + i).padStart(2, "0")}:00` }));
    const keys = new Set<string>();
    for (let h = 0; h < 24 * 4; h++) {
      const now = at("2026-11-16T07:00:00") + h * 15 * 60_000;
      for (const r of mine(run(many, now))) keys.add(r.key);
    }
    expect(keys.size).toBe(MAX_MEETING_ALERTS);
  });

  it("different kinds close together are joined, each in its own words", () => {
    const list = mine(run([meeting("call", { how: "call", start: "10:50" }), meeting("walk", { start: "11:00", travelMin: 20, readyMin: 0 })]));
    expect(list).toHaveLength(1);
    expect(list[0]!.at).toBe(at("2026-11-16T10:35:00"));
  });

  it(`at most ${MAX_MEETING_ALERTS} meeting alerts a day, the soonest first`, () => {
    const many = Array.from({ length: 20 }, (_, i) => meeting(`m${i}`, { how: "call", start: `${String(9 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}` }));
    const list = mine(run(many));
    expect(list).toHaveLength(MAX_MEETING_ALERTS);
    expect(list[0]!.key).toBe("esmeworld-20261116-m-m0-a");
  });

  it("an edit (moved, renamed) changes the reminder's version; a meeting's alerts may move many times a day", () => {
    const a = mine(run([meeting("x", { start: "11:00" })]))[1]!;
    const b = mine(run([meeting("x", { start: "12:00" })]))[1]!;
    expect(a.key).toBe(b.key);
    expect(a.at).not.toBe(b.at);
    expect(a.maxCancels).toBeGreaterThanOrEqual(10);
  });

  it("meetings never count as to-dos left, and never stop the 1pm nudge", () => {
    const now = at("2026-11-16T13:40:00");
    const list = run([meeting("x", { start: "16:00" })], now);
    expect(list.some((r) => r.kind === "count")).toBe(false);
    expect(list.some((r) => r.kind === "nudge")).toBe(true);
  });

  describe("Plan your day and Review your day name the meetings", () => {
    it("Plan lists today's meetings in time order", () => {
      const list = run([meeting("b", { title: "Ana", start: "15:30", how: "call" }), meeting("a", { title: "Dentist", start: "11:00" })]);
      expect(list.find((r) => r.kind === "plan")!.title).toBe("Plan your day · 2 meetings: 11:00am Dentist, 3:30pm Ana");
      expect(run([meeting("a", { title: "Dentist" })]).find((r) => r.kind === "plan")!.title).toBe("Plan your day · 1 meeting: 11:00am Dentist");
    });

    it("too long for Due: the count and the first", () => {
      const list = run(["One", "Two", "Three", "Four", "Five", "Six"].map((t, i) => meeting(t, { title: `Pretend ${t} appointment`, start: `1${i}:00` })));
      const plan = list.find((r) => r.kind === "plan")!.title;
      expect(plan).toBe("Plan your day · 6 meetings, first 10:00am Pretend One appointment");
      expect(plan.length).toBeLessThanOrEqual(MAX_TITLE);
    });

    it("no meetings: the plain words; cancelled ones aren't named", () => {
      expect(run([]).find((r) => r.kind === "plan")!.title).toBe("Plan your day");
      expect(run([meeting("c", { status: "cancelled" })]).find((r) => r.kind === "plan")!.title).toBe("Plan your day");
    });

    it("a meeting with alerts off is still named (she still has it)", () => {
      expect(run([meeting("a", { title: "Dentist", alerts: "off" })]).find((r) => r.kind === "plan")!.title).toContain("Dentist");
    });

    it("Review names tomorrow's first meeting, with when to leave for one in person", () => {
      const list = run([meeting("b", { date: "2026-11-17", start: "10:00", title: "Ana", how: "call" }), meeting("a", { date: "2026-11-17", start: "08:30", title: "Dentist", travelMin: 20 })]);
      expect(list.find((r) => r.kind === "review")!.title).toBe("Review your day · tomorrow 8:30am Dentist (leave 8:05am)");
      const call = run([meeting("b", { date: "2026-11-17", start: "10:00", title: "Ana", how: "call" })]);
      expect(call.find((r) => r.kind === "review")!.title).toBe("Review your day · tomorrow 10:00am Ana");
    });

    it("named words can change many times before it goes off", () => {
      expect(run([meeting("a")]).find((r) => r.kind === "plan")!.maxCancels).toBeGreaterThanOrEqual(10);
    });
  });
});

// ---- the cron, with meetings in D1 ----------------------------------------------------------

const dueEnv = () => ({ ...env, DUE_TOKEN: FAKE_DUE_TOKEN, DUE_BASE_URL: FAKE_DUE_URL }) as Env;
let due: FakeDue;
beforeEach(() => {
  due = new FakeDue();
});
const activeKeys = () => due.activeIds().map(keyOf).sort();
const prefsRow = { id: "due", on: true, timeZone: "America/New_York" };
const row = (id: string, p: Record<string, unknown> = {}) => ({
  id, title: `Pretend ${id}`, date: "2026-11-16", start: "11:00", how: "in-person", areaId: "admin", status: "on", createdAt: "2026-11-10", ...p,
});
async function put(rows: { table: string; data: Record<string, unknown> }[], stamp = MORNING - 1000) {
  await syncOk(DEVICE_A, 0, rows.map((r) => change(String(r.data.id), stamp, { ...r.data, updatedAt: stamp }, r.table)), { now: Math.max(MORNING, stamp + 1000) });
}
const runAt = (now: number) => scheduled(dueEnv(), { now: () => now, dueFetch: due.fetch });

describe("Due cron: meetings from D1", () => {
  it("reads her meetings and fills Due; the Plan names them; nothing from notes or place goes to Due", async () => {
    await put([
      { table: "prefs", data: prefsRow },
      { table: "meetings", data: row("dentist", { travelMin: 20, notes: "secret meeting notes", place: "Secret Street 1" }) },
      { table: "meetings", data: row("ana", { how: "call", start: "15:00", link: "https://meet.example.com/x" }) },
      { table: "meetings", data: row("binned", { status: "deleted", deletedAt: "2026-11-15" }) },
      { table: "meetings", data: row("friday", { date: "2026-11-20" }) },
    ]);
    await runAt(MORNING);
    expect(activeKeys()).toEqual([
      "esmeworld-20261116-m-ana-a",
      "esmeworld-20261116-m-dentist-a",
      "esmeworld-20261116-m-dentist-b",
      "esmeworld-20261116-plan",
      "esmeworld-20261116-review",
    ]);
    const plan = [...due.reminders.values()].find((r) => keyOf(r.id) === "esmeworld-20261116-plan");
    expect(plan!.title).toBe("Plan your day · 2 meetings: 11:00am Pretend dentist, 3:00pm Pretend ana");
    const text = JSON.stringify(due.calls);
    expect(text).not.toContain("secret meeting notes");
    expect(text).not.toContain("Secret Street");
  });

  it("deleting a meeting cancels its alerts; moving it moves them", async () => {
    await put([{ table: "prefs", data: prefsRow }, { table: "meetings", data: row("x", { readyMin: 0 }) }]);
    await runAt(MORNING);
    const before = due.activeIds().find((id) => keyOf(id) === "esmeworld-20261116-m-x-b")!;
    await put([{ table: "meetings", data: row("x", { readyMin: 0, start: "12:00" }) }], MORNING);
    await runAt(MORNING + 60_000);
    const after = due.activeIds().find((id) => keyOf(id) === "esmeworld-20261116-m-x-b")!;
    expect(after).not.toBe(before);
    expect(due.reminders.get(after)!.dueAt).toBe("2026-11-16T11:35:00");
    await put([{ table: "meetings", data: row("x", { readyMin: 0, start: "12:00", status: "deleted", deletedAt: "2026-11-16" }) }], MORNING + 60_000);
    await runAt(MORNING + 2 * 60_000);
    expect(activeKeys()).toEqual(["esmeworld-20261116-plan", "esmeworld-20261116-review"]);
  });

  it("a meeting is never counted in the 2pm to-dos", async () => {
    await put([{ table: "prefs", data: prefsRow }, { table: "meetings", data: row("x", { start: "17:00" }) }]);
    await runAt(at("2026-11-16T13:45:00"));
    expect(activeKeys().some((k) => k.endsWith("-count"))).toBe(false);
  });

  it("Due off: meetings are not even read, nothing is made", async () => {
    await put([{ table: "prefs", data: { ...prefsRow, on: false } }, { table: "meetings", data: row("x") }]);
    await runAt(MORNING);
    expect(due.mutations()).toEqual([]);
  });
});

// ---- Meetings Phase 2: meetings imported from a calendar ------------------------------------

describe("Due: meetings from a calendar (Meetings Phase 2)", () => {
  it.each(VIEW_CASES)("seen the same as in the app: $name", ({ row: r, src, tz, want }) => {
    const got = dueMeetingOf(
      { ...r, id: String(r.id), srcId: (r.src as { id?: string } | undefined)?.id },
      src,
      tz,
    );
    if (want === null) return expect(got).toBeNull();
    expect(got).toEqual(expect.objectContaining(want));
    if (!want.allDay) expect(got!.allDay).toBeUndefined();
  });

  it("an all-day event: named in Plan, never a timed alert, never Review's first", () => {
    const list = run([meeting("fest", { allDay: true, start: "00:00", date: "2026-11-16" }), meeting("tmr", { allDay: true, start: "00:00", date: "2026-11-17" })]);
    expect(mine(list)).toEqual([]);
    expect(list.find((r) => r.kind === "plan")!.title).toBe("Plan your day · 1 meeting: All day Pretend fest");
    expect(list.find((r) => r.kind === "review")!.title).toBe("Review your day");
  });

  it("never two alerts for one meeting: a typed one and its calendar copy at the same moment count once", () => {
    const list = run([meeting("typed", { title: "Pretend dentist" }), meeting("m-ek-1", { title: "pretend  Dentist " })]);
    expect(mine(list).map((r) => r.key)).toEqual(["esmeworld-20261116-m-m-ek-1-a", "esmeworld-20261116-m-m-ek-1-b"]);
    expect(list.find((r) => r.kind === "plan")!.title).toBe("Plan your day · 1 meeting: 11:00am pretend  Dentist ");
  });

  it("the one kept has alerts on; a cancelled duplicate never hides the live one", () => {
    expect(mine(run([meeting("a", { alerts: "off" }), meeting("b")])).map((r) => r.key)[0]).toBe("esmeworld-20261116-m-b-a");
    expect(mine(run([meeting("a", { status: "cancelled" }), meeting("b")])).map((r) => r.key)[0]).toBe("esmeworld-20261116-m-b-a");
  });

  it("different titles or moments are different meetings", () => {
    expect(mine(run([meeting("a", { title: "One", travelMin: 0 }), meeting("b", { title: "Two", travelMin: 0, start: "15:00" })]))).toHaveLength(2);
  });
});

describe("Due cron: meetings from a calendar (Meetings Phase 2)", () => {
  const stub = (id: string, srcId: string, p: Record<string, unknown> = {}) => ({
    id, src: { table: "meetsrc", id: srcId }, areaId: "admin", status: "on", createdAt: "2026-11-10", ...p,
  });
  const src = (id: string, p: Record<string, unknown> = {}) => ({
    id, kind: "ek", status: "confirmed", title: "Pretend clinic", startsAt: "2026-11-16T11:00:00-05:00", calendar: "Pretend Home",
    myResponse: "accepted", place: "Secret Clinic Street", inPerson: true, ...p,
  });
  const S1 = "ek-11111111111111111111111111111111";
  const S2 = "ek-22222222222222222222222222222222";

  it("an imported meeting gets the same alerts as a typed one, from its calendar copy; no place goes to Due", async () => {
    await put([
      { table: "prefs", data: prefsRow },
      { table: "meetsrc", data: src(S1) },
      { table: "meetings", data: stub("m-ek-1", S1) },
      // A call in the calendar (no place), at 7pm UTC = 2pm New York.
      { table: "meetsrc", data: src(S2, { title: "Pretend call", startsAt: "2026-11-16T19:00:00Z", place: undefined, inPerson: undefined }) },
      { table: "meetings", data: stub("m-ek-2", S2) },
    ]);
    await runAt(MORNING);
    expect(activeKeys()).toEqual([
      "esmeworld-20261116-m-m-ek-1-a",
      "esmeworld-20261116-m-m-ek-1-b",
      "esmeworld-20261116-m-m-ek-2-a",
      "esmeworld-20261116-plan",
      "esmeworld-20261116-review",
    ]);
    const plan = [...due.reminders.values()].find((r) => keyOf(r.id) === "esmeworld-20261116-plan");
    expect(plan!.title).toBe("Plan your day · 2 meetings: 11:00am Pretend clinic, 2:00pm Pretend call");
    expect(JSON.stringify(due.calls)).not.toContain("Secret Clinic");
  });

  it("her own changes win (title, travel); the calendar moving it moves the alerts", async () => {
    await put([
      { table: "prefs", data: prefsRow },
      { table: "meetsrc", data: src(S1) },
      { table: "meetings", data: stub("m-ek-1", S1, { title: "My clinic", travelMin: 0 }) },
    ]);
    await runAt(MORNING);
    const first = [...due.reminders.values()].find((r) => keyOf(r.id) === "esmeworld-20261116-m-m-ek-1-a")!;
    expect(first.title).toBe("My clinic at 11:00am");
    await put([{ table: "meetsrc", data: src(S1, { startsAt: "2026-11-16T13:00:00-05:00" }) }], MORNING);
    await runAt(MORNING + 60_000);
    const moved = [...due.reminders.values()].find((r) => keyOf(r.id) === "esmeworld-20261116-m-m-ek-1-a" && due.activeIds().includes(r.id))!;
    expect(moved.dueAt).toBe("2026-11-16T12:30:00"); // 30 min before 1:00pm (due-alarms: the default lead is 30)
  });

  it("cancelled or declined in the calendar: its alerts are cancelled; Keep it brings them back; gone keeps them", async () => {
    await put([{ table: "prefs", data: prefsRow }, { table: "meetsrc", data: src(S1) }, { table: "meetings", data: stub("m-ek-1", S1, { travelMin: 0 }) }]);
    await runAt(MORNING);
    expect(activeKeys()).toContain("esmeworld-20261116-m-m-ek-1-a");
    await put([{ table: "meetsrc", data: src(S1, { status: "cancelled" }) }], MORNING);
    await runAt(MORNING + 60_000);
    expect(activeKeys()).not.toContain("esmeworld-20261116-m-m-ek-1-a");
    await put([{ table: "meetings", data: stub("m-ek-1", S1, { travelMin: 0, keepDespiteCancel: true }) }], MORNING + 60_000);
    await runAt(MORNING + 2 * 60_000);
    expect(activeKeys()).toContain("esmeworld-20261116-m-m-ek-1-a");
    await put([{ table: "meetsrc", data: src(S1, { status: "gone", missed: 2 }) }, { table: "meetings", data: stub("m-ek-1", S1, { travelMin: 0 }) }], MORNING + 2 * 60_000);
    await runAt(MORNING + 3 * 60_000);
    expect(activeKeys()).toContain("esmeworld-20261116-m-m-ek-1-a");
    await put([{ table: "meetsrc", data: src(S1, { myResponse: "declined" }) }], MORNING + 3 * 60_000);
    await runAt(MORNING + 4 * 60_000);
    expect(activeKeys()).not.toContain("esmeworld-20261116-m-m-ek-1-a");
  });

  it("a typed meeting and the same event in her calendar: one set of alerts", async () => {
    await put([
      { table: "prefs", data: prefsRow },
      { table: "meetings", data: row("typed", { title: "Pretend clinic", travelMin: 0 }) },
      { table: "meetsrc", data: src(S1) },
      { table: "meetings", data: stub("m-ek-1", S1, { travelMin: 0 }) },
    ]);
    await runAt(MORNING);
    expect(activeKeys().filter((k) => k.includes("-m-"))).toHaveLength(1);
  });

  it("an imported meeting whose calendar copy hasn't arrived, or was emptied, has no alerts", async () => {
    await put([
      { table: "prefs", data: prefsRow },
      { table: "meetings", data: stub("m-ek-1", S1) },
      { table: "meetsrc", data: { id: S2, kind: "ek", status: "purged" } },
      { table: "meetings", data: stub("m-ek-2", S2) },
    ]);
    await runAt(MORNING);
    expect(activeKeys()).toEqual(["esmeworld-20261116-plan", "esmeworld-20261116-review"]);
  });

  it("an imported meeting on another day isn't read for today", async () => {
    await put([
      { table: "prefs", data: prefsRow },
      { table: "meetsrc", data: src(S1, { startsAt: "2026-11-25T11:00:00-05:00" }) },
      { table: "meetings", data: stub("m-ek-1", S1) },
    ]);
    await runAt(MORNING);
    expect(activeKeys()).toEqual(["esmeworld-20261116-plan", "esmeworld-20261116-review"]);
  });
});

// ---- Fix round 1 (review, 1 Dec 2026) ---------------------------------------------------------

describe("Due: a full day of meetings (review C2)", () => {
  const roomSrc = (n: number) => ({
    title: `Pretend work ${n}`, startsAt: `2026-11-16T${String(8 + n).padStart(2, "0")}:00:00-05:00`, status: "confirmed", myResponse: "accepted", place: `Room 4.0${n}`,
  });
  it("7 room-booked work meetings and a dentist: rooms are calls (one alert each) and the dentist keeps both alerts", () => {
    const work = [0, 1, 2, 3, 4, 5, 6].map((n) => dueMeetingOf({ id: `m-ek-${n}`, status: "on", srcId: `ek-${n}` }, roomSrc(n), "America/New_York")!);
    expect(work.every((m) => m.how === "call")).toBe(true);
    const list = mine(run([...work, meeting("dentist", { title: "Pretend dentist", start: "17:30", travelMin: 20 })], at("2026-11-16T06:00:00")));
    expect(list.filter((r) => r.title.includes("Pretend dentist"))).toHaveLength(2);
    expect(list.filter((r) => r.title.includes("Pretend work"))).toHaveLength(7);
  });

  it("a copy the Mac marked as a real place is in person", () => {
    expect(dueMeetingOf({ id: "m", status: "on", srcId: "ek-1" }, { ...roomSrc(1), inPerson: true }, "America/New_York")!.how).toBe("in-person");
  });

  it("too many to send one by one: never dropped; the closest are merged (each keeps its words)", () => {
    // 10 in person at 9:00, 9:30 … 13:30 (2 alerts each = 20) and a dentist at 17:30.
    const many = Array.from({ length: 10 }, (_, i) => meeting(`w${i}`, { title: `Pretend in-person ${i}`, start: `${String(9 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`, travelMin: 0 + 15, readyMin: 20 }));
    const list = mine(run([...many, meeting("dentist", { title: "Pretend dentist", start: "17:30" })], at("2026-11-16T06:00:00")));
    expect(list.length).toBeLessThanOrEqual(MAX_MEETING_ALERTS);
    const text = list.map((r) => r.title).join(" | ");
    for (let i = 0; i < 10; i++) expect(text).toContain(`Pretend in-person ${i}`);
    expect(text).toContain("Pretend dentist");
    expect(list.some((r) => / · /.test(r.title))).toBe(true);
  });

  it("the merging is stable: the same day gives the same alerts on every run", () => {
    const many = Array.from({ length: 10 }, (_, i) => meeting(`w${i}`, { start: `${String(9 + i).padStart(2, "0")}:00`, travelMin: 15 }));
    const a = mine(run(many, at("2026-11-16T06:00:00")));
    const b = mine(run(many, at("2026-11-16T07:00:00")));
    expect(b.map((r) => [r.key, r.title, r.at])).toEqual(a.map((r) => [r.key, r.title, r.at]));
  });
});

describe("Due: cancelled, replaced, private (review C1, I3, privacy)", () => {
  const src = { title: "Pretend class", startsAt: "2026-11-16T11:00:00-05:00", status: "cancelled", myResponse: "accepted" };
  it("a copy cancelled and later deleted stays cancelled (the Mac keeps it cancelled): no alerts", () => {
    const m = dueMeetingOf({ id: "m", status: "on", srcId: "ek-1" }, { ...src, missed: 2 } as never, "America/New_York")!;
    expect(m.status).toBe("cancelled");
  });
  it("an occurrence replaced by a 'this and future' split: no alerts (until Keep it: fix round 2)", () => {
    const m = dueMeetingOf({ id: "m", status: "on", srcId: "ek-1" }, { ...src, status: "replaced" }, "America/New_York")!;
    expect(m.status).toBe("cancelled");
  });
  it("Private on Due: Due sees 'Meeting', never the title (the meeting's own choice, else its calendar's)", () => {
    const list = run([meeting("secret", { title: "Pretend therapy", private: true, travelMin: 0 })]);
    const text = JSON.stringify(list);
    expect(text).not.toContain("Pretend therapy");
    expect(mine(list)[0]!.title).toBe("Meeting at 11:00am");
    expect(list.find((r) => r.kind === "plan")!.title).toBe("Plan your day · 1 meeting: 11:00am Meeting");
    expect(dueMeetingOf({ id: "m", status: "on", srcId: "ek-1" }, { ...src, status: "confirmed", privateOnDue: true }, "UTC")!.private).toBe(true);
    expect(dueMeetingOf({ id: "m", status: "on", srcId: "ek-1", privateOnDue: false }, { ...src, status: "confirmed", privateOnDue: true }, "UTC")!.private).toBeUndefined();
    expect(dueMeetingOf({ id: "m", title: "x", date: "2026-11-16", start: "10:00", how: "call", status: "on", privateOnDue: true }, null, "UTC")!.private).toBe(true);
  });
});

describe("Due cron: fix round 1", () => {
  const S1 = "ek-11111111111111111111111111111111";
  const stub = (p: Record<string, unknown> = {}) => ({ id: "m-ek-1", src: { table: "meetsrc", id: S1 }, areaId: "admin", status: "on", createdAt: "2026-11-10", ...p });
  const src = (p: Record<string, unknown> = {}) => ({
    id: S1, kind: "ek", status: "confirmed", title: "Pretend secret", startsAt: "2026-11-16T11:00:00-05:00", calendar: "Pretend Work", myResponse: "accepted", ...p,
  });
  it("a private calendar's meeting reaches Due as 'Meeting'; in person only when the Mac said so", async () => {
    await put([{ table: "prefs", data: prefsRow }, { table: "meetsrc", data: src({ privateOnDue: true, place: "Room 1" }) }, { table: "meetings", data: stub() }]);
    await runAt(MORNING);
    expect(JSON.stringify(due.calls)).not.toContain("Pretend secret");
    expect(activeKeys()).toEqual(["esmeworld-20261116-m-m-ek-1-a", "esmeworld-20261116-plan", "esmeworld-20261116-review"]);
  });
  it("cancelled, then deleted in Calendar (still cancelled, missed): no alerts", async () => {
    await put([{ table: "prefs", data: prefsRow }, { table: "meetsrc", data: src({ status: "cancelled", missed: 2 }) }, { table: "meetings", data: stub() }]);
    await runAt(MORNING);
    expect(activeKeys()).toEqual(["esmeworld-20261116-plan", "esmeworld-20261116-review"]);
  });
  it("yesterday's imported meetings never crowd out today's (the 60-row cap)", async () => {
    const rows: { table: string; data: Record<string, unknown> }[] = [{ table: "prefs", data: prefsRow }];
    for (let i = 0; i < 60; i++) {
      const id = `ek-${String(i).padStart(32, "a")}`;
      rows.push({ table: "meetsrc", data: src({ id, startsAt: `2026-11-15T${String(8 + (i % 12)).padStart(2, "0")}:00:00-05:00` }) });
      rows.push({ table: "meetings", data: { ...stub(), id: `m-${id}`, src: { table: "meetsrc", id } } });
    }
    rows.push({ table: "meetsrc", data: src({ id: S1, title: "Pretend today" }) }, { table: "meetings", data: stub() });
    await put(rows);
    await runAt(MORNING);
    expect(activeKeys()).toContain("esmeworld-20261116-m-m-ek-1-a");
  });
});

// ---- Fix round 2 (re-review, 2 Dec 2026) --------------------------------------------------------

describe("fix round 2: replaced, Keep it, all-day typed, private duplicates", () => {
  const src = { title: "Pretend therapy", startsAt: "2026-11-16T11:00:00-05:00", status: "replaced", myResponse: "accepted", inPerson: true };
  it("Keep it or Still on beats 'replaced' (a split taken wrongly never hides her meeting for good)", () => {
    expect(dueMeetingOf({ id: "m", status: "on", srcId: "ek-1" }, src, "America/New_York")!.status).toBe("cancelled");
    expect(dueMeetingOf({ id: "m", status: "on", srcId: "ek-1", keepDespiteCancel: true }, src, "America/New_York")!.status).toBe("on");
  });
  it("a typed all-day meeting (from an all-day edit in Calendar) gets no timed alert", () => {
    const m = dueMeetingOf({ id: "m", title: "Pretend fair", date: "2026-11-16", start: "00:00", how: "call", status: "on", allDay: true }, null, "UTC")!;
    expect(m.allDay).toBe(true);
    expect(mine(run([m]))).toEqual([]);
  });
  it("a typed duplicate of a private-calendar meeting stays private (R-M3)", () => {
    const list = run([meeting("a-typed", { title: "Pretend therapy", travelMin: 0 }), meeting("m-ek-1", { title: "Pretend therapy", travelMin: 0, private: true })]);
    expect(JSON.stringify(list)).not.toContain("Pretend therapy");
  });
});

describe("fix round 2: merged alerts keep their words (R-M1)", () => {
  it("each meeting's own lead stays ('Get ready: …', 'Leave now: …'), and it fires at the earliest real alert", () => {
    const many = Array.from({ length: 10 }, (_, i) => meeting(`w${i}`, { title: `Pretend visit ${i}`, start: `${String(9 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`, travelMin: 15, readyMin: 20 }));
    const all = [...many, meeting("dentist", { title: "Pretend dentist", start: "17:30" })];
    const list = mine(run(all, at("2026-11-16T06:00:00")));
    const merged = list.filter((r) => / · /.test(r.title) || /meetings/.test(r.title));
    expect(merged.length).toBeGreaterThan(0);
    for (const r of merged) {
      expect(r.title).not.toMatch(/^\d+ meetings/);
      expect(r.title).toMatch(/(Get ready|Leave now|Coming up): /);
    }
    // Never earlier than the earliest alert it holds: the soonest alert of the day is still first.
    const firstReal = Math.min(...list.map((r) => r.at));
    expect(list[0]!.at).toBe(firstReal);
  });
});

describe("Due cron: fix round 2, un-merging never re-sends (R-M2)", () => {
  it("7 in-person meetings merged to 12; one cancelled mid-morning: nothing already sent is sent again", async () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({ table: "meetings", data: row(`v${i}`, { title: `Pretend visit ${i}`, start: `${String(9 + i).padStart(2, "0")}:00` }) }));
    await put([{ table: "prefs", data: prefsRow }, ...rows], at("2026-11-16T06:00:00") - 1000);
    await scheduled(dueEnv(), { now: () => at("2026-11-16T06:00:00"), dueFetch: due.fetch });
    const before = due.mutations().filter((c) => c.method === "POST").length;
    await put([{ table: "meetings", data: row("v6", { title: "Pretend visit 6", start: "15:00", status: "deleted", deletedAt: "2026-11-16" }) }], at("2026-11-16T09:04:00"));
    await scheduled(dueEnv(), { now: () => at("2026-11-16T09:05:00"), dueFetch: due.fetch });
    const late = due.mutations().slice(before).filter((c) => c.method === "POST" && Date.parse(`${String(c.body!.dueAt)}-05:00`) <= at("2026-11-16T09:07:00"));
    expect(late.map((c) => [c.body!.title, c.body!.dueAt])).toEqual([]);
  });
});
