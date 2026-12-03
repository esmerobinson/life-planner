import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../data/db";
import type { Item } from "../domain/types";
import { currentUrl, renderApp } from "../test/renderApp";

// Home's tabs: Today | This week | Habits (Esme, 25 Nov 2026). All data is made up.
// Wednesday 25 November 2026; the week runs Monday 23 to Sunday 29.
const TODAY = "2026-11-25";
const EVERY = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const todo = (id: string, extra: Partial<Item> = {}): Item => ({
  id, kind: "task", title: `Pretend ${id}`, links: [], areaId: "writing", priority: 2, status: "open",
  createdAt: "2026-11-01", touchedAt: "2026-11-01", ...extra,
});

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.syncMeta.clear()]);
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

const tabs = () => screen.getByRole("tablist", { name: "Home" });
const tab = (name: string) => within(tabs()).getByRole("tab", { name });
const day = (name: string) => screen.getByRole("region", { name });

async function openTab(name: string) {
  await userEvent.click(await screen.findByRole("tab", { name }));
}

describe("Home's tabs", () => {
  it("open on Today: the Home she had, with This week and Habits beside it", async () => {
    await db.items.put(todo("letter", { due: TODAY }));
    renderApp("/", TODAY);
    expect(await screen.findByText("Pretend letter")).toBeInTheDocument();
    expect(within(tabs()).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Today", "This week", "Habits"]);
    expect(tab("Today")).toHaveAttribute("aria-selected", "true");
    expect(tab("This week")).toHaveAttribute("aria-selected", "false");
    // The page is still headed Today, and the goals column is still there.
    expect(screen.getByRole("heading", { level: 1, name: "Today" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Goals this month" })).toBeInTheDocument();
  });

  it("switch with a tap; the goals column and routine stay with Today", async () => {
    renderApp("/", TODAY);
    await openTab("This week");
    expect(tab("This week")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "This week" })).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Goals this month" })).toBeNull();
    await openTab("Habits");
    expect(screen.getByRole("tabpanel", { name: "Habits" })).toBeInTheDocument();
    await openTab("Today");
    expect(await screen.findByRole("complementary", { name: "Goals this month" })).toBeInTheDocument();
  });

  it("arrow keys move between the tabs", async () => {
    renderApp("/", TODAY);
    (await screen.findByRole("tab", { name: "Today" })).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(tab("This week")).toHaveFocus();
    expect(tab("This week")).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(tab("Habits")).toHaveAttribute("aria-selected", "true");
  });

  it("the last tab is remembered on this device for the day; the next day opens on Today", async () => {
    renderApp("/", TODAY);
    await openTab("Habits");
    cleanup();
    vi.useRealTimers();
    renderApp("/", TODAY);
    expect(await screen.findByRole("tab", { name: "Habits" })).toHaveAttribute("aria-selected", "true");
    cleanup();
    vi.useRealTimers();
    renderApp("/", "2026-11-26");
    expect(await screen.findByRole("tab", { name: "Today" })).toHaveAttribute("aria-selected", "true");
  });

  it("the underlined Repeating link is gone from the footer; Habits has a Manage repeats button", async () => {
    renderApp("/", TODAY);
    await screen.findByRole("tablist", { name: "Home" });
    // Repeating's only link is its sidebar row (Esme's pick A, 2026-11-17), not the footer.
    expect(document.querySelector(".sidebar-footer a[href='/repeating']")).toBeNull();
    expect(screen.getAllByRole("link", { name: "Repeating" })).toHaveLength(1);
    await openTab("Habits");
    expect(await screen.findByRole("link", { name: "Manage repeats" })).toHaveAttribute("href", "/repeating");
  });
});

describe("This week", () => {
  async function week(items: Item[]) {
    await db.items.bulkPut(items);
    renderApp("/", TODAY);
    await openTab("This week");
    await screen.findByRole("region", { name: "Wednesday, today" });
  }
  const titles = (region: HTMLElement) =>
    within(region).queryAllByRole("listitem").map((li) => li.querySelector(".week-title")?.textContent);

  it("Monday to Sunday, today outlined, with to-dos, sessions and habits on their days", async () => {
    await week([
      todo("planned", { pinnedDate: "2026-11-26" }),
      todo("deadline", { due: "2026-11-27" }),
      todo("film", {
        areaId: "production", due: "2026-12-20",
        sessions: [{ id: "s1", plannedFor: "2026-11-28" }, { id: "s2", title: "Edit" }],
      }),
      todo("stretch", { areaId: "body", recur: ["mon", "thu"] }),
    ]);
    const names = ["Monday", "Tuesday", "Wednesday, today", "Thursday", "Friday", "Saturday", "Sunday"];
    for (const n of names) expect(day(n)).toBeInTheDocument();
    expect(day("Wednesday, today")).toHaveClass("is-today");
    expect(titles(day("Thursday"))).toEqual(["Pretend planned", "Pretend stretch"]);
    expect(titles(day("Friday"))).toEqual(["Pretend deadline"]);
    expect(titles(day("Saturday"))).toEqual(["Pretend film"]);
    expect(within(day("Saturday")).getByText("Session 1 of 2")).toBeInTheDocument();
    // Days past show only what was done: Monday's stretch wasn't.
    expect(titles(day("Monday"))).toEqual([]);
    // Each row has its area tile.
    expect(day("Thursday").querySelectorAll(".week-tile")).toHaveLength(2);
  });

  it("timed to-dos come first in their day, by time, showing the time", async () => {
    await week([
      todo("untimed", { pinnedDate: "2026-11-26", priority: 1 }),
      todo("dentist", { pinnedDate: "2026-11-26", time: "14:30" }),
      todo("call", { due: "2026-11-26", time: "09:00" }),
    ]);
    expect(titles(day("Thursday"))).toEqual(["Pretend call", "Pretend dentist", "Pretend untimed"]);
    expect(within(day("Thursday")).getByText("2:30pm")).toBeInTheDocument();
    expect(within(day("Thursday")).getByText("9:00am")).toBeInTheDocument();
  });

  it("what's still open from an earlier day is in From before on today; done things stay on their day", async () => {
    await week([
      todo("earlier", { due: "2026-11-23" }),
      todo("finished", { status: "done", completedAt: "2026-11-24", due: "2026-11-24" }),
    ]);
    const before = within(day("Wednesday, today")).getByRole("list", { name: "From before" });
    expect(within(before).getByText("Pretend earlier")).toBeInTheDocument();
    expect(titles(day("Monday"))).toEqual([]);
    expect(titles(day("Tuesday"))).toEqual(["Pretend finished"]);
    expect(day("Tuesday").querySelector(".week-mini")).toHaveClass("crossed");
    // Calm: no "late" or "missed" words, nothing in the late colour.
    expect(screen.getByRole("tabpanel", { name: "This week" }).textContent).not.toMatch(/late|missed|overdue/i);
    expect(screen.getByRole("tabpanel", { name: "This week" }).querySelector(".strip-late")).toBeNull();
  });

  it("ticking a to-do: done, the sparkle's box, and What did you do?", async () => {
    await week([todo("letter", { due: TODAY })]);
    await userEvent.click(within(day("Wednesday, today")).getByRole("checkbox", { name: "Mark done: Pretend letter" }));
    await waitFor(async () => expect((await db.items.get("letter"))!.status).toBe("done"));
    expect(await screen.findByRole("dialog", { name: "What did you do?" })).toBeInTheDocument();
  });

  it("ticking today's habit logs today (no What did you do?), and unticking takes it off", async () => {
    await week([todo("walk", { areaId: "body", recur: [...EVERY] })]);
    await userEvent.click(within(day("Wednesday, today")).getByRole("checkbox", { name: "Mark done: Pretend walk" }));
    await waitFor(async () => expect((await db.items.get("walk"))!.doneDates).toEqual([TODAY]));
    expect(screen.queryByRole("dialog", { name: "What did you do?" })).toBeNull();
    // Only today's box ticks: Thursday's walk has none.
    expect(within(day("Thursday")).queryByRole("checkbox")).toBeNull();
    await userEvent.click(await within(day("Wednesday, today")).findByRole("checkbox", { name: "Done: Pretend walk" }));
    await waitFor(async () => expect((await db.items.get("walk"))!.doneDates).toBeUndefined());
  });

  it("tapping an item opens its side panel", async () => {
    await week([todo("planned", { pinnedDate: "2026-11-27" })]);
    await userEvent.click(within(day("Friday")).getByRole("button", { name: "Pretend planned" }));
    await waitFor(() => expect(currentUrl).toBe("/?open=planned"));
  });

  it("Previous week and Next week move a week at a time; This week comes back", async () => {
    await week([
      todo("next", { pinnedDate: "2026-12-02" }),
      todo("old", { status: "done", completedAt: "2026-11-18" }),
    ]);
    const panel = screen.getByRole("tabpanel", { name: "This week" });
    expect(within(panel).getByRole("heading", { level: 2, name: /This week/ })).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Back to this week" })).toBeNull();
    await userEvent.click(within(panel).getByRole("button", { name: "Next week" }));
    expect(within(panel).getByRole("heading", { level: 2, name: /Next week/ })).toBeInTheDocument();
    expect(titles(day("Wednesday"))).toEqual(["Pretend next"]);
    expect(screen.queryByRole("region", { name: "Wednesday, today" })).toBeNull();
    await userEvent.click(within(panel).getByRole("button", { name: "Previous week" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Previous week" }));
    expect(within(panel).getByRole("heading", { level: 2, name: /Last week/ })).toBeInTheDocument();
    expect(titles(day("Wednesday"))).toEqual(["Pretend old"]);
    await userEvent.click(within(panel).getByRole("button", { name: "Back to this week" }));
    expect(await screen.findByRole("region", { name: "Wednesday, today" })).toBeInTheDocument();
  });
});

describe("Habits", () => {
  it("every active habit: today's (ticking) and other days this week, each with its days, tile and month count", async () => {
    await db.items.bulkPut([
      todo("walk", { areaId: "body", recur: [...EVERY], doneDates: ["2026-11-24"] }),
      todo("sketch", { areaId: "art", recur: ["tue", "thu"] }),
      todo("one-off", { due: TODAY }),
    ]);
    renderApp("/", TODAY);
    await openTab("Habits");
    const panel = screen.getByRole("tabpanel", { name: "Habits" });
    const todays = await within(panel).findByRole("list", { name: "Today" });
    const others = within(panel).getByRole("list", { name: "Other days this week" });
    expect(within(todays).getByText("Pretend walk")).toBeInTheDocument();
    expect(within(todays).getByText("every day")).toBeInTheDocument();
    expect(within(todays).getByText("1 of 30 this month")).toBeInTheDocument();
    expect(within(others).getByText("Pretend sketch")).toBeInTheDocument();
    expect(within(others).getByText("Tuesdays and Thursdays")).toBeInTheDocument();
    expect(within(panel).queryByText("Pretend one-off")).toBeNull();
    expect(panel.querySelectorAll(".week-tile")).toHaveLength(2);
    expect(panel.textContent).not.toMatch(/streak|in a row/i);
    // Only today's tick; other days' habits have no box here.
    expect(within(others).queryByRole("checkbox")).toBeNull();
    await userEvent.click(within(todays).getByRole("checkbox", { name: "Mark done: Pretend walk" }));
    await waitFor(async () => expect((await db.items.get("walk"))!.doneDates).toEqual(["2026-11-24", TODAY]));
    expect(await within(todays).findByText("Done for today")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "What did you do?" })).toBeNull();
  });

  // Housekeeping 1 Dec: "N times a week, any day" habits go under Any day this week until the
  // week is met (they used to land under Today, and Any day this week stayed empty).
  it("N a week: under Any day this week (ticking there) until the week is met; met earlier: with the other days", async () => {
    await db.items.bulkPut([
      todo("walk", { areaId: "body", recur: [...EVERY] }),
      todo("paint", { areaId: "art", recur: [...EVERY], perWeek: 2 }),
      todo("swim", { areaId: "body", recur: [...EVERY], perWeek: 1, doneDates: ["2026-11-23"] }),
    ]);
    renderApp("/", TODAY);
    await openTab("Habits");
    const panel = screen.getByRole("tabpanel", { name: "Habits" });
    const anyDay = await within(panel).findByRole("list", { name: "Any day this week" });
    const todays = within(panel).getByRole("list", { name: "Today" });
    const others = within(panel).getByRole("list", { name: "Other days this week" });
    expect(within(anyDay).getByText("Pretend paint")).toBeInTheDocument();
    expect(within(todays).queryByText("Pretend paint")).toBeNull();
    expect(within(todays).getByText("Pretend walk")).toBeInTheDocument();
    expect(within(others).getByText("Pretend swim")).toBeInTheDocument();
    // Ticking it there: it stays there, ticked (the week is not met yet: 1 of 2).
    await userEvent.click(within(anyDay).getByRole("checkbox", { name: "Mark done: Pretend paint" }));
    await waitFor(async () => expect((await db.items.get("paint"))!.doneDates).toEqual([TODAY]));
    expect(await within(anyDay).findByText(/1 of 2 this week/)).toBeInTheDocument();
  });

  it("a habit in Today's routine is still listed, and says In your routine", async () => {
    await db.prefs.clear();
    await db.prefs.bulkPut([
      { id: "routine-autolinked", updatedAt: 1 },
      { id: "routine-step:sbreathe", title: "Pretend breathe", order: 20, habitId: "breathe" },
      { id: "routine-step:spaint", title: "Pretend paint", order: 21, habitId: "paint" },
    ] as never);
    await db.items.bulkPut([
      todo("breathe", { areaId: "body", recur: [...EVERY] }),
      todo("paint", { areaId: "art", recur: [...EVERY], perWeek: 2 }),
      todo("sketch", { areaId: "art", recur: [...EVERY] }),
    ]);
    renderApp("/", TODAY);
    await openTab("Habits");
    const panel = screen.getByRole("tabpanel", { name: "Habits" });
    const todays = await within(panel).findByRole("list", { name: "Today" });
    const anyDay = within(panel).getByRole("list", { name: "Any day this week" });
    const strip = (list: HTMLElement, t: string) => within(list).getByText(t).closest("li")!;
    await waitFor(() => expect(strip(todays, "Pretend breathe")).toHaveTextContent("In your routine"));
    expect(strip(anyDay, "Pretend paint")).toHaveTextContent("In your routine");
    expect(strip(todays, "Pretend sketch")).not.toHaveTextContent("In your routine");
  });

  it("with no habits, a calm line", async () => {
    renderApp("/", TODAY);
    await openTab("Habits");
    expect(await screen.findByText("No habits yet.")).toBeInTheDocument();
  });
});

describe("on the phone", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {},
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("the tabs sit under the app grid, and the week's days stack Monday first", async () => {
    await db.items.put(todo("planned", { pinnedDate: "2026-11-27" }));
    renderApp("/", TODAY);
    const grid = await screen.findByRole("navigation", { name: "Main" });
    const list = await screen.findByRole("tablist", { name: "Home" });
    expect(grid.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => {
      await userEvent.click(within(list).getByRole("tab", { name: "This week" }));
    });
    await screen.findByRole("region", { name: "Friday" });
    const days = screen.getAllByRole("region").filter((r) => r.classList.contains("week-day"));
    expect(days.map((d) => d.getAttribute("aria-label"))).toEqual([
      "Monday", "Tuesday", "Wednesday, today", "Thursday", "Friday", "Saturday", "Sunday",
    ]);
    expect(within(day("Friday")).getByText("Pretend planned")).toBeInTheDocument();
  });
});
