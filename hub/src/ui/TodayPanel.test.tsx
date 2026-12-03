import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import * as repo from "../data/repo";
import { db } from "../data/db";
import { createItem } from "../data/repo";
import { TodayPanel } from "./TodayPanel";
import { forgetDaysSeen } from "../data/todayFillRepo";
import { keepOwnStamps } from "../data/changeTracking";
import { firstWinsStamp, todayFillRow, todayFillRowId } from "../domain/todayFill";
import { addDays } from "../domain/dates";
import type { Item } from "../domain/types";

const TODAY = "2026-10-27"; // a Tuesday

/** Added before today, as her to-dos mostly are (one added today with priority 1 joins Today beyond its places: 29 Nov 2026). */
const BEFORE_TODAY = addDays(TODAY, -7);

async function task(title: string, extra: Record<string, unknown> = {}, addedOn: string = BEFORE_TODAY) {
  const it = await createItem({ kind: "task", title, areaId: "writing", priority: 3, ...extra }, TODAY);
  if (addedOn === TODAY) return it;
  await db.items.update(it.id, { createdAt: addedOn });
  return { ...it, createdAt: addedOn };
}

beforeEach(async () => {
  await db.items.clear();
  await db.goals.clear();
  await db.prefs.clear(); // the day's kept picks (domain/todayFill.ts) are per test
  await db.syncMeta.clear(); // this device's copy of them, and the sync signals
  forgetDaysSeen(); // a fresh app session
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** A choice in the open menu; the calendar menu has the same names in two parts, so its choices are taken from "Do it on". */
function choiceIn(icon: string, choice: string) {
  const scope = icon === "Schedule for" ? within(screen.getByRole("group", { name: "Do it on" })) : screen;
  return scope.getByRole("button", { name: choice });
}

const DATA_LINE = "Your data could not be read. Reload to try again.";
const SAVE_LINE = "That did not save. Try again.";

type Listener = (...args: unknown[]) => void;
// Node's process, typed locally so the app's tsconfig does not need @types/node.
const proc = (globalThis as unknown as {
  process: { on(e: string, f: Listener): void; off(e: string, f: Listener): void };
}).process;

/** Records unhandled promise rejections while a test runs. */
function watchUnhandled() {
  const seen = vi.fn();
  proc.on("unhandledRejection", seen);
  return { seen, stop: () => proc.off("unhandledRejection", seen) };
}

/** The fold-out's list name; its summary reads "Coming up (N)" (Esme's pick A, 2026-11-17). */
const DROPDOWN = "Coming up";

describe("TodayPanel", () => {
  it("overdue and due-today things are all on the list, never hidden in the dropdown (Esme, 2026-11-06)", async () => {
    for (let i = 1; i <= 6; i++) await task(`Late ${i}`, { due: `2026-10-${10 + i}` });
    await task("Added for today", { due: TODAY });
    render(<TodayPanel today={TODAY} />);
    const main = await screen.findByRole("list", { name: "Today" });
    expect(within(main).getAllByRole("listitem")).toHaveLength(7);
    expect(within(main).getByText("Added for today")).toBeInTheDocument();
    expect(screen.queryByText(/^Coming up/)).toBeNull();
  });

  it("shows up to 4 and keeps things due in the next few days in a closed dropdown", async () => {
    for (let i = 1; i <= 7; i++) await task(`Soon ${i}`, { due: addDays(TODAY, i <= 4 ? 1 : 2) });
    render(<TodayPanel today={TODAY} />);
    const main = await screen.findByRole("list", { name: "Today" });
    expect(within(main).getAllByRole("listitem")).toHaveLength(4);
    const also = screen.getByText("Coming up (3)").closest("details")!;
    expect(also).not.toHaveAttribute("open");
    expect(within(also).getAllByRole("listitem")).toHaveLength(3);
    for (let i = 1; i <= 7; i++) {
      expect(screen.getAllByText(`Soon ${i}`)).toHaveLength(1);
    }
  });

  it("an overdue item says how late it is in a red due line, with no sticker", async () => {
    await task("Late one", { due: "2026-10-20" });
    await task("Soon one", { due: "2026-10-28" });
    render(<TodayPanel today={TODAY} />);
    const late = await screen.findByText("Due Tue 20 Oct · 7 days late");
    expect(late).toHaveClass("strip-late");
    expect(late.getAttribute("style") ?? "").toBe(""); // styles live in strips.css, no inline colours
    expect(screen.getByText("Due tomorrow")).not.toHaveClass("strip-late");
    expect(screen.queryByText("OVERDUE")).toBeNull();
    expect(document.querySelector(".overdue-sticker")).toBeNull();
  });

  it("every task is a strip in a bullet-free list: tick box, title, then the two icons", async () => {
    await task("Strip me", { pinnedDate: TODAY });
    render(<TodayPanel today={TODAY} />);
    const list = await screen.findByRole("list", { name: "Today" });
    expect(list).toHaveClass("strip-list");
    const row = within(list).getByRole("listitem");
    expect(row).toHaveClass("strip");
    const tick = within(row).getByRole("checkbox", { name: "Mark done: Strip me" });
    expect(tick).toHaveClass("tick");
    expect(tick).not.toBeChecked();
    const schedule = within(row).getByRole("button", { name: "Schedule for: Strip me" });
    const move = within(row).getByRole("button", { name: "Move to: Strip me" });
    expect(schedule).toHaveAttribute("title", "Schedule for");
    expect(move).toHaveAttribute("title", "Move to");
    expect(schedule.querySelector("svg")).not.toBeNull();
    expect(move.querySelector("svg")).not.toBeNull();
    expect(within(row).queryByRole("button", { name: /^Done/ })).toBeNull();
    expect(within(row).getByText("On Tue 27 Oct")).toBeInTheDocument();
  });

  it("ticking calls tickItem and plays the sparkle on that strip's tick box (nothing in the list moves)", async () => {
    const it = await task("Tick me", { priority: 1 });
    await task("Stays", { priority: 1 });
    render(<TodayPanel today={TODAY} />);
    const box = await screen.findByRole("checkbox", { name: "Mark done: Tick me" });
    box.getBoundingClientRect = () => ({ left: 40, top: 300, width: 22, height: 22 }) as DOMRect;
    await userEvent.click(box);
    const sparkle = await screen.findByTestId("tick-sparkle");
    expect(sparkle.style.left).toBe("51px");
    expect(sparkle.style.top).toBe("311px");
    expect(sparkle.parentElement).toBe(document.body); // a layer over the page, not in the list
    expect(screen.queryByTestId("celebration-placeholder")).toBeNull();
    expect((await db.items.get(it.id))!.status).toBe("done");
  });

  it("unticking plays nothing", async () => {
    await task("Tick and untick", { priority: 1, recur: ["tue"] });
    render(<TodayPanel today={TODAY} />);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Mark done: Tick and untick" }));
    await screen.findByRole("checkbox", { name: "Done: Tick and untick" });
    document.querySelectorAll('[data-testid="tick-sparkle"]').forEach((n) => n.remove());
    await userEvent.click(screen.getByRole("checkbox", { name: "Done: Tick and untick" }));
    expect(await screen.findByRole("checkbox", { name: "Mark done: Tick and untick" })).not.toBeChecked();
    expect(screen.queryByTestId("tick-sparkle")).toBeNull();
  });

  it("Schedule for Tomorrow removes it from Today and leaves the due date alone", async () => {
    const it = await task("Move me", { pinnedDate: TODAY, due: "2026-11-20" });
    render(<TodayPanel today={TODAY} />);
    await userEvent.click(await screen.findByRole("button", { name: "Schedule for: Move me" }));
    await userEvent.click(choiceIn("Schedule for", "Tomorrow"));
    await screen.findByText("Nothing planned for today.");
    expect((await db.items.get(it.id))!.pinnedDate).toBe("2026-10-28");
    expect((await db.items.get(it.id))!.due).toBe("2026-11-20");
  });

  describe.each([
    ["Schedule for", "Tomorrow", "Schedule for Tomorrow"],
    ["Schedule for", "Next week", "Schedule for Next week"],
    ["Move to", "This week", "Move to This week"],
    ["Move to", "Remove from today", "Remove from today"],
  ])("a due-today priority-1 item: %s %s", (icon, choice, what) => {
    it(`${what} removes it from the dropdown`, async () => {
      // Four sooner-due items fill the list so the target (due in two days) sits in the dropdown.
      for (let i = 1; i <= 4; i++) await task(`Filler ${i}`, { due: addDays(TODAY, 1) });
      await task("Urgent", { due: addDays(TODAY, 2), priority: 1 });
      render(<TodayPanel today={TODAY} />);
      const also = await screen.findByRole("list", { name: DROPDOWN, hidden: true });
      expect(within(also).getByText("Urgent")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: `${icon}: Urgent` }));
      await userEvent.click(choiceIn(icon, choice));
      await vi.waitFor(() => expect(screen.queryByText("Urgent")).toBeNull());
      expect(screen.queryByRole("list", { name: DROPDOWN, hidden: true })).toBeNull();
    });

    it(`${what} removes it when it is a pick`, async () => {
      await task("Urgent", { due: TODAY, priority: 1 });
      render(<TodayPanel today={TODAY} />);
      const main = await screen.findByRole("list", { name: "Today" });
      expect(within(main).getByText("Urgent")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: `${icon}: Urgent` }));
      await userEvent.click(choiceIn(icon, choice));
      await screen.findByText("Nothing planned for today.");
      expect(screen.queryByRole("list", { name: "Today" })).toBeNull();
      expect(screen.queryByText("Urgent")).toBeNull();
    });
  });

  it("empty state shows a calm message, no error", async () => {
    render(<TodayPanel today={TODAY} />);
    expect(await screen.findByText("Nothing planned for today.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Archive removes it from Today", async () => {
    const it = await task("Archive me", { pinnedDate: TODAY });
    render(<TodayPanel today={TODAY} />);
    await userEvent.click(await screen.findByRole("button", { name: "Move to: Archive me" }));
    await userEvent.click(screen.getByRole("button", { name: "Archive" }));
    await screen.findByText("Nothing planned for today.");
    expect((await db.items.get(it.id))!.status).toBe("archived");
  });

  it("never shows the empty state while the first read is pending", async () => {
    const real = await db.items.toArray();
    expect(real).toEqual([]);
    const it = await task("Pinned", { pinnedDate: TODAY });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const orig = repo.listItems;
    vi.spyOn(repo, "listItems").mockImplementationOnce(async (f) => {
      await gate;
      return orig(f);
    });
    render(<TodayPanel today={TODAY} />);
    expect(screen.queryByText("Nothing planned for today.")).toBeNull();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByText("Nothing planned for today.")).toBeNull();
    await act(async () => release());
    expect(await screen.findByText(it.title)).toBeInTheDocument();
    expect(screen.queryByText("Nothing planned for today.")).toBeNull();
  });

  it("a failing first read shows the calm data message and no empty-state sentence", async () => {
    vi.spyOn(repo, "listItems").mockRejectedValueOnce(new Error("disk gone"));
    render(<TodayPanel today={TODAY} />);
    expect(await screen.findByText(DATA_LINE)).toBeInTheDocument();
    expect(screen.queryByText("Nothing planned for today.")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["Schedule for", "Tomorrow", "pinTo", "Schedule Stuck for"],
    ["Move to", "This week", "moveTo", "Move Stuck to"],
  ] as const)("a failing %s %s shows 'That did not save. Try again.' and no unhandled rejection", async (icon, choice, fn, group) => {
    const watch = watchUnhandled();
    try {
      await task("Stuck", { pinnedDate: TODAY });
      vi.spyOn(repo, fn).mockRejectedValueOnce(new Error("write failed"));
      render(<TodayPanel today={TODAY} />);
      await userEvent.click(await screen.findByRole("button", { name: `${icon}: Stuck` }));
      await userEvent.click(choiceIn(icon, choice));
      expect(await screen.findByText(SAVE_LINE)).toBeInTheDocument();
      expect(screen.queryByRole("group", { name: group })).toBeNull(); // the menu closed
      expect(screen.getByRole("button", { name: `${icon}: Stuck` })).toHaveAttribute("aria-expanded", "false");
      expect(screen.getByRole("button", { name: `${icon}: Stuck` })).toHaveFocus();
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(watch.seen).not.toHaveBeenCalled();
    } finally {
      watch.stop();
    }
  });

  it("a failing tick shows the save message, no celebration, no unhandled rejection", async () => {
    const watch = watchUnhandled();
    try {
      await task("Tick fails", { priority: 1 });
      vi.spyOn(repo, "tickItem").mockRejectedValueOnce(new Error("write failed"));
      render(<TodayPanel today={TODAY} />);
      await userEvent.click(await screen.findByRole("checkbox", { name: "Mark done: Tick fails" }));
      expect(await screen.findByText(SAVE_LINE)).toBeInTheDocument();
      expect(screen.queryByTestId("tick-sparkle")).toBeNull();
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(watch.seen).not.toHaveBeenCalled();
    } finally {
      watch.stop();
    }
  });

  it("Move-to choices are plain labelled buttons, and Escape closes them and returns focus", async () => {
    await task("Keys", { pinnedDate: TODAY });
    render(<TodayPanel today={TODAY} />);
    const toggle = await screen.findByRole("button", { name: "Move to: Keys" });
    expect(toggle).not.toHaveAttribute("aria-haspopup");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const group = screen.getByRole("group", { name: "Move Keys to" });
    // Change to (not To-do, which it is), the other areas (not Writing, where it is), then
    // This week, Remove from today and Archive.
    expect(within(within(group).getByRole("group", { name: "Change to" })).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Project", "Idea", "Book", "Goal",
    ]);
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Project", "Idea", "Book", "Goal",
      "Admin", "Mind", "Art", "Content", "Body", "Tech projects", "Production",
      "This week", "Remove from today", "Archive", "Delete",
    ]);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("menuitem")).toBeNull();
    within(group).getByRole("button", { name: "This week" }).focus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Move Keys to" })).toBeNull();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
  });

  it("Move to an area files the task there", async () => {
    const it = await task("Wander", { pinnedDate: TODAY });
    render(<TodayPanel today={TODAY} />);
    await userEvent.click(await screen.findByRole("button", { name: "Move to: Wander" }));
    await userEvent.click(within(screen.getByRole("group", { name: "Move Wander to" })).getByRole("button", { name: "Body" }));
    await vi.waitFor(async () => expect((await db.items.get(it.id))!.areaId).toBe("body"));
    expect(screen.queryByRole("group", { name: "Move Wander to" })).toBeNull();
    expect(screen.getByText("Wander")).toBeInTheDocument(); // still pinned to today
  });

  it("Schedule for offers Today, Tomorrow, Next week, a day with Set, and Clear", async () => {
    await task("Plan", { pinnedDate: TODAY });
    render(<TodayPanel today={TODAY} />);
    await userEvent.click(await screen.findByRole("button", { name: "Schedule for: Plan" }));
    const group = within(screen.getByRole("group", { name: "Schedule Plan for" })).getByRole("group", { name: "Do it on" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Today", "Tomorrow", "Next week", "Set", "Clear",
    ]);
    expect(within(group).getByLabelText("Day for Plan")).toHaveValue(TODAY);
  });

  /** Waits long enough for any stray write to land. */
  const settle = () => act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });

  it("editing the day saves nothing until Set, then pins it (never the due date) and closes", async () => {
    const it = await task("Plan", { pinnedDate: TODAY, due: "2026-11-30" });
    const spy = vi.spyOn(repo, "pinTo");
    render(<TodayPanel today={TODAY} />);
    await userEvent.click(await screen.findByRole("button", { name: "Schedule for: Plan" }));
    const group = within(screen.getByRole("group", { name: "Schedule Plan for" })).getByRole("group", { name: "Do it on" });
    const day = within(group).getByLabelText("Day for Plan");
    // Typing the day first passes through real future dates (30 Oct) on the way to 30 Nov.
    for (const v of ["2026-10-03", "2026-10-30", "2026-11-30"]) fireEvent.change(day, { target: { value: v } });
    await settle();
    expect(spy).not.toHaveBeenCalled();
    expect((await db.items.get(it.id))!.pinnedDate).toBe(TODAY);
    expect(screen.getByRole("group", { name: "Schedule Plan for" })).toBeInTheDocument(); // still open, still on Today
    await userEvent.click(within(group).getByRole("button", { name: "Set" }));
    await vi.waitFor(async () => expect((await db.items.get(it.id))!.pinnedDate).toBe("2026-11-30"));
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await db.items.get(it.id))!.due).toBe("2026-11-30");
    expect(screen.queryByRole("group", { name: "Schedule Plan for" })).toBeNull();
  });

  it("Enter in the day field saves it; a past or half-typed day is never saved", async () => {
    const it = await task("Keyed", { pinnedDate: TODAY });
    const spy = vi.spyOn(repo, "pinTo");
    render(<TodayPanel today={TODAY} />);
    await userEvent.click(await screen.findByRole("button", { name: "Schedule for: Keyed" }));
    const day = screen.getByLabelText("Day for Keyed");
    fireEvent.change(day, { target: { value: "0002-11-04" } });
    fireEvent.keyDown(day, { key: "Enter" });
    fireEvent.change(day, { target: { value: "2026-10-01" } });
    fireEvent.keyDown(day, { key: "Enter" });
    await settle();
    expect(spy).not.toHaveBeenCalled();
    fireEvent.change(day, { target: { value: "2026-11-04" } });
    fireEvent.keyDown(day, { key: "Enter" });
    await vi.waitFor(async () => expect((await db.items.get(it.id))!.pinnedDate).toBe("2026-11-04"));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("leaving the day field saves it, but not when moving to another choice in the popover", async () => {
    const it = await task("Blurry", { pinnedDate: TODAY });
    const spy = vi.spyOn(repo, "pinTo");
    render(<TodayPanel today={TODAY} />);
    await userEvent.click(await screen.findByRole("button", { name: "Schedule for: Blurry" }));
    const group = within(screen.getByRole("group", { name: "Schedule Blurry for" })).getByRole("group", { name: "Do it on" });
    const day = within(group).getByLabelText("Day for Blurry");
    fireEvent.change(day, { target: { value: "2026-11-09" } });
    fireEvent.blur(day, { relatedTarget: within(group).getByRole("button", { name: "Clear" }) });
    await settle();
    expect(spy).not.toHaveBeenCalled();
    fireEvent.blur(day, { relatedTarget: null });
    await vi.waitFor(async () => expect((await db.items.get(it.id))!.pinnedDate).toBe("2026-11-09"));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("a typed day then a click on Tomorrow saves Tomorrow, even when the click gives no focus (Safari)", async () => {
    const it = await task("Webkit", { pinnedDate: TODAY });
    const spy = vi.spyOn(repo, "pinTo");
    render(<TodayPanel today={TODAY} />);
    await userEvent.click(await screen.findByRole("button", { name: "Schedule for: Webkit" }));
    const group = within(screen.getByRole("group", { name: "Schedule Webkit for" })).getByRole("group", { name: "Do it on" });
    const day = within(group).getByLabelText("Day for Webkit");
    fireEvent.change(day, { target: { value: "2026-11-09" } });
    const tomorrow = within(group).getByRole("button", { name: "Tomorrow" });
    // Safari/WebKit: buttons take no focus on click, so the field blurs with no relatedTarget.
    fireEvent.pointerDown(tomorrow);
    fireEvent.mouseDown(tomorrow);
    fireEvent.blur(day, { relatedTarget: null });
    fireEvent.pointerUp(tomorrow);
    fireEvent.mouseUp(tomorrow);
    fireEvent.click(tomorrow);
    await vi.waitFor(async () => expect((await db.items.get(it.id))!.pinnedDate).toBe("2026-10-28"));
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][1]).toBe("2026-10-28");
  });

  it("after pressing a choice, a later real leave of the day field still saves it", async () => {
    const it = await task("Later", { pinnedDate: TODAY });
    render(<TodayPanel today={TODAY} />);
    await userEvent.click(await screen.findByRole("button", { name: "Schedule for: Later" }));
    const group = within(screen.getByRole("group", { name: "Schedule Later for" })).getByRole("group", { name: "Do it on" });
    const day = within(group).getByLabelText("Day for Later");
    // A press on Set with no valid day: nothing saves, and the press is used up.
    fireEvent.pointerDown(within(group).getByRole("button", { name: "Set" }));
    fireEvent.focus(day);
    fireEvent.change(day, { target: { value: "2026-11-12" } });
    fireEvent.blur(day, { relatedTarget: null });
    await vi.waitFor(async () => expect((await db.items.get(it.id))!.pinnedDate).toBe("2026-11-12"));
  });

  it("Escape closes an open popover even when focus never went into it (Safari/Firefox clicks)", async () => {
    await task("Mac", { pinnedDate: TODAY });
    render(<TodayPanel today={TODAY} />);
    for (const [icon, group] of [["Schedule for: Mac", "Schedule Mac for"], ["Move to: Mac", "Move Mac to"]]) {
      const toggle = await screen.findByRole("button", { name: icon });
      await userEvent.click(toggle);
      expect(screen.getByRole("group", { name: group })).toBeInTheDocument();
      toggle.blur(); // Safari and Firefox on macOS leave focus on <body> after a click
      expect(document.activeElement).toBe(document.body);
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("group", { name: group })).toBeNull();
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(toggle).toHaveFocus();
    }
  });

  it("Schedule for Next week pins next Monday, and Clear removes the pin", async () => {
    const it = await task("Later", { pinnedDate: TODAY });
    const first = render(<TodayPanel today={TODAY} />);
    await userEvent.click(await screen.findByRole("button", { name: "Schedule for: Later" }));
    await userEvent.click(choiceIn("Schedule for", "Next week"));
    await screen.findByText("Nothing planned for today.");
    expect((await db.items.get(it.id))!.pinnedDate).toBe("2026-11-02");
    first.unmount();
    await db.items.update(it.id, { pinnedDate: TODAY });
    render(<TodayPanel today={TODAY} />);
    await userEvent.click(await screen.findByRole("button", { name: "Schedule for: Later" }));
    await userEvent.click(choiceIn("Schedule for", "Clear"));
    await vi.waitFor(async () => expect((await db.items.get(it.id))!.pinnedDate).toBeUndefined());
  });

  it("a click outside closes an open popover", async () => {
    await task("Outside", { pinnedDate: TODAY });
    render(<TodayPanel today={TODAY} />);
    await userEvent.click(await screen.findByRole("button", { name: "Schedule for: Outside" }));
    expect(screen.getByRole("group", { name: "Schedule Outside for" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("heading", { name: "Today" }));
    expect(screen.queryByRole("group", { name: "Schedule Outside for" })).toBeNull();
    expect(screen.getByRole("button", { name: "Schedule for: Outside" })).toHaveAttribute("aria-expanded", "false");
  });
});

describe("Today stops refilling (Esme, 2026-11-06)", () => {

  async function sixToDos() {
    await task("Pretend p1 alpha", { priority: 1 });
    await task("Pretend p1 beta", { priority: 1 });
    for (const t of ["gamma", "delta", "epsilon", "zeta"]) await task(`Pretend p2 ${t}`, { priority: 2 });
  }
  const rows = async () => within(await screen.findByRole("list", { name: "Today" })).getAllByRole("listitem");
  const titles = async () => (await rows()).map((r) => within(r).getByRole("checkbox").getAttribute("aria-label")!.replace("Mark done: ", ""));

  it("Remove from today: nothing replaces it, again and again; still so after a reload", async () => {
    await sixToDos();
    const { unmount } = render(<TodayPanel today={TODAY} />);
    await vi.waitFor(async () => expect(await rows()).toHaveLength(4));
    const before = await titles();
    // The day's picks are kept (synced) once Home has shown them.
    await vi.waitFor(async () => expect(await db.prefs.where("id").startsWith("today-fill:").count()).toBe(1));
    for (const [k, gone] of before.slice(0, 2).entries()) {
      await userEvent.click(screen.getByRole("button", { name: `Move to: ${gone}` }));
      await userEvent.click(choiceIn("Move to", "Remove from today"));
      await vi.waitFor(async () => expect(await titles()).toEqual(before.slice(k + 1)));
    }
    unmount();
    render(<TodayPanel today={TODAY} />);
    await vi.waitFor(async () => expect(await titles()).toEqual(before.slice(2)));
  });

  it("ticking one off: it goes to Done today and nothing takes its place", async () => {
    await sixToDos();
    render(<TodayPanel today={TODAY} />);
    await vi.waitFor(async () => expect(await rows()).toHaveLength(4));
    const before = await titles();
    await vi.waitFor(async () => expect(await db.prefs.count()).toBe(1));
    await userEvent.click(screen.getByRole("checkbox", { name: `Mark done: ${before[0]}` }));
    await vi.waitFor(async () => expect(await titles()).toEqual(before.slice(1)));
    expect(screen.getByText(/Done today/)).toBeInTheDocument();
  });

  it("the next day starts fresh: a full list again", async () => {
    await sixToDos();
    const { unmount } = render(<TodayPanel today={TODAY} />);
    await vi.waitFor(async () => expect(await rows()).toHaveLength(4));
    const first = await titles();
    await vi.waitFor(async () => expect(await db.prefs.count()).toBe(1));
    await userEvent.click(screen.getByRole("button", { name: `Move to: ${first[0]}` }));
    await userEvent.click(choiceIn("Move to", "Remove from today"));
    await vi.waitFor(async () => expect(await rows()).toHaveLength(3));
    unmount();
    render(<TodayPanel today={addDays(TODAY, 1)} />);
    await vi.waitFor(async () => expect(await rows()).toHaveLength(4));
  });
});

describe("Today stops refilling, fix round 1", () => {
  const rows = async () => within(await screen.findByRole("list", { name: "Today" })).getAllByRole("listitem");
  const titles = async () => (await rows()).map((r) => within(r).getByRole("checkbox").getAttribute("aria-label")!.replace("Mark done: ", ""));
  const keptRow = (day = TODAY) => db.prefs.get(todayFillRowId(day)) as Promise<{ ids: string[]; room: number } | undefined>;

  it("I1: a day full of overdue things keeps 'no places', so ticking one off pulls no to-do in", async () => {
    for (let k = 1; k <= 4; k++) await task(`Late ${k}`, { due: "2026-10-20" });
    await task("Pretend p1 a", { priority: 1 });
    await task("Pretend p1 b", { priority: 1 });
    render(<TodayPanel today={TODAY} />);
    await vi.waitFor(async () => expect(await keptRow()).toMatchObject({ ids: [], room: 0 }));
    expect(await titles()).toEqual(["Late 1", "Late 2", "Late 3", "Late 4"]);
    await userEvent.click(screen.getByRole("checkbox", { name: "Mark done: Late 1" }));
    await vi.waitFor(async () => expect(await titles()).toEqual(["Late 2", "Late 3", "Late 4"]));
    expect(await keptRow()).toMatchObject({ ids: [], room: 0 });
  });

  it("I2, the morning path: the app resumes on a new day, Home opens before the pull, then the pull lands", async () => {
    const YESTERDAY = addDays(TODAY, -1);
    // Sync is set up; last night's sync was before the day began here.
    await db.syncMeta.bulkPut([
      { key: "token", value: "f".repeat(64) },
      { key: "firstPullDone", value: true },
      { key: "lastSyncedAt", value: Date.now() - 60_000 },
      { key: "lastFullSyncAt", value: Date.now() - 60_000 },
    ]);
    // Last night's copy: three overdue things she has since done on her other device.
    const stale: Item[] = [];
    for (let k = 1; k <= 3; k++) stale.push(await task(`Done elsewhere ${k}`, { due: "2026-10-20" }));
    for (const t of ["a", "b", "c", "d", "e", "f"]) await task(`Pretend p1 ${t}`, { priority: 1 });
    const { rerender } = render(<TodayPanel today={YESTERDAY} />);
    await rows();
    rerender(<TodayPanel today={TODAY} />); // 3am passed while the app slept: it resumes on today
    // The provisional list shows, and nothing is kept from last night's copy.
    await vi.waitFor(async () => expect(await titles()).toEqual(["Pretend p1 a", "Done elsewhere 1", "Done elsewhere 2", "Done elsewhere 3"]));
    await new Promise((r) => setTimeout(r, 100));
    expect(await keptRow()).toBeUndefined();
    // The pull lands: the three are done; the sync finishes.
    for (const it of stale) await db.items.update(it.id, { status: "done", completedAt: TODAY });
    await db.syncMeta.bulkPut([{ key: "lastSyncedAt", value: Date.now() }, { key: "lastFullSyncAt", value: Date.now() }]);
    await vi.waitFor(async () => expect(await keptRow()).toMatchObject({ room: 4, ids: ["Pretend p1 a", "Pretend p1 b", "Pretend p1 c", "Pretend p1 d"].map(() => expect.any(String)) }));
    await vi.waitFor(async () => expect(await titles()).toEqual(["Pretend p1 a", "Pretend p1 b", "Pretend p1 c", "Pretend p1 d"]));
    // From now on nothing refills.
    await userEvent.click(screen.getByRole("checkbox", { name: "Mark done: Pretend p1 a" }));
    await vi.waitFor(async () => expect(await titles()).toEqual(["Pretend p1 b", "Pretend p1 c", "Pretend p1 d"]));
  });

  it("I2: with sync on and the day's sync not finished, the provisional list shows and nothing is kept", async () => {
    await db.syncMeta.bulkPut([{ key: "token", value: "f".repeat(64) }, { key: "firstPullDone", value: true }, { key: "lastSyncedAt", value: 1 }]);
    for (const t of ["a", "b", "c", "d", "e"]) await task(`Pretend p1 ${t}`, { priority: 1 });
    render(<TodayPanel today={TODAY} />);
    await vi.waitFor(async () => expect(await rows()).toHaveLength(4));
    await new Promise((r) => setTimeout(r, 100));
    expect(await keptRow()).toBeUndefined();
  });

  /** A row from a device that picked EARLIER today arriving by sync (it wins the shared row). */
  async function earlierDeviceRow(ids: string[], room: number) {
    const pickedAt = Date.now() - 3600_000;
    await db.transaction("rw", db.prefs, async () => {
      keepOwnStamps();
      await db.prefs.put({ ...todayFillRow(TODAY, { ids, room }, pickedAt), updatedAt: firstWinsStamp(TODAY, pickedAt, ids.length) });
    });
  }

  it("I3: two devices picked from different data; she hasn't used Today here yet: this device takes the earlier list", async () => {
    const mine: Item[] = [];
    for (let k = 1; k <= 8; k++) mine.push(await task(`Pretend p1 ${k}`, { priority: 1 }));
    render(<TodayPanel today={TODAY} />);
    await vi.waitFor(async () => expect((await keptRow())?.ids).toHaveLength(4));
    expect(await titles()).toEqual(["Pretend p1 1", "Pretend p1 2", "Pretend p1 3", "Pretend p1 4"]);
    await earlierDeviceRow(mine.slice(4).map((i) => i.id), 4);
    await vi.waitFor(async () => expect(await titles()).toEqual(["Pretend p1 5", "Pretend p1 6", "Pretend p1 7", "Pretend p1 8"]));
  });

  it("I3: once she has used Today here, the earlier device's list never changes hers, and it never grows past its places", async () => {
    const mine: Item[] = [];
    for (let k = 1; k <= 8; k++) mine.push(await task(`Pretend p1 ${k}`, { priority: 1 }));
    render(<TodayPanel today={TODAY} />);
    await vi.waitFor(async () => expect((await keptRow())?.ids).toHaveLength(4));
    await userEvent.click(screen.getByRole("checkbox", { name: "Mark done: Pretend p1 1" }));
    await vi.waitFor(async () => expect(await titles()).toEqual(["Pretend p1 2", "Pretend p1 3", "Pretend p1 4"]));
    await earlierDeviceRow(mine.slice(4).map((i) => i.id), 4);
    await vi.waitFor(async () => expect((await keptRow())?.ids).toEqual(mine.slice(4).map((i) => i.id)));
    await new Promise((r) => setTimeout(r, 100));
    expect(await titles()).toEqual(["Pretend p1 2", "Pretend p1 3", "Pretend p1 4"]);
  });
});

describe("re-review R-I1/R-M1: offline, and a pull of several pages", () => {
  const rows = async () => within(await screen.findByRole("list", { name: "Today" })).getAllByRole("listitem");
  const keptRow = () => db.prefs.get(todayFillRowId(TODAY)) as Promise<{ ids: string[]; room: number; pickedAt: number } | undefined>;
  const syncOn = () =>
    db.syncMeta.bulkPut([{ key: "token", value: "f".repeat(64) }, { key: "firstPullDone", value: true }, { key: "lastFullSyncAt", value: 1 }]);

  it("offline before the day's sync: the picks are kept on this device only (no refill), published once the full sync lands", async () => {
    await syncOn();
    const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    for (const t of ["a", "b", "c", "d", "e", "f"]) await task(`Pretend p1 ${t}`, { priority: 1 });
    render(<TodayPanel today={TODAY} />);
    await vi.waitFor(async () => expect((await db.syncMeta.get("todayFillOwn"))?.value).toMatchObject({ unpublished: true }));
    expect(await keptRow()).toBeUndefined();
    // Ticking one off pulls nothing in, even offline.
    await userEvent.click(screen.getByRole("checkbox", { name: "Mark done: Pretend p1 a" }));
    await vi.waitFor(async () => expect(await rows()).toHaveLength(3));
    // Back online; the day's full sync lands: published now, stamped from now.
    offline.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    const before = Date.now();
    await db.syncMeta.put({ key: "lastFullSyncAt", value: Date.now() });
    await vi.waitFor(async () => expect((await keptRow())?.ids).toHaveLength(4));
    expect((await keptRow())!.pickedAt).toBeGreaterThanOrEqual(before);
    expect(await rows()).toHaveLength(3);
  });

  it("a first page of the pull landing (lastSyncedAt) is not enough: nothing is kept until the last page", async () => {
    await syncOn();
    for (const t of ["a", "b", "c", "d", "e"]) await task(`Pretend p1 ${t}`, { priority: 1 });
    render(<TodayPanel today={TODAY} />);
    await vi.waitFor(async () => expect(await rows()).toHaveLength(4));
    await db.syncMeta.put({ key: "lastSyncedAt", value: Date.now() }); // page 1 of 3
    await new Promise((r) => setTimeout(r, 100));
    expect(await keptRow()).toBeUndefined();
    await db.syncMeta.put({ key: "lastFullSyncAt", value: Date.now() }); // the last page
    await vi.waitFor(async () => expect((await keptRow())?.ids).toHaveLength(4));
  });
});

// URGENT, 29 Nov 2026: a new priority 1 added today waited until tomorrow (the day's row had room 0).
describe("a to-do added today with priority 1 joins Today straight away", () => {
  const rows = async () => within(await screen.findByRole("list", { name: "Today" })).getAllByRole("listitem");
  const titles = async () => (await rows()).map((r) => within(r).getByRole("checkbox").getAttribute("aria-label")!.replace("Mark done: ", ""));
  const keptRow = () => db.prefs.get(todayFillRowId(TODAY)) as Promise<{ ids: string[]; room: number; updatedAt: number } | undefined>;

  it("regression: the day's row has no places (full of overdue), and the new priority 1 shows; the shared row is unchanged", async () => {
    for (let k = 1; k <= 4; k++) await task(`Late ${k}`, { due: "2026-10-20" });
    await task("Older p1", { priority: 1 });
    render(<TodayPanel today={TODAY} />);
    await vi.waitFor(async () => expect(await keptRow()).toMatchObject({ ids: [], room: 0 }));
    const stamp = (await keptRow())!.updatedAt;
    await task("New p1", { priority: 1, areaId: "body" }, TODAY);
    await vi.waitFor(async () => expect(await titles()).toContain("New p1"));
    expect(await titles()).toHaveLength(5);
    expect(await titles()).not.toContain("Older p1");
    await new Promise((r) => setTimeout(r, 100));
    expect(await keptRow()).toMatchObject({ ids: [], room: 0, updatedAt: stamp });
    // Ticking it off pulls nothing in.
    await userEvent.click(screen.getByRole("checkbox", { name: "Mark done: New p1" }));
    await vi.waitFor(async () => expect(await titles()).toEqual(["Late 1", "Late 2", "Late 3", "Late 4"]));
  });

  it("a row another device kept earlier (full) never hides it, and her picks stay", async () => {
    const picks = [];
    for (let k = 1; k <= 4; k++) picks.push(await task(`Pick ${k}`, { priority: 1 }));
    for (let k = 5; k <= 6; k++) await task(`Spare ${k}`, { priority: 1 });
    const pickedAt = Date.now() - 3600_000;
    const ids = picks.map((p) => p.id);
    await db.transaction("rw", db.prefs, async () => {
      keepOwnStamps();
      await db.prefs.put({ ...todayFillRow(TODAY, { ids, room: 4 }, pickedAt), updatedAt: firstWinsStamp(TODAY, pickedAt, 4) });
    });
    await task("New p1 from the phone", { priority: 1 }, TODAY);
    render(<TodayPanel today={TODAY} />);
    await vi.waitFor(async () => expect(await titles()).toHaveLength(5));
    expect(await titles()).toEqual(expect.arrayContaining(["Pick 1", "Pick 2", "Pick 3", "Pick 4", "New p1 from the phone"]));
    expect((await keptRow())!.ids).toEqual(ids);
  });

  it("pinned to today (the Today chip) with any priority shows on a full day too", async () => {
    for (let k = 1; k <= 4; k++) await task(`Late ${k}`, { due: "2026-10-20" });
    render(<TodayPanel today={TODAY} />);
    await vi.waitFor(async () => expect(await keptRow()).toMatchObject({ ids: [], room: 0 }));
    await createItem({ kind: "task", title: "Pinned from the quick box", areaId: "inbox", priority: 2, pinnedDate: TODAY }, TODAY);
    await vi.waitFor(async () => expect(await titles()).toContain("Pinned from the quick box"));
    expect(await keptRow()).toMatchObject({ ids: [], room: 0 });
  });
});
