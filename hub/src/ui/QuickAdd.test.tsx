import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../data/db";
import { createGoal } from "../data/repo";
import { QuickAdd } from "./QuickAdd";
import { ShellContext } from "./shellContext";

const TODAY = "2026-10-27";

beforeEach(async () => {
  await db.items.clear();
  await db.goals.clear();
});

describe("QuickAdd", () => {
  it("title is required; submit is blocked and a plain message shows", async () => {
    const onAdded = vi.fn();
    render(<QuickAdd today={TODAY} onAdded={onAdded} />);
    await userEvent.type(screen.getByLabelText("Title"), "   ");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    expect(screen.getByText("A title is needed.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(await db.items.count()).toBe(0);
    expect(onAdded).not.toHaveBeenCalled();
  });

  it("task with area, goal, priority and due is saved with those fields", async () => {
    const g = await createGoal({ title: "Finish novel", areaId: "writing", kind: "practice" }, TODAY);
    const onAdded = vi.fn();
    render(<QuickAdd today={TODAY} onAdded={onAdded} />);
    await userEvent.type(screen.getByLabelText("Title"), "Draft chapter");
    await userEvent.selectOptions(screen.getByLabelText("Area"), "writing");
    await userEvent.selectOptions(screen.getByLabelText("Goal"), g.id);
    await userEvent.selectOptions(screen.getByLabelText("Priority"), "3");
    await userEvent.type(screen.getByLabelText("Due"), "2026-11-02");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    await vi.waitFor(async () => expect(await db.items.count()).toBe(1));
    const [it] = await db.items.toArray();
    expect(it).toMatchObject({
      kind: "task", title: "Draft chapter", areaId: "writing", goalId: g.id,
      priority: 3, due: "2026-11-02", links: [], status: "open",
    });
    await vi.waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText("Title")).toHaveValue("");
  });

  it("a fast double submit creates exactly one item and disables the button while saving", async () => {
    const onAdded = vi.fn();
    render(<QuickAdd today={TODAY} onAdded={onAdded} />);
    await userEvent.type(screen.getByLabelText("Title"), "Once only");
    const btn = screen.getByRole("button", { name: "Add item" });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(btn).toBeDisabled();
    await vi.waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(btn).not.toBeDisabled());
    expect(await db.items.count()).toBe(1);
  });

  it("defaults to a task in the inbox with priority 2", async () => {
    render(<QuickAdd today={TODAY} onAdded={() => {}} />);
    await userEvent.type(screen.getByLabelText("Title"), "Plain");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    await vi.waitFor(async () => expect(await db.items.count()).toBe(1));
    const [it] = await db.items.toArray();
    expect(it).toMatchObject({ kind: "task", areaId: "inbox", priority: 2 });
    expect(it.due).toBeUndefined();
    expect(it.recur).toBeUndefined();
  });

  it("idea hides due and recurring and saves kind idea", async () => {
    render(<QuickAdd today={TODAY} onAdded={() => {}} />);
    expect(screen.getByLabelText("Due")).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Type"), "idea");
    expect(screen.queryByLabelText("Due")).toBeNull();
    expect(screen.queryByLabelText("mon")).toBeNull();
    await userEvent.type(screen.getByLabelText("Title"), "Comic about ferns");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    await vi.waitFor(async () => expect(await db.items.count()).toBe(1));
    const [it] = await db.items.toArray();
    expect(it.kind).toBe("idea");
    expect(it.due).toBeUndefined();
    expect(it.recur).toBeUndefined();
  });

  it("recurring weekdays are saved as recur: ['mon','wed']", async () => {
    render(<QuickAdd today={TODAY} onAdded={() => {}} />);
    await userEvent.type(screen.getByLabelText("Title"), "Stretch");
    await userEvent.click(screen.getByLabelText("wed"));
    await userEvent.click(screen.getByLabelText("mon"));
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    await vi.waitFor(async () => expect(await db.items.count()).toBe(1));
    const [it] = await db.items.toArray();
    expect(it.recur).toEqual(["mon", "wed"]);
  });

  it("goal select only offers goals in the chosen area", async () => {
    await createGoal({ title: "Novel", areaId: "writing", kind: "practice" }, TODAY);
    await createGoal({ title: "Portfolio", areaId: "art", kind: "practice" }, TODAY);
    render(<QuickAdd today={TODAY} onAdded={() => {}} />);
    await userEvent.selectOptions(screen.getByLabelText("Area"), "writing");
    expect(await screen.findByRole("option", { name: "Novel" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Portfolio" })).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText("Area"), "art");
    expect(await screen.findByRole("option", { name: "Portfolio" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Novel" })).toBeNull();
  });

  it("re-reads goals when the shell version changes", async () => {
    const shell = (version: number) => (
      <ShellContext.Provider value={{ refresh: () => {}, version, today: TODAY }}>
        <QuickAdd today={TODAY} onAdded={() => {}} />
      </ShellContext.Provider>
    );
    const { rerender } = render(shell(0));
    await userEvent.selectOptions(screen.getByLabelText("Area"), "writing");
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("option", { name: "New novel" })).toBeNull();
    await createGoal({ title: "New novel", areaId: "writing", kind: "practice" }, TODAY);
    rerender(shell(1));
    expect(await screen.findByRole("option", { name: "New novel" })).toBeInTheDocument();
  });

  it("notes typed in the Add form are saved as the item's page; blank notes are left off", async () => {
    render(<QuickAdd today={TODAY} onAdded={() => {}} />);
    await userEvent.type(screen.getByLabelText("Title"), "With a note");
    await userEvent.type(screen.getByLabelText("Notes"), "First pretend line{Enter}second line");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    await vi.waitFor(async () => expect(await db.items.count()).toBe(1));
    expect((await db.items.toArray())[0].notes).toBe("First pretend line\nsecond line");
    expect(screen.getByLabelText("Notes")).toHaveValue("");
    await userEvent.type(screen.getByLabelText("Title"), "No note");
    await userEvent.type(screen.getByLabelText("Notes"), "   ");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    await vi.waitFor(async () => expect(await db.items.count()).toBe(2));
    const bare = (await db.items.toArray()).find((i) => i.title === "No note")!;
    expect(bare).not.toHaveProperty("notes");
  });

  it("an idea saves its notes too", async () => {
    render(<QuickAdd today={TODAY} onAdded={() => {}} defaults={{ type: "idea", areaId: "art" }} />);
    await userEvent.type(screen.getByLabelText("Title"), "Pretend comic");
    await userEvent.type(screen.getByLabelText("Notes"), "Panels of ferns");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    await vi.waitFor(async () => expect(await db.items.count()).toBe(1));
    expect((await db.items.toArray())[0]).toMatchObject({ kind: "idea", areaId: "art", notes: "Panels of ferns" });
  });

  it("type Goal makes a goal (with its notes) through the repo, never in the inbox", async () => {
    const onAdded = vi.fn();
    render(<QuickAdd today={TODAY} onAdded={onAdded} />);
    await userEvent.selectOptions(screen.getByLabelText("Type"), "goal");
    const areas = Array.from(screen.getByLabelText("Area").querySelectorAll("option")).map((o) => o.textContent);
    expect(areas).not.toContain("Inbox");
    expect(screen.queryByLabelText("Due")).toBeNull();
    expect(screen.queryByLabelText("Priority")).toBeNull();
    await userEvent.type(screen.getByLabelText("Title"), "Pretend marathon");
    await userEvent.selectOptions(screen.getByLabelText("Area"), "body");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    expect(screen.getByText("A finite goal needs a deadline.")).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Kind of goal"), "practice");
    await userEvent.type(screen.getByLabelText("Monthly target"), "8");
    await userEvent.type(screen.getByLabelText("Notes"), "Long runs on Sundays");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    await vi.waitFor(async () => expect(await db.goals.count()).toBe(1));
    const [g] = await db.goals.toArray();
    expect(g).toMatchObject({
      title: "Pretend marathon", areaId: "body", kind: "practice", monthlyTarget: 8, notes: "Long runs on Sundays",
    });
    expect(await db.items.count()).toBe(0);
    await vi.waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
  });

  it("a goal's notes are capped at the goal page size", async () => {
    render(<QuickAdd today={TODAY} onAdded={() => {}} defaults={{ type: "goal", areaId: "art" }} />);
    expect(screen.getByLabelText("Notes")).toHaveAttribute("maxLength", "4000");
    await userEvent.selectOptions(screen.getByLabelText("Type"), "task");
    expect(screen.getByLabelText("Notes")).toHaveAttribute("maxLength", "20000");
  });

  it("opens pre-set from its defaults and goes back to them after a save", async () => {
    render(<QuickAdd today={TODAY} onAdded={() => {}} defaults={{ type: "idea", areaId: "content" }} />);
    expect(screen.getByLabelText("Type")).toHaveValue("idea");
    expect(screen.getByLabelText("Area")).toHaveValue("content");
    await userEvent.selectOptions(screen.getByLabelText("Type"), "task");
    await userEvent.selectOptions(screen.getByLabelText("Area"), "art");
    await userEvent.type(screen.getByLabelText("Title"), "Changed my mind");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    await vi.waitFor(async () => expect(await db.items.count()).toBe(1));
    expect((await db.items.toArray())[0]).toMatchObject({ kind: "task", areaId: "art" });
    await vi.waitFor(() => expect(screen.getByLabelText("Type")).toHaveValue("idea"));
    expect(screen.getByLabelText("Area")).toHaveValue("content");
  });

  it("the Area select offers the three new areas and the inbox", () => {
    render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    const names = Array.from(screen.getByLabelText("Area").querySelectorAll("option")).map((o) => o.textContent);
    expect(names).toEqual([
      "Inbox", "Mind", "Writing", "Art", "Content", "Body", "Tech projects", "Production", "Admin",
    ]);
  });
});

describe("QuickAdd: Project (3A)", () => {
  it("Type has a fourth choice, Project, after To-do", () => {
    render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    const names = Array.from(screen.getByLabelText("Type").querySelectorAll("option")).map((o) => o.textContent);
    expect(names).toEqual(["To-do", "Project", "Idea", "Book", "Goal"]);
  });

  it("Project swaps Due and Repeats for Sessions (4) and Deadline, and saves a project to-do", async () => {
    const onAdded = vi.fn();
    render(<QuickAdd today={TODAY} onAdded={onAdded} defaults={{ type: "task", areaId: "art" }} />);
    await userEvent.selectOptions(screen.getByLabelText("Type"), "project");
    expect(screen.queryByLabelText("Due")).toBeNull();
    expect(screen.queryByLabelText("mon")).toBeNull();
    expect(screen.getByLabelText("Sessions")).toHaveValue(4);
    expect(screen.getByLabelText("Goal")).toBeInTheDocument();
    expect(screen.getByLabelText("Priority")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Title"), "Pretend street scene");
    await userEvent.type(screen.getByLabelText("Deadline"), "2026-11-09");
    await userEvent.type(screen.getByLabelText("Notes"), "Low-poly");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    await vi.waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    const [it] = await db.items.toArray();
    expect(it).toMatchObject({ kind: "task", title: "Pretend street scene", areaId: "art", due: "2026-11-09", notes: "Low-poly" });
    expect(it.sessions).toHaveLength(4);
    expect(it.sessions!.every((s) => s.title === undefined)).toBe(true);
    expect(it.recur).toBeUndefined();
  });

  it("sessions are a whole number from 1 to 20, and a project needs a deadline", async () => {
    render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    await userEvent.selectOptions(screen.getByLabelText("Type"), "project");
    await userEvent.type(screen.getByLabelText("Title"), "Pretend project");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    expect(await screen.findByText("A project needs a deadline.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Deadline"), "2026-11-09");
    await userEvent.clear(screen.getByLabelText("Sessions"));
    await userEvent.type(screen.getByLabelText("Sessions"), "21");
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    expect(await screen.findByText("Sessions is a whole number from 1 to 20.")).toBeInTheDocument();
    expect(await db.items.count()).toBe(0);
  });

  it("a half-typed date stops the save with a plain message (M-1)", async () => {
    render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    await userEvent.type(screen.getByLabelText("Title"), "Pretend half date");
    // jsdom has no partial date entry: the browser's state is put on the field by hand.
    Object.defineProperty(screen.getByLabelText("Due"), "validity", { value: { badInput: true } });
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    expect(await screen.findByText("A date is not finished. Finish it or clear it.")).toBeInTheDocument();
    expect(await db.items.count()).toBe(0);
  });

  it("Cancel shows only when the form can be closed", async () => {
    const onCancel = vi.fn();
    const { rerender } = render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    rerender(<QuickAdd today={TODAY} onAdded={vi.fn()} onCancel={onCancel} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });
});

// URGENT fix, 29 Nov 2026: the full form had no "Do it on", so a to-do made there never reached
// Today. WORDING PROVISIONAL: "Do it on", "Today", "Tomorrow", "Another day".
describe("QuickAdd: Do it on", () => {
  const doItOn = () => screen.getByRole("group", { name: "Do it on" });
  const pill = (name: string) => within(doItOn()).getByRole("button", { name });
  const saved = async () => {
    await vi.waitFor(async () => expect(await db.items.count()).toBe(1));
    return (await db.items.toArray())[0]!;
  };
  async function add(title = "Pretend thing") {
    await userEvent.type(screen.getByLabelText("Title"), title);
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
  }

  it("a to-do shows Do it on: Today, Tomorrow and another day, none chosen at first", () => {
    render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    expect(pill("Today")).toHaveAttribute("aria-pressed", "false");
    expect(pill("Tomorrow")).toHaveAttribute("aria-pressed", "false");
    expect(within(doItOn()).getByLabelText("Another day")).toHaveValue("");
  });

  it("Today saves it pinned to today, with the area and priority chosen", async () => {
    render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    await userEvent.click(pill("Today"));
    expect(pill("Today")).toHaveAttribute("aria-pressed", "true");
    expect(within(doItOn()).getByLabelText("Another day")).toHaveValue(TODAY);
    await userEvent.selectOptions(screen.getByLabelText("Area"), "body");
    await userEvent.selectOptions(screen.getByLabelText("Priority"), "1");
    await add();
    expect(await saved()).toMatchObject({ kind: "task", areaId: "body", priority: 1, pinnedDate: TODAY });
  });

  it("Tomorrow saves tomorrow; another day saves that day; never the due date", async () => {
    render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    await userEvent.click(pill("Tomorrow"));
    expect(pill("Tomorrow")).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(within(doItOn()).getByLabelText("Another day"), { target: { value: "2026-11-05" } });
    expect(pill("Tomorrow")).toHaveAttribute("aria-pressed", "false");
    await add();
    const it = await saved();
    expect(it.pinnedDate).toBe("2026-11-05");
    expect(it.due).toBeUndefined();
  });

  it("one choice like radio buttons: tapping Today twice keeps Today; No day, or clearing the day, leaves it with no day", async () => {
    render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    expect(pill("No day")).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(pill("Today"));
    await userEvent.click(pill("Today"));
    expect(pill("Today")).toHaveAttribute("aria-pressed", "true");
    expect(pill("No day")).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(pill("No day"));
    expect(pill("Today")).toHaveAttribute("aria-pressed", "false");
    expect(pill("No day")).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(pill("Tomorrow"));
    fireEvent.change(within(doItOn()).getByLabelText("Another day"), { target: { value: "" } });
    expect(pill("Tomorrow")).toHaveAttribute("aria-pressed", "false");
    await add();
    expect((await saved()).pinnedDate).toBeUndefined();
  });

  it("a time goes with the Do it on day (no due date needed)", async () => {
    render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    await userEvent.click(pill("Today"));
    await userEvent.type(screen.getByLabelText("Time"), "15:00");
    await add();
    expect(await saved()).toMatchObject({ pinnedDate: TODAY, time: "15:00" });
  });

  it("a time with no day at all isn't saved, and says why", async () => {
    render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    await userEvent.type(screen.getByLabelText("Time"), "15:00");
    await add();
    expect(await screen.findByText("A time needs a day: set Do it on or Due.")).toBeInTheDocument();
    expect(await db.items.count()).toBe(0);
  });

  it("a repeating to-do has no Do it on (the rhythm has it), and a day chosen before is not saved", async () => {
    render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    await userEvent.click(pill("Today"));
    await userEvent.click(screen.getByLabelText("mon"));
    expect(screen.queryByRole("group", { name: "Do it on" })).toBeNull();
    await add();
    const it = await saved();
    expect(it.recur).toEqual(["mon"]);
    expect(it.pinnedDate).toBeUndefined();
  });

  it("only for a to-do: not an idea, a book, a goal or a project", async () => {
    render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    for (const type of ["idea", "book", "goal", "project"]) {
      await userEvent.selectOptions(screen.getByLabelText("Type"), type);
      expect(screen.queryByRole("group", { name: "Do it on" })).toBeNull();
    }
  });

  it("an idea made after choosing Today is not pinned", async () => {
    render(<QuickAdd today={TODAY} onAdded={vi.fn()} />);
    await userEvent.click(pill("Today"));
    await userEvent.selectOptions(screen.getByLabelText("Type"), "idea");
    await add();
    expect((await saved()).pinnedDate).toBeUndefined();
  });

  it("starts from a kept draft's day (More options) and starts fresh after adding", async () => {
    const onDraft = vi.fn();
    render(
      <QuickAdd
        today={TODAY}
        onAdded={vi.fn()}
        onDraft={onDraft}
        initial={{
          title: "Pretend handed over", type: "task", areaId: "inbox", goalId: "", priority: 2, due: "", recur: [], notes: "",
          goalKind: "finite", deadline: "", target: "", sessionCount: "3", time: "", pinnedDate: TODAY,
        }}
      />,
    );
    expect(pill("Today")).toHaveAttribute("aria-pressed", "true");
    expect(onDraft).toHaveBeenLastCalledWith(expect.objectContaining({ pinnedDate: TODAY }));
    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    expect((await saved()).pinnedDate).toBe(TODAY);
    expect(pill("Today")).toHaveAttribute("aria-pressed", "false");
  });
});
