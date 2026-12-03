// Testing session (everyday walkthrough, goals). Each test here FAILS on purpose: it shows a bug
// Esme would hit. Do not "fix" the test; fix the app.
//
// 1. A double-click (or a double-tap) on Add under "+ Add a November goal" makes the same
//    monthly goal twice: the tile shows "Writing sessions 0 / 12" two times and "0 of 2 done".
// 2. A double-click on Add under "+ Add a task" in a goal's panel makes the same task twice,
//    both listed under To come.
// 3. Goals in one area are listed in a random order (the order of their random ids), not the
//    order she added them: a goal she adds today can land above or below older ones, and the
//    same goals came out in a different order in two fresh runs.
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import { db } from "../data/db";
import { createGoal } from "../data/repo";
import type { Goal } from "../domain/types";
import { renderApp } from "../test/renderApp";
import { GoalsPage } from "./GoalsPage";

const TODAY = "2026-11-04";

beforeEach(async () => {
  await db.items.clear();
  await db.goals.clear();
});
afterEach(() => vi.useRealTimers());

describe("Testing: goals, everyday use", () => {
  it("goals v2: a double-click on Add in the Link sheet makes ONE to-do", async () => {
    const g = await createGoal({ title: "Learn the pretend cello", areaId: "art", kind: "practice" }, TODAY);
    renderApp(`/goals?open=${g.id}`, TODAY);
    const p = within(await screen.findByRole("complementary", { name: /\S/ }));
    await userEvent.click(p.getByRole("button", { name: "+ Link or add" }));
    const sheet = within(await screen.findByRole("dialog", { name: /Link to/ }));
    await userEvent.click(sheet.getByRole("button", { name: "To-do" }));
    await userEvent.type(sheet.getByLabelText("New to-do"), "Book a first lesson");
    const add = sheet.getByRole("button", { name: "Add" });
    fireEvent.click(add);
    fireEvent.click(add);
    await vi.waitFor(async () => expect(await db.items.count()).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 100));
    expect((await db.items.toArray()).map((i) => i.title)).toEqual(["Book a first lesson"]);
  });

});
