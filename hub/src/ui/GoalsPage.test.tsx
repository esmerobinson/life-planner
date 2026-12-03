import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { db } from "../data/db";
import { createGoal, createItem, tickItem } from "../data/repo";
import { AppShell } from "./AppShell";
import { GoalsPage } from "./GoalsPage";
import { GoalCard } from "./GoalProgress";
import { ProgressBar } from "./ProgressBar";
import { goalTaskSplit } from "../domain/progress";

const TODAY = "2026-10-27"; // a Tuesday

beforeEach(async () => {
  await db.items.clear();
  await db.goals.clear();
});

function renderGoals() {
  return render(
    <MemoryRouter initialEntries={["/goals"]}>
      <GoalsPage today={TODAY} />
    </MemoryRouter>,
  );
}


async function doneTasks(goalId: string, n: number) {
  for (let i = 0; i < n; i++) {
    const it = await createItem({ kind: "task", title: `Done ${i}`, areaId: "writing", priority: 3, goalId }, TODAY);
    await tickItem(it.id, TODAY);
  }
}

describe("ProgressBar", () => {
  it("clamps: ratio 1.5 -> 100, NaN -> 0", () => {
    const { rerender } = render(<ProgressBar ratio={1.5} label="x" />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
    rerender(<ProgressBar ratio={NaN} label="x" />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-label", "x");
  });
});

describe("GoalCard (area pages)", () => {
  function renderCard(goalId: string) {
    return db.goals.get(goalId).then(async (goal) => {
      const items = await db.items.toArray();
      return render(
        <MemoryRouter>
          <ul>
            <GoalCard goal={goal!} items={items} today={TODAY} />
          </ul>
        </MemoryRouter>,
      );
    });
  }

  it("goal with 6 of 10 shows the October bar at 60%", async () => {
    const g = await createGoal({ title: "Write", areaId: "writing", kind: "finite", deadline: "2026-12-31", monthlyTarget: 10 }, TODAY);
    await doneTasks(g.id, 6);
    await renderCard(g.id);
    expect(screen.getByRole("progressbar", { name: "This month 6/10" })).toHaveAttribute("aria-valuenow", "60");
    expect(screen.getByText("October: 6 of 10")).toBeInTheDocument();
  });

  it("names the next step", async () => {
    const g = await createGoal({ title: "Book", areaId: "writing", kind: "practice" }, TODAY);
    await createItem({ kind: "task", title: "Today bit", areaId: "writing", priority: 3, goalId: g.id, pinnedDate: TODAY }, TODAY);
    const { container } = await renderCard(g.id);
    expect(container.querySelector(".goal-next")).toHaveTextContent("Next: Today bit");
  });
});

