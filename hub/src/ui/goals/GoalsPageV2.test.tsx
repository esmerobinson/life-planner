// The goals v2 Goals page (Layout A), made-up goals only.
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { db } from "../../data/db";
import { createDream, createGoal, createItem, setFocusOrder, setSetupDone } from "../../data/repo";
import { GoalsPage, resetSetupOffer } from "../GoalsPage";
import type { Goal } from "../../domain/types";

const TODAY = "2026-11-25"; // a Wednesday

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.prefs.clear(), db.syncMeta.clear()]);
  await setSetupDone(TODAY);
  resetSetupOffer();
});
afterEach(cleanup);

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/goals"]}>
      <GoalsPage today={TODAY} />
    </MemoryRouter>,
  );
const goal = (title: string, extra: Partial<Goal> = {}) => createGoal({ title, areaId: "writing", kind: "practice", ...extra }, TODAY);
const habit = (title: string, goalId?: string, extra = {}) =>
  createItem({ kind: "task", title, areaId: "writing", priority: 2, recur: ["mon", "tue", "wed", "thu", "fri"], ...(goalId ? { goalId } : {}), ...extra }, TODAY);

describe("Goals page v2 (Layout A)", () => {
  it("empty: one sentence and + New goal; with dreams, 'Pick a dream to start a goal'", async () => {
    await createDream({ title: "A pretend dream" }, TODAY);
    renderPage();
    expect(await screen.findByText(/No goals yet/)).toBeInTheDocument();
    expect(screen.getByText("Pick a dream to start a goal")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a goal" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ New goal" })).toBeInTheDocument();
  });

  it("focus cards in slot order with status, chips and what feeds it; other goals on shelves by area, Mind first; no streaks", async () => {
    const d = await createDream({ title: "Pretend dream" }, TODAY);
    const a = await goal("Pretend book", { dreamId: d.id, kind: "finite", deadline: "2028-04-19" });
    const b = await goal("Pretend art", { areaId: "art" });
    const c = await goal("Pretend calm", { areaId: "mind" });
    const e = await goal("Pretend shelf art", { areaId: "art" });
    const h = await habit("Write 30 pretend minutes", a.id, { doneDates: ["2026-11-02", "2026-11-03"] });
    await db.items.update(h.id, { createdAt: "2026-11-01" });
    await goal("Pretend resting", { active: false });
    await setFocusOrder([b.id, a.id]);
    renderPage();
    const cards = await screen.findAllByRole("article");
    expect(cards.map((x) => x.getAttribute("aria-label"))).toEqual(["Pretend art", "Pretend book"]);
    const book = within(cards[1]!);
    expect(book.getByText("A bit behind")).toBeInTheDocument();
    expect(book.getAllByText("2 of 21 this month")).toHaveLength(2); // the card's month and the habit line
    expect(book.getByText("By 19 Apr 2028")).toBeInTheDocument();
    expect(book.getByText("Part of: Pretend dream")).toBeInTheDocument();
    expect(book.getByRole("list", { name: /What feeds it/ })).toHaveTextContent("Write 30 pretend minutes2 of 21 this month");
    expect(within(cards[0]!).getByText("Needs a next step")).toBeInTheDocument();
    const shelves = screen.getAllByRole("region");
    expect(shelves.map((s) => s.getAttribute("aria-label"))).toEqual(["Mind", "Art"]);
    expect(within(shelves[1]!).getByText("Pretend shelf art")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Inactive goals (1)" })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/in a row|streak/i);
    void c;
    void e;
  });

  it("Done with a habit that repeats asks once; keeping it leaves the habit; the goal moves to Inactive → Done", async () => {
    const a = await goal("Pretend book");
    const h = await habit("Pretend habit", a.id);
    await setFocusOrder([a.id]);
    renderPage();
    const card = await screen.findByRole("article", { name: "Pretend book" });
    await userEvent.click(within(card).getByRole("button", { name: "More for Pretend book" }));
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await userEvent.click(await screen.findByRole("button", { name: "Keep its habits going" }));
    await waitFor(async () => expect((await db.goals.get(a.id))!.doneOn).toBe(TODAY));
    expect((await db.items.get(h.id))!.recur).toHaveLength(5);
    await userEvent.click(await screen.findByRole("button", { name: "Inactive goals (1)" }));
    const sheet = screen.getByRole("dialog", { name: "Inactive goals" });
    await userEvent.click(within(sheet).getByRole("button", { name: "Done (1)" }));
    expect(within(sheet).getByText("Pretend book")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Not done yet" })).toBeInTheDocument();
  });

  it("Make active with nothing feeding it opens the Link sheet; linking a habit makes it active", async () => {
    const g = await goal("Pretend resting", { active: false });
    const other = await goal("Pretend other");
    await habit("Pretend habit", other.id);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Inactive goals (1)" }));
    await userEvent.click(screen.getByRole("button", { name: "More for Pretend resting" }));
    await userEvent.click(screen.getByRole("button", { name: "Make active" }));
    const link = await screen.findByRole("dialog", { name: "Link to Pretend resting" });
    expect(within(link).getByText("Add a next step to make it active")).toBeInTheDocument();
    await userEvent.click(within(link).getByRole("button", { name: /Pretend habit/ }));
    await waitFor(async () => expect((await db.goals.get(g.id))!.active).toBeUndefined());
    expect(within(link).getByRole("status")).toHaveTextContent("Moved from Pretend other to Pretend resting");
  });

  it("the Link sheet makes a new habit in the goal's area, linked", async () => {
    const g = await goal("Pretend book", { areaId: "art" });
    renderPage();
    const strip = await screen.findByRole("listitem", { name: "Pretend book" });
    await userEvent.click(within(strip).getByRole("button", { name: "+ Add a next step" }));
    const link = await screen.findByRole("dialog", { name: "Link to Pretend book" });
    await userEvent.type(within(link).getByLabelText("New habit"), "Pretend sketch");
    await userEvent.click(within(link).getByLabelText("mon"));
    await userEvent.click(within(link).getByRole("button", { name: "Add" }));
    await waitFor(async () => expect(await db.items.toArray()).toMatchObject([{ title: "Pretend sketch", goalId: g.id, areaId: "art", recur: ["mon"] }]));
  });

  it("Change focus: a fifth asks which one to swap out", async () => {
    const gs: Goal[] = [];
    for (const t of ["A", "B", "C", "D", "E"]) gs.push(await goal(`Pretend ${t}`));
    await setFocusOrder(gs.slice(0, 4).map((g) => g.id));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Change focus" }));
    const sheet = screen.getByRole("dialog", { name: "Change focus" });
    await userEvent.click(within(sheet).getByRole("button", { name: /Pretend E/ }));
    expect(within(sheet).getByText("Swap out which one?")).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: "Pretend B" }));
    await waitFor(async () => expect((await db.goals.get(gs[4]!.id))!.focus).toBe(2));
    expect((await db.goals.get(gs[1]!.id))!.focus).toBeUndefined();
  });

  it("New goal with nothing to do is saved inactive, and says so", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "+ New goal" }));
    const sheet = screen.getByRole("dialog", { name: "New goal" });
    await userEvent.type(within(sheet).getByLabelText("Title"), "Pretend new");
    await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Saved under Inactive goals/)).toBeInTheDocument();
    expect((await db.goals.toArray())[0]).toMatchObject({ title: "Pretend new", active: false });
  });

  it("New goal linking a habit is active and can go in focus", async () => {
    await habit("Pretend habit");
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "+ New goal" }));
    const sheet = screen.getByRole("dialog", { name: "New goal" });
    await userEvent.type(within(sheet).getByLabelText("Title"), "Pretend new");
    await userEvent.click(within(sheet).getByRole("button", { name: "Habit" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "Pretend habit" }));
    await userEvent.click(within(sheet).getByLabelText("Put in focus"));
    await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await db.goals.toArray())[0]).toMatchObject({ title: "Pretend new", focus: 1 }));
    expect((await db.goals.toArray())[0]!.active).toBeUndefined();
  });
});

describe("the setup sheet", () => {
  beforeEach(async () => {
    await db.prefs.clear();
  });

  it("C1: Next, Next with the defaults moves and unlinks nothing; presets pre-set Delete; focus is set", async () => {
    const old = await goal("Pretend old weekly");
    const keep = await goal("Pretend old other", { areaId: "art" });
    const fresh = await goal("Pretend new", { areaId: "art", dreamId: "x" });
    const onOld = await habit("Pretend sketch", keep.id, { areaId: "art" });
    const onAdmin = await habit("Pretend filing", keep.id, { areaId: "admin" });
    const loose = await habit("Pretend loose", undefined, { areaId: "art" });
    await db.prefs.put({ id: "goals-v2:presets", bin: ["pretend old weekly"] } as never);
    renderPage();
    const sheet = await screen.findByRole("dialog", { name: "Set up your goals" });
    const row = await within(sheet).findByRole("group", { name: "Pretend old weekly" });
    await waitFor(() => expect(within(row).getByRole("button", { name: "Delete" })).toHaveAttribute("aria-pressed", "true"));
    expect(within(sheet).getByText(/suggested from your notes/)).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: "Next" }));
    await waitFor(async () => expect((await db.goals.get(old.id))!.status).toBe("deleted"));
    expect((await db.goals.get(keep.id))!.active).toBe(false);
    // Step 2: every row defaults to keeping it as it is.
    const select = await within(sheet).findByLabelText("Goal for Pretend sketch");
    expect(select).toHaveValue("keep");
    for (const b of within(sheet).getAllByRole("button", { name: "Move to Pretend new" })) expect(b).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(within(sheet).getByRole("button", { name: "Next" }));
    await within(sheet).findByText("Choose up to 4 focus goals");
    expect((await db.items.get(onOld.id))!.goalId).toBe(keep.id);
    expect((await db.items.get(onAdmin.id))!.goalId).toBe(keep.id);
    expect((await db.items.get(loose.id))!.goalId).toBeUndefined();
    await userEvent.click(within(sheet).getByRole("button", { name: "Pretend new" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "Finish" }));
    await waitFor(async () => expect((await db.goals.get(fresh.id))!.focus).toBe(1));
    expect(await db.prefs.get("goals-v2:setup")).toMatchObject({ doneOn: TODAY });
  });

  it("C1: Move all suggested moves only the suggested ones, remembers the old goal, and Undo puts them back", async () => {
    const keep = await goal("Pretend old other", { areaId: "art" });
    await goal("Pretend new", { areaId: "art", dreamId: "x" });
    const onOld = await habit("Pretend sketch", keep.id, { areaId: "art" });
    const onAdmin = await habit("Pretend filing", keep.id, { areaId: "admin" });
    await db.prefs.put({ id: "goals-v2:presets" } as never);
    renderPage();
    const sheet = await screen.findByRole("dialog", { name: "Set up your goals" });
    await userEvent.click(await within(sheet).findByRole("button", { name: "Keep" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "Next" }));
    await userEvent.click(await within(sheet).findByRole("button", { name: "Move all suggested" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "Next" }));
    expect(await within(sheet).findByText(/Moved 1 habit or project/)).toBeInTheDocument();
    const moved = (await db.items.get(onOld.id))!;
    expect(moved.goalId).not.toBe(keep.id);
    expect(moved.formerGoals).toEqual([{ goalId: keep.id, until: TODAY }]);
    expect((await db.items.get(onAdmin.id))!.goalId).toBe(keep.id);
    await userEvent.click(within(sheet).getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect((await db.items.get(onOld.id))!.goalId).toBe(keep.id));
    expect((await db.items.get(onOld.id))!.formerGoals).toBeUndefined();
  });

  it("I3: without her goals file it doesn't open by itself, and says it is waiting", async () => {
    await goal("Pretend old");
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Finish setting up" }));
    const sheet = screen.getByRole("dialog", { name: "Set up your goals" });
    expect(within(sheet).getByText(/Waiting for your goals file/)).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: "Next" })).toBeNull();
    expect((await db.prefs.get("goals-v2:setup"))).toBeUndefined();
  });

  it("I4: after it opened by itself once (synced), it only offers the quiet link", async () => {
    await goal("Pretend old");
    await db.prefs.put({ id: "goals-v2:presets" } as never);
    const first = renderPage();
    const sheet = await screen.findByRole("dialog", { name: "Set up your goals" });
    await userEvent.click(within(sheet).getByRole("button", { name: "Do this later" }));
    await waitFor(async () => expect(await db.prefs.get("goals-v2:setup")).toMatchObject({ offeredOn: TODAY }));
    first.unmount();
    resetSetupOffer(); // a new launch
    renderPage();
    expect(await screen.findByRole("button", { name: "Finish setting up" })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("dialog", { name: "Set up your goals" })).toBeNull();
  });
});
