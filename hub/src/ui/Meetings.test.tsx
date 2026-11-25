import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../data/db";
import type { Meeting } from "../domain/types";
import { currentUrl, renderApp } from "../test/renderApp";

// Meetings Phase 1 (Esme, 25 Nov 2026). All data is made up. Wednesday 25 November 2026, the
// clock at midday (renderApp).
const TODAY = "2026-11-25";
const meeting = (id: string, p: Partial<Meeting> = {}): Meeting => ({
  id, title: `Pretend ${id}`, date: TODAY, start: "15:00", how: "in-person", areaId: "admin", status: "on", createdAt: "2026-11-20", ...p,
});

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.meetings.clear(), db.syncMeta.clear(), db.pending.clear()]);
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

const section = () => screen.findByRole("region", { name: "Appointments/meetings" });
const user = () => userEvent.setup({ advanceTimers: () => undefined });

describe("Home: Appointments/meetings", () => {
  it("today's and the next 3 days', in time order: time, title, where; a call's link opens; past ones fade, never 'missed'", async () => {
    await db.meetings.bulkPut([
      meeting("dentist", { start: "15:00", end: "15:45", place: "Pretend Clinic", travelMin: 20 }),
      meeting("standup", { start: "09:00", how: "call", link: "https://meet.example.com/abc" }),
      meeting("ana", { start: "16:30", how: "call", link: "https://meet.example.com/ana" }),
      meeting("friday", { date: "2026-11-27", start: "10:00", place: "Pretend Hall" }),
      meeting("far", { date: "2026-11-30" }),
      meeting("binned", { status: "deleted", deletedAt: TODAY }),
    ]);
    renderApp("/", TODAY);
    const s = await section();
    await within(s).findByText("Pretend dentist");
    const rows = within(s).getAllByRole("listitem");
    expect(rows.map((r) => within(r).getByRole("button").textContent)).toEqual(["Pretend standup", "Pretend dentist", "Pretend ana", "Pretend friday"]);
    expect(rows[1]).toHaveTextContent("3:00pm–3:45pm");
    expect(rows[1]).toHaveTextContent("Pretend Clinic");
    // In person today: when to leave (3:00pm − 20 − 5).
    expect(rows[1]).toHaveTextContent("Leave by 2:35pm");
    const join = within(rows[2]!).getByRole("link", { name: /Join/ });
    expect(join).toHaveAttribute("href", "https://meet.example.com/ana");
    expect(join).toHaveAttribute("target", "_blank");
    // 9:00 is over at midday: it fades; nothing says missed, nothing is red.
    expect(rows[0]).toHaveClass("is-past");
    expect(rows[1]).not.toHaveClass("is-past");
    expect(s.textContent).not.toMatch(/missed|overdue|late/i);
    expect(within(s).getByText("Fri 27 Nov")).toBeInTheDocument();
    expect(within(s).queryByText("Pretend far")).toBeNull();
    expect(within(s).queryByText("Pretend binned")).toBeNull();
    // Meetings aren't to-dos: never in Today's list.
    expect(within(screen.getByRole("tabpanel", { name: "Today" })).queryByRole("checkbox", { name: /Pretend dentist/ })).toBeNull();
  });

  it("with nothing in the next 3 days: one line, and + Meeting is still there", async () => {
    renderApp("/", TODAY);
    const s = await section();
    expect(await within(s).findByText("Nothing in the next 3 days")).toBeInTheDocument();
    expect(within(s).getByRole("button", { name: "+ Meeting" })).toBeInTheDocument();
  });

  it("+ Meeting: the form in the side panel; a call with its link is added and shows on Home", async () => {
    const u = user();
    renderApp("/", TODAY);
    await u.click(within(await section()).getByRole("button", { name: "+ Meeting" }));
    const panel = await screen.findByRole("complementary", { name: "New meeting" });
    await u.type(within(panel).getByLabelText("Title"), "Pretend catch-up");
    expect(within(panel).getByLabelText("Day")).toHaveValue(TODAY);
    await u.type(within(panel).getByLabelText("Starts"), "16:30");
    await u.selectOptions(within(panel).getByLabelText("How"), "call");
    await u.type(within(panel).getByLabelText("Link"), "meet.example.com/xyz");
    await u.click(within(panel).getByRole("button", { name: "Add meeting" }));
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "New meeting" })).toBeNull());
    const stored = await db.meetings.toArray();
    expect(stored).toEqual([expect.objectContaining({ title: "Pretend catch-up", date: TODAY, start: "16:30", how: "call", link: "https://meet.example.com/xyz", status: "on" })]);
    expect(await within(await section()).findByText("Pretend catch-up")).toBeInTheDocument();
    expect(await db.items.count()).toBe(0);
  });

  it("in person: travel 20 and get ready 45 are filled in, and can be changed per meeting", async () => {
    const u = user();
    renderApp("/", TODAY);
    await u.click(within(await section()).getByRole("button", { name: "+ Meeting" }));
    const panel = await screen.findByRole("complementary", { name: "New meeting" });
    await u.type(within(panel).getByLabelText("Title"), "Pretend dentist");
    await u.type(within(panel).getByLabelText("Starts"), "17:00");
    expect(within(panel).getByLabelText("Minutes to get there")).toHaveValue(20);
    const ready = within(panel).getByLabelText("Get ready this many minutes before leaving");
    expect(ready).toHaveValue(45);
    await u.clear(ready);
    await u.type(ready, "30");
    await u.type(within(panel).getByLabelText("Where"), "Pretend Clinic");
    await u.type(within(panel).getByLabelText(/Who/), "Ana, Dr Pretend");
    await u.click(within(panel).getByRole("button", { name: "Add meeting" }));
    await waitFor(async () => expect(await db.meetings.count()).toBe(1));
    expect((await db.meetings.toArray())[0]).toMatchObject({ travelMin: 20, readyMin: 30, place: "Pretend Clinic", people: ["Ana", "Dr Pretend"] });
  });

  it("asks for what's missing, in plain words", async () => {
    const u = user();
    renderApp("/", TODAY);
    await u.click(within(await section()).getByRole("button", { name: "+ Meeting" }));
    const panel = await screen.findByRole("complementary", { name: "New meeting" });
    await u.click(within(panel).getByRole("button", { name: "Add meeting" }));
    expect(within(panel).getByText("A title is needed.")).toBeInTheDocument();
    await u.type(within(panel).getByLabelText("Title"), "Pretend");
    await u.click(within(panel).getByRole("button", { name: "Add meeting" }));
    expect(within(panel).getByText("A meeting needs a time.")).toBeInTheDocument();
    expect(await db.meetings.count()).toBe(0);
  });

  it("tap a meeting: its panel; a new time is saved; Delete sends it to the Bin, where it can be restored", async () => {
    const u = user();
    await db.meetings.put(meeting("dentist", { place: "Pretend Clinic" }));
    renderApp("/", TODAY);
    await u.click(await within(await section()).findByRole("button", { name: "Pretend dentist" }));
    const panel = await screen.findByRole("complementary", { name: "Pretend dentist" });
    expect(currentUrl).toContain("open=dentist");
    expect(within(panel).getByText("Leave by 2:35pm")).toBeInTheDocument();
    const start = within(panel).getByLabelText("Starts");
    await u.clear(start);
    await u.type(start, "16:00");
    await u.click(within(panel).getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await db.meetings.get("dentist"))!.start).toBe("16:00"));

    await u.click(await within(await section()).findByRole("button", { name: "Pretend dentist" }));
    await u.click(within(await screen.findByRole("complementary", { name: "Pretend dentist" })).getByRole("button", { name: "Delete: Pretend dentist" }));
    await waitFor(async () => expect((await db.meetings.get("dentist"))!.status).toBe("deleted"));
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Pretend dentist" })).toBeNull());
    expect(within(await section()).queryByText("Pretend dentist")).toBeNull();
  });
});

describe("the Bin, This week and search", () => {
  it("the Bin lists a deleted meeting; Restore brings it back; Empty bin leaves no words", async () => {
    const u = user();
    await db.meetings.bulkPut([meeting("a", { status: "deleted", deletedAt: TODAY }), meeting("b", { status: "deleted", deletedAt: TODAY })]);
    renderApp("/bin", TODAY);
    const list = await screen.findByRole("list", { name: "In the bin" });
    expect(await within(list).findByText("Pretend a")).toBeInTheDocument();
    expect(within(list).getAllByText("Meeting")).toHaveLength(2);
    await u.click(within(list).getByRole("button", { name: "Restore: Pretend a" }));
    await waitFor(async () => expect((await db.meetings.get("a"))!.status).toBe("on"));
    await u.click(screen.getByRole("button", { name: "Empty bin" }));
    await u.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(async () => expect((await db.meetings.get("b"))!.status).toBe("purged"));
    expect((await db.meetings.get("b"))!.title).toBeUndefined();
  });

  it("This week: a meeting is a timed row in its day, first by time; tapping it opens its panel", async () => {
    const u = user();
    await db.meetings.put(meeting("thu", { date: "2026-11-26", start: "09:30", place: "Pretend Hall" }));
    await db.items.put({
      id: "t", kind: "task", title: "Pretend letter", links: [], areaId: "writing", priority: 1, status: "open", createdAt: "2026-11-01", touchedAt: "2026-11-01", due: "2026-11-26",
    });
    renderApp("/", TODAY);
    await u.click(await screen.findByRole("tab", { name: "This week" }));
    const thu = await screen.findByRole("region", { name: "Thursday" });
    await within(thu).findByText("Pretend thu");
    expect(within(thu).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      expect.stringContaining("9:30am"), expect.stringContaining("Pretend letter"),
    ]);
    expect(within(thu).getAllByRole("listitem")[0]).toHaveTextContent("Pretend Hall");
    // A meeting never has a tick box (the to-do beside it does).
    expect(within(within(thu).getAllByRole("listitem")[0]!).queryByRole("checkbox")).toBeNull();
    expect(within(thu).getAllByRole("checkbox")).toHaveLength(1);
    await u.click(within(thu).getByRole("button", { name: /Pretend thu/ }));
    expect(await screen.findByRole("complementary", { name: "Pretend thu" })).toBeInTheDocument();
  });

  it("search finds a meeting by its title, place or people, and opens it", async () => {
    const u = user();
    await db.meetings.put(meeting("m", { title: "Pretend check-up", place: "Pretend Clinic", people: ["Dr Madeup"] }));
    renderApp("/", TODAY);
    await screen.findByRole("region", { name: "Appointments/meetings" });
    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Search" });
    await u.type(within(dialog).getByRole("combobox", { name: "Search" }), "madeup");
    const group = await within(dialog).findByRole("group", { name: "Meetings" });
    await u.click(within(group).getByRole("option", { name: /Pretend check-up/ }));
    expect(await screen.findByRole("complementary", { name: "Pretend check-up" })).toBeInTheDocument();
  });
});

describe("quick add: the Meeting chip", () => {
  it("reveals a day and a time; Return adds a meeting (not a to-do)", async () => {
    const u = user();
    renderApp("/", TODAY);
    await u.click(await screen.findByRole("button", { name: "Add" }));
    const box = await screen.findByLabelText("What's on your mind?");
    await u.type(box, "Pretend haircut");
    await u.click(screen.getByRole("button", { name: "Meeting" }));
    expect(screen.getByRole("button", { name: "Meeting" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Day")).toHaveValue(TODAY);
    await u.click(screen.getByRole("button", { name: "Tomorrow" }));
    expect(screen.getByLabelText("Day")).toHaveValue("2026-11-26");
    await u.type(screen.getByLabelText("Time"), "10:15");
    await u.click(screen.getByRole("button", { name: "Add meeting" }));
    await waitFor(async () => expect(await db.meetings.count()).toBe(1));
    expect((await db.meetings.toArray())[0]).toMatchObject({ title: "Pretend haircut", date: "2026-11-26", start: "10:15", how: "in-person" });
    expect(await db.items.count()).toBe(0);
    expect(await screen.findByRole("status")).toHaveTextContent("Added");
  });

  it("a call; and without a time it asks for one", async () => {
    const u = user();
    renderApp("/", TODAY);
    await u.click(await screen.findByRole("button", { name: "Add" }));
    await u.type(await screen.findByLabelText("What's on your mind?"), "Pretend call");
    await u.click(screen.getByRole("button", { name: "Meeting" }));
    await u.click(screen.getByRole("button", { name: "Call or video" }));
    await u.click(screen.getByRole("button", { name: "Add meeting" }));
    expect(await screen.findByText("A meeting needs a time.")).toBeInTheDocument();
    await u.type(screen.getByLabelText("Time"), "18:00");
    await u.click(screen.getByRole("button", { name: "Add meeting" }));
    await waitFor(async () => expect(await db.meetings.count()).toBe(1));
    expect((await db.meetings.toArray())[0]).toMatchObject({ how: "call", start: "18:00", date: TODAY });
  });
});
