import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import { db } from "../data/db";
import { createGoal, createItem, setFocusOrder, tickItem } from "../data/repo";
import { AppShell } from "./AppShell";
import { HomePage } from "./HomePage";
import { currentUrl, renderApp } from "../test/renderApp";
import { Route, Routes, useLocation } from "react-router-dom";

const TODAY = "2026-10-27";

beforeEach(async () => {
  await db.items.clear();
  await db.goals.clear();
});

function JournalAt() {
  const l = useLocation();
  return <p>{`At ${l.pathname}${l.hash}`}</p>;
}

function renderHome() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <HomePage today={TODAY} />
    </MemoryRouter>,
  );
}

describe("HomePage", () => {
  it("home shows Today picks, the Journal rows, and a bar per goal with a target", async () => {
    const goal = await createGoal({ title: "Write more", areaId: "writing", kind: "practice", monthlyTarget: 10 }, TODAY);
    for (let i = 0; i < 3; i++) {
      const it = await createItem({ kind: "task", title: `Finished ${i}`, areaId: "writing", priority: 3, goalId: goal.id }, TODAY);
      await tickItem(it.id, TODAY);
    }
    await createItem({ kind: "task", title: "Pick alpha", areaId: "body", priority: 3, due: TODAY }, TODAY);
    await createItem({ kind: "task", title: "Pick beta", areaId: "body", priority: 3, due: TODAY }, TODAY);
    renderHome();
    expect(await screen.findByText("Pick alpha")).toBeInTheDocument();
    expect(screen.getByText("Pick beta")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Morning pages" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Daily check-in" })).toBeEnabled();
    expect(screen.queryByText("Coming in a later update")).toBeNull();
    await setFocusOrder([goal.id]);
    const card = (await screen.findByRole("link", { name: "Write more" })).closest("li")!;
    expect(card).toHaveClass("goal-mini");
    // Goals v2: the status word and this month's bar, not a streak.
    expect(card).toHaveTextContent("Needs a next step");
  });

  it("home with no data renders three calm empty states and no console errors", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = renderHome();
    expect(await screen.findByText("Nothing planned for today.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Morning pages" })).toBeInTheDocument();
    expect(await screen.findByText(/No goals yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to goals" })).toHaveAttribute("href", "/goals");
    expect(container.textContent).not.toMatch(/NaN/);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("the Daily check-in row opens the check-in", async () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<HomePage today={TODAY} />} />
          <Route path="/journal/:tab" element={<JournalAt />} />
        </Routes>
      </MemoryRouter>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Daily check-in" }));
    expect(await screen.findByText("At /journal/check-in")).toBeInTheDocument();
  });

  it("the Morning pages row opens morning pages", async () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<HomePage today={TODAY} />} />
          <Route path="/journal/:tab" element={<JournalAt />} />
        </Routes>
      </MemoryRouter>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Morning pages" }));
    expect(await screen.findByText("At /journal/morning")).toBeInTheDocument();
  });

  it("Today's list starts with the three Journal rows (mint strips), before the to-dos; no separate Journal section", async () => {
    await createItem({ kind: "task", title: "Pick alpha", areaId: "body", priority: 3, due: TODAY }, TODAY);
    renderHome();
    const pick = await screen.findByText("Pick alpha");
    const heading = screen.getByRole("heading", { level: 1, name: "Today" });
    const journal = screen.getByRole("list", { name: "Journal" });
    const rows = within(journal).getAllByRole("listitem");
    expect(rows.map((li) => within(li).getByRole("button").textContent)).toEqual([
      "Mental health exercise", "Morning pages", "Daily check-in",
    ]);
    for (const r of rows) expect(r).toHaveClass("strip", "journal-row");
    const follows = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(heading, journal)).toBe(true);
    expect(follows(journal, pick)).toBe(true);
    // The first strip under the heading is the exercise.
    expect(heading.closest("section")!.querySelector(".strip")).toBe(rows[0]);
    expect(screen.queryByRole("heading", { name: "Journal" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Journal" })).toBeNull();
  });

  // Esme, 2026-11-23: "To dos appear above habits, and in order of priority/deadlines".
  it("Today: the Journal rows first as before, then the to-dos (by priority, then deadline), then the habits", async () => {
    await createItem({ kind: "task", title: "Pretend habit", areaId: "body", priority: 1, recur: ["tue"] }, TODAY);
    await createItem({ kind: "task", title: "Pretend p3 overdue", areaId: "admin", priority: 3, due: "2026-10-20" }, TODAY);
    await createItem({ kind: "task", title: "Pretend p2 pinned", areaId: "admin", priority: 2, pinnedDate: TODAY }, TODAY);
    await createItem({ kind: "task", title: "Pretend p2 due today", areaId: "admin", priority: 2, due: TODAY }, TODAY);
    await createItem({ kind: "task", title: "Pretend p1 pinned", areaId: "admin", priority: 1, pinnedDate: TODAY }, TODAY);
    renderHome();
    const todos = await screen.findByRole("list", { name: "Today" });
    await within(todos).findByText("Pretend p3 overdue");
    expect([...todos.querySelectorAll(".strip-title")].map((t) => t.textContent)).toEqual([
      "Pretend p1 pinned", "Pretend p2 due today", "Pretend p2 pinned", "Pretend p3 overdue",
    ]);
    const journal = screen.getByRole("list", { name: "Journal" });
    const habits = screen.getByRole("list", { name: "Rhythm" });
    expect(within(habits).getByText("Pretend habit")).toBeInTheDocument();
    const follows = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(journal, todos)).toBe(true);
    expect(follows(todos, habits)).toBe(true);
  });

  it("goals v2: the column shows the focus goals in focus order (inactive never), with the status word, bar and month dots", async () => {
    const a = await createGoal({ title: "Pretend A", areaId: "art", kind: "practice" }, TODAY);
    const b = await createGoal({ title: "Pretend B", areaId: "mind", kind: "practice" }, TODAY);
    await createGoal({ title: "Pretend shelf", areaId: "mind", kind: "practice" }, TODAY);
    await createItem({ kind: "task", title: "Pretend habit", areaId: "art", priority: 2, recur: ["tue"], goalId: a.id }, TODAY);
    await setFocusOrder([a.id, b.id]);
    renderHome();
    const column = await screen.findByRole("complementary", { name: "Goals this month" });
    const cards = () => within(column).getAllByRole("listitem").filter((li) => li.classList.contains("goal-mini"));
    await vi.waitFor(() => expect(cards()).toHaveLength(2));
    expect(cards().map((li) => li.querySelector(".goal-mini-link")!.textContent)).toEqual(["Pretend A", "Pretend B"]);
    expect(cards()[0]).toHaveTextContent("On track");
    expect(cards()[1]).toHaveTextContent("Needs a next step");
    expect(cards()[0]!.querySelectorAll(".goal-dot")).toHaveLength(6);
    expect(column.textContent).not.toMatch(/in a row/);
  });

  it("goals but none in focus: one line and Change focus, which opens the sheet", async () => {
    const g = await createGoal({ title: "Pretend calm", areaId: "mind", kind: "practice" }, TODAY);
    renderHome();
    const column = await screen.findByRole("complementary", { name: "Goals this month" });
    expect(await within(column).findByText("Choose up to 4 focus goals to see them here.")).toBeInTheDocument();
    await userEvent.click(within(column).getByRole("button", { name: "Change focus" }));
    const sheet = within(screen.getByRole("dialog", { name: "Change focus" }));
    await userEvent.click(sheet.getByRole("button", { name: /Pretend calm/ }));
    await vi.waitFor(async () => expect((await db.goals.get(g.id))!.focus).toBe(1));
  });

  it("no Change focus before there are any goals", async () => {
    renderHome();
    expect(await screen.findByText(/No goals yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change focus" })).toBeNull();
  });

  it("ticking a focus goal's to-do on Home updates its month without navigation", async () => {
    const goal = await createGoal({ title: "Write more", areaId: "writing", kind: "practice" }, TODAY);
    for (let i = 0; i < 2; i++) await createItem({ kind: "task", title: `Due ${i}`, areaId: "writing", priority: 3, due: TODAY, goalId: goal.id }, TODAY);
    await setFocusOrder([goal.id]);
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<HomePage today={TODAY} />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const column = await screen.findByRole("complementary", { name: "Goals this month" });
    expect(await within(column).findByText("0 of 2 this month")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Mark done: Due 0" }));
    expect(await within(column).findByText("1 of 2 this month")).toBeInTheDocument();
  });
});

describe("no Today page (Esme, 2026-11-04: \"today page is a little redundant with the existence of home\")", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("/today goes Home (old links and notifications still work)", async () => {
    renderApp("/today", TODAY);
    expect(await screen.findByRole("complementary", { name: "Goals this month" })).toBeInTheDocument();
    expect(currentUrl).toBe("/");
    expect(screen.getByRole("heading", { level: 1, name: "Today" })).toBeInTheDocument();
  });

  it("keeps what the link asked for: /today?open=<id> opens it on Home", async () => {
    const it = await createItem({ kind: "task", title: "Pretend linked errand", areaId: "admin", priority: 2 }, TODAY);
    renderApp(`/today?open=${it.id}`, TODAY);
    expect(await screen.findByRole("complementary", { name: "Pretend linked errand" })).toBeInTheDocument();
    expect(currentUrl).toBe(`/?open=${it.id}`);
  });
});
