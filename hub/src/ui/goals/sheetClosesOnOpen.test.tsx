// Fix round 4: opening a goal from the Inactive goals sheet (or a shelf's "+N more" list) closes the
// sheet, so the goal's panel (and its Delete) is never left under it.
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../../data/db";
import { createGoal, setSetupDone } from "../../data/repo";
import { renderApp } from "../../test/renderApp";

const TODAY = "2026-11-25";
beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.prefs.clear()]);
  await setSetupDone(TODAY);
});

it("a goal opened from Inactive goals: the sheet closes and the panel's Delete works", async () => {
  const g = await createGoal({ title: "Pretend resting", areaId: "art", kind: "practice", active: false }, TODAY);
  renderApp("/goals", TODAY);
  await userEvent.click(await screen.findByRole("button", { name: "Inactive goals (1)" }));
  const sheet = screen.getByRole("dialog", { name: "Inactive goals" });
  await userEvent.click(within(sheet).getByRole("link", { name: "Pretend resting" }));
  const panel = await screen.findByRole("complementary", { name: "Pretend resting" });
  await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "Inactive goals" })).toBeNull());
  await userEvent.click(within(panel).getByRole("button", { name: /^Delete$/ }));
  await vi.waitFor(async () => expect((await db.goals.get(g.id))!.status).toBe("deleted"));
});
