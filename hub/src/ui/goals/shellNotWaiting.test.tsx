// Fix round 4: the shell's refresh after a change never waits for the goals v2 migration. A habit's
// "Change how it repeats" editor closes as soon as its save is in, however slow the migration is.
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../../data/db";
import { createItem } from "../../data/repo";
import { renderApp } from "../../test/renderApp";

vi.mock("../../data/goalsV2Repo", async (orig) => {
  const real = await orig<typeof import("../../data/goalsV2Repo")>();
  // A migration that never finishes (a slow device, a long transaction).
  return { ...real, migrateGoalsV2: () => new Promise<number>(() => undefined) };
});

const WED = "2026-11-25";
beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear()]);
});

it("a habit's repeat editor closes after Save even while the goals migration hasn't finished", async () => {
  await createItem({ kind: "task", title: "Pretend art session", areaId: "art", priority: 2, recur: ["mon"] }, "2026-11-01");
  renderApp("/area/art", WED);
  await userEvent.click(await screen.findByRole("button", { name: "Pretend art session" }));
  const panel = await screen.findByRole("complementary", { name: "Pretend art session" });
  await userEvent.click(within(panel).getByRole("button", { name: "Change how it repeats" }));
  await userEvent.click(within(panel).getByRole("checkbox", { name: "sat" }));
  await userEvent.click(within(panel).getByRole("button", { name: "Save" }));
  expect(await within(panel).findByRole("button", { name: "Change how it repeats" }, { timeout: 2000 })).toBeInTheDocument();
});
