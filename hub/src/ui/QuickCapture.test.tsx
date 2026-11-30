import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import * as repo from "../data/repo";
import { db } from "../data/db";
import { QUICK_DRAFT_KEY, QuickCapture, quickDayAndTime, readQuickDraft, setQuickDraftFromForm } from "./QuickCapture";
import { SAVE_ERROR } from "./messages";

// One-tap quick add on the phone (Esme, 2026-11-17: "Adding a to do should be very easy on the
// phone app"; her yes to the proposal). Wording is provisional, for Esme / Design.

const TODAY = "2026-11-17";
const box = () => screen.getByRole("textbox", { name: "What's on your mind?" });
const open = async () => (await db.items.toArray()).filter((i) => i.status === "open");

beforeEach(async () => {
  await db.items.clear();
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the quick add box", () => {
  it("Return saves it as a to-do in the Inbox, clears the box, keeps it focused and says Added", async () => {
    const onAdded = vi.fn();
    render(<QuickCapture today={TODAY} onAdded={onAdded} onMore={() => {}} />);
    box().focus();
    await userEvent.type(box(), "Pretend call the plumber{Enter}");
    expect(await screen.findByRole("status")).toHaveTextContent("Added");
    const [it] = await open();
    expect(it).toMatchObject({ kind: "task", title: "Pretend call the plumber", areaId: "inbox", priority: 2 });
    expect(it.pinnedDate).toBeUndefined();
    expect(it.time).toBeUndefined();
    expect(box()).toHaveValue("");
    expect(box()).toHaveFocus();
    expect(onAdded).toHaveBeenCalledTimes(1);
    // The next one, straight away.
    await userEvent.type(box(), "Pretend second{Enter}");
    await vi.waitFor(async () => expect(await open()).toHaveLength(2));
  });

  it("the Add button does what Return does: saves with the chips, clears, keeps focus, says Added", async () => {
    const onAdded = vi.fn();
    render(<QuickCapture today={TODAY} onAdded={onAdded} onMore={() => {}} />);
    const add = screen.getByRole("button", { name: "Add to Inbox" });
    expect(add).toHaveTextContent("Add");
    // Esme, 2026-11-23: "the submit button needs to be there": never greyed out, and the
    // form's own submit button (so the browser's Return submits through it too).
    expect(add).toBeEnabled();
    expect(add).toHaveAttribute("type", "submit");
    await userEvent.type(box(), "Pretend tapped in");
    await userEvent.click(screen.getByRole("button", { name: "Tomorrow" }));
    box().focus();
    await userEvent.click(add);
    expect(await screen.findByRole("status")).toHaveTextContent("Added");
    expect((await open())[0]).toMatchObject({ title: "Pretend tapped in", areaId: "inbox", pinnedDate: "2026-11-18" });
    expect(box()).toHaveValue("");
    expect(box()).toHaveFocus(); // tapping Add never takes the focus: the phone's keyboard stays up
    expect(add).toBeEnabled();
    expect(onAdded).toHaveBeenCalledTimes(1);
  });

  it("the Add button with an empty box: just puts the focus in the box, adds nothing", async () => {
    const onAdded = vi.fn();
    render(
      <>
        <button>Elsewhere</button>
        <QuickCapture today={TODAY} onAdded={onAdded} onMore={() => {}} />
      </>,
    );
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    await userEvent.type(box(), "   ");
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    await userEvent.click(screen.getByRole("button", { name: "Add to Inbox" }));
    expect(box()).toHaveFocus();
    expect(await open()).toHaveLength(0);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(SAVE_ERROR)).toBeNull();
    expect(onAdded).not.toHaveBeenCalled();
  });

  it("the keyboard's Return key is labelled as doing something (enterkeyhint done)", () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    expect(box()).toHaveAttribute("enterkeyhint", "done");
  });

  // Esme, 2026-11-23: "pressing enter on keyboard doesnt submit really". iOS's predictive text
  // and autocorrect can mark the Return as composing; only a real IME (Japanese, Chinese,
  // Korean) picking its characters holds Return back.
  it("Return marked as composing by a non-IME keyboard (iOS predictive text) still adds", async () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    fireEvent.change(box(), { target: { value: "Pretend predictive" } });
    fireEvent.keyDown(box(), { key: "Enter", code: "Enter", keyCode: 13, isComposing: true });
    expect(await screen.findByRole("status")).toHaveTextContent("Added");
    expect((await open())[0]).toMatchObject({ title: "Pretend predictive" });
  });

  it("Return as keyCode 229 while iOS holds a Latin word (inline prediction) still adds", async () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    fireEvent.compositionStart(box(), { data: "" });
    fireEvent.compositionUpdate(box(), { data: "plumber" });
    fireEvent.change(box(), { target: { value: "Pretend plumber" } });
    fireEvent.keyDown(box(), { key: "Enter", keyCode: 229, isComposing: true });
    expect(await screen.findByRole("status")).toHaveTextContent("Added");
    expect(await open()).toHaveLength(1);
  });

  it("Return that picks a Japanese IME's characters doesn't add (Chrome and Safari's order)", async () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    fireEvent.compositionStart(box(), { data: "" });
    fireEvent.compositionUpdate(box(), { data: "にほん" });
    fireEvent.change(box(), { target: { value: "にほん" } });
    // Chrome: the Return arrives while composing.
    fireEvent.keyDown(box(), { key: "Enter", keyCode: 229, isComposing: true });
    // Safari / the Mac's WebKit: the composition has already ended, but the keyCode is 229.
    fireEvent.compositionEnd(box(), { data: "日本" });
    fireEvent.change(box(), { target: { value: "日本" } });
    fireEvent.keyDown(box(), { key: "Enter", keyCode: 229, isComposing: false });
    await new Promise((r) => setTimeout(r, 20));
    expect(await open()).toHaveLength(0);
    // The next Return, the composition over, adds it.
    fireEvent.keyDown(box(), { key: "Enter", keyCode: 13 });
    expect(await screen.findByRole("status")).toHaveTextContent("Added");
    expect((await open())[0]).toMatchObject({ title: "日本" });
  });

  it("Return in the Time field adds too (the form submits through its Add button)", async () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await userEvent.type(box(), "Pretend timed");
    await userEvent.click(screen.getByRole("button", { name: "Time" }));
    const time = screen.getByLabelText("Time", { selector: "input" });
    fireEvent.change(time, { target: { value: "10:00" } });
    time.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("status")).toHaveTextContent("Added");
    expect((await open())[0]).toMatchObject({ title: "Pretend timed", time: "10:00", pinnedDate: TODAY });
  });

  it("one Return adds it once", async () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await userEvent.type(box(), "Pretend once{Enter}");
    await screen.findByRole("status");
    await new Promise((r) => setTimeout(r, 20));
    expect(await open()).toHaveLength(1);
  });

  it("pressing on the Add button doesn't move the focus out of the box", async () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await userEvent.type(box(), "Pretend");
    const add = screen.getByRole("button", { name: "Add to Inbox" });
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    add.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it("an empty box: Return does nothing", async () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await userEvent.type(box(), "   {Enter}");
    expect(await open()).toHaveLength(0);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("the Added line goes once she types the next one", async () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await userEvent.type(box(), "Pretend one{Enter}");
    await screen.findByRole("status");
    await userEvent.type(box(), "P");
    expect(screen.queryByText("Added")).toBeNull();
  });

  it("Today pins it to today, Tomorrow to tomorrow; one or the other; the day chip stays for the next one", async () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    const todayChip = screen.getByRole("button", { name: "Today" });
    const tomorrow = screen.getByRole("button", { name: "Tomorrow" });
    expect(todayChip).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(todayChip);
    expect(todayChip).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(tomorrow);
    expect(todayChip).toHaveAttribute("aria-pressed", "false");
    expect(tomorrow).toHaveAttribute("aria-pressed", "true");
    await userEvent.type(box(), "Pretend tomorrow thing{Enter}");
    await screen.findByRole("status");
    expect((await open())[0].pinnedDate).toBe("2026-11-18");
    expect(tomorrow).toHaveAttribute("aria-pressed", "true"); // kept for the next one (30 Nov 2026)
    await userEvent.click(todayChip);
    await userEvent.type(box(), "Pretend today thing{Enter}");
    await vi.waitFor(async () => expect((await open()).find((i) => i.title === "Pretend today thing")?.pinnedDate).toBe(TODAY));
    // One choice like radio buttons: tapping Today again keeps it; No day clears it.
    expect(todayChip).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(todayChip);
    expect(todayChip).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "No day" }));
    expect(todayChip).toHaveAttribute("aria-pressed", "false");
  });

  it("Time shows a time field; a time with no day chosen pins it to today; saved in the to-do's time", async () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    expect(screen.queryByLabelText("Time")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Time" }));
    expect(screen.getByRole("button", { name: "Time" })).toHaveAttribute("aria-pressed", "true");
    const time = screen.getByLabelText("Time", { selector: "input" });
    fireEvent.change(time, { target: { value: "15:30" } });
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.type(box(), "Pretend dentist{Enter}");
    await screen.findByRole("status");
    expect((await open())[0]).toMatchObject({ pinnedDate: TODAY, time: "15:30" });
    // Time off again after saving.
    expect(screen.queryByLabelText("Time", { selector: "input" })).toBeNull();
  });

  it("Time with Tomorrow: tomorrow at that time; tapping Time again drops the time", async () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Tomorrow" }));
    await userEvent.click(screen.getByRole("button", { name: "Time" }));
    fireEvent.change(screen.getByLabelText("Time", { selector: "input" }), { target: { value: "09:00" } });
    expect(screen.getByRole("button", { name: "Tomorrow" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Time" }));
    expect(screen.queryByLabelText("Time", { selector: "input" })).toBeNull();
    await userEvent.type(box(), "Pretend no time{Enter}");
    await screen.findByRole("status");
    const [it] = await open();
    expect(it.pinnedDate).toBe("2026-11-18");
    expect(it.time).toBeUndefined();
  });

  it("More options hands over what was typed", async () => {
    const onMore = vi.fn();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={onMore} />);
    await userEvent.type(box(), "Pretend big plan");
    await userEvent.click(screen.getByRole("button", { name: "More options" }));
    expect(onMore).toHaveBeenCalledWith(expect.objectContaining({ text: "Pretend big plan" }));
  });

  it("a half-typed entry and its chips are kept on this device and come back (closed, reloaded)", async () => {
    const { unmount } = render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await userEvent.type(box(), "Pretend half");
    await userEvent.click(screen.getByRole("button", { name: "Tomorrow" }));
    await userEvent.click(screen.getByRole("button", { name: "Time" }));
    fireEvent.change(screen.getByLabelText("Time", { selector: "input" }), { target: { value: "08:15" } });
    // Kept as she types (no wait for a blur or a hide: a reload or a killed app loses nothing).
    expect(JSON.parse(localStorage.getItem(QUICK_DRAFT_KEY)!)).toEqual({ text: "Pretend half", day: "tomorrow", time: "08:15", timeOn: true, on: TODAY });
    unmount();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    expect(box()).toHaveValue("Pretend half");
    expect(screen.getByRole("button", { name: "Tomorrow" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Time", { selector: "input" })).toHaveValue("08:15");
    await userEvent.type(box(), "{Enter}");
    await screen.findByRole("status");
    // Added: the words and the time go; the day chip stays for the next one (30 Nov 2026).
    expect(readQuickDraft()).toEqual({ text: "", day: "tomorrow", time: "", timeOn: false });
  });

  it("a broken or blocked draft store still works (starts empty)", async () => {
    localStorage.setItem(QUICK_DRAFT_KEY, "{not json");
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    expect(box()).toHaveValue("");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    await userEvent.type(box(), "Pretend private window{Enter}");
    await screen.findByRole("status");
    expect(await open()).toHaveLength(1);
  });

  it("a save that fails keeps the text and says so", async () => {
    vi.spyOn(repo, "createItem").mockRejectedValueOnce(new Error("write failed"));
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await userEvent.type(box(), "Pretend keep me{Enter}");
    expect(await screen.findByText(SAVE_ERROR)).toBeInTheDocument();
    expect(box()).toHaveValue("Pretend keep me");
    expect(screen.queryByText("Added")).toBeNull();
  });
});

// URGENT, 29 Nov 2026: the day must survive every path (her own Add, and More options).
describe("the quick box's day and time (29 Nov 2026)", () => {
  it("regression: the Add button with Today chosen pins it to today (and keeps its time)", async () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await userEvent.type(box(), "Pretend p1 for today");
    await userEvent.click(screen.getByRole("button", { name: "Today" }));
    await userEvent.click(screen.getByRole("button", { name: "Time" }));
    fireEvent.change(screen.getByLabelText("Time", { selector: "input" }), { target: { value: "16:45" } });
    await userEvent.click(screen.getByRole("button", { name: "Add to Inbox" }));
    await screen.findByRole("status");
    expect((await open())[0]).toMatchObject({ title: "Pretend p1 for today", areaId: "inbox", pinnedDate: TODAY, time: "16:45" });
  });

  it("regression: Return with Tomorrow chosen pins it to tomorrow", async () => {
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Tomorrow" }));
    await userEvent.type(box(), "Pretend for tomorrow{Enter}");
    await screen.findByRole("status");
    expect((await open())[0].pinnedDate).toBe("2026-11-18");
  });

  it("More options hands over the day and time chosen", async () => {
    const onMore = vi.fn();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={onMore} />);
    await userEvent.type(box(), "Pretend big plan");
    await userEvent.click(screen.getByRole("button", { name: "Today" }));
    await userEvent.click(screen.getByRole("button", { name: "Time" }));
    fireEvent.change(screen.getByLabelText("Time", { selector: "input" }), { target: { value: "09:30" } });
    await userEvent.click(screen.getByRole("button", { name: "More options" }));
    expect(onMore).toHaveBeenCalledWith(expect.objectContaining({ text: "Pretend big plan", day: "today", time: "09:30", timeOn: true }));
  });

  it("quickDayAndTime: the day as a date; a time only with a day and only a whole HH:MM", () => {
    const d = { text: "", day: null, time: "", timeOn: false } as const;
    expect(quickDayAndTime(d, TODAY)).toEqual({});
    expect(quickDayAndTime({ ...d, day: "today" }, TODAY)).toEqual({ pinnedDate: TODAY });
    expect(quickDayAndTime({ ...d, day: "tomorrow", timeOn: true, time: "08:00" }, TODAY)).toEqual({ pinnedDate: "2026-11-18", time: "08:00" });
    expect(quickDayAndTime({ ...d, timeOn: true, time: "08:00" }, TODAY)).toEqual({});
    expect(quickDayAndTime({ ...d, day: "today", timeOn: true, time: "" }, TODAY)).toEqual({ pinnedDate: TODAY });
    expect(quickDayAndTime({ ...d, day: "today", timeOn: false, time: "08:00" }, TODAY)).toEqual({ pinnedDate: TODAY });
  });

  it("setQuickDraftFromForm: the full form's title, and its day and time where a chip can show them", () => {
    setQuickDraftFromForm({ title: "A", pinnedDate: TODAY, time: "10:00:00" }, TODAY);
    expect(readQuickDraft()).toEqual({ text: "A", day: "today", time: "10:00", timeOn: true });
    setQuickDraftFromForm({ title: "A", pinnedDate: "2026-11-18" }, TODAY);
    expect(readQuickDraft()).toEqual({ text: "A", day: "tomorrow", time: "", timeOn: false });
    setQuickDraftFromForm({ title: "A", pinnedDate: "2026-12-01", time: "10:00" }, TODAY);
    expect(readQuickDraft()).toEqual({ text: "A", day: null, time: "", timeOn: false });
    setQuickDraftFromForm({ title: "", pinnedDate: "" }, TODAY);
    expect(localStorage.getItem(QUICK_DRAFT_KEY)).toBeNull();
  });
});

// BUG, 30 Nov 2026 (Esme: "the add task thing still doesn't reliably add if I select today from
// the small box (no drop down) and press add"). Root cause: a save reset the box and chips when
// its write LANDED, from the draft it started with, so a chip tapped (or words typed) while the
// previous to-do was still saving were wiped and the next to-do saved with no day. Every order,
// every chip, by Add and by Return, and while an earlier save is still going.
describe("the chips survive every order (30 Nov 2026)", () => {
  const TOMORROW = "2026-11-18";
  type Finish = "add" | "enter";
  type Order = "chip-type" | "type-chip";
  const chipName = { today: "Today", tomorrow: "Tomorrow" } as const;

  async function addOne(user: ReturnType<typeof userEvent.setup>, title: string, chip: "today" | "tomorrow", order: Order, finish: Finish) {
    const tap = () => user.click(screen.getByRole("button", { name: chipName[chip] }));
    if (order === "chip-type") {
      await tap();
      await user.type(box(), title);
    } else {
      await user.type(box(), title);
      await tap();
    }
    if (finish === "add") await user.click(screen.getByRole("button", { name: "Add to Inbox" }));
    else await user.type(box(), "{Enter}");
  }

  for (const chip of ["today", "tomorrow"] as const) {
    for (const order of ["chip-type", "type-chip"] as const) {
      for (const finish of ["add", "enter"] as const) {
        it(`${chipName[chip]}: ${order === "chip-type" ? "tap it, type" : "type, tap it"}, then ${finish === "add" ? "Add" : "Return"}`, async () => {
          const user = userEvent.setup();
          render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
          await addOne(user, "Pretend one", chip, order, finish);
          await vi.waitFor(async () => expect(await open()).toHaveLength(1));
          expect((await open())[0].pinnedDate).toBe(chip === "today" ? TODAY : TOMORROW);
        });
      }
    }
  }

  it("regression: a chip tapped while the last to-do is still saving stays chosen and pins the next one", async () => {
    const real = repo.createItem;
    let land!: () => void;
    const landed = new Promise<void>((r) => (land = r));
    let calls = 0;
    vi.spyOn(repo, "createItem").mockImplementation(async (...a) => {
      if (calls++ === 0) await landed; // the first save takes its time (a sync holding the database)
      return real(...a);
    });
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.type(box(), "Pretend first{Enter}");
    // The box is ready at once; she taps Today and types the next one while the first still saves.
    expect(box()).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.type(box(), "Pretend se");
    land();
    await screen.findByRole("status");
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
    expect(box()).toHaveValue("Pretend se");
    await user.type(box(), "cond");
    await user.click(screen.getByRole("button", { name: "Add to Inbox" }));
    await vi.waitFor(async () => expect(await open()).toHaveLength(2));
    const all = await open();
    expect(all.find((i) => i.title === "Pretend first")?.pinnedDate).toBeUndefined();
    expect(all.find((i) => i.title === "Pretend second")?.pinnedDate).toBe(TODAY);
  });

  it("regression: Time and its day chosen while the last one saves are kept too", async () => {
    const real = repo.createItem;
    let land!: () => void;
    const landed = new Promise<void>((r) => (land = r));
    let calls = 0;
    vi.spyOn(repo, "createItem").mockImplementation(async (...a) => {
      if (calls++ === 0) await landed;
      return real(...a);
    });
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.type(box(), "Pretend first{Enter}");
    await user.click(screen.getByRole("button", { name: "Tomorrow" }));
    await user.click(screen.getByRole("button", { name: "Time" }));
    fireEvent.change(screen.getByLabelText("Time", { selector: "input" }), { target: { value: "07:45" } });
    land();
    await screen.findByRole("status");
    await user.type(box(), "Pretend timed{Enter}");
    await vi.waitFor(async () => expect(await open()).toHaveLength(2));
    expect((await open()).find((i) => i.title === "Pretend timed")).toMatchObject({ pinnedDate: TOMORROW, time: "07:45" });
  });

  it("fast: three in a row, each with its own chip, never waiting for the saves; each keeps its day, in order", async () => {
    const real = repo.createItem;
    vi.spyOn(repo, "createItem").mockImplementation(async (...a) => {
      await new Promise((r) => setTimeout(r, 30)); // slow writes: every tap lands mid-save
      return real(...a);
    });
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await addOne(user, "Pretend a", "today", "chip-type", "add");
    await addOne(user, "Pretend b", "tomorrow", "type-chip", "enter");
    await addOne(user, "Pretend c", "today", "type-chip", "add");
    await user.click(screen.getByRole("button", { name: "No day" })); // the kept chip off: no day
    await user.type(box(), "Pretend d{Enter}");
    await vi.waitFor(async () => expect(await open()).toHaveLength(4));
    const by = new Map((await open()).map((i) => [i.title, i.pinnedDate]));
    expect(Object.fromEntries(by)).toEqual({ "Pretend a": TODAY, "Pretend b": TOMORROW, "Pretend c": TODAY, "Pretend d": undefined });
    expect((repo.createItem as unknown as { mock: { calls: [{ title: string }][] } }).mock.calls.map((c) => c[0].title)).toEqual([
      "Pretend a", "Pretend b", "Pretend c", "Pretend d",
    ]);
  });

  it("fast taps on Add (or Return then Add) add it once", async () => {
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.type(box(), "Pretend once");
    const add = screen.getByRole("button", { name: "Add to Inbox" });
    await user.dblClick(add);
    await user.keyboard("{Enter}");
    await screen.findByRole("status");
    await new Promise((r) => setTimeout(r, 20));
    const all = await open();
    expect(all).toHaveLength(1);
    expect(all[0].pinnedDate).toBe(TODAY);
  });

  it("a failed save while she has started the next one keeps the next one and says so", async () => {
    let fail!: () => void;
    const failing = new Promise<never>((_, reject) => (fail = () => reject(new Error("write failed"))));
    vi.spyOn(repo, "createItem").mockImplementationOnce(() => failing);
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.type(box(), "Pretend lost{Enter}");
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.type(box(), "Pretend next");
    fail();
    expect(await screen.findByText(SAVE_ERROR)).toBeInTheDocument();
    expect(box()).toHaveValue("Pretend next");
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
  });

  it("a failed save after only a chip tap (nothing typed) still puts its words back, with the chip now chosen", async () => {
    let fail!: () => void;
    const failing = new Promise<never>((_, reject) => (fail = () => reject(new Error("write failed"))));
    vi.spyOn(repo, "createItem").mockImplementationOnce(() => failing);
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.type(box(), "Pretend back{Enter}");
    await user.click(screen.getByRole("button", { name: "Tomorrow" }));
    fail();
    expect(await screen.findByText(SAVE_ERROR)).toBeInTheDocument();
    expect(box()).toHaveValue("Pretend back");
    expect(screen.getByRole("button", { name: "Tomorrow" })).toHaveAttribute("aria-pressed", "true");
  });

  it("a later save that lands takes the error line away", async () => {
    vi.spyOn(repo, "createItem").mockRejectedValueOnce(new Error("write failed"));
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.type(box(), "Pretend one{Enter}");
    expect(await screen.findByText(SAVE_ERROR)).toBeInTheDocument();
    await user.type(box(), "{Enter}");
    await screen.findByRole("status");
    expect(screen.queryByText(SAVE_ERROR)).toBeNull();
  });

  it("a failed save with the box untouched puts its words AND its chips back", async () => {
    vi.spyOn(repo, "createItem").mockRejectedValueOnce(new Error("write failed"));
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Tomorrow" }));
    await user.type(box(), "Pretend keep{Enter}");
    expect(await screen.findByText(SAVE_ERROR)).toBeInTheDocument();
    expect(box()).toHaveValue("Pretend keep");
    expect(screen.getByRole("button", { name: "Tomorrow" })).toHaveAttribute("aria-pressed", "true");
    await user.type(box(), "{Enter}");
    await vi.waitFor(async () => expect((await open())[0]?.pinnedDate).toBe(TOMORROW));
  });
});

// The coordinator's call for Esme (30 Nov 2026): she adds several in a row, so after an Add the
// Today or Tomorrow chip stays chosen (only the words clear; Time goes). It goes when the box
// closes or the next day starts.
describe("the day chip stays for the next one (30 Nov 2026)", () => {
  it("three back-to-back Adds with Today, tapped once: all three pinned to today", async () => {
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.type(box(), "Pretend one");
    await user.click(screen.getByRole("button", { name: "Add to Inbox" }));
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
    await user.type(box(), "Pretend two{Enter}");
    await user.type(box(), "Pretend three");
    await user.click(screen.getByRole("button", { name: "Add to Inbox" }));
    await vi.waitFor(async () => expect(await open()).toHaveLength(3));
    for (const it of await open()) expect(it.pinnedDate).toBe(TODAY);
    expect(box()).toHaveValue("");
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
  });

  it("Tomorrow is kept the same way; Time goes after each add", async () => {
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Tomorrow" }));
    await user.click(screen.getByRole("button", { name: "Time" }));
    fireEvent.change(screen.getByLabelText("Time", { selector: "input" }), { target: { value: "11:00" } });
    await user.type(box(), "Pretend timed tomorrow{Enter}");
    await screen.findByRole("status");
    expect(screen.getByRole("button", { name: "Tomorrow" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Time" })).toHaveAttribute("aria-pressed", "false");
    await user.type(box(), "Pretend plain tomorrow{Enter}");
    await vi.waitFor(async () => expect(await open()).toHaveLength(2));
    const by = new Map((await open()).map((i) => [i.title, i]));
    expect(by.get("Pretend timed tomorrow")).toMatchObject({ pinnedDate: "2026-11-18", time: "11:00" });
    expect(by.get("Pretend plain tomorrow")?.pinnedDate).toBe("2026-11-18");
    expect(by.get("Pretend plain tomorrow")?.time).toBeUndefined();
  });

  it("No day takes the kept chip off for the next one", async () => {
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.type(box(), "Pretend today{Enter}");
    await user.click(screen.getByRole("button", { name: "No day" }));
    expect(screen.getByRole("button", { name: "No day" })).toHaveAttribute("aria-pressed", "true");
    await user.type(box(), "Pretend no day{Enter}");
    await vi.waitFor(async () => expect(await open()).toHaveLength(2));
    expect((await open()).find((i) => i.title === "Pretend no day")?.pinnedDate).toBeUndefined();
  });

  it("the kept chip goes when the box closes and opens again", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.type(box(), "Pretend one{Enter}");
    await screen.findByRole("status");
    unmount();
    expect(localStorage.getItem(QUICK_DRAFT_KEY)).toBeNull();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "false");
  });

  it("a half-typed entry still keeps its chips across a close (only a chip with nothing typed goes)", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.type(box(), "Pretend half");
    unmount();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    expect(box()).toHaveValue("Pretend half");
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
  });

  it("the next day starting with the box open takes the chips off (the words stay)", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.type(box(), "Pretend late");
    rerender(<QuickCapture today="2026-11-18" onAdded={() => {}} onMore={() => {}} />);
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "false");
    expect(box()).toHaveValue("Pretend late");
    await user.type(box(), "{Enter}");
    await vi.waitFor(async () => expect(await open()).toHaveLength(1));
    expect((await open())[0].pinnedDate).toBeUndefined();
  });

  it("a kept draft from another day comes back with its words but not its chips", async () => {
    localStorage.setItem(QUICK_DRAFT_KEY, JSON.stringify({ text: "Pretend old", day: "today", time: "09:00", timeOn: true, on: "2026-11-16" }));
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    expect(box()).toHaveValue("Pretend old");
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByLabelText("Time", { selector: "input" })).toBeNull();
    // The same day's (or an older version's, with no day noted) keeps them.
    expect(readQuickDraft(TODAY)).toEqual({ text: "Pretend old", day: null, time: "", timeOn: false });
    localStorage.setItem(QUICK_DRAFT_KEY, JSON.stringify({ text: "Pretend", day: "tomorrow", time: "", timeOn: false }));
    expect(readQuickDraft(TODAY)).toEqual({ text: "Pretend", day: "tomorrow", time: "", timeOn: false });
  });
});

// The coordinator's call (30 Nov 2026), so the bug can't come back the other way: the day chips
// are one choice like radio buttons. Tapping Today always chooses it; No day clears it.
describe("No day · Today · Tomorrow, one choice (30 Nov 2026)", () => {
  const pressed = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-pressed");

  it("No day is chosen to start with; tapping Today twice (or fast, many times) is still Today", async () => {
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    expect([pressed("No day"), pressed("Today"), pressed("Tomorrow")]).toEqual(["true", "false", "false"]);
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.click(screen.getByRole("button", { name: "Today" }));
    expect([pressed("No day"), pressed("Today"), pressed("Tomorrow")]).toEqual(["false", "true", "false"]);
    await user.tripleClick(screen.getByRole("button", { name: "Today" }));
    expect(pressed("Today")).toBe("true");
    await user.type(box(), "Pretend twice{Enter}");
    await vi.waitFor(async () => expect((await open())[0]?.pinnedDate).toBe(TODAY));
  });

  it("three Adds, tapping Today before each one (as she is used to): all three pinned to today", async () => {
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    for (const t of ["Pretend one", "Pretend two", "Pretend three"]) {
      await user.click(screen.getByRole("button", { name: "Today" }));
      await user.type(box(), t);
      await user.click(screen.getByRole("button", { name: "Add to Inbox" }));
    }
    await vi.waitFor(async () => expect(await open()).toHaveLength(3));
    for (const it of await open()) expect(it.pinnedDate).toBe(TODAY);
  });

  it("Tomorrow then Today then Tomorrow: the last one tapped; No day clears the day and the time", async () => {
    const user = userEvent.setup();
    render(<QuickCapture today={TODAY} onAdded={() => {}} onMore={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Tomorrow" }));
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.click(screen.getByRole("button", { name: "Tomorrow" }));
    expect([pressed("No day"), pressed("Today"), pressed("Tomorrow")]).toEqual(["false", "false", "true"]);
    await user.click(screen.getByRole("button", { name: "Time" }));
    fireEvent.change(screen.getByLabelText("Time", { selector: "input" }), { target: { value: "10:00" } });
    await user.click(screen.getByRole("button", { name: "No day" }));
    expect(pressed("Tomorrow")).toBe("false");
    expect(screen.queryByLabelText("Time", { selector: "input" })).toBeNull();
    await user.type(box(), "Pretend undated{Enter}");
    await vi.waitFor(async () => expect(await open()).toHaveLength(1));
    const [it] = await open();
    expect(it.pinnedDate).toBeUndefined();
    expect(it.time).toBeUndefined();
  });
});
