import Dexie from "dexie";
import { HubDB } from "../data/db";
import type { Item, Meeting } from "../domain/types";
import { FakeSyncServer } from "./fakeServer";
import { NEWER_TABLES, saveSyncSettings, syncOnce } from "./engine";

// Meetings (Phase 1) sync like every table, in plain JSON (the sync Worker reads them for Due); a
// server not yet updated holds them back without stopping other rows; an app version from before
// the table keeps them in quarantine and applies them once it updates.

const TOKEN = "f0f0".padEnd(64, "0"); // fake
const SERVER = "https://sync.example.test";
let n = 0;
const open: HubDB[] = [];
afterEach(async () => {
  for (const d of open.splice(0)) {
    d.close();
    await Dexie.delete(d.name);
  }
});

async function device() {
  const d = new HubDB(`meetings-sync-${++n}`);
  open.push(d);
  await saveSyncSettings(d, { serverUrl: SERVER, token: TOKEN });
  return d;
}

const meeting = (id: string, p: Partial<Meeting> = {}): Meeting => ({
  id, title: `Pretend ${id}`, date: "2026-11-26", start: "11:00", how: "in-person", areaId: "admin", status: "on", createdAt: "2026-11-25", ...p,
});
const task = (id: string): Item => ({
  id, kind: "task", title: `Pretend ${id}`, links: [], areaId: "art", priority: 2, status: "open", createdAt: "2026-11-25", touchedAt: "2026-11-25",
});

describe("meetings sync", () => {
  it("is a newer table (one probe row until the server takes it)", () => {
    expect(NEWER_TABLES).toContain("meetings");
  });

  it("a meeting typed on the Mac reaches the phone; edits and deletes follow", async () => {
    const server = new FakeSyncServer(TOKEN);
    const mac = await device();
    const phone = await device();
    await mac.meetings.add(meeting("m1"));
    expect(await mac.pending.get(["meetings", "m1"])).toBeTruthy();
    expect((await syncOnce({ db: mac, fetch: server.fetch })).kind).toBe("ok");
    expect(server.data("meetings", "m1")).toMatchObject({ title: "Pretend m1", start: "11:00" });
    expect((await syncOnce({ db: phone, fetch: server.fetch })).kind).toBe("ok");
    expect(await phone.meetings.get("m1")).toMatchObject({ title: "Pretend m1" });

    await phone.meetings.update("m1", { status: "deleted", deletedAt: "2026-11-25" });
    await syncOnce({ db: phone, fetch: server.fetch });
    await syncOnce({ db: mac, fetch: server.fetch });
    expect((await mac.meetings.get("m1"))!.status).toBe("deleted");
  });

  it("an invalid meeting is never stored", async () => {
    const mac = await device();
    await expect(mac.meetings.put(meeting("m1", { start: "9am" }))).rejects.toThrow(/could not be saved/);
    expect(await mac.meetings.count()).toBe(0);
  });

  it("before the Worker knows the table: held (one probe), everything else syncs; then it goes", async () => {
    let knows = false;
    const server = new FakeSyncServer(TOKEN, { reject: (c) => (c.table === "meetings" && !knows ? "bad_change" : undefined) });
    const mac = await device();
    await mac.meetings.bulkAdd([meeting("m1"), meeting("m2")]);
    await mac.items.add(task("a"));
    expect((await syncOnce({ db: mac, fetch: server.fetch })).kind).toBe("ok");
    expect(server.data("items", "a")).toBeTruthy();
    expect(await mac.pending.get(["meetings", "m1"])).toMatchObject({ table: "meetings" });
    expect(await mac.pending.filter((p) => p.stuck === true).count()).toBe(0);
    knows = true;
    expect((await syncOnce({ db: mac, fetch: server.fetch })).kind).toBe("ok");
    expect(server.data("meetings", "m2")).toBeTruthy();
  });

  it("an app version from before the table keeps the rows in quarantine and applies them after updating", async () => {
    const server = new FakeSyncServer(TOKEN);
    const phone = await device();
    const row = { ...meeting("m1"), updatedAt: 7 };
    await phone.quarantine.put({ table: "meetings", id: "m1", updatedAt: 7, data: row as never, reason: "unknown table", cursor: 0 });
    expect((await syncOnce({ db: phone, fetch: server.fetch })).kind).toBe("ok");
    expect(await phone.meetings.get("m1")).toMatchObject({ title: "Pretend m1", updatedAt: 7 });
  });

  it("a meeting from a later version this one can't read (a new area) waits in quarantine; sync goes on", async () => {
    const server = new FakeSyncServer(TOKEN);
    await server.fetch(`${SERVER}/v1/sync`, {
      method: "POST", headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({
        deviceId: "newer-device-1", cursor: 0,
        changes: [
          { table: "meetings", id: "later", updatedAt: 10, data: { ...meeting("later"), areaId: "gardening", updatedAt: 10 } },
          { table: "meetings", id: "ok", updatedAt: 11, data: { ...meeting("ok"), updatedAt: 11 } },
        ],
      }),
    });
    const phone = await device();
    expect((await syncOnce({ db: phone, fetch: server.fetch })).kind).toBe("ok");
    expect(await phone.meetings.get("ok")).toBeTruthy();
    expect(await phone.meetings.get("later")).toBeUndefined();
    expect(await phone.quarantine.get(["meetings", "later"])).toMatchObject({ id: "later" });
  });
});
