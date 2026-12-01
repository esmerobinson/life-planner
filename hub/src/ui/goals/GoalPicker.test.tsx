import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { db } from "../../data/db";
import { createGoal, createItem, setFocusOrder } from "../../data/repo";
import { AfterField, GoalPicker, goalChoices } from "./GoalPicker";

const TODAY = "2026-11-25";
beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear()]);
});

describe("the item panel's goal picker (one tap) and After I…", () => {
  it("focus goals first, then active by area (Mind first); inactive ones only when current; a tap links at once", async () => {
    const art = await createGoal({ title: "Pretend art", areaId: "art", kind: "practice" }, TODAY);
    const mind = await createGoal({ title: "Pretend mind", areaId: "mind", kind: "practice" }, TODAY);
    const focus = await createGoal({ title: "Pretend focus", areaId: "body", kind: "practice" }, TODAY);
    const off = await createGoal({ title: "Pretend off", areaId: "art", kind: "practice", active: false }, TODAY);
    await setFocusOrder([focus.id]);
    const goals = await db.goals.toArray();
    expect(goalChoices(goals, undefined).map((g) => g.title)).toEqual(["Pretend focus", "Pretend mind", "Pretend art"]);
    expect(goalChoices(goals, off.id).map((g) => g.title)).toContain("Pretend off");
    const it = await createItem({ kind: "task", title: "Pretend habit", areaId: "art", priority: 2, recur: ["mon"] }, TODAY);
    const changed = vi.fn(async () => undefined);
    render(<GoalPicker item={it} goals={goals} today={TODAY} onChanged={changed} />);
    await userEvent.selectOptions(screen.getByLabelText("Goal"), art.id);
    await waitFor(async () => expect((await db.items.get(it.id))!.goalId).toBe(art.id));
    expect(changed).toHaveBeenCalled();
    void mind;
  });

  it("After I… saves when left, without the words 'After I'", async () => {
    const it = await createItem({ kind: "task", title: "Pretend habit", areaId: "art", priority: 2, recur: ["mon"] }, TODAY);
    render(<AfterField item={it} today={TODAY} onChanged={async () => undefined} />);
    await userEvent.type(screen.getByLabelText("After I…"), "After I feed the pretend cat");
    await userEvent.tab();
    await waitFor(async () => expect((await db.items.get(it.id))!.after).toBe("feed the pretend cat"));
  });
});
