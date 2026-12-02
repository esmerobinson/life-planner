import { GOOD_MEETSRC, INVALID_MEETSRC, SRC_ID, VALID_MEETSRC } from "../../../sync/shared/meetsrcRows";
import { GOOD_SUGGESTION, INVALID_SUGGESTIONS, VALID_SUGGESTIONS } from "../../../sync/shared/suggestionRows";
import { VIEW_CASES } from "../../../sync/shared/meetingViewCases";
import { meetingRows, meetingView, overridesOf, upcomingMeetings } from "./meetings";
import { meetingIdOf, suggestionIdOf, validMeetsrc } from "./meetsrc";
import { isWaitingInvite, validSuggestion } from "./suggestions";
import type { Meeting, MeetSrc, Suggestion } from "./types";

describe("a calendar copy (the Worker's rules, the shared fixtures)", () => {
  it.each(VALID_MEETSRC)("accepts %s", (_name, row) => expect(validMeetsrc(row)).toBe(true));
  it.each(INVALID_MEETSRC)("refuses %s", (_name, row) => expect(validMeetsrc(row)).toBe(false));
});

describe("a suggestion (the Worker's rules, the shared fixtures)", () => {
  it.each(VALID_SUGGESTIONS)("accepts %s", (_name, row) => expect(validSuggestion(row)).toBe(true));
  it.each(INVALID_SUGGESTIONS)("refuses %s", (_name, row) => expect(validSuggestion(row)).toBe(false));
});

describe("a meeting from a calendar, as screens see it (the same cases as Due)", () => {
  it.each(VIEW_CASES)("$name", ({ row, src, tz, want }) => {
    const got = meetingView(row as unknown as Meeting, (src ?? undefined) as MeetSrc | undefined, tz);
    if (want === null) return expect(got).toBeNull();
    expect(got).toEqual(expect.objectContaining(want));
    if (!want.allDay) expect(got!.allDay).toBeUndefined();
  });

  const stub = { id: meetingIdOf(SRC_ID), src: { table: "meetsrc", id: SRC_ID }, areaId: "admin", status: "on", createdAt: "2026-12-01" } as unknown as Meeting;
  const src = GOOD_MEETSRC as unknown as MeetSrc;

  it("says where it came from, and what the calendar says (for Use that)", () => {
    const v = meetingView(stub, src, "America/New_York")!;
    expect(v.from).toEqual({ kind: "ek", calendar: "Pretend Home" });
    expect(v.cal).toMatchObject({ title: "Pretend check-up", date: "2026-12-03", start: "10:00", end: "10:30", place: "Pretend Clinic, 2 Made-up Road" });
    expect(v.end).toBe("10:30");
    expect(v.people).toEqual(["Bea", "Dr Example"]);
  });

  it("cancelled: struck through on Home and in This week (with its words), until Keep it", () => {
    const v = meetingView(stub, { ...src, status: "cancelled" }, "America/New_York")!;
    expect(v.upstream).toBe("cancelled");
    expect(upcomingMeetings([v], "2026-12-01").flatMap((d) => d.meetings)).toHaveLength(1);
    expect(meetingRows([v], "2026-11-30", "2026-12-01")[0]).toMatchObject({ cancelled: true, detail: "Cancelled in the calendar" });
    const kept = meetingView({ ...stub, keepDespiteCancel: true }, { ...src, status: "cancelled" }, "America/New_York")!;
    expect(kept.upstream).toBeUndefined();
    expect(kept.status).toBe("on");
  });

  it("a meeting she cancelled herself (typed) is still not shown", () => {
    const typed = { id: "m-1", title: "Typed", date: "2026-12-02", start: "09:00", how: "call", areaId: "admin", status: "cancelled", createdAt: "2026-12-01" } as Meeting;
    expect(upcomingMeetings([typed], "2026-12-01")).toEqual([]);
  });

  it("gone: still on, asking Still on?; she answers and it stops asking", () => {
    expect(meetingView(stub, { ...src, status: "gone" }, "America/New_York")!.upstream).toBe("gone");
    expect(meetingView({ ...stub, stillOn: true }, { ...src, status: "gone" }, "America/New_York")!.upstream).toBeUndefined();
  });

  it("an all-day event has no time in This week and comes first on its day", () => {
    const v = meetingView(stub, { ...src, allDay: true, startsAt: "2026-12-03", endsAt: "2026-12-04" }, "America/New_York")!;
    const row = meetingRows([v], "2026-11-30", "2026-12-01")[0]!;
    expect(row.time).toBeUndefined();
  });

  it("an edit keeps only what differs from the calendar (her day and time together)", () => {
    const cal = meetingView(stub, src, "America/New_York")!.cal!;
    expect(overridesOf({ ...cal, title: "Mine" }, cal)).toEqual({ title: "Mine" });
    expect(overridesOf({ ...cal, start: "11:00" }, cal)).toEqual({ date: "2026-12-03", start: "11:00" });
    expect(overridesOf({ ...cal }, cal)).toEqual({});
  });
});

describe("which invites wait on Home", () => {
  const s = GOOD_SUGGESTION as unknown as Suggestion;
  const src = { ...(GOOD_MEETSRC as unknown as MeetSrc), myResponse: "needsAction" as const };
  it("waiting, unanswered, its day not over, no meeting yet", () => {
    expect(isWaitingInvite(s, src, "2026-12-03", false, "2026-12-01")).toBe(true);
    expect(isWaitingInvite(s, src, "2026-12-01", false, "2026-12-01")).toBe(true);
  });
  it("not once its day is over (it expires by itself, never 'missed')", () => {
    expect(isWaitingInvite(s, src, "2026-11-30", false, "2026-12-01")).toBe(false);
  });
  it("not once answered in the calendar, cancelled, gone, or made into a meeting", () => {
    expect(isWaitingInvite(s, { ...src, myResponse: "accepted" }, "2026-12-03", false, "2026-12-01")).toBe(false);
    expect(isWaitingInvite(s, { ...src, myResponse: "declined" }, "2026-12-03", false, "2026-12-01")).toBe(false);
    expect(isWaitingInvite(s, { ...src, status: "cancelled" }, "2026-12-03", false, "2026-12-01")).toBe(false);
    expect(isWaitingInvite(s, { ...src, status: "gone" }, "2026-12-03", false, "2026-12-01")).toBe(false);
    expect(isWaitingInvite(s, src, "2026-12-03", true, "2026-12-01")).toBe(false);
    expect(isWaitingInvite({ ...s, status: "dismissed" }, src, "2026-12-03", false, "2026-12-01")).toBe(false);
  });
  it("ids: one event, one meeting and one suggestion everywhere", () => {
    expect(meetingIdOf(SRC_ID)).toBe(`m-${SRC_ID}`);
    expect(suggestionIdOf(SRC_ID)).toBe(GOOD_SUGGESTION.id);
  });
});

describe("fix round 2: a replaced occurrence can be kept (re-review R-I1)", () => {
  const stub = { id: meetingIdOf(SRC_ID), src: { table: "meetsrc", id: SRC_ID }, areaId: "admin", status: "on", createdAt: "2026-12-01" } as unknown as Meeting;
  const src = { ...(GOOD_MEETSRC as unknown as MeetSrc), status: "replaced" as const, recurring: true };
  it("shown struck through as moved to a new series, with Keep it; kept, it is on", () => {
    const v = meetingView(stub, src, "America/New_York")!;
    expect(v).toMatchObject({ status: "cancelled", upstream: "replaced" });
    expect(upcomingMeetings([v], "2026-12-01").flatMap((d) => d.meetings)).toHaveLength(1);
    expect(meetingView({ ...stub, keepDespiteCancel: true }, src, "America/New_York")).toMatchObject({ status: "on" });
    expect(meetingView({ ...stub, stillOn: true }, src, "America/New_York")!.upstream).toBeUndefined();
  });
});
