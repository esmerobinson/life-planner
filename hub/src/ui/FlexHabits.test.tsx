import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../data/db";
import { createItem } from "../data/repo";
import type { Item } from "../domain/types";
import { QuickAdd } from "./QuickAdd";
import { renderApp } from "../test/renderApp";

// "N times a week, any day" (Esme, 16 and 25 Nov 2026) in the existing habit strips, Today, the
// side panel and Add. Pretend data only. Week: Monday 2026-11-23 to Sunday 2026-11-29.
const WED = "2026-11-25";
const ALL = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as Item["recur"];

beforeEach(async () => {
  await db.items.clear();
  await db.goals.clear();
});
afterEach(() => vi.useRealTimers());

const weekly = (extra: Partial<Item> = {}) =>
  createItem({ kind: "task", title: "Pretend art session", areaId: "art", priority: 2, recur: ALL, perWeek: 1, ...extra }, "2026-11-01");

describe("on the area page's Habits", () => {
  it("shows this week's count and the month's sessions; ticking says done for today; unticking brings it back", async () => {
    const h = await weekly({ doneDates: ["2026-11-03"] });
    renderApp("/area/art", WED);
    const box = await screen.findByRole("region", { name: "Habits" });
    expect(within(box).getByText("0 of 1 this week")).toBeInTheDocument();
    expect(within(box).getByText("1 of 4 this month")).toBeInTheDocument();
    await userEvent.click(within(box).getByRole("checkbox", { name: "Mark done: Pretend art session" }));
    expect(await within(box).findByText("Done for today · 1 of 1 this week")).toBeInTheDocument();
    expect(within(box).getByText("2 of 4 this month")).toBeInTheDocument();
    await userEvent.click(within(box).getByRole("checkbox", { name: "Done: Pretend art session" }));
    expect(await within(box).findByText("0 of 1 this week")).toBeInTheDocument();
    expect((await db.items.get(h.id))!.doneDates).toEqual(["2026-11-03"]);
  });

  it("met on an earlier day: shown as done this week, and an extra session can still be ticked", async () => {
    await weekly({ doneDates: ["2026-11-23"] });
    renderApp("/area/art", WED);
    const box = await screen.findByRole("region", { name: "Habits" });
    expect(within(box).getByText("Done this week · 1 of 1 this week")).toBeInTheDocument();
    await userEvent.click(within(box).getByRole("checkbox", { name: "Mark done: Pretend art session" }));
    expect(await within(box).findByText("Done for today · 2 this week")).toBeInTheDocument();
  });
});

describe("on Today (Home)", () => {
  it("shows with this week's count until the week is met", async () => {
    await weekly();
    renderApp("/", WED);
    const rhythm = await screen.findByRole("list", { name: "Rhythm" });
    expect(within(rhythm).getByText("Pretend art session")).toBeInTheDocument();
    expect(within(rhythm).getByText("0 of 1 this week")).toBeInTheDocument();
  });

  it("met on an earlier day this week: not on Today", async () => {
    await weekly({ doneDates: ["2026-11-24"] });
    renderApp("/", WED);
    await screen.findByText("Nothing planned for today.");
    expect(screen.queryByText("Pretend art session")).toBeNull();
  });
});

describe("the side panel: changing how it repeats keeps its history", () => {
  it("says how it repeats; switch to set days and back to N a week", async () => {
    const h = await weekly({ doneDates: ["2026-11-21"] });
    renderApp("/area/art", WED);
    // Opened from its strip in Habits (the page's lists fill in as their reads land; a bare
    // title search could meet it in two places for a moment: load flake, housekeeping 1 Dec).
    const habits = await screen.findByRole("region", { name: "Habits" });
    await userEvent.click(await within(habits).findByRole("button", { name: "Pretend art session" }));
    const panel = await screen.findByRole("complementary", { name: "Pretend art session" });
    expect(await within(panel).findByText(/Repeats once a week, any day/)).toBeInTheDocument();

    await userEvent.click(within(panel).getByRole("button", { name: "Change how it repeats" }));
    await userEvent.click(within(panel).getByRole("button", { name: "On these days" }));
    // No day picked: it asks for one and changes nothing.
    for (const d of ALL!) {
      const box = within(panel).getByRole("checkbox", { name: d });
      if ((box as HTMLInputElement).checked) await userEvent.click(box);
    }
    await userEvent.click(within(panel).getByRole("button", { name: "Save" }));
    expect(within(panel).getByText("Pick at least one day.")).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("checkbox", { name: "sat" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Save" }));
    expect(await within(panel).findByText(/Repeats Saturdays/)).toBeInTheDocument();
    let got = (await db.items.get(h.id))!;
    expect(got.perWeek).toBeUndefined();
    expect(got).toMatchObject({ recur: ["sat"], doneDates: ["2026-11-21"] });

    await userEvent.click(within(panel).getByRole("button", { name: "Change how it repeats" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Times a week, any day" }));
    await userEvent.selectOptions(within(panel).getByLabelText("Times a week"), "2");
    await userEvent.click(within(panel).getByRole("button", { name: "Save" }));
    expect(await within(panel).findByText(/Repeats twice a week, any day/)).toBeInTheDocument();
    got = (await db.items.get(h.id))!;
    expect(got).toMatchObject({ perWeek: 2, recur: ["sat"], doneDates: ["2026-11-21"] });
  });

  it("Cancel changes nothing", async () => {
    const h = await weekly();
    renderApp("/area/art", WED);
    const habits = await screen.findByRole("region", { name: "Habits" });
    await userEvent.click(await within(habits).findByRole("button", { name: "Pretend art session" }));
    const panel = await screen.findByRole("complementary", { name: "Pretend art session" });
    await userEvent.click(within(panel).getByRole("button", { name: "Change how it repeats" }));
    await userEvent.selectOptions(within(panel).getByLabelText("Times a week"), "3");
    await userEvent.click(within(panel).getByRole("button", { name: "Cancel" }));
    expect(within(panel).getByText(/Repeats once a week, any day/)).toBeInTheDocument();
    expect((await db.items.get(h.id))!.perWeek).toBe(1);
  });
});

describe("the Repeating page", () => {
  it("lists it with its schedule", async () => {
    await weekly({ perWeek: 3 });
    renderApp("/repeating", WED);
    expect(await screen.findByText("3 times a week, any day")).toBeInTheDocument();
  });
});

describe("Add", () => {
  it("Times a week, any day: a habit with perWeek, kept on every day for older app versions", async () => {
    const onAdded = vi.fn();
    render(<QuickAdd today={WED} onAdded={onAdded} />);
    await userEvent.type(screen.getByLabelText("Title"), "Pretend art session");
    await userEvent.click(screen.getByRole("button", { name: "Times a week, any day" }));
    expect(screen.queryByRole("checkbox", { name: "mon" })).toBeNull();
    expect(screen.queryByLabelText("Time")).toBeNull(); // a habit has no time of its own
    await userEvent.selectOptions(screen.getByLabelText("Times a week"), "2");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    await vi.waitFor(async () => expect(await db.items.count()).toBe(1));
    const [it] = await db.items.toArray();
    expect(it).toMatchObject({ kind: "task", title: "Pretend art session", recur: ALL, perWeek: 2 });
  });

  it("On these days (the default): as before", async () => {
    render(<QuickAdd today={WED} onAdded={vi.fn()} />);
    expect(screen.getByRole("button", { name: "On these days" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.type(screen.getByLabelText("Title"), "Pretend stretch");
    await userEvent.click(screen.getByRole("checkbox", { name: "mon" }));
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    await vi.waitFor(async () => expect(await db.items.count()).toBe(1));
    const [it] = await db.items.toArray();
    expect(it!.recur).toEqual(["mon"]);
    expect(it!.perWeek).toBeUndefined();
  });
});
