// Bug #50 (housekeeping-1201 review I1–I3, R1–R6): after a Replace with an older backup, a to-do
// or goal she edits before sync is back must never overwrite the server's newer copy, lose either
// side's words, repeat text, or bring back something binned or emptied on another device.
// The fix (reports/restore-merge-50.md): restored rows are held (never sent) until this device's
// next full pull. When the server's copy is newer than the backup's AND she edited the row since
// the Replace, the server's row is kept exactly as it is and hers becomes an "Older copy from
// your backup" on this device, for her to use or remove. Nothing is merged.
// Two devices on one fake server: the Mac (the default db, repo functions) and a phone (its own
// database, written directly). Fictional words only; fake server only.

import Dexie from "dexie";
import { db, HubDB } from "../data/db";
import { exportBackup, restoreBackup } from "../data/backup";
import { createGoal, createItem, deleteItem, emptyBin, restoreFromBin, saveItemNotes, tickItem, updateGoal, updateItem } from "../data/repo";
import {
  applyRestoreCopy, COPIES_KEY, COPY_OVER_BIN, keepRestoreCopy, listRestoreCopies, readHeld, removeRestoreCopy, waitingForUpdate,
} from "../data/restoreCopies";
import { sweepRemovedPhotos, PHOTO_PURGE_GRACE_MS } from "../data/photoPurge";
import type { Goal, Item } from "../domain/types";
import { FakeSyncServer } from "./fakeServer";
import { saveSyncSettings, stopSyncing, syncOnce } from "./engine";

const TOKEN = "50ab".padEnd(64, "0"); // fake
const SERVER = "https://sync.example.test";
const TODAY = "2026-12-02";
const open: HubDB[] = [];
beforeEach(async () => {
  await Promise.all([db.journal.clear(), db.pending.clear(), db.syncMeta.clear(), db.quarantine.clear(), db.items.clear(), db.goals.clear(), db.files.clear()]);
});
afterEach(async () => {
  for (const d of open.splice(0)) {
    d.close();
    await Dexie.delete(d.name);
  }
});


const later = () => new Promise((r) => setTimeout(r, 5));
async function sync(d: HubDB, server: FakeSyncServer, fetch: typeof globalThis.fetch = server.fetch) {
  const out = await syncOnce({ db: d, fetch });
  expect(out.kind).toBe("ok");
}
const newPhone = async () => {
  const phone = new HubDB(`restore-hold-50-phone-${Math.random()}`);
  open.push(phone);
  await saveSyncSettings(phone, { serverUrl: SERVER, token: TOKEN });
  return phone;
};
/** A direct (tracked, freshly stamped) edit on the phone. */
async function phoneItem(phone: HubDB, id: string, patch: (i: Item) => Item) {
  const row = (await phone.items.get(id))!;
  await phone.items.put(patch(row));
}
async function phoneGoal(phone: HubDB, id: string, patch: (g: Goal) => Goal) {
  const row = (await phone.goals.get(id))!;
  await phone.goals.put(patch(row));
}
/** Every string anywhere in a value (to count repeated text). */
const strings = (v: unknown): string[] =>
  typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : [];
const count = (text: string, part: string) => text.split(part).length - 1;

/**
 * Backup on the Mac (both devices in step) → the phone changes the row (synced) → the Mac stops
 * syncing, Replaces with the backup, edits the row → sync back on, both devices sync.
 */
async function story(opts: {
  make: () => Promise<string>;
  phone?: (phone: HubDB, id: string) => Promise<void>;
  mac?: (id: string) => Promise<void>;
  server?: FakeSyncServer;
}) {
  const server = opts.server ?? new FakeSyncServer(TOKEN);
  await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
  const id = await opts.make();
  await sync(db, server);
  const phone = await newPhone();
  await sync(phone, server);
  const backup = JSON.parse(JSON.stringify(await exportBackup(TODAY)));
  await later();
  if (opts.phone) {
    await opts.phone(phone, id);
    await sync(phone, server);
  }
  await stopSyncing(db);
  await restoreBackup(backup, "replace");
  await later();
  if (opts.mac) await opts.mac(id);
  await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
  await sync(db, server);
  await sync(phone, server);
  return { server, phone, id };
}

const task = (notes?: string, title = "Pretend task") => async () =>
  (await createItem({ kind: "task", title, areaId: "writing", priority: 2, ...(notes ? { notes } : {}) }, TODAY)).id;
const goal = (notes: string) => async () =>
  (await createGoal({ title: "Pretend goal", areaId: "writing", kind: "practice", notes }, TODAY)).id;

describe("bug #50: an edit after a Replace never overwrites newer synced words", () => {
  it("R1: both sides add to the same notes: the phone's notes stay, hers are a copy, and no text appears twice", async () => {
    const BASE = "Shopping list: eggs, milk, flour.";
    const { server, phone, id } = await story({
      make: task(BASE),
      phone: (p, id) => phoneItem(p, id, (i) => ({ ...i, notes: `${BASE} Plus bread` })),
      mac: (id) => saveItemNotes(id, `${BASE} Plus jam`, TODAY),
    });
    for (const d of [db, phone]) expect((await d.items.get(id))?.notes).toBe(`${BASE} Plus bread`);
    expect(server.data("items", id)?.notes).toBe(`${BASE} Plus bread`);
    const copies = await listRestoreCopies(db);
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ table: "items", id, from: "backup" });
    expect((copies[0]!.row as Item).notes).toBe(`${BASE} Plus jam`);
    // No field anywhere holds the shared text twice.
    for (const s of strings([await db.items.get(id), await phone.items.get(id), server.data("items", id), copies])) {
      expect(count(s, BASE)).toBeLessThanOrEqual(1);
    }
    expect(await listRestoreCopies(phone)).toHaveLength(0); // the copy is on the device she edited
  });

  it("R2: a goal's 2,500-character notes edited on both sides: neither side's words are lost (no fallback)", async () => {
    const BASE = "Pretend goal page. ".repeat(132).slice(0, 2500);
    const { server, phone, id } = await story({
      make: goal(BASE),
      phone: (p, id) => phoneGoal(p, id, (g) => ({ ...g, notes: `${BASE} PHONE-WORDS` })),
      mac: (id) => updateGoal(id, { notes: `${BASE} MY-WORDS-AFTER-RESTORE` }, TODAY),
    });
    for (const d of [db, phone]) expect((await d.goals.get(id))?.notes).toBe(`${BASE} PHONE-WORDS`);
    expect(server.data("goals", id)?.notes).toBe(`${BASE} PHONE-WORDS`);
    const [copy] = await listRestoreCopies(db);
    expect((copy!.row as Goal).notes).toBe(`${BASE} MY-WORDS-AFTER-RESTORE`);
  });

  it("R3: both sides add a 'What I did' note: the phone's stays on every device, hers is in the copy", async () => {
    const { server, phone, id } = await story({
      make: task(),
      phone: (p, id) => phoneItem(p, id, (i) => ({ ...i, status: "done", completedAt: TODAY, did: [{ id: "did-phone", on: TODAY, note: "phone words" }] })),
      mac: (id) => updateItem(id, { status: "done", completedAt: TODAY, did: [{ id: "did-mac", on: TODAY, note: "mac words" }] }, TODAY),
    });
    for (const d of [db, phone]) expect((await d.items.get(id))?.did).toEqual([{ id: "did-phone", on: TODAY, note: "phone words" }]);
    expect(server.data("items", id)?.did).toEqual([{ id: "did-phone", on: TODAY, note: "phone words" }]);
    const [copy] = await listRestoreCopies(db);
    expect((copy!.row as Item).did).toEqual([{ id: "did-mac", on: TODAY, note: "mac words" }]);
  });

  it("R4: binned on the phone, ticked on the Mac after the Replace: it stays in the Bin everywhere", async () => {
    const { server, phone, id } = await story({
      make: task("Pretend notes"),
      phone: (p, id) => phoneItem(p, id, (i) => ({ ...i, status: "deleted", deletedAt: TODAY })),
      mac: (id) => tickItem(id, TODAY),
    });
    for (const d of [db, phone]) expect((await d.items.get(id))?.status).toBe("deleted");
    expect(server.data("items", id)?.status).toBe("deleted");
    const [copy] = await listRestoreCopies(db);
    expect((copy!.row as Item).status).toBe("done");
  });

  it("R5: emptied from the Bin on the phone, notes edited on the Mac: emptied everywhere, her notes kept in a copy", async () => {
    const { server, phone, id } = await story({
      make: task("Pretend old notes"),
      phone: async (p, id) => {
        await phoneItem(p, id, (i) => ({ ...i, status: "deleted", deletedAt: TODAY }));
        const i = (await p.items.get(id))!;
        await p.items.put({ id, kind: i.kind, title: "", links: [], areaId: i.areaId, priority: i.priority, status: "purged", createdAt: i.createdAt, touchedAt: TODAY });
      },
      mac: (id) => saveItemNotes(id, "Pretend words after the restore", TODAY),
    });
    for (const d of [db, phone]) {
      const row = (await d.items.get(id))!;
      expect(row.status).toBe("purged");
      expect(row.notes).toBeUndefined();
    }
    expect(server.data("items", id)?.status).toBe("purged");
    const [copy] = await listRestoreCopies(db);
    expect((copy!.row as Item).notes).toBe("Pretend words after the restore");
  });

  it("R6: emptied on the phone, renamed on the Mac: nothing comes back open, on any device or the server", async () => {
    const { server, phone, id } = await story({
      make: task("Pretend words she emptied"),
      phone: async (p, id) => {
        const i = (await p.items.get(id))!;
        await p.items.put({ id, kind: i.kind, title: "", links: [], areaId: i.areaId, priority: i.priority, status: "purged", createdAt: i.createdAt, touchedAt: TODAY });
      },
      mac: (id) => updateItem(id, { title: "Pretend new title" }, TODAY),
    });
    for (const d of [db, phone]) expect((await d.items.get(id))?.status).toBe("purged");
    const s = server.data("items", id)!;
    expect(s.status).toBe("purged");
    expect(JSON.stringify(s)).not.toContain("Pretend words she emptied");
    const [copy] = await listRestoreCopies(db);
    expect((copy!.row as Item).title).toBe("Pretend new title");
    // Sync again: still emptied (the copy is never sent by itself).
    await sync(db, server);
    await sync(phone, server);
    expect(server.data("items", id)?.status).toBe("purged");
  });

  it("the server unchanged since the backup: her edit is sent as usual, and no copy is made", async () => {
    const { server, phone, id } = await story({
      make: task("Pretend first notes"),
      mac: (id) => saveItemNotes(id, "Pretend notes after the restore", TODAY),
    });
    for (const d of [db, phone]) expect((await d.items.get(id))?.notes).toBe("Pretend notes after the restore");
    expect(server.data("items", id)?.notes).toBe("Pretend notes after the restore");
    expect(await listRestoreCopies(db)).toHaveLength(0);
    expect(await db.pending.count()).toBe(0);
  });

  it("restored but not edited, the server newer: the server's row wins as before, with no copy", async () => {
    const { phone, id } = await story({
      make: task("Pretend first notes"),
      phone: (p, id) => phoneItem(p, id, (i) => ({ ...i, notes: "Pretend newer notes" })),
    });
    for (const d of [db, phone]) expect((await d.items.get(id))?.notes).toBe("Pretend newer notes");
    expect(await listRestoreCopies(db)).toHaveLength(0);
  });

  it("the same edit on both sides: no copy (nothing of hers is missing)", async () => {
    const { phone, id } = await story({
      make: task("Pretend first notes"),
      phone: (p, id) => phoneItem(p, id, (i) => ({ ...i, notes: "Pretend same words", touchedAt: TODAY })),
      mac: (id) => saveItemNotes(id, "Pretend same words", TODAY),
    });
    for (const d of [db, phone]) expect((await d.items.get(id))?.notes).toBe("Pretend same words");
    expect(await listRestoreCopies(db)).toHaveLength(0);
  });

  it("a held row is never sent before its server copy has arrived (or the pull has ended), then is sent", async () => {
    const server = new FakeSyncServer(TOKEN, { pageSize: 1 });
    // Filler rows so the pull takes several pages.
    const { id } = await story({
      server,
      make: async () => {
        for (let n = 0; n < 4; n++) await createItem({ kind: "task", title: `Pretend filler ${n}`, areaId: "writing", priority: 2 }, TODAY);
        return task("Pretend first notes")();
      },
      mac: (id) => saveItemNotes(id, "Pretend notes after the restore", TODAY),
    });
    // The Mac's requests after the Replace (a Replace gives it a new device id): each restored row
    // goes only after the server's copy of it came back in a reply, or a reply ended the pull.
    const macId = server.syncRequests.find((r) => r.body?.changes.some((c) => c.id === id && c.data.notes === "Pretend notes after the restore"))?.body?.deviceId;
    expect(macId).toBeDefined();
    const macReqs = server.syncRequests.filter((r) => r.body?.deviceId === macId);
    expect(macReqs.length).toBeGreaterThan(2); // a paged pull
    const restored = new Set((await db.items.toArray()).map((i) => i.id));
    const arrived = new Set<string>();
    let lastPage = false;
    let sent = false;
    for (const r of macReqs) {
      for (const c of r.body!.changes) {
        if (restored.has(c.id)) expect(lastPage || arrived.has(c.id)).toBe(true);
        if (c.id === id) sent = true;
      }
      const reply = r.response as { hasMore?: boolean; changes?: { id: string }[] } | undefined;
      for (const c of reply?.changes ?? []) arrived.add(c.id);
      if (reply?.hasMore === false) lastPage = true;
    }
    expect(sent).toBe(true);
    expect(server.data("items", id)?.notes).toBe("Pretend notes after the restore");
  });

  it("a pull cut off part way: the hold stays, nothing held is sent, and the next sync settles it", async () => {
    const server = new FakeSyncServer(TOKEN, { pageSize: 1 });
    await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
    for (let n = 0; n < 4; n++) await createItem({ kind: "task", title: `Pretend filler ${n}`, areaId: "writing", priority: 2 }, TODAY);
    const id = await task("Pretend first notes")();
    await sync(db, server);
    const phone = await newPhone();
    await sync(phone, server);
    const backup = JSON.parse(JSON.stringify(await exportBackup(TODAY)));
    await later();
    await phoneItem(phone, id, (i) => ({ ...i, notes: "Pretend phone notes" }));
    await sync(phone, server);
    await stopSyncing(db);
    await restoreBackup(backup, "replace");
    await later();
    await saveItemNotes(id, "Pretend Mac notes", TODAY);
    await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
    let calls = 0;
    const cut: typeof fetch = async (input, init) => {
      if (++calls === 2) throw new TypeError("Failed to fetch");
      return server.fetch(input, init);
    };
    expect((await syncOnce({ db, fetch: cut })).kind).toBe("offline");
    expect(server.data("items", id)?.notes).toBe("Pretend phone notes");
    await sync(db, server);
    await sync(phone, server);
    for (const d of [db, phone]) expect((await d.items.get(id))?.notes).toBe("Pretend phone notes");
    expect(server.data("items", id)?.notes).toBe("Pretend phone notes");
    const [copy] = await listRestoreCopies(db);
    expect((copy!.row as Item).notes).toBe("Pretend Mac notes");
  });

  it("a row restored here that the server never had is sent once the pull is in (her edit too)", async () => {
    // Made and backed up with sync never set up; Replaced and edited; then sync is set up.
    const id = await task("Pretend first notes")();
    const backup = JSON.parse(JSON.stringify(await exportBackup(TODAY)));
    await restoreBackup(backup, "replace");
    await later();
    await saveItemNotes(id, "Pretend notes after the restore", TODAY);
    const server = new FakeSyncServer(TOKEN);
    await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
    await sync(db, server);
    expect(server.data("items", id)?.notes).toBe("Pretend notes after the restore");
    expect(await listRestoreCopies(db)).toHaveLength(0);
  });

  it("the server's copy can't be read by this version yet: the row stays held and unsent, then is settled after the update", async () => {
    const server = new FakeSyncServer(TOKEN);
    const { id } = await story({
      server,
      make: task("Pretend first notes"),
      phone: async (_p, id) => {
        // A newer app version's row (an area this version doesn't have), straight to the server.
        const data = { ...server.data("items", id)!, areaId: "pretend-future-area", notes: "Pretend future notes", updatedAt: Date.now() };
        const res = await server.fetch(`${SERVER}/v1/sync`, {
          method: "POST",
          headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
          body: JSON.stringify({ deviceId: "pretend-newer-phone", cursor: 0, changes: [{ table: "items", id, updatedAt: data.updatedAt, data }] }),
        });
        expect(res.status).toBe(200);
      },
      mac: (id) => saveItemNotes(id, "Pretend Mac notes", TODAY),
    });
    // Held: not sent over the newer row, no copy yet; the Mac keeps her words here.
    expect(server.data("items", id)?.notes).toBe("Pretend future notes");
    expect((await db.items.get(id))?.notes).toBe("Pretend Mac notes");
    expect(await listRestoreCopies(db)).toHaveLength(0);
    await sync(db, server);
    expect(server.data("items", id)?.notes).toBe("Pretend future notes");
    // "The update": this version can now read the held row (its area made readable here).
    const q = (await db.quarantine.get(["items", id]))!;
    await db.quarantine.put({ ...q, data: { ...q.data, areaId: "writing" } });
    await sync(db, server);
    expect((await db.items.get(id))?.notes).toBe("Pretend future notes");
    const [copy] = await listRestoreCopies(db);
    expect((copy!.row as Item).notes).toBe("Pretend Mac notes");
    expect(server.data("items", id)?.notes).toBe("Pretend future notes");
  });
});

describe("choosing a copy", () => {
  async function r1() {
    return story({
      make: task("Pretend base."),
      phone: (p, id) => phoneItem(p, id, (i) => ({ ...i, notes: "Pretend base. Phone words" })),
      mac: (id) => saveItemNotes(id, "Pretend base. Mac words", TODAY),
    });
  }

  it("Use this copy: her copy becomes the to-do on every device, and the version it replaced is kept as a copy", async () => {
    const { server, phone, id } = await r1();
    const [copy] = await listRestoreCopies(db);
    await applyRestoreCopy(copy!.key);
    expect((await db.items.get(id))?.notes).toBe("Pretend base. Mac words");
    const after = await listRestoreCopies(db);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id, from: "replaced" });
    expect((after[0]!.row as Item).notes).toBe("Pretend base. Phone words");
    await sync(db, server);
    await sync(phone, server);
    for (const d of [db, phone]) expect((await d.items.get(id))?.notes).toBe("Pretend base. Mac words");
  });

  it("Remove this copy: the copy goes and the to-do is unchanged", async () => {
    const { id } = await r1();
    const [copy] = await listRestoreCopies(db);
    await removeRestoreCopy(copy!.key);
    expect(await listRestoreCopies(db)).toHaveLength(0);
    expect((await db.items.get(id))?.notes).toBe("Pretend base. Phone words");
  });

  it("Remove this copy: a picture only that copy showed goes through the normal sweep (I1, m2)", async () => {
    const pic = "pretend-pic-1";
    await db.files.put({ id: pic, mime: "image/png", data: "iVBORw0KGgo=", width: 1, height: 1, createdAt: TODAY });
    const { id } = await story({
      make: task("Pretend base."),
      phone: (p, id) => phoneItem(p, id, (i) => ({ ...i, notes: "Pretend base. Phone words" })),
      mac: (id) => saveItemNotes(id, `Pretend base.\n![](file:${pic})`, TODAY),
    });
    const [copy] = await listRestoreCopies(db);
    expect(copy?.id).toBe(id);
    await removeRestoreCopy(copy!.key);
    await sweepRemovedPhotos(Date.now() + PHOTO_PURGE_GRACE_MS + 1);
    expect((await db.files.get(pic))?.status).toBe("purged");
  });
});

// ---- Fix round 1 (restore-merge-50-review.md I1–I4, S1–S4, m1) -------------------------------

const PIC = "pretend-pic-r1";
const pictureRow = { id: PIC, mime: "image/png" as const, data: "iVBORw0KGgo=", width: 1, height: 1, createdAt: TODAY };
const emptiedPicture = { id: PIC, mime: "image/png" as const, data: "", width: 0, height: 0, createdAt: TODAY, status: "purged" as const };
const tombstone = (i: Item): Item => ({ id: i.id, kind: i.kind, title: "", links: [], areaId: i.areaId, priority: i.priority, status: "purged", createdAt: i.createdAt, touchedAt: TODAY });

describe("fix round 1", () => {
  it("S1 (I1): a picture emptied on the phone is never put back or re-sent because a copy on the Mac shows it", async () => {
    const { server, phone, id } = await story({
      make: async () => {
        await db.files.put(pictureRow);
        return task(`Pretend notes\n![](file:${PIC})`)();
      },
      phone: async (p, id) => {
        await p.items.put(tombstone((await p.items.get(id))!));
        await p.files.put(emptiedPicture);
      },
      mac: (id) => saveItemNotes(id, `Pretend notes after the restore\n![](file:${PIC})`, TODAY),
    });
    expect((await listRestoreCopies(db))[0]?.id).toBe(id);
    await sync(db, server);
    await sync(phone, server);
    for (const d of [db, phone]) {
      expect((await d.items.get(id))?.status).toBe("purged");
      expect((await d.files.get(PIC))?.status).toBe("purged");
      expect((await d.files.get(PIC))?.data).toBe("");
    }
    expect(server.data("files", PIC)).toMatchObject({ status: "purged", data: "" });
  });

  it("S2 (I2): Empty Bin on the Mac removes the to-do's copies, and their picture goes through the normal purge", async () => {
    const { server, phone, id } = await story({
      make: task("Pretend base."),
      phone: (p, id) => phoneItem(p, id, (i) => ({ ...i, notes: "Pretend base. Phone words" })),
      mac: async (id) => {
        await db.files.put(pictureRow);
        await saveItemNotes(id, `Pretend base. Mac words\n![](file:${PIC})`, TODAY);
      },
    });
    expect(await listRestoreCopies(db)).toHaveLength(1);
    await deleteItem(id, TODAY);
    await emptyBin(TODAY);
    expect(await listRestoreCopies(db)).toHaveLength(0);
    expect(JSON.stringify((await db.syncMeta.get(COPIES_KEY))?.value ?? null)).not.toContain("Mac words");
    expect((await db.files.get(PIC))?.status).toBe("purged");
    await sync(db, server);
    await sync(phone, server);
    expect(server.data("items", id)?.status).toBe("purged");
    expect(server.data("files", PIC)).toMatchObject({ status: "purged", data: "" });
  });

  it("S3 (I3): Use this copy never brings back a to-do emptied on another device", async () => {
    const { server, phone, id } = await story({
      make: task("Pretend words she emptied"),
      phone: async (p, id) => void (await p.items.put(tombstone((await p.items.get(id))!))),
      mac: (id) => updateItem(id, { title: "Pretend new title" }, TODAY),
    });
    const [copy] = await listRestoreCopies(db);
    await expect(applyRestoreCopy(copy!.key)).rejects.toThrow(COPY_OVER_BIN);
    expect((await db.items.get(id))?.status).toBe("purged");
    expect(await listRestoreCopies(db)).toHaveLength(1); // nothing changed, no "replaced" tombstone copy
    await sync(db, server);
    await sync(phone, server);
    expect((await phone.items.get(id))?.status).toBe("purged");
    expect(server.data("items", id)?.status).toBe("purged");
  });

  it("I3: Use this copy over a binned to-do is refused; after Restore from Bin it works", async () => {
    const { server, phone, id } = await story({
      make: task("Pretend notes"),
      phone: (p, id) => phoneItem(p, id, (i) => ({ ...i, status: "deleted", deletedAt: TODAY })),
      mac: (id) => saveItemNotes(id, "Pretend Mac words", TODAY),
    });
    const [copy] = await listRestoreCopies(db);
    await expect(applyRestoreCopy(copy!.key)).rejects.toThrow(COPY_OVER_BIN);
    await sync(db, server);
    expect(server.data("items", id)?.status).toBe("deleted");
    await restoreFromBin(id, TODAY);
    await applyRestoreCopy(copy!.key);
    await sync(db, server);
    await sync(phone, server);
    for (const d of [db, phone]) expect((await d.items.get(id))?.notes).toBe("Pretend Mac words");
  });

  it("S4 (I4): a stale quarantined copy (older than the backup) never settles a held row: the phone's words stay", async () => {
    const server = new FakeSyncServer(TOKEN);
    const { phone, id } = await story({
      server,
      make: task("Pretend first notes"),
      phone: (p, id) => phoneItem(p, id, (i) => ({ ...i, notes: "Pretend phone words" })),
      mac: async (id) => {
        // A stale row from long ago, readable now ("after the update"), older than the backup.
        const row = (await db.items.get(id))!;
        await db.quarantine.put({ table: "items", id, updatedAt: 5, data: { ...row, notes: "Pretend stale words", updatedAt: 5 }, reason: "old", cursor: 1 });
        await saveItemNotes(id, "Pretend Mac words", TODAY);
      },
    });
    for (const d of [db, phone]) expect((await d.items.get(id))?.notes).toBe("Pretend phone words");
    expect(server.data("items", id)?.notes).toBe("Pretend phone words");
    const [copy] = await listRestoreCopies(db);
    expect((copy!.row as Item).notes).toBe("Pretend Mac words");
  });

  it("I4: a stale quarantined copy never holds a row forever: the server never had it, so it is sent once the pull ends", async () => {
    const id = await task("Pretend first notes")();
    const backup = JSON.parse(JSON.stringify(await exportBackup(TODAY)));
    await restoreBackup(backup, "replace");
    const row = (await db.items.get(id))!;
    await db.quarantine.put({ table: "items", id, updatedAt: 5, data: { ...row, areaId: "pretend-future-area", updatedAt: 5 }, reason: "old", cursor: 1 });
    await later();
    await saveItemNotes(id, "Pretend notes after the restore", TODAY);
    const server = new FakeSyncServer(TOKEN);
    await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
    await sync(db, server);
    expect(server.data("items", id)?.notes).toBe("Pretend notes after the restore");
    expect(await readHeld(db)).toBeNull();
  });

  /** The phone, on a newer build, writes a row this version can't read straight to the server. */
  async function newerPhone(server: FakeSyncServer, id: string, patch: Record<string, unknown>) {
    const data = { ...server.data("items", id)!, areaId: "pretend-future-area", ...patch, updatedAt: Date.now() };
    const res = await server.fetch(`${SERVER}/v1/sync`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId: "pretend-newer-phone", cursor: 0, changes: [{ table: "items", id, updatedAt: data.updatedAt, data }] }),
    });
    expect(res.status).toBe(200);
  }
  /** "The update": this version can now read the held row (its area made readable here). */
  async function update(id: string) {
    const q = (await db.quarantine.get(["items", id]))!;
    await db.quarantine.put({ ...q, data: { ...q.data, areaId: "writing" } });
  }

  it("C1 (W1): the phone's unreadable edit is NEWER than hers: the row waits (never sent), and after the update hers is a copy", async () => {
    const server = new FakeSyncServer(TOKEN);
    await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
    const id = await task("Pretend first notes")();
    await sync(db, server);
    const backup = JSON.parse(JSON.stringify(await exportBackup(TODAY)));
    await stopSyncing(db);
    await restoreBackup(backup, "replace");
    await later();
    await saveItemNotes(id, "Pretend Mac words", TODAY); // hers first...
    await later();
    await newerPhone(server, id, { notes: "Pretend newer phone words" }); // ...then the phone's, newer
    await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
    await sync(db, server);
    await sync(db, server);
    expect(await waitingForUpdate(db)).toEqual([{ table: "items", id }]);
    expect((await db.pending.get(["items", id]))?.stuck).toBeUndefined(); // waiting, never stuck
    expect(server.data("items", id)?.notes).toBe("Pretend newer phone words"); // never sent over it
    expect(JSON.stringify(server.requests.map((r) => r.body))).not.toContain("Pretend Mac words");
    await update(id);
    await sync(db, server);
    expect((await db.items.get(id))?.notes).toBe("Pretend newer phone words");
    expect(server.data("items", id)?.notes).toBe("Pretend newer phone words");
    const [copy] = await listRestoreCopies(db);
    expect((copy!.row as Item).notes).toBe("Pretend Mac words");
    expect(await waitingForUpdate(db)).toEqual([]);
  });

  it("I1 (W2): the phone (newer build) binned it: the row waits, and after the update it stays in the Bin, hers a copy", async () => {
    const server = new FakeSyncServer(TOKEN);
    const { phone, id } = await story({
      server,
      make: task("Pretend first notes"),
      phone: (_p, id) => newerPhone(server, id, { status: "deleted", deletedAt: TODAY }),
      mac: (id) => saveItemNotes(id, "Pretend Mac words", TODAY),
    });
    await sync(db, server);
    expect(await waitingForUpdate(db)).toEqual([{ table: "items", id }]);
    expect(server.data("items", id)?.status).toBe("deleted");
    await update(id);
    await sync(db, server);
    expect((await db.items.get(id))?.status).toBe("deleted");
    expect(server.data("items", id)?.status).toBe("deleted");
    expect(server.data("items", id)?.notes).not.toBe("Pretend Mac words");
    await sync(phone, server);
    expect(JSON.stringify(await phone.items.get(id))).not.toContain("Pretend Mac words");
    const [copy] = await listRestoreCopies(db);
    expect((copy!.row as Item).notes).toBe("Pretend Mac words");
  });

  it("rm1: a restored row she never edited, whose server copy can't be read: no waiting note; released, the server's copy wins as usual", async () => {
    const server = new FakeSyncServer(TOKEN);
    const { id } = await story({
      server,
      make: task("Pretend first notes"),
      phone: (_p, id) => newerPhone(server, id, { notes: "Pretend future notes" }),
    });
    expect(await waitingForUpdate(db)).toEqual([]);
    expect(await readHeld(db)).toBeNull();
    await sync(db, server);
    expect(server.data("items", id)?.notes).toBe("Pretend future notes");
    await update(id);
    await sync(db, server);
    expect((await db.items.get(id))?.notes).toBe("Pretend future notes");
    expect(await listRestoreCopies(db)).toHaveLength(0);
  });

  it("C2: copies never expire: one kept 40 days ago is still shown and still stored after other copies change", async () => {
    const row = (await db.items.get(await task("Pretend notes")()))!;
    const old = Date.now() - 40 * 24 * 60 * 60 * 1000;
    await db.syncMeta.put({
      key: COPIES_KEY,
      value: [
        { key: "pretend-old", table: "items", id: row.id, row: { ...row, notes: "Pretend old copy" }, keptAt: old, from: "backup" },
        { key: "pretend-new", table: "items", id: row.id, row: { ...row, notes: "Pretend new copy" }, keptAt: Date.now(), from: "backup" },
      ],
    });
    expect((await listRestoreCopies(db)).map((c) => c.key)).toEqual(["pretend-old", "pretend-new"]);
    await removeRestoreCopy("pretend-new");
    await db.transaction("rw", db.syncMeta, () => keepRestoreCopy(db, { table: "items", id: row.id, row: { ...row, notes: "Pretend newest" }, from: "backup" }));
    expect((await listRestoreCopies(db)).map((c) => (c.row as Item).notes)).toEqual(["Pretend old copy", "Pretend newest"]);
  });

  it("I2: no cap: every copy of a row is kept (five kept, five there)", async () => {
    const row = (await db.items.get(await task("Pretend notes")()))!;
    for (let n = 0; n < 5; n++) {
      await db.transaction("rw", db.syncMeta, () => keepRestoreCopy(db, { table: "items", id: row.id, row: { ...row, notes: `Pretend copy ${n}` }, from: "backup" }));
    }
    expect((await listRestoreCopies(db)).map((c) => (c.row as Item).notes)).toEqual([0, 1, 2, 3, 4].map((n) => `Pretend copy ${n}`));
  });

  it("I2 (X2): four Replace + edit rounds on one to-do: all four of her versions are kept", async () => {
    const server = new FakeSyncServer(TOKEN);
    await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
    const id = await task("Pretend first notes")();
    await sync(db, server);
    const phone = await newPhone();
    await sync(phone, server);
    for (let n = 1; n <= 4; n++) {
      const backup = JSON.parse(JSON.stringify(await exportBackup(TODAY)));
      await later();
      await phoneItem(phone, id, (i) => ({ ...i, notes: `Pretend phone ${n}` }));
      await sync(phone, server);
      await stopSyncing(db);
      await restoreBackup(backup, "replace");
      await later();
      await saveItemNotes(id, `Pretend Mac ${n}`, TODAY);
      await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
      await sync(db, server);
    }
    const notes = (await listRestoreCopies(db)).map((c) => (c.row as Item).notes);
    for (let n = 1; n <= 4; n++) expect(notes).toContain(`Pretend Mac ${n}`);
  });
});
