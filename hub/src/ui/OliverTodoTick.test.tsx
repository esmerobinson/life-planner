import { fireEvent, render as rtlRender, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { db } from "../data/db";
import { createItem } from "../data/repo";
import { renderApp } from "../test/renderApp";
import { InboxPage } from "./InboxPage";

// Oliver's to-dos can be ticked straight from the Inbox and from their side panel (they need no
// sorting first). Other Inbox items still have no tick box. Fictional items only.

const TODAY = "2026-12-02";
const render = (ui: ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);
const rowOf = (title: string) => screen.getByText(title, { selector: ".strip-title" }).closest("li") as HTMLElement;

beforeEach(async () => {
  await db.items.clear();
  await db.goals.clear();
});

const his = () => createItem({ kind: "task", title: "Pretend: his job", areaId: "inbox", priority: 2, together: { id: "t-1" } }, TODAY);

it("in the Inbox, one of Oliver's to-dos has a tick box (others still don't), and ticking it marks it done with her action", async () => {
  const t = await his();
  await createItem({ kind: "task", title: "Pretend loose end", areaId: "inbox", priority: 2 }, TODAY);
  render(<InboxPage today={TODAY} />);
  await screen.findByText("Pretend loose end");
  expect(within(rowOf("Pretend loose end")).queryByRole("checkbox")).toBeNull();
  const box = within(screen.getByText(/Pretend: his job/, { selector: ".strip-title" }).closest("li") as HTMLElement).getByRole("checkbox", {
    name: "Mark done: Pretend: his job",
  });
  fireEvent.click(box);
  await vi.waitFor(async () => expect((await db.items.get(t.id))?.status).toBe("done"));
  expect((await db.items.get(t.id))?.togetherTick).toMatchObject({ done: true });
});

it("its side panel has a Done tick that ticks and unticks it (with her action)", async () => {
  const t = await his();
  renderApp(`/inbox?open=${t.id}`, TODAY);
  const panel = await screen.findByRole("complementary", { name: "Pretend: his job" });
  const done = within(panel).getByRole("checkbox", { name: "Done (ticks it off in Together too)" });
  expect(done).not.toBeChecked();
  fireEvent.click(done);
  await vi.waitFor(async () => expect((await db.items.get(t.id))?.status).toBe("done"));
  await vi.waitFor(() => expect(within(panel).getByRole("checkbox", { name: "Done (ticks it off in Together too)" })).toBeChecked());
  fireEvent.click(within(panel).getByRole("checkbox", { name: "Done (ticks it off in Together too)" }));
  await vi.waitFor(async () => expect((await db.items.get(t.id))?.status).toBe("open"));
  expect((await db.items.get(t.id))?.togetherTick).toMatchObject({ done: false });
});

it("a to-do that isn't Oliver's has no such tick in its panel", async () => {
  const t = await createItem({ kind: "task", title: "Pretend own job", areaId: "inbox", priority: 2 }, TODAY);
  renderApp(`/inbox?open=${t.id}`, TODAY);
  const panel = await screen.findByRole("complementary", { name: "Pretend own job" });
  expect(within(panel).queryByRole("checkbox", { name: /ticks it off in Together/ })).toBeNull();
});
