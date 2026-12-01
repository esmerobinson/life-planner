import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { db } from "../../data/db";
import { createDream, createGoal, createItem, listDreams } from "../../data/repo";
import { currentUrl, renderApp } from "../../test/renderApp";

const TODAY = "2026-11-25";
beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.prefs.clear()]);
  await db.prefs.put({ id: "goals-v2:setup", doneOn: TODAY } as never);
});

describe("the Dream board (renamed from Vision board)", () => {
  it("/vision still opens it, at /dreams; the sidebar says Dream board", async () => {
    renderApp("/vision", TODAY);
    expect(await screen.findByRole("heading", { level: 1, name: "Dream board" })).toBeInTheDocument();
    await vi.waitFor(() => expect(currentUrl).toBe("/dreams"));
    expect(screen.getAllByRole("link", { name: "Dream board" }).length).toBeGreaterThan(0);
  });

  it("dreams being worked on, then For later; a dream's goals with status words and things done this month", async () => {
    const a = await createDream({ title: "Pretend dream A", why: "Pretend line" }, TODAY);
    await createDream({ title: "Pretend dream B" }, TODAY);
    const g = await createGoal({ title: "Pretend goal", areaId: "art", kind: "practice", dreamId: a.id }, TODAY);
    await createItem({ kind: "task", title: "Pretend habit", areaId: "art", priority: 2, recur: ["wed"], goalId: g.id, doneDates: [TODAY] }, TODAY);
    renderApp("/dreams", TODAY);
    const cardA = await screen.findByRole("listitem", { name: "Pretend dream A" });
    expect(within(cardA).getByText("Pretend line")).toBeInTheDocument();
    expect(await within(cardA).findByText("Pretend goal")).toBeInTheDocument();
    expect(within(cardA).getByText("On track")).toBeInTheDocument();
    expect(within(cardA).getByText("1 thing done this month")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "For later" })).toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: "Pretend dream B" })).toBeInTheDocument();
  });

  it("+ New dream makes one (Mind by default)", async () => {
    renderApp("/dreams", TODAY);
    await userEvent.click(await screen.findByRole("button", { name: "+ New dream" }));
    const sheet = within(screen.getByRole("dialog"));
    await userEvent.type(sheet.getByLabelText("Title"), "Pretend new dream");
    await userEvent.click(sheet.getByRole("button", { name: "Save" }));
    await vi.waitFor(async () => expect((await listDreams()).map((d) => [d.title, d.areaId])).toEqual([["Pretend new dream", "mind"]]));
  });
});
