import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../data/db";
import { CALENDAR_SETTINGS_KEY } from "../data/calendarSync";
import type { Meeting, MeetSrc, Suggestion } from "../domain/types";
import { installFakeCalendar, removeFakeCalendar } from "../test/fakeCalendar";
import { renderApp } from "../test/renderApp";

// Meetings Phase 2 (Esme, 25 Nov and 1 Dec 2026): calendars on Home, invites, Open Calendar, the
// easy add, the Calendars card. All data is made up. Wednesday 25 November 2026, midday.
const TODAY = "2026-11-25";
const SRC = "ek-0123456789abcdef0123456789abcdef";
const SRC2 = "ek-fedcba9876543210fedcba9876543210";
/** A moment on this machine's clock, as a calendar copy holds it. */
const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).toISOString().replace(/\.\d{3}Z$/, "Z");
const src = (id: string, p: Partial<MeetSrc> = {}): MeetSrc => ({
  id, kind: "ek", status: "confirmed", title: "Pretend check-up", startsAt: at(25, 15), endsAt: at(25, 16), calendar: "Pretend Home",
  place: "Pretend Clinic", inPerson: true, myResponse: "accepted", createdAt: TODAY, ...p,
});
const stub = (srcId: string, p: Partial<Meeting> = {}): Meeting =>
  ({ id: `m-${srcId}`, src: { table: "meetsrc", id: srcId }, areaId: "admin", status: "on", createdAt: TODAY, updatedAt: 1, ...p }) as Meeting;
const invite = (srcId: string): Suggestion => ({
  id: `s-${srcId}`, kind: "new", via: "invite", status: "waiting", src: { table: "meetsrc", id: srcId }, label: "Invite · Pretend Work", createdAt: TODAY, updatedAt: 1,
});

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.meetings.clear(), db.meetsrc.clear(), db.suggestions.clear(), db.syncMeta.clear(), db.pending.clear()]);
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  removeFakeCalendar();
});

const section = () => screen.findByRole("region", { name: "Appointments/meetings" });
const user = () => userEvent.setup({ advanceTimers: () => undefined });

describe("Home: meetings from her calendar", () => {
  it("an imported meeting shows like a typed one (time, title, place, when to leave)", async () => {
    await db.meetsrc.put(src(SRC));
    await db.meetings.put(stub(SRC));
    renderApp("/", TODAY);
    const s = await section();
    const row = (await within(s).findByText("Pretend check-up")).closest("li")!;
    expect(row).toHaveTextContent("3:00pm–4:00pm");
    expect(row).toHaveTextContent("Pretend Clinic");
    expect(row).toHaveTextContent("Leave by 2:35pm");
  });

  it("cancelled in the calendar: struck through, said calmly, and Keep it brings it back", async () => {
    const u = user();
    await db.meetsrc.put(src(SRC, { status: "cancelled" }));
    await db.meetings.put(stub(SRC));
    renderApp("/", TODAY);
    const s = await section();
    const row = (await within(s).findByText("Pretend check-up")).closest("li")!;
    expect(row).toHaveClass("is-cancelled");
    expect(row).toHaveTextContent("Cancelled in Apple Calendar");
    expect(s.textContent).not.toMatch(/missed|overdue|late/i);
    await u.click(within(row).getByRole("button", { name: "Keep it: Pretend check-up" }));
    await waitFor(() => expect(within(s).getByText("Pretend check-up").closest("li")).not.toHaveClass("is-cancelled"));
    expect((await db.meetings.get(`m-${SRC}`))!.keepDespiteCancel).toBe(true);
  });

  it("gone from the calendar: it stays and asks Still on? (Still on, or Remove to the Bin)", async () => {
    const u = user();
    await db.meetsrc.bulkPut([src(SRC, { status: "gone", missed: 2 }), src(SRC2, { status: "gone", missed: 2, title: "Pretend lunch", startsAt: at(26, 12), endsAt: undefined })]);
    await db.meetings.bulkPut([stub(SRC), stub(SRC2)]);
    renderApp("/", TODAY);
    const s = await section();
    const row = (await within(s).findByText("Pretend check-up")).closest("li")!;
    expect(row).toHaveTextContent("Not in Apple Calendar any more. Still on?");
    await u.click(within(row).getByRole("button", { name: "Still on: Pretend check-up" }));
    await waitFor(() => expect(within(s).getByText("Pretend check-up").closest("li")).not.toHaveTextContent("Still on?"));
    await u.click(within(s).getByRole("button", { name: "Remove: Pretend lunch" }));
    await waitFor(() => expect(within(s).queryByText("Pretend lunch")).toBeNull());
    expect((await db.meetings.get(`m-${SRC2}`))!.status).toBe("deleted");
  });

  it("its panel says where it came from; a field she changed shows what the calendar says, with Use that", async () => {
    const u = user();
    await db.meetsrc.put(src(SRC));
    await db.meetings.put(stub(SRC, { title: "My check-up" }));
    renderApp("/", TODAY);
    await u.click(await within(await section()).findByRole("button", { name: "My check-up" }));
    const panel = await screen.findByRole("complementary", { name: "My check-up" });
    expect(panel).toHaveTextContent("From Apple Calendar · Pretend Home");
    expect(panel).toHaveTextContent("Apple Calendar says “Pretend check-up”");
    await u.click(within(panel).getByRole("button", { name: "Use that" }));
    expect(within(panel).getByLabelText("Title")).toHaveValue("Pretend check-up");
    await u.click(within(panel).getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await db.meetings.get(`m-${SRC}`))!.title).toBeUndefined());
  });
});

describe("Home: invites she hasn't answered", () => {
  beforeEach(async () => {
    await db.meetsrc.put(src(SRC, { title: "Pretend sync", myResponse: "needsAction", place: undefined, inPerson: undefined, link: "https://meet.example.com/x", startsAt: at(26, 10), endsAt: at(26, 10, 30) }));
    await db.suggestions.put(invite(SRC));
  });

  it("wait with what the calendar says and that accepting doesn't reply; Accept makes the meeting", async () => {
    const u = user();
    renderApp("/", TODAY);
    const s = await section();
    expect(await within(s).findByText("Invites waiting (1)")).toBeInTheDocument();
    const card = within(s).getByText("Pretend sync").closest("li")!;
    expect(card).toHaveTextContent("Tomorrow · 10:00am");
    expect(card).toHaveTextContent("Video");
    expect(card).toHaveTextContent("Invite · Pretend Work. Accepting here doesn't reply to the sender.");
    await u.click(within(card).getByRole("button", { name: "Accept: Pretend sync" }));
    await waitFor(() => expect(within(s).queryByText("Invites waiting (1)")).toBeNull());
    expect(await within(s).findByRole("button", { name: "Pretend sync" })).toBeInTheDocument();
    expect(await db.meetings.get(`m-${SRC}`)).toMatchObject({ fromSuggestion: `s-${SRC}` });
  });

  it("Dismiss takes it away, with Undo", async () => {
    const u = user();
    renderApp("/", TODAY);
    const s = await section();
    await u.click(await within(s).findByRole("button", { name: "Dismiss: Pretend sync" }));
    expect(await within(s).findByText("Dismissed: Pretend sync")).toBeInTheDocument();
    await waitFor(() => expect(within(s).queryByText("Invites waiting (1)")).toBeNull());
    await u.click(within(s).getByRole("button", { name: "Undo" }));
    expect(await within(s).findByText("Invites waiting (1)")).toBeInTheDocument();
  });

  it("Edit opens the form filled in; saving accepts it with her changes", async () => {
    const u = user();
    renderApp("/", TODAY);
    await u.click(await within(await section()).findByRole("button", { name: "Edit: Pretend sync" }));
    const panel = await screen.findByRole("complementary", { name: "Pretend sync" });
    expect(panel).toHaveTextContent("Invite");
    expect(panel).toHaveTextContent("Accepting here doesn't reply to the sender.");
    expect(within(panel).getByLabelText("Starts")).toHaveValue("10:00");
    await u.clear(within(panel).getByLabelText("Notes"));
    await u.type(within(panel).getByLabelText("Notes"), "Pretend agenda");
    await u.click(within(panel).getByRole("button", { name: "Accept" }));
    await waitFor(async () => expect(await db.meetings.get(`m-${SRC}`)).toMatchObject({ notes: "Pretend agenda" }));
    expect((await db.suggestions.get(`s-${SRC}`))!.status).toBe("accepted");
    // The panel closes and Home shows the meeting (e2e meetings-calendars:104).
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Pretend sync" })).toBeNull());
    expect(await within(await section()).findByRole("button", { name: "Pretend sync" })).toBeInTheDocument();
  });

  it("Edit in StrictMode (the dev server, e2e meetings-calendars:104): Accept closes the form and Home shows the meeting", async () => {
    const u = user();
    renderApp("/", TODAY, { strict: true });
    await u.click(await within(await section()).findByRole("button", { name: "Edit: Pretend sync" }));
    const panel = await screen.findByRole("complementary", { name: "Pretend sync" });
    expect(within(panel).getByLabelText("Starts")).toHaveValue("10:00");
    await u.click(within(panel).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Pretend sync" })).toBeNull());
    expect(await within(await section()).findByRole("button", { name: "Pretend sync" })).toBeInTheDocument();
    expect((await db.suggestions.get(`s-${SRC}`))!.status).toBe("accepted");
  });

  it("more than 3: the first 3, then N more", async () => {
    const ids = [1, 2, 3, 4, 5].map((n) => `ek-${String(n).repeat(32)}`);
    await db.meetsrc.bulkPut(ids.map((id, i) => src(id, { title: `Pretend invite ${i}`, myResponse: "needsAction", startsAt: at(26, 9 + i), endsAt: undefined })));
    await db.suggestions.bulkPut(ids.map(invite));
    renderApp("/", TODAY);
    const s = await section();
    expect(await within(s).findByText("Invites waiting (6)")).toBeInTheDocument();
    expect(within(s.querySelector(".meetings-invites")! as HTMLElement).getAllByRole("listitem")).toHaveLength(3);
    expect(within(s).getByRole("button", { name: "3 more" })).toBeInTheDocument();
  });
});

describe("Home: Open Calendar and the easy add", () => {
  it("in a browser there is no calendar link; on the Mac it opens Calendar on today", async () => {
    renderApp("/", TODAY);
    expect(within(await section()).queryByText("Open Calendar")).toBeNull();
  });

  it("on the Mac: Open Calendar on today", async () => {
    const cal = installFakeCalendar();
    const u = user();
    renderApp("/", TODAY);
    await u.click(await within(await section()).findByRole("button", { name: "Open Calendar" }));
    await waitFor(() => expect(cal.opened).toEqual([TODAY]));
  });

  it("one line with a day and a time: what it understood shows, then it is added", async () => {
    const u = user();
    renderApp("/", TODAY);
    const s = await section();
    await u.type(within(s).getByLabelText("Add a meeting in one line"), "Pretend dentist tomorrow 3pm");
    expect(within(s).getByText("Pretend dentist · Tomorrow · 3:00pm")).toBeInTheDocument();
    await u.click(within(s).getByRole("button", { name: "Add to meetings" }));
    expect(await within(s).findByRole("button", { name: "Pretend dentist" })).toBeInTheDocument();
    expect(within(s).getByLabelText("Add a meeting in one line")).toHaveValue("");
    const [m] = await db.meetings.toArray();
    expect(m).toMatchObject({ title: "Pretend dentist", date: "2026-11-26", start: "15:00", how: "in-person" });
  });

  it("no time: it says what's missing; Add opens the full form with what there is", async () => {
    const u = user();
    renderApp("/", TODAY);
    const s = await section();
    await u.type(within(s).getByLabelText("Add a meeting in one line"), "Pretend haircut friday");
    expect(within(s).getByText("Add a day and a time, like Thu 3pm")).toBeInTheDocument();
    await u.click(within(s).getByRole("button", { name: "Add to meetings" }));
    const panel = await screen.findByRole("complementary", { name: "New meeting" });
    expect(within(panel).getByLabelText("Title")).toHaveValue("Pretend haircut");
    expect(within(panel).getByLabelText("Day")).toHaveValue("2026-11-27");
    expect(await db.meetings.count()).toBe(0);
  });

  // e2e meetings-calendars:113 (publish-1204): in StrictMode (the dev server) React renders a new
  // component twice and keeps the second; the form took the easy add's words on the first render
  // and found nothing on the second, so the title was empty.
  it("in StrictMode too, the full form starts with what the easy add understood", async () => {
    const u = user();
    renderApp("/", TODAY, { strict: true });
    const s = await section();
    await u.type(within(s).getByLabelText("Add a meeting in one line"), "Pretend haircut friday");
    await u.click(within(s).getByRole("button", { name: "Add to meetings" }));
    const panel = await screen.findByRole("complementary", { name: "New meeting" });
    expect(within(panel).getByLabelText("Title")).toHaveValue("Pretend haircut");
    expect(within(panel).getByLabelText("Day")).toHaveValue("2026-11-27");
  });

  it("the easy add's words are used once: + Meeting afterwards starts empty", async () => {
    const u = user();
    renderApp("/", TODAY, { strict: true });
    const s = await section();
    await u.type(within(s).getByLabelText("Add a meeting in one line"), "Pretend haircut friday");
    await u.click(within(s).getByRole("button", { name: "Add to meetings" }));
    const panel = await screen.findByRole("complementary", { name: "New meeting" });
    await u.click(within(panel).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "New meeting" })).toBeNull());
    await u.click(within(s).getByRole("button", { name: "+ Meeting" }));
    const again = await screen.findByRole("complementary", { name: "New meeting" });
    expect(within(again).getByLabelText("Title")).toHaveValue("");
  });
});

describe("asking for her calendars, kindly", () => {
  it("on the Mac, not asked yet: one calm line; her yes asks macOS, then the line goes", async () => {
    const cal = installFakeCalendar({ access: "notDetermined" });
    const u = user();
    renderApp("/", TODAY);
    const s = await section();
    expect(await within(s).findByText(/See your Mac's calendars here too\?/)).toBeInTheDocument();
    await u.click(within(s).getByRole("button", { name: "Yes, show them" }));
    await waitFor(() => expect(within(s).queryByText(/See your Mac's calendars/)).toBeNull());
    expect(cal.access).toBe("full");
  });

  it("she said no: nothing on Home; the Calendars card says how to allow it", async () => {
    installFakeCalendar({ access: "denied" });
    renderApp("/reminders", TODAY);
    expect(await screen.findByText(/Esmeworld can't see your calendars/)).toBeInTheDocument();
  });

  it("the Calendars card: her calendars with ticks (Esmeworld's own never read); unticking one is kept", async () => {
    installFakeCalendar();
    const u = user();
    renderApp("/reminders", TODAY);
    const card = await screen.findByRole("region", { name: "Calendars" });
    const home = await within(card).findByRole("checkbox", { name: /^Pretend Home/ });
    expect(home).toBeChecked();
    expect(within(card).getByRole("checkbox", { name: /^Pretend Holidays/ })).not.toBeChecked();
    expect(within(card).getByRole("checkbox", { name: /^Esmeworld/ })).toBeDisabled();
    expect(card).toHaveTextContent("Meetings you add in Esmeworld go into the \"Esmeworld\" calendar.");
    await u.click(home);
    await waitFor(() => expect(JSON.parse(localStorage.getItem(CALENDAR_SETTINGS_KEY)!).off).toEqual(["iCloud|Pretend Home"]));
    // Private on Due, per calendar (off unless she ticks it).
    const work = within(card).getByRole("checkbox", { name: "Private on Due: Pretend Work" });
    expect(work).not.toBeChecked();
    await u.click(work);
    await waitFor(() => expect(JSON.parse(localStorage.getItem(CALENDAR_SETTINGS_KEY)!).private).toEqual(["Google|Pretend Work"]));
  });

  it("not on the Mac: no Calendars card", async () => {
    renderApp("/reminders", TODAY);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("region", { name: "Calendars" })).toBeNull();
  });
});

describe("fix round 1: Private on Due in the panel", () => {
  it("a meeting can be private on Due (Due only says Meeting)", async () => {
    const u = user();
    await db.meetings.put({ id: "m-typed", title: "Pretend therapy", date: TODAY, start: "17:00", how: "call", areaId: "admin", status: "on", createdAt: TODAY } as Meeting);
    renderApp("/", TODAY);
    await u.click(await within(await section()).findByRole("button", { name: "Pretend therapy" }));
    const panel = await screen.findByRole("complementary", { name: "Pretend therapy" });
    const box = within(panel).getByRole("checkbox", { name: /Private on Due/ });
    expect(box).not.toBeChecked();
    await u.click(box);
    await u.click(within(panel).getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await db.meetings.get("m-typed"))!.privateOnDue).toBe(true));
  });

  it("an imported meeting from a private calendar shows it ticked", async () => {
    const u = user();
    await db.meetsrc.put(src(SRC, { privateOnDue: true }));
    await db.meetings.put(stub(SRC));
    renderApp("/", TODAY);
    await u.click(await within(await section()).findByRole("button", { name: "Pretend check-up" }));
    const panel = await screen.findByRole("complementary", { name: "Pretend check-up" });
    expect(within(panel).getByRole("checkbox", { name: /Private on Due/ })).toBeChecked();
  });
});

describe("fix round 2: moved to a new series (re-review R-I1)", () => {
  it("struck through, said calmly, and Keep it brings it back with its alerts", async () => {
    const u = user();
    await db.meetsrc.put(src(SRC, { status: "replaced", recurring: true }));
    await db.meetings.put(stub(SRC));
    renderApp("/", TODAY);
    const s = await section();
    const row = (await within(s).findByText("Pretend check-up")).closest("li")!;
    expect(row).toHaveClass("is-cancelled");
    expect(row).toHaveTextContent("Moved to a new series in Apple Calendar");
    await u.click(within(row).getByRole("button", { name: "Keep it: Pretend check-up" }));
    await waitFor(() => expect(within(s).getByText("Pretend check-up").closest("li")).not.toHaveClass("is-cancelled"));
  });
});
