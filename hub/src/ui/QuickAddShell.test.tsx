import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../data/db";
import { currentUrl, renderApp } from "../test/renderApp";
import { QUICK_DRAFT_KEY } from "./QuickCapture";

// The phone's round + opens the one-box quick add; "More options" is the full Add form; /add
// opens straight into the quick add (her home-screen bookmark).

const TODAY = "2026-11-17";

function setPhone(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width") ? matches : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

const sheet = () => screen.getByRole("dialog", { name: "Add" });
const quickBox = () => within(sheet()).getByRole("textbox", { name: "What's on your mind?" });

beforeEach(async () => {
  await db.items.clear();
  await db.goals.clear();
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("quick add on the phone", () => {
  beforeEach(() => setPhone(true));

  it("the + opens the quick box, focused (the real-browser test checks it happens inside the tap)", async () => {
    renderApp("/", TODAY);
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    expect(document.activeElement).toBe(quickBox());
    expect(within(sheet()).queryByRole("button", { name: "Add item" })).toBeNull();
  });

  it("Return saves to the Inbox and the sheet stays open for the next one", async () => {
    renderApp("/", TODAY);
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    await userEvent.type(quickBox(), "Pretend buy stamps{Enter}");
    expect(await within(sheet()).findByRole("status")).toHaveTextContent("Added");
    expect(quickBox()).toHaveValue("");
    expect(quickBox()).toHaveFocus();
    const items = await db.items.toArray();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: "Pretend buy stamps", areaId: "inbox", kind: "task" });
  });

  it("closing keeps the half-typed entry for the next open", async () => {
    renderApp("/", TODAY);
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    await userEvent.type(quickBox(), "Pretend half typed");
    await userEvent.click(within(sheet()).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Add" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(quickBox()).toHaveValue("Pretend half typed");
  });

  it("More options opens the full Add form with what was typed; adding there clears the quick draft", async () => {
    renderApp("/", TODAY);
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    await userEvent.type(quickBox(), "Pretend bigger plan");
    await userEvent.click(within(sheet()).getByRole("button", { name: "More options" }));
    const title = within(sheet()).getByRole("textbox", { name: "Title" });
    expect(title).toHaveValue("Pretend bigger plan");
    expect(title).toHaveFocus();
    await userEvent.click(within(sheet()).getByRole("button", { name: "Add item" }));
    await vi.waitFor(async () => expect(await db.items.count()).toBe(1));
    // The row is stored a moment before the form hears it was added (it clears the drafts, then
    // closes): wait for the close, not a clock (load flake, housekeeping 1 Dec).
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add" })).toBeNull());
    expect(localStorage.getItem(QUICK_DRAFT_KEY)).toBeNull();
    // The next + is the quick box again, empty.
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(quickBox()).toHaveValue("");
  });

  it("/add opens straight into the quick box over Home; closing goes Home", async () => {
    renderApp("/add", TODAY);
    expect(await screen.findByRole("textbox", { name: "What's on your mind?" })).toHaveFocus();
    expect(screen.getByRole("heading", { level: 1, name: "Esmeworld" })).toBeInTheDocument();
    await userEvent.click(within(sheet()).getByRole("button", { name: "Close" }));
    expect(currentUrl).toBe("/");
    expect(screen.queryByRole("dialog", { name: "Add" })).toBeNull();
  });
});

describe("on a computer (Esme, 2026-11-17: \"do what's best\")", () => {
  beforeEach(() => setPhone(false));

  it("the + opens the same quick box, focused at once; Return saves and it stays open", async () => {
    renderApp("/", TODAY);
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    expect(document.activeElement).toBe(quickBox());
    expect(within(sheet()).queryByRole("button", { name: "Add item" })).toBeNull();
    await userEvent.type(quickBox(), "Pretend desk thing{Enter}");
    expect(await within(sheet()).findByRole("status")).toHaveTextContent("Added");
    expect(quickBox()).toHaveFocus();
    expect((await db.items.toArray())[0]).toMatchObject({ title: "Pretend desk thing", areaId: "inbox" });
  });

  it("Escape closes it and keeps the draft", async () => {
    renderApp("/", TODAY);
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    await userEvent.type(quickBox(), "Pretend half on the Mac");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Add" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(quickBox()).toHaveValue("Pretend half on the Mac");
  });

  it("More options opens the full form, pre-set as the page says", async () => {
    renderApp("/area/art", TODAY);
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    await userEvent.click(within(sheet()).getByRole("button", { name: "More options" }));
    expect(within(sheet()).getByRole("textbox", { name: "Title" })).toHaveFocus();
    expect(within(sheet()).getByRole("combobox", { name: "Area" })).toHaveValue("art");
  });

  it("/add opens the quick box there too", async () => {
    renderApp("/add", TODAY);
    expect(await screen.findByRole("textbox", { name: "What's on your mind?" })).toBeInTheDocument();
  });
});

// URGENT, 29 Nov 2026 (root cause): she tapped Today in the quick box, then More options to set the
// area and priority 1; the form got only the title, saved with no day, and it never reached Today.
describe("More options carries the day and time (29 Nov 2026)", () => {
  const doItOn = () => within(sheet()).getByRole("group", { name: "Do it on" });
  const saved = async () => {
    await vi.waitFor(async () => expect(await db.items.count()).toBe(1));
    return (await db.items.toArray())[0]!;
  };

  for (const [where, phone] of [["phone", true], ["computer", false]] as const) {
    it(`regression (${where}): Today, then More options, area and priority 1: saved pinned to today, and on Today`, async () => {
      setPhone(phone);
      renderApp("/", TODAY);
      await userEvent.click(await screen.findByRole("button", { name: "Add" }));
      await userEvent.type(quickBox(), "Pretend urgent call");
      await userEvent.click(within(sheet()).getByRole("button", { name: "Today" }));
      await userEvent.click(within(sheet()).getByRole("button", { name: "More options" }));
      expect(within(doItOn()).getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
      await userEvent.selectOptions(within(sheet()).getByRole("combobox", { name: "Area" }), "body");
      await userEvent.selectOptions(within(sheet()).getByRole("combobox", { name: "Priority" }), "1");
      await userEvent.click(within(sheet()).getByRole("button", { name: "Add item" }));
      expect(await saved()).toMatchObject({ title: "Pretend urgent call", areaId: "body", priority: 1, pinnedDate: TODAY });
      const list = await screen.findByRole("list", { name: "Today" });
      expect(await within(list).findByText("Pretend urgent call")).toBeInTheDocument();
    });
  }

  it("Tomorrow and a time come across too", async () => {
    setPhone(true);
    renderApp("/", TODAY);
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    await userEvent.type(quickBox(), "Pretend dentist");
    await userEvent.click(within(sheet()).getByRole("button", { name: "Tomorrow" }));
    await userEvent.click(within(sheet()).getByRole("button", { name: "Time" }));
    fireEvent.change(within(sheet()).getByLabelText("Time", { selector: "input" }), { target: { value: "11:15" } });
    await userEvent.click(within(sheet()).getByRole("button", { name: "More options" }));
    expect(within(doItOn()).getByRole("button", { name: "Tomorrow" })).toHaveAttribute("aria-pressed", "true");
    expect(within(sheet()).getByLabelText("Time")).toHaveValue("11:15");
    await userEvent.click(within(sheet()).getByRole("button", { name: "Add item" }));
    expect(await saved()).toMatchObject({ pinnedDate: "2026-11-18", time: "11:15" });
  });

  it("no day chosen: the form has none, and the to-do saves with no day", async () => {
    setPhone(false);
    renderApp("/", TODAY);
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    await userEvent.type(quickBox(), "Pretend someday");
    await userEvent.click(within(sheet()).getByRole("button", { name: "More options" }));
    expect(within(doItOn()).getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(within(sheet()).getByRole("button", { name: "Add item" }));
    expect((await saved()).pinnedDate).toBeUndefined();
  });

  it("closing the full form and adding from the quick box keeps the day", async () => {
    setPhone(true);
    renderApp("/", TODAY);
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    await userEvent.type(quickBox(), "Pretend closed and back");
    await userEvent.click(within(sheet()).getByRole("button", { name: "Today" }));
    await userEvent.click(within(sheet()).getByRole("button", { name: "More options" }));
    await userEvent.click(within(sheet()).getByRole("button", { name: "Close" }));
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(quickBox()).toHaveValue("Pretend closed and back");
    expect(within(sheet()).getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(sheet()).getByRole("button", { name: "Add to Inbox" }));
    expect((await saved()).pinnedDate).toBe(TODAY);
  });

  it("the day chosen in the full form follows back to the quick box's chips", async () => {
    setPhone(false);
    renderApp("/", TODAY);
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    await userEvent.type(quickBox(), "Pretend changed my mind");
    await userEvent.click(within(sheet()).getByRole("button", { name: "Today" }));
    await userEvent.click(within(sheet()).getByRole("button", { name: "More options" }));
    await userEvent.click(within(doItOn()).getByRole("button", { name: "Tomorrow" }));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(within(sheet()).getByRole("button", { name: "Tomorrow" })).toHaveAttribute("aria-pressed", "true");
    expect(within(sheet()).getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "false");
    // More options again: the form's own kept draft, with Tomorrow.
    await userEvent.click(within(sheet()).getByRole("button", { name: "More options" }));
    expect(within(doItOn()).getByRole("button", { name: "Tomorrow" })).toHaveAttribute("aria-pressed", "true");
  });
});

// BUG, 30 Nov 2026: Today chosen in the quick box (no More options) and Add pressed, yet saved
// with no day. In the whole shell (sync, Home's lists and the farm re-reading after each add), on
// the phone and on a computer: every order, and the next one tapped while the last still saves.
describe("the quick box keeps Today in every order (30 Nov 2026)", () => {
  for (const phone of [true, false]) {
    const where = phone ? "phone" : "computer";
    for (const order of ["tap Today, type, Add", "type, tap Today, Add", "type, tap Today, Return"] as const) {
      it(`${where}: ${order}`, async () => {
        setPhone(phone);
        const user = userEvent.setup();
        renderApp("/", TODAY);
        await user.click(await screen.findByRole("button", { name: "Add" }));
        const todayChip = () => within(sheet()).getByRole("button", { name: "Today" });
        if (order.startsWith("tap")) {
          await user.click(todayChip());
          await user.type(quickBox(), "Pretend shell");
        } else {
          await user.type(quickBox(), "Pretend shell");
          await user.click(todayChip());
        }
        if (order.endsWith("Return")) await user.type(quickBox(), "{Enter}");
        else await user.click(within(sheet()).getByRole("button", { name: "Add to Inbox" }));
        await vi.waitFor(async () => expect(await db.items.count()).toBe(1));
        expect((await db.items.toArray())[0]).toMatchObject({ title: "Pretend shell", areaId: "inbox", pinnedDate: TODAY });
      });
    }

    it(`${where}: three in a row, Today tapped once: all pinned to today and on Today; closing clears the chip`, async () => {
      setPhone(phone);
      const user = userEvent.setup();
      renderApp("/", TODAY);
      await user.click(await screen.findByRole("button", { name: "Add" }));
      await user.click(within(sheet()).getByRole("button", { name: "Today" }));
      await user.type(quickBox(), "Pretend first");
      await user.click(within(sheet()).getByRole("button", { name: "Add to Inbox" }));
      await user.type(quickBox(), "Pretend second");
      await user.click(within(sheet()).getByRole("button", { name: "Add to Inbox" }));
      await user.type(quickBox(), "Pretend third{Enter}");
      await vi.waitFor(async () => expect(await db.items.count()).toBe(3));
      for (const it of await db.items.toArray()) expect(it.pinnedDate).toBe(TODAY);
      // And all three are on Home's Today list.
      const list = await screen.findByRole("list", { name: "Today" });
      for (const t of ["Pretend first", "Pretend second", "Pretend third"]) await within(list).findByText(t);
      // Closed and opened again: the chip has gone.
      if (phone) await user.click(within(sheet()).getByRole("button", { name: "Close" }));
      else await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog", { name: "Add" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "Add" }));
      expect(within(sheet()).getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "false");
    });
  }
});
