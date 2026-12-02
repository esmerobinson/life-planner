import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../data/db";
import { addIfThen, createDream, createGoal, createItem, setFocusOrder, tickItem } from "../data/repo";
import { currentUrl, renderApp } from "../test/renderApp";

const TODAY = "2026-10-28";

beforeEach(async () => {
  await db.items.clear();
  await db.goals.clear();
  vi.restoreAllMocks();
});
afterEach(() => vi.useRealTimers());

const panel = () => screen.getByRole("complementary", { name: /\S/ });

async function openGoal(id: string, path = "/goals") {
  renderApp(`${path}?open=${id}`, TODAY);
  return within(await screen.findByRole("complementary", { name: /\S/ }));
}

describe("the goal panel (view)", () => {
  it("a goal card opens the panel; the URL says so; Close closes it", async () => {
    const g = await createGoal({ title: "Pretend book", areaId: "writing", kind: "practice" }, TODAY);
    renderApp(["/", "/goals"], TODAY);
    await userEvent.click(await screen.findByRole("link", { name: "Pretend book" }));
    expect(await screen.findByRole("complementary", { name: "Pretend book" })).toBeInTheDocument();
    expect(currentUrl).toBe(`/goals?open=${g.id}`);
    await userEvent.click(within(panel()).getByRole("button", { name: "Close" }));
    await vi.waitFor(() => expect(screen.queryByRole("complementary", { name: /\S/ })).toBeNull());
    expect(currentUrl).toBe("/goals");
  });

  it("an old /goals/<id> link opens the goal in the panel on the Goals page", async () => {
    const g = await createGoal({ title: "Old link goal", areaId: "art", kind: "practice" }, TODAY);
    renderApp(`/goals/${g.id}`, TODAY);
    expect(await screen.findByRole("complementary", { name: "Old link goal" })).toBeInTheDocument();
    expect(currentUrl).toBe(`/goals?open=${g.id}`);
  });

  it("goals v2 view: chips, pills, status, Overall, checkpoints, if-thens, what feeds it, What I did and Past months; no +1, no streak", async () => {
    const d = await createDream({ title: "Pretend dream" }, TODAY);
    const g = await createGoal(
      {
        title: "Pretend book", areaId: "writing", kind: "finite", deadline: "2026-12-31", dreamId: d.id,
        measure: { unit: "pages", target: 300, log: [{ on: "2026-10-20", value: 120 }] },
        checkpoints: [{ id: "c1", by: "2026-11-30", target: 200 }],
        monthGoals: [{ id: "m", month: "2026-09", kind: "step", title: "Pretend old step", done: true }],
      },
      TODAY,
    );
    await addIfThen(g.id, { if: "it feels big", then: "write one line" });
    await setFocusOrder([g.id]);
    const h = await createItem({ kind: "task", title: "Pretend writing", areaId: "writing", priority: 2, recur: ["mon", "tue", "wed", "thu", "fri"], goalId: g.id, after: "feed the pretend cat" }, TODAY);
    const t = await createItem({ kind: "task", title: "Pretend outline", areaId: "writing", priority: 2, goalId: g.id }, TODAY);
    await tickItem(t.id, TODAY);
    await db.items.update(t.id, { did: [{ id: "e1", on: TODAY, note: "Pretend what I did" }] });
    const p = await openGoal(g.id);
    expect(await p.findByText("Part of: Pretend dream")).toBeInTheDocument();
    expect(p.getByText("Focus", { selector: ".chip" })).toBeInTheDocument();
    for (const name of ["Done", "Make inactive", "Make it an idea", "Delete"]) expect(p.getByRole("button", { name })).toBeInTheDocument();
    expect(p.getByText("120 of 300 pages")).toBeInTheDocument();
    expect(p.getByText("Checkpoint: 200 by 30 Nov · 80 to go")).toBeInTheDocument();
    expect(p.getByText("If it feels big → then I'll write one line")).toBeInTheDocument();
    expect(p.getByText(/After I feed the pretend cat…/)).toBeInTheDocument();
    expect(p.getByText("Pretend what I did")).toBeInTheDocument();
    expect(p.getByText(/On track in \d of the last 6 months/)).toBeInTheDocument();
    expect(p.getByText(/Pretend old step/)).toBeInTheDocument();
    expect(p.queryByRole("button", { name: /\+1/ })).toBeNull();
    expect(panel().textContent).not.toMatch(/in a row/);
    void h;
  });

  it("if-then plans: add, edit, remove", async () => {
    const g = await createGoal({ title: "Pretend goal", areaId: "art", kind: "practice" }, TODAY);
    const p = await openGoal(g.id);
    await userEvent.click(p.getByRole("button", { name: "+ Add an if-then plan" }));
    await userEvent.type(p.getByLabelText("If…"), "it rains");
    await userEvent.type(p.getByLabelText("then I'll…"), "paint indoors");
    await userEvent.click(p.getByRole("button", { name: "Save" }));
    expect(await p.findByText("If it rains → then I'll paint indoors")).toBeInTheDocument();
    const row = p.getByText("If it rains → then I'll paint indoors").closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    const iff = p.getByLabelText("If…");
    await userEvent.clear(iff);
    await userEvent.type(iff, "it pours");
    await userEvent.click(p.getByRole("button", { name: "Save" }));
    expect(await p.findByText("If it pours → then I'll paint indoors")).toBeInTheDocument();
    await userEvent.click(p.getAllByRole("button", { name: "Remove" }).at(-1)!);
    await vi.waitFor(async () => expect((await db.goals.get(g.id))!.ifThen).toBeUndefined());
  });

  it("a checkpoint is added; a measure is updated", async () => {
    const g = await createGoal({ title: "Pretend goal", areaId: "art", kind: "practice", measure: { unit: "jars", target: 1000 } }, TODAY);
    const p = await openGoal(g.id);
    expect(p.getByText("Not updated yet")).toBeInTheDocument();
    await userEvent.type(p.getByLabelText("Update: jars"), "250");
    await userEvent.click(p.getByRole("button", { name: "Update" }));
    expect(await p.findByText("250 of 1,000 jars")).toBeInTheDocument();
    await userEvent.click(p.getByRole("button", { name: "+ Add a checkpoint" }));
    await userEvent.type(p.getByLabelText("Target"), "500");
    await userEvent.type(p.getByLabelText("By"), "2026-12-31");
    await userEvent.click(p.getByRole("button", { name: "Save" }));
    expect(await p.findByText("Checkpoint: 500 by 31 Dec · 250 to go")).toBeInTheDocument();
  });

  it("Unlink from this goal takes a to-do off it (it stays where it is)", async () => {
    const g = await createGoal({ title: "Pretend goal", areaId: "art", kind: "practice" }, TODAY);
    const t = await createItem({ kind: "task", title: "Pretend step", areaId: "art", priority: 2, goalId: g.id }, TODAY);
    const p = await openGoal(g.id);
    await userEvent.click(p.getByRole("button", { name: "Unlink from this goal" }));
    await vi.waitFor(async () => expect((await db.items.get(t.id))!.goalId).toBeUndefined());
    expect((await db.items.get(t.id))!.status).toBe("open");
  });

  it("Edit: dream, deadline, measure and Journal links save; the old Type choices are gone", async () => {
    const d = await createDream({ title: "Pretend dream" }, TODAY);
    const g = await createGoal({ title: "Pretend goal", areaId: "mind", kind: "practice" }, TODAY);
    const p = await openGoal(g.id);
    await userEvent.click(p.getByRole("button", { name: "Edit" }));
    expect(p.queryByRole("option", { name: "Daily" })).toBeNull();
    expect(p.queryByLabelText("Monthly target")).toBeNull();
    // Dreams load after the lists: wait for this one in the picker before choosing it.
    await vi.waitFor(() => expect(p.getByLabelText("Dream").querySelector(`option[value="${d.id}"]`)).not.toBeNull());
    await userEvent.selectOptions(p.getByLabelText("Dream"), d.id);
    await userEvent.type(p.getByLabelText("Deadline"), "2028-04-19");
    await userEvent.type(p.getByLabelText("Unit"), "cards");
    await userEvent.type(p.getByLabelText("Target"), "151");
    await userEvent.click(p.getByLabelText("Daily check-in"));
    await userEvent.selectOptions(p.getByLabelText("How often: Daily check-in"), "3");
    await userEvent.click(p.getByRole("button", { name: "Done" }));
    await vi.waitFor(async () =>
      expect(await db.goals.get(g.id)).toMatchObject({
        dreamId: d.id, deadline: "2028-04-19", kind: "finite", measure: { unit: "cards", target: 151 },
        journalLinks: [{ source: "checkin", perWeek: 3, since: TODAY }],
      }),
    );
  });

  it("Delete sends it to the Bin, closes the panel, and its to-dos keep their goal", async () => {
    const g = await createGoal({ title: "Pretend goal", areaId: "art", kind: "practice" }, TODAY);
    const t = await createItem({ kind: "task", title: "Pretend step", areaId: "art", priority: 2, goalId: g.id }, TODAY);
    const p = await openGoal(g.id);
    await userEvent.click(p.getByRole("button", { name: "Delete" }));
    await vi.waitFor(async () => expect((await db.goals.get(g.id))!.status).toBe("deleted"));
    await vi.waitFor(() => expect(screen.queryByRole("complementary", { name: /\S/ })).toBeNull());
    expect((await db.items.get(t.id))!.goalId).toBe(g.id);
    expect(await screen.findByText(/Goal deleted/)).toBeInTheDocument();
  });

  it("I5: clearing the target in Edit never deletes the number or its updates; Hide keeps them", async () => {
    const g = await createGoal(
      { title: "Pretend goal", areaId: "art", kind: "practice", measure: { unit: "jars", target: 600, log: [{ on: TODAY, value: 90 }] } },
      TODAY,
    );
    const p = await openGoal(g.id);
    await userEvent.click(p.getByRole("button", { name: "Edit" }));
    await userEvent.clear(p.getByLabelText("Target"));
    await userEvent.click(p.getByRole("button", { name: "Done" }));
    expect(await p.findByText(/Type a unit and a number above 0/)).toBeInTheDocument();
    expect((await db.goals.get(g.id))!.measure).toEqual({ unit: "jars", target: 600, log: [{ on: TODAY, value: 90 }] });
    await userEvent.type(p.getByLabelText("Target"), "600");
    await userEvent.click(p.getByRole("button", { name: "Hide the number" }));
    expect(p.getByText(/Its updates are kept/)).toBeInTheDocument();
    await userEvent.click(p.getByRole("button", { name: "Done" }));
    await vi.waitFor(async () => expect((await db.goals.get(g.id))!.measure).toEqual({ unit: "jars", target: 600, log: [{ on: TODAY, value: 90 }], hidden: true }));
  });
});
