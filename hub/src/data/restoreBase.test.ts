// Bug #50: restored to-dos and goals are merged with the server's newer copy after a Replace
// (restoreBase.ts, sync/engine.ts). Fictional words only; fake server only.

import Dexie from "dexie";
import { db, HubDB } from "./db";
import { exportBackup, restoreBackup } from "./backup";
import { createItem, updateItem } from "./repo";
import { joinNotes, mergeRestoredRow, readRestoreBase, RESTORE_BASE_META } from "./restoreBase";
import { FakeSyncServer } from "../sync/fakeServer";
import { saveSyncSettings, stopSyncing, syncOnce } from "../sync/engine";

describe("mergeRestoredRow: field by field against the backup's copy", () => {
  const base = { id: "t", title: "Pretend title", notes: "Pretend first", priority: 2, doneDates: ["2026-11-02"] };

  it("a field only the server changed comes from the server; one only she changed stays hers", () => {
    const local = { ...base, priority: 1 };
    const server = { ...base, notes: "Pretend newer" };
    expect(mergeRestoredRow(base, local, server)).toEqual({ ...base, priority: 1, notes: "Pretend newer" });
  });

  it("notes both changed keep both texts, hers first; a title both changed keeps hers", () => {
    const local = { ...base, title: "Pretend mine", notes: "Pretend mine" };
    const server = { ...base, title: "Pretend theirs", notes: "Pretend theirs" };
    expect(mergeRestoredRow(base, local, server)).toMatchObject({ title: "Pretend mine", notes: "Pretend mine\n\nPretend theirs" });
  });

  it("habit ticks both changed keep every day ticked on either", () => {
    const local = { ...base, doneDates: ["2026-11-02", "2026-11-05"] };
    const server = { ...base, doneDates: ["2026-11-02", "2026-11-04"] };
    expect(mergeRestoredRow(base, local, server).doneDates).toEqual(["2026-11-02", "2026-11-04", "2026-11-05"]);
  });

  it("a field the server added or removed follows the server when she didn't touch it", () => {
    const { notes: _n, ...noNotes } = base;
    expect(mergeRestoredRow(base, { ...base, priority: 3 }, { ...noNotes, due: "2026-12-01" })).toEqual({ ...noNotes, priority: 3, due: "2026-12-01" });
  });

  it("joinNotes keeps one copy when one text already holds the other", () => {
    expect(joinNotes("Pretend a", "Pretend a and more")).toBe("Pretend a and more");
    expect(joinNotes("Pretend a and more", "Pretend a")).toBe("Pretend a and more");
    expect(joinNotes("", "Pretend b")).toBe("Pretend b");
  });
});

describe("after a Replace, with sync", () => {
  const TOKEN = "7b5c".padEnd(64, "0"); // fake
  const SERVER = "https://sync.example.test";
  const TODAY = "2026-11-05";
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

  /** A task synced, backed up, changed on the server (`newer`), sync off, Replace with the backup. */
  async function replaced(newer: Record<string, unknown>) {
    const server = new FakeSyncServer(TOKEN);
    await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
    const { id } = await createItem({ kind: "task", title: "Pretend task", areaId: "writing", priority: 2, notes: "Pretend first notes" }, TODAY);
    await syncOnce({ db, fetch: server.fetch });
    const backup = JSON.parse(JSON.stringify(await exportBackup(TODAY)));
    await later();
    await updateItem(id, newer, TODAY);
    await syncOnce({ db, fetch: server.fetch });
    await stopSyncing(db);
    await restoreBackup(backup, "replace");
    await later();
    return { server, id };
  }
  async function phoneSees(server: FakeSyncServer, id: string) {
    const phone = new HubDB(`restore-base-phone-${Math.random()}`);
    open.push(phone);
    await saveSyncSettings(phone, { serverUrl: SERVER, token: TOKEN });
    await syncOnce({ db: phone, fetch: server.fetch });
    return phone.items.get(id);
  }

  it("the Replace keeps the backup's copy; the pull after it forgets it", async () => {
    const { server, id } = await replaced({ notes: "Pretend newer notes" });
    expect((await readRestoreBase(db))?.items[id]?.notes).toBe("Pretend first notes");
    await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
    await syncOnce({ db, fetch: server.fetch });
    expect(await db.syncMeta.get(RESTORE_BASE_META)).toBeUndefined();
  });

  it("not edited after the Replace: the server's newer copy simply wins (no merge, nothing sent back)", async () => {
    const { server, id } = await replaced({ notes: "Pretend newer notes" });
    await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
    await syncOnce({ db, fetch: server.fetch });
    expect((await db.items.get(id))?.notes).toBe("Pretend newer notes");
    expect(await db.pending.get(["items", id])).toBeUndefined();
  });

  it("a different field edited after the Replace: hers and the server's newer notes are both kept, everywhere", async () => {
    const { server, id } = await replaced({ notes: "Pretend newer notes" });
    await updateItem(id, { priority: 1 }, TODAY);
    await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
    await syncOnce({ db, fetch: server.fetch });
    expect(await db.items.get(id)).toMatchObject({ priority: 1, notes: "Pretend newer notes" });
    expect(await phoneSees(server, id)).toMatchObject({ priority: 1, notes: "Pretend newer notes" });
  });

  it("the server changed the priority, she the notes: both kept, everywhere", async () => {
    const { server, id } = await replaced({ priority: 3 });
    await updateItem(id, { notes: "Pretend notes after the restore" }, TODAY);
    await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
    await syncOnce({ db, fetch: server.fetch });
    expect(await phoneSees(server, id)).toMatchObject({ priority: 3, notes: "Pretend notes after the restore" });
  });
});
