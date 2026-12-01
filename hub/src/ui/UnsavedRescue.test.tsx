import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../data/db";
import * as repo from "../data/repo";
import { readUnsaved, stashUnsaved } from "../data/unsaved";
import { renderApp } from "../test/renderApp";
import { PAGE_WORDS } from "./PageEditor";

// The last second of typing survives a closed browser tab (housekeeping 1 Dec; Testing 5 Nov: a tab
// closed <0.8 s after the last key lost those keys). Made-up words only.
const TODAY = "2026-12-01";
beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.pending.clear()]);
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const closeTheTab = () =>
  act(async () => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    fireEvent(window, new Event("pagehide"));
  });

it("a to-do's notes typed in the last second: a rescue copy is kept as the tab closes, and goes once the save lands", async () => {
  const t = await repo.createItem({ kind: "task", title: "Pretend chapter", areaId: "writing", priority: 2 }, TODAY);
  // The tab closes before the database write lands: hold the save back until we say so.
  let land!: () => void;
  const real = repo.saveItemNotes;
  vi.spyOn(repo, "saveItemNotes").mockImplementation((...a) => new Promise<void>((r) => (land = r)).then(() => real(...a)));
  renderApp(`/area/writing?open=${t.id}`, TODAY);
  const panel = within(await screen.findByRole("complementary", { name: "Pretend chapter" }));
  await userEvent.click(panel.getByText(PAGE_WORDS.placeholder));
  await userEvent.keyboard("Pretend last words");
  await closeTheTab();
  expect(readUnsaved()).toEqual([{ kind: "item-notes", id: t.id, text: "Pretend last words", shown: "" }]);
  land();
  await waitFor(async () => expect((await db.items.get(t.id))?.notes).toBe("Pretend last words"));
  await waitFor(() => expect(readUnsaved()).toEqual([]));
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});

it("the next start saves the words a closed tab never stored, and the panel shows them", async () => {
  const t = await repo.createItem({ kind: "task", title: "Pretend chapter", areaId: "writing", priority: 2, notes: "Pretend start" }, TODAY);
  stashUnsaved({ kind: "item-notes", id: t.id, text: "Pretend start and the last second", shown: "Pretend start" });
  renderApp(`/area/writing?open=${t.id}`, TODAY);
  const panel = within(await screen.findByRole("complementary", { name: "Pretend chapter" }));
  expect(await panel.findByText("Pretend start and the last second")).toBeInTheDocument();
  expect((await db.items.get(t.id))?.notes).toBe("Pretend start and the last second");
  expect(readUnsaved()).toEqual([]);
});

it("nothing typed: closing the tab keeps no copy", async () => {
  const t = await repo.createItem({ kind: "task", title: "Pretend chapter", areaId: "writing", priority: 2, notes: "Pretend start" }, TODAY);
  renderApp(`/area/writing?open=${t.id}`, TODAY);
  await screen.findByRole("complementary", { name: "Pretend chapter" });
  await closeTheTab();
  expect(readUnsaved()).toEqual([]);
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});
