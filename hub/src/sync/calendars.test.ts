import Dexie from "dexie";
import { GOOD_MEETSRC, SRC_ID } from "../../../sync/shared/meetsrcRows";
import { GOOD_SUGGESTION } from "../../../sync/shared/suggestionRows";
import { keepOwnStamps } from "../data/changeTracking";
import { HubDB } from "../data/db";
import type { Meeting, MeetSrc, Suggestion } from "../domain/types";
import { FakeSyncServer } from "./fakeServer";
import { NEWER_TABLES, saveSyncSettings, syncOnce } from "./engine";

// Meetings Phase 2: calendar copies and suggestions sync like every table. Only the Mac writes
// calendar copies; the meeting it makes for an event is stamped 1, so her own edit (on any device,
// before or after) always wins; one event is one meeting everywhere. Made-up data only.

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
  const d = new HubDB(`calendars-sync-${++n}`);
  open.push(d);
  await saveSyncSettings(d, { serverUrl: SERVER, token: TOKEN });
  return d;
}

const MID = `m-${SRC_ID}`;
const stub = { id: MID, src: { table: "meetsrc" as const, id: SRC_ID }, areaId: "admin", status: "on", createdAt: "2026-12-01", updatedAt: 1 } as unknown as Meeting;
/** What the Mac does for a new event: the copy as usual, the meeting only if absent, stamped 1. */
async function macImports(mac: HubDB, src: MeetSrc = GOOD_MEETSRC as unknown as MeetSrc) {
  const { updatedAt: _u, ...copy } = src;
  await mac.meetsrc.put(copy as MeetSrc);
  await mac.transaction("rw", mac.meetings, async () => {
    keepOwnStamps();
    if (!(await mac.meetings.get(MID))) await mac.meetings.add(stub);
  });
}

describe("calendar copies and suggestions sync", () => {
  it("are newer tables (one probe row until the server takes them)", () => {
    expect(NEWER_TABLES).toEqual(expect.arrayContaining(["meetsrc", "suggestions"]));
  });

  it("an event imported on the Mac reaches the phone: its copy and its meeting", async () => {
    const server = new FakeSyncServer(TOKEN);
    const mac = await device();
    const phone = await device();
    await macImports(mac);
    expect((await syncOnce({ db: mac, fetch: server.fetch })).kind).toBe("ok");
    expect((await syncOnce({ db: phone, fetch: server.fetch })).kind).toBe("ok");
    expect(await phone.meetsrc.get(SRC_ID)).toMatchObject({ title: "Pretend check-up" });
    expect(await phone.meetings.get(MID)).toMatchObject({ src: { id: SRC_ID }, updatedAt: 1 });
  });

  it("her edit on the phone is never overwritten by the Mac making the meeting again (before or after it syncs)", async () => {
    const server = new FakeSyncServer(TOKEN);
    const mac = await device();
    const phone = await device();
    await macImports(mac);
    await syncOnce({ db: mac, fetch: server.fetch });
    await syncOnce({ db: phone, fetch: server.fetch });
    await phone.meetings.put({ ...(await phone.meetings.get(MID))!, place: "Side door", travelMin: 35 });
    await syncOnce({ db: phone, fetch: server.fetch });
    // A fresh Mac (reinstalled) makes the meeting again before it has pulled anything.
    const mac2 = await device();
    await macImports(mac2);
    await syncOnce({ db: mac2, fetch: server.fetch });
    expect(server.data("meetings", MID)).toMatchObject({ place: "Side door", travelMin: 35 });
    expect(await mac2.meetings.get(MID)).toMatchObject({ place: "Side door" });
  });

  it("the calendar changing the event never touches her meeting row", async () => {
    const server = new FakeSyncServer(TOKEN);
    const mac = await device();
    const phone = await device();
    await macImports(mac);
    await syncOnce({ db: mac, fetch: server.fetch });
    await syncOnce({ db: phone, fetch: server.fetch });
    await phone.meetings.put({ ...(await phone.meetings.get(MID))!, title: "Mine" });
    await syncOnce({ db: phone, fetch: server.fetch });
    await macImports(mac, { ...(GOOD_MEETSRC as unknown as MeetSrc), startsAt: "2026-12-03T12:00:00-05:00" });
    await syncOnce({ db: mac, fetch: server.fetch });
    await syncOnce({ db: phone, fetch: server.fetch });
    expect(await phone.meetings.get(MID)).toMatchObject({ title: "Mine" });
    expect(await phone.meetsrc.get(SRC_ID)).toMatchObject({ startsAt: "2026-12-03T12:00:00-05:00" });
  });

  it("a suggestion dismissed on the phone stays dismissed when the Mac sees the invite again", async () => {
    const server = new FakeSyncServer(TOKEN);
    const mac = await device();
    const phone = await device();
    const sug = GOOD_SUGGESTION as unknown as Suggestion;
    await mac.transaction("rw", mac.suggestions, async () => {
      keepOwnStamps();
      await mac.suggestions.add({ ...sug, updatedAt: 1 });
    });
    await syncOnce({ db: mac, fetch: server.fetch });
    await syncOnce({ db: phone, fetch: server.fetch });
    await phone.suggestions.put({ ...(await phone.suggestions.get(sug.id))!, status: "dismissed", decidedAt: "2026-12-01" });
    await syncOnce({ db: phone, fetch: server.fetch });
    const mac2 = await device();
    await mac2.transaction("rw", mac2.suggestions, async () => {
      keepOwnStamps();
      await mac2.suggestions.add({ ...sug, updatedAt: 1 });
    });
    await syncOnce({ db: mac2, fetch: server.fetch });
    expect(server.data("suggestions", sug.id)).toMatchObject({ status: "dismissed" });
    expect(await mac2.suggestions.get(sug.id)).toMatchObject({ status: "dismissed" });
  });

  it("before the Worker is updated (it refuses the new tables and title-less imported meetings, like the real old one): held, nothing stuck, everything else syncs (review I4)", async () => {
    let knows = false;
    const oldWorker = (c: { table: string; data: Record<string, unknown> }) =>
      !knows && (c.table === "meetsrc" || c.table === "suggestions" || (c.table === "meetings" && typeof c.data.title !== "string")) ? "bad_change" : undefined;
    const server = new FakeSyncServer(TOKEN, { reject: oldWorker });
    const mac = await device();
    await macImports(mac);
    // 150 imported meetings (a busy calendar), a typed meeting and a to-do.
    await mac.transaction("rw", mac.meetings, async () => {
      keepOwnStamps();
      await mac.meetings.bulkAdd(Array.from({ length: 150 }, (_, i) => ({ ...stub, id: `m-ek-${String(i).padStart(32, "0")}`, src: { table: "meetsrc" as const, id: `ek-${String(i).padStart(32, "0")}` } })));
    });
    await mac.meetings.add({ id: "typed", title: "Pretend typed", date: "2026-12-03", start: "09:00", how: "call", areaId: "admin", status: "on", createdAt: "2026-12-01" } as Meeting);
    await mac.items.add({ id: "todo", kind: "task", title: "Pretend to-do", links: [], areaId: "art", priority: 2, status: "open", createdAt: "2026-12-01", touchedAt: "2026-12-01" } as never);
    const before = server.requests.length;
    expect((await syncOnce({ db: mac, fetch: server.fetch })).kind).toBe("ok");
    expect(server.requests.length - before).toBeLessThan(10); // never a search through 150 rows
    expect(server.data("meetings", "typed")).toBeTruthy();
    expect(server.data("items", "todo")).toBeTruthy();
    expect(server.data("meetings", MID)).toBeUndefined();
    expect(await mac.pending.filter((p) => p.stuck === true).count()).toBe(0);
    expect(await mac.pending.get(["meetings", MID])).toBeTruthy();
    // A second run asks once more, then carries on.
    const again = server.requests.length;
    expect((await syncOnce({ db: mac, fetch: server.fetch })).kind).toBe("ok");
    expect(server.requests.length - again).toBeLessThan(6);
    knows = true;
    expect((await syncOnce({ db: mac, fetch: server.fetch })).kind).toBe("ok");
    expect(server.data("meetsrc", SRC_ID)).toBeTruthy();
    expect(server.data("meetings", MID)).toBeTruthy();
    expect(await mac.pending.count()).toBe(0);
  });

  it("an app version from before the tables keeps the rows in quarantine and applies them after updating", async () => {
    const server = new FakeSyncServer(TOKEN);
    const phone = await device();
    await phone.quarantine.put({ table: "meetsrc", id: SRC_ID, updatedAt: 7, data: { ...GOOD_MEETSRC, updatedAt: 7 } as never, reason: "unknown table", cursor: 0 });
    expect((await syncOnce({ db: phone, fetch: server.fetch })).kind).toBe("ok");
    expect(await phone.meetsrc.get(SRC_ID)).toMatchObject({ title: "Pretend check-up", updatedAt: 7 });
  });
});
