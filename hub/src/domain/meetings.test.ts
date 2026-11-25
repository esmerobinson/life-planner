import { GOOD_MEETING, INVALID_MEETINGS, VALID_MEETINGS } from "../../../sync/shared/meetingRows";
import {
  DEFAULT_READY_MIN, DEFAULT_TRAVEL_MIN, getReadyTime, isPast, leaveByTime, meetingRows, meetingWhere, upcomingMeetings, validMeeting,
} from "./meetings";
import type { Item, Meeting } from "./types";
import { itemRows, weekDays } from "./week";

const meeting = (id: string, p: Partial<Meeting> = {}): Meeting => ({
  id, title: `Pretend ${id}`, date: "2026-11-25", start: "11:00", how: "in-person", areaId: "admin", status: "on", createdAt: "2026-11-20", ...p,
});

describe("a meeting row (the Worker's rules, the shared fixtures)", () => {
  it.each(VALID_MEETINGS)("accepts %s", (_name, row) => {
    expect(validMeeting(row)).toBe(true);
  });
  it.each(INVALID_MEETINGS)("refuses %s", (_name, row) => {
    expect(validMeeting(row)).toBe(false);
  });
  it("and an area this version has (a newer one waits in quarantine)", () => {
    expect(validMeeting({ ...GOOD_MEETING, areaId: "gardening" })).toBe(false);
    expect(validMeeting({ ...GOOD_MEETING, areaId: "mind" })).toBe(true);
  });
});

describe("when to go", () => {
  it("leave by = start − travel − 5 minutes; get ready its lead before that", () => {
    const m = meeting("x", { start: "11:00", travelMin: 25, readyMin: 45 });
    expect(leaveByTime(m)).toBe("10:30");
    expect(getReadyTime(m)).toBe("09:45");
  });
  it("defaults: 20 minutes' travel, 45 to get ready", () => {
    expect(DEFAULT_TRAVEL_MIN).toBe(20);
    expect(DEFAULT_READY_MIN).toBe(45);
    expect(leaveByTime(meeting("x"))).toBe("10:35");
    expect(getReadyTime(meeting("x"))).toBe("09:50");
  });
  it("a call, or no travel: no leave-by; no get-ready at 0", () => {
    expect(leaveByTime(meeting("x", { how: "call" }))).toBeUndefined();
    expect(leaveByTime(meeting("x", { travelMin: 0 }))).toBeUndefined();
    expect(getReadyTime(meeting("x", { readyMin: 0 }))).toBeUndefined();
  });
  it("early in the morning, leave-by is still a time (the day before's, past midnight)", () => {
    expect(leaveByTime(meeting("x", { start: "00:10", travelMin: 20 }))).toBe("23:45");
  });
});

describe("Home's Appointments/meetings", () => {
  const list = [
    meeting("later", { date: "2026-11-27", start: "09:00" }),
    meeting("pm", { start: "15:30" }),
    meeting("am", { start: "08:30" }),
    meeting("far", { date: "2026-11-29" }),
    meeting("binned", { status: "deleted", deletedAt: "2026-11-24" }),
    meeting("cancelled", { status: "cancelled" }),
    meeting("yesterday", { date: "2026-11-24" }),
  ];

  it("today's and the next 3 days', each day in time order; never binned, cancelled or past days", () => {
    const days = upcomingMeetings(list, "2026-11-25");
    expect(days.map((d) => [d.date, d.meetings.map((m) => m.id)])).toEqual([
      ["2026-11-25", ["am", "pm"]],
      ["2026-11-27", ["later"]],
    ]);
  });

  it("a meeting is past once it has ended (its end, else its start), so it can fade", () => {
    const m = meeting("x", { start: "11:00", end: "12:00" });
    expect(isPast(m, "2026-11-25", "11:30")).toBe(false);
    expect(isPast(m, "2026-11-25", "12:00")).toBe(true);
    expect(isPast(meeting("y", { start: "11:00" }), "2026-11-25", "11:01")).toBe(true);
    expect(isPast(m, "2026-11-26", "08:00")).toBe(true);
    expect(isPast(meeting("z", { date: "2026-11-26" }), "2026-11-25", "23:00")).toBe(false);
  });

  it("where: the place, or the link for a call", () => {
    expect(meetingWhere(meeting("x", { place: "Pretend Clinic" }))).toEqual({ place: "Pretend Clinic" });
    expect(meetingWhere(meeting("x", { how: "call", link: "https://meet.example.com/x" }))).toEqual({ link: "https://meet.example.com/x" });
    expect(meetingWhere(meeting("x", { how: "call" }))).toEqual({});
  });
});

describe("This week: meetings are timed rows in their day", () => {
  const todo = (id: string, p: Partial<Item> = {}): Item => ({
    id, kind: "task", title: `Pretend ${id}`, links: [], areaId: "admin", priority: 2, status: "open", createdAt: "2026-11-01", touchedAt: "2026-11-01", ...p,
  });

  it("each meeting on its day with its time, opening its panel, never ticked or crossed out", () => {
    const rows = meetingRows([meeting("m", { date: "2026-11-24", place: "Pretend Clinic" }), meeting("next", { date: "2026-12-01" }), meeting("gone", { status: "deleted" })], "2026-11-23", "2026-11-25");
    expect(rows).toEqual([
      expect.objectContaining({ key: "meeting:m", kind: "meeting", date: "2026-11-24", time: "11:00", openId: "m", done: false, tickable: false, detail: "Pretend Clinic" }),
    ]);
    expect(rows[0]!.itemId).toBeUndefined();
  });

  it("first in the day by time, among timed to-dos, before untimed ones and habits", () => {
    const monday = "2026-11-23";
    const items = [todo("untimed", { due: "2026-11-25" }), todo("timed", { due: "2026-11-25", time: "10:00" }), todo("habit", { recur: ["wed"] })];
    const rows = [...itemRows(items, monday, "2026-11-25"), ...meetingRows([meeting("m", { start: "09:30" }), meeting("n", { start: "16:00", how: "call" })], monday, "2026-11-25")];
    const wed = weekDays(rows, monday, "2026-11-25")[2]!;
    expect(wed.rows.map((r) => r.key)).toEqual(["meeting:m", "item:timed", "meeting:n", "item:untimed", "habit:habit"]);
  });

  it("a call says so in its small line", () => {
    expect(meetingRows([meeting("c", { how: "call" })], "2026-11-23", "2026-11-25")[0]!.detail).toBe("Call or video");
  });
});
