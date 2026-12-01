import Dexie from "dexie";
import { db as macDb, HubDB } from "../data/db";
import { cardTodos, createCard, getCard, reminderIdFor, setPostDate, setPostReminder } from "../data/repo";
import type { ContentCard } from "../domain/content";
import type { Item } from "../domain/types";
import { FakeSyncServer } from "./fakeServer";
import { NEWER_TABLES, saveSyncSettings, syncOnce } from "./engine";

// Content cards and the Reel Lab import sync like every table; a server not yet updated holds them
// back without stopping other rows; an app version from before the table keeps them in quarantine
// and applies them once it updates; a row of a kind only a later version knows waits in quarantine.
// Made-up data only.

const TOKEN = "c0c0".padEnd(64, "0"); // fake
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
  const d = new HubDB(`content-sync-${++n}`);
  open.push(d);
  await saveSyncSettings(d, { serverUrl: SERVER, token: TOKEN });
  return d;
}

const card = (id: string, p: Partial<ContentCard> = {}): ContentCard => ({
  id, kind: "card", status: "on", title: `Pretend ${id}`, stage: "idea", createdAt: "2026-12-01", ...p,
});
const task = (id: string, p: Partial<Item> = {}): Item => ({
  id, kind: "task", title: `Pretend ${id}`, links: [], areaId: "content", priority: 2, status: "open", createdAt: "2026-12-01", touchedAt: "2026-12-01", ...p,
});

describe("content sync", () => {
  it("is a newer table (one probe row until the server takes it)", () => {
    expect(NEWER_TABLES).toContain("content");
  });

  it("a card moved on the Mac reaches the phone, with its linked to-do", async () => {
    const server = new FakeSyncServer(TOKEN);
    const mac = await device();
    const phone = await device();
    await mac.content.add(card("c1", { stage: "filmed", postDate: "2026-12-04", postTime: "18:00" }));
    await mac.items.add(task("t1", { contentId: "c1" }));
    expect((await syncOnce({ db: mac, fetch: server.fetch })).kind).toBe("ok");
    expect(server.data("content", "c1")).toMatchObject({ stage: "filmed", postDate: "2026-12-04" });
    expect((await syncOnce({ db: phone, fetch: server.fetch })).kind).toBe("ok");
    expect(await phone.content.get("c1")).toMatchObject({ title: "Pretend c1", stage: "filmed" });
    expect(await phone.items.get("t1")).toMatchObject({ contentId: "c1" });

    await phone.content.put({ ...((await phone.content.get("c1")) as ContentCard), stage: "posted", postedOn: "2026-12-04" });
    await syncOnce({ db: phone, fetch: server.fetch });
    await syncOnce({ db: mac, fetch: server.fetch });
    expect(await mac.content.get("c1")).toMatchObject({ stage: "posted", postedOn: "2026-12-04" });
  });

  it("an invalid card is never stored", async () => {
    const mac = await device();
    await expect(mac.content.put(card("c1", { stage: "drafted" as never }))).rejects.toThrow(/could not be saved/);
    expect(await mac.content.count()).toBe(0);
  });

  it("before the Worker knows the table: held (one probe), everything else syncs; then it goes", async () => {
    let knows = false;
    const server = new FakeSyncServer(TOKEN, { reject: (c) => (c.table === "content" && !knows ? "bad_change" : undefined) });
    const mac = await device();
    await mac.content.bulkAdd([card("c1"), card("c2")]);
    await mac.items.add(task("a"));
    expect((await syncOnce({ db: mac, fetch: server.fetch })).kind).toBe("ok");
    expect(server.data("items", "a")).toBeTruthy();
    expect(await mac.pending.get(["content", "c1"])).toMatchObject({ table: "content" });
    expect(await mac.pending.filter((p) => p.stuck === true).count()).toBe(0);
    knows = true;
    expect((await syncOnce({ db: mac, fetch: server.fetch })).kind).toBe("ok");
    expect(server.data("content", "c2")).toBeTruthy();
  });

  it("an app version from before the table keeps the rows in quarantine and applies them after updating", async () => {
    const server = new FakeSyncServer(TOKEN);
    const phone = await device();
    const row = { ...card("c1"), updatedAt: 7 };
    await phone.quarantine.put({ table: "content", id: "c1", updatedAt: 7, data: row as never, reason: "unknown table", cursor: 0 });
    expect((await syncOnce({ db: phone, fetch: server.fetch })).kind).toBe("ok");
    expect(await phone.content.get("c1")).toMatchObject({ title: "Pretend c1", updatedAt: 7 });
  });

  it("a content row of a kind only a later version knows waits in quarantine; sync goes on", async () => {
    const server = new FakeSyncServer(TOKEN);
    await server.fetch(`${SERVER}/v1/sync`, {
      method: "POST", headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({
        deviceId: "newer-device-1", cursor: 0,
        changes: [
          { table: "content", id: "later", updatedAt: 10, data: { id: "later", kind: "series", createdAt: "2026-12-01", updatedAt: 10 } },
          { table: "content", id: "ok", updatedAt: 11, data: { ...card("ok"), updatedAt: 11 } },
        ],
      }),
    });
    const phone = await device();
    expect((await syncOnce({ db: phone, fetch: server.fetch })).kind).toBe("ok");
    expect(await phone.content.get("ok")).toBeTruthy();
    expect(await phone.content.get("later")).toBeUndefined();
    expect(await phone.quarantine.get(["content", "later"])).toMatchObject({ id: "later" });
  });

  describe("the post reminder across two devices (review I1)", () => {
    const today = "2026-12-01";
    beforeEach(async () => {
      await Promise.all([macDb.content.clear(), macDb.items.clear(), macDb.pending.clear(), macDb.quarantine.clear(), macDb.syncMeta.clear()]);
      await saveSyncSettings(macDb, { serverUrl: SERVER, token: TOKEN });
    });
    const posts = (rows: Item[], cardId: string) =>
      rows.filter((i) => i.contentId === cardId && i.title.startsWith("Post:") && (i.status === "open" || i.status === "done"));
    const tick = () => new Promise((r) => setTimeout(r, 5));

    it("the Mac's reminder survives the phone's newer edit of the card; on again and a new day never make a second", async () => {
      const server = new FakeSyncServer(TOKEN);
      const phone = await device();
      const c = await createCard({ title: "Pretend lamp" }, today);
      await syncOnce({ db: macDb, fetch: server.fetch });
      await syncOnce({ db: phone, fetch: server.fetch });

      // The Mac gives it a day (the reminder switches on by itself); before the Mac syncs, the phone
      // edits the same card (its older copy, no day), so the phone's card row is the newer one.
      await setPostDate(c.id, "2026-12-04", "18:00", today);
      await tick();
      await phone.content.put({ ...((await phone.content.get(c.id)) as ContentCard), notes: "Pretend note from the phone" });
      await syncOnce({ db: phone, fetch: server.fetch });
      await syncOnce({ db: macDb, fetch: server.fetch });
      await syncOnce({ db: phone, fetch: server.fetch });

      // Both devices: the phone's card won; exactly one reminder, still the card's (found by its id).
      expect(((await getCard(c.id)) as ContentCard).notes).toBe("Pretend note from the phone");
      for (const rows of [await macDb.items.toArray(), await phone.items.toArray()]) {
        expect(posts(rows, c.id).map((i) => i.id)).toEqual([reminderIdFor(c.id)]);
        expect(cardTodos(rows, (await getCard(c.id))!)).toEqual([]);
      }
      // Its day again on the Mac: the same reminder moves; "on" again makes no second one.
      await setPostDate(c.id, "2026-12-08", undefined, today);
      await setPostReminder(c.id, true, today);
      expect(posts(await macDb.items.toArray(), c.id)).toEqual([expect.objectContaining({ id: reminderIdFor(c.id), pinnedDate: "2026-12-08", status: "open" })]);
    });

    it("both devices switch it on before either syncs: one reminder row, never two", async () => {
      const server = new FakeSyncServer(TOKEN);
      const phone = await device();
      const c = await createCard({ title: "Pretend zine", postDate: "2026-12-04" }, today);
      await setPostReminder(c.id, false, today);
      await syncOnce({ db: macDb, fetch: server.fetch });
      await syncOnce({ db: phone, fetch: server.fetch });
      // The Mac switches it on through the app; the phone (another copy of the app) writes the same row.
      await setPostReminder(c.id, true, today);
      const mine = (await macDb.items.get(reminderIdFor(c.id)))!;
      const { updatedAt: _u, ...theirs } = mine;
      await tick();
      await phone.items.put({ ...theirs, touchedAt: today });
      await syncOnce({ db: macDb, fetch: server.fetch });
      await syncOnce({ db: phone, fetch: server.fetch });
      await syncOnce({ db: macDb, fetch: server.fetch });
      expect(posts(await macDb.items.toArray(), c.id)).toHaveLength(1);
      expect(posts(await phone.items.toArray(), c.id)).toHaveLength(1);
    });
  });
});
