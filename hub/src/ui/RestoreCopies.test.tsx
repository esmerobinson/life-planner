// Bug #50: an "Older copy from your backup" shows under its to-do's or goal's page (like the
// journal's earlier versions) and on the Backup page (every copy, an emptied to-do's too), with
// Use this copy and Remove this copy. The copies are seeded as the sync engine keeps them
// (sync/restoreHold50.test.ts covers how they are made). Fictional words only.

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { db } from "../data/db";
import { createGoal, createItem } from "../data/repo";
import { COPIES_KEY, listRestoreCopies, type RestoreCopy } from "../data/restoreCopies";
import type { Goal, Item } from "../domain/types";
import { renderApp } from "../test/renderApp";
import { BackupPage } from "./BackupPage";
import {
  changedLine, COPIES_HEADING, emptiedLine, inBinLine, moreCopies, PICTURE_GONE, PICTURE_SHOWN, REMOVE_COPY, RESTORE_FIRST, USE_COPY,
  WAITING_HEADING, waitingLine,
} from "./RestoreCopies";
import { HELD_KEY, waitingForUpdate } from "../data/restoreCopies";

const TODAY = "2026-12-02";

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.goals.clear(), db.syncMeta.clear(), db.pending.clear()]);
});
afterEach(() => vi.unstubAllGlobals());

async function seed(copies: Omit<RestoreCopy, "key" | "keptAt">[], keptAt = Date.now() + 60_000) {
  await db.syncMeta.put({
    key: COPIES_KEY,
    value: copies.map((c, i) => ({ ...c, key: `pretend-copy-${i}`, keptAt })),
  });
}

describe("in a to-do's panel", () => {
  it("shows the copy, read-only, under a plain line; Use this copy makes it the to-do and keeps the replaced one", async () => {
    const t = await createItem({ kind: "task", title: "Pretend job", areaId: "art", priority: 2, notes: "Pretend phone words" }, TODAY);
    await seed([{ table: "items", id: t.id, from: "backup", row: { ...t, notes: "Pretend Mac words" } }]);
    renderApp(`/area/art?open=${t.id}`, TODAY);
    const panel = within(await screen.findByRole("complementary", { name: "Pretend job" }));
    const copy = within(await panel.findByRole("group", { name: /^Older copy from your backup · / }));
    expect(copy.getByText("Pretend Mac words")).toBeInTheDocument();
    await userEvent.click(copy.getByRole("button", { name: USE_COPY }));
    await vi.waitFor(async () => expect((await db.items.get(t.id))?.notes).toBe("Pretend Mac words"));
    // The version it replaced is kept, in turn.
    const replaced = within(await panel.findByRole("group", { name: /^Version you replaced · / }));
    expect(replaced.getByText("Pretend phone words")).toBeInTheDocument();
    expect(await db.pending.get(["items", t.id])).toBeDefined(); // a normal edit: it syncs
  });

  it("Remove this copy: the copy goes, the to-do is unchanged", async () => {
    const t = await createItem({ kind: "task", title: "Pretend job", areaId: "art", priority: 2, notes: "Pretend phone words" }, TODAY);
    await seed([{ table: "items", id: t.id, from: "backup", row: { ...t, notes: "Pretend Mac words" } }]);
    renderApp(`/area/art?open=${t.id}`, TODAY);
    const panel = within(await screen.findByRole("complementary", { name: "Pretend job" }));
    const copy = within(await panel.findByRole("group", { name: /^Older copy from your backup/ }));
    await userEvent.click(copy.getByRole("button", { name: REMOVE_COPY }));
    await vi.waitFor(() => expect(panel.queryByRole("group", { name: /^Older copy from your backup/ })).toBeNull());
    expect(await listRestoreCopies()).toHaveLength(0);
    expect((await db.items.get(t.id))?.notes).toBe("Pretend phone words");
  });

  it("a to-do with no copy shows none", async () => {
    const t = await createItem({ kind: "task", title: "Pretend job", areaId: "art", priority: 2 }, TODAY);
    renderApp(`/area/art?open=${t.id}`, TODAY);
    const panel = within(await screen.findByRole("complementary", { name: "Pretend job" }));
    expect(panel.queryByRole("button", { name: USE_COPY })).toBeNull();
  });
});

it("in a goal's panel: its copy shows under its notes", async () => {
  const g = await createGoal({ title: "Pretend goal", areaId: "writing", kind: "practice", notes: "Pretend phone goal words" }, TODAY);
  await seed([{ table: "goals", id: g.id, from: "backup", row: { ...g, notes: "Pretend Mac goal words" } as Goal }]);
  renderApp(`/goals?open=${g.id}`, TODAY);
  const panel = within(await screen.findByRole("complementary", { name: "Pretend goal" }));
  const copy = within(await panel.findByRole("group", { name: /^Older copy from your backup/ }));
  expect(copy.getByText("Pretend Mac goal words")).toBeInTheDocument();
});

describe("on the Backup page", () => {
  it("lists every copy with its title, an emptied to-do's too (the only place it can be reached)", async () => {
    vi.stubGlobal("navigator", { storage: { persist: async () => true } });
    const t = await createItem({ kind: "task", title: "Pretend job", areaId: "art", priority: 2 }, TODAY);
    const emptied: Item = { id: t.id, kind: "task", title: "", links: [], areaId: "art", priority: 2, status: "purged", createdAt: TODAY, touchedAt: TODAY };
    await db.items.put(emptied);
    await seed([{ table: "items", id: t.id, from: "backup", row: { ...t, title: "Pretend renamed job", notes: "Pretend words after the restore" } }]);
    render(<BackupPage today={TODAY} />);
    expect(await screen.findByRole("heading", { name: COPIES_HEADING })).toBeInTheDocument();
    const copy = within(screen.getByRole("group", { name: /^Older copy from your backup/ }));
    expect(copy.getByText("Pretend renamed job")).toBeInTheDocument();
    expect(copy.getByText("Pretend words after the restore")).toBeInTheDocument();
  });

  it("no copies: no list", async () => {
    vi.stubGlobal("navigator", { storage: { persist: async () => true } });
    render(<BackupPage today={TODAY} />);
    await screen.findByText("Your tasks are saved in this browser only.");
    expect(screen.queryByRole("heading", { name: COPIES_HEADING })).toBeNull();
  });
});

describe("fix round 1: what the to-do is like now", () => {
  it("in the Bin: no Use, it says so, and Restore from Bin first brings Use back", async () => {
    const t = await createItem({ kind: "task", title: "Pretend job", areaId: "art", priority: 2 }, TODAY);
    await db.items.put({ ...(await db.items.get(t.id))!, status: "deleted", deletedAt: TODAY });
    await seed([{ table: "items", id: t.id, from: "backup", row: { ...t, notes: "Pretend Mac words" } }]);
    vi.stubGlobal("navigator", { storage: { persist: async () => true } });
    render(<BackupPage today={TODAY} />);
    const copy = within(await screen.findByRole("group", { name: /^Older copy from your backup/ }));
    expect(copy.getByText(inBinLine("items"))).toBeInTheDocument();
    expect(copy.queryByRole("button", { name: USE_COPY })).toBeNull();
    await userEvent.click(copy.getByRole("button", { name: RESTORE_FIRST }));
    await vi.waitFor(async () => expect((await db.items.get(t.id))?.status).toBe("open"));
    expect(await copy.findByRole("button", { name: USE_COPY })).toBeInTheDocument();
  });

  it("emptied: no Use and no Restore, it says so, and the words can still be read", async () => {
    const t = await createItem({ kind: "task", title: "Pretend job", areaId: "art", priority: 2 }, TODAY);
    await db.items.put({ id: t.id, kind: "task", title: "", links: [], areaId: "art", priority: 2, status: "purged", createdAt: TODAY, touchedAt: TODAY });
    await seed([{ table: "items", id: t.id, from: "backup", row: { ...t, title: "Pretend renamed", notes: "Pretend Mac words" } }]);
    vi.stubGlobal("navigator", { storage: { persist: async () => true } });
    render(<BackupPage today={TODAY} />);
    const copy = within(await screen.findByRole("group", { name: /^Older copy from your backup/ }));
    expect(copy.getByText(emptiedLine("items"))).toBeInTheDocument();
    expect(copy.getByText("Pretend Mac words")).toBeInTheDocument();
    expect(copy.queryByRole("button", { name: USE_COPY })).toBeNull();
    expect(copy.queryByRole("button", { name: RESTORE_FIRST })).toBeNull();
  });

  it("changed since the copy was kept: it says so; the label says when it was kept", async () => {
    const t = await createItem({ kind: "task", title: "Pretend job", areaId: "art", priority: 2, notes: "Pretend live words" }, TODAY);
    await seed([{ table: "items", id: t.id, from: "backup", row: { ...t, notes: "Pretend Mac words" } }], Date.now() - 60_000);
    renderApp(`/area/art?open=${t.id}`, TODAY);
    const panel = within(await screen.findByRole("complementary", { name: "Pretend job" }));
    const copy = within(await panel.findByRole("group", { name: /^Older copy from your backup · kept / }));
    expect(copy.getByText(changedLine("items"))).toBeInTheDocument();
  });

  it("a picture emptied since shows as no longer available; one still here as a picture", async () => {
    const t = await createItem({ kind: "task", title: "Pretend job", areaId: "art", priority: 2 }, TODAY);
    await db.files.put({ id: "pretend-pic-here", mime: "image/png", data: "iVBORw0KGgo=", width: 1, height: 1, createdAt: TODAY });
    await db.files.put({ id: "pretend-pic-gone", mime: "image/png", data: "", width: 0, height: 0, createdAt: TODAY, status: "purged" });
    await seed([{ table: "items", id: t.id, from: "backup", row: { ...t, notes: "Pretend words\n![](file:pretend-pic-here)\n![](file:pretend-pic-gone)" } }]);
    vi.stubGlobal("navigator", { storage: { persist: async () => true } });
    render(<BackupPage today={TODAY} />);
    const copy = within(await screen.findByRole("group", { name: /^Older copy from your backup/ }));
    await vi.waitFor(() => expect(copy.getByText(/\[Picture no longer available\]/)).toBeInTheDocument());
    const text = copy.getByText(/Pretend words/).textContent!;
    expect(text).toContain(PICTURE_SHOWN);
    expect(text).toContain(PICTURE_GONE);
    expect(text).not.toContain("file:");
  });

  it("a row waiting for an app update is shown as a note only: nothing offers to send it (fix round 2, C1/I1)", async () => {
    const t = await createItem({ kind: "task", title: "Pretend waiting job", areaId: "art", priority: 2 }, TODAY);
    await db.syncMeta.put({ key: HELD_KEY, value: { items: { [t.id]: 5 }, goals: {}, quarantined: { items: { [t.id]: true } } } });
    vi.stubGlobal("navigator", { storage: { persist: async () => true } });
    render(<BackupPage today={TODAY} />);
    expect(await screen.findByRole("heading", { name: WAITING_HEADING })).toBeInTheDocument();
    const waiting = within(screen.getByRole("group", { name: WAITING_HEADING }));
    expect(waiting.getByText("Pretend waiting job")).toBeInTheDocument();
    expect(waiting.getByText(waitingLine("items"))).toBeInTheDocument();
    expect(waiting.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: /send/i })).toBeNull();
    expect(await waitingForUpdate()).toEqual([{ table: "items", id: t.id }]);
  });

  it("more than 3 copies of a to-do: all are there, the older ones folded, none dropped (fix round 2, I2)", async () => {
    const t = await createItem({ kind: "task", title: "Pretend job", areaId: "art", priority: 2 }, TODAY);
    await db.syncMeta.put({
      key: COPIES_KEY,
      value: [0, 1, 2, 3, 4].map((n) => ({
        key: `pretend-copy-${n}`, table: "items", id: t.id, from: "backup", row: { ...t, notes: `Pretend copy ${n}` }, keptAt: Date.now() + n,
      })),
    });
    renderApp(`/area/art?open=${t.id}`, TODAY);
    const panel = within(await screen.findByRole("complementary", { name: "Pretend job" }));
    await panel.findByText("Pretend copy 4");
    for (const n of [0, 1, 2, 3, 4]) expect(panel.getByText(`Pretend copy ${n}`)).toBeInTheDocument();
    const fold = panel.getByText(moreCopies(2)).closest("details")!;
    expect(within(fold).getByText("Pretend copy 0")).toBeInTheDocument();
    expect(within(fold).getByText("Pretend copy 1")).toBeInTheDocument();
    expect(within(fold).queryByText("Pretend copy 4")).toBeNull();
  });
});
