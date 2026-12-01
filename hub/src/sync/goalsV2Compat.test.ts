import Dexie from "dexie";
import { HubDB } from "../data/db";
import type { Goal, Item } from "../domain/types";
import { FakeSyncServer } from "./fakeServer";
import { saveSyncSettings, syncOnce } from "./engine";
import { addEarned, migrateGoalsV2, readEarned, readGoalsStart } from "../data/goalsV2Repo";

// Goals v2 and sync (made-up data): dreams and the new goal fields travel between devices; an app
// version from before goals v2 keeps a dream in quarantine (its validator refuses the kind), keeps the
// new fields on a goal it edits (it spreads rows when it writes), and applies the dream once updated.

/** While on, this device's validators are the ones before goals v2: a dream's kind is refused. */
const older = vi.hoisted(() => ({ on: false }));
vi.mock("../data/validate", async (orig) => {
  const real = await orig<typeof import("../data/validate")>();
  return { ...real, validGoal: (r: unknown) => !(older.on && (r as { kind?: string })?.kind === "dream") && real.validGoal(r) };
});
vi.mock("../reminders/duePrefs", async (orig) => {
  const real = await orig<typeof import("../reminders/duePrefs")>();
  return { ...real, validPrefs: (r: unknown) => !(older.on && String((r as { id?: string })?.id).startsWith("goals-v2:")) && real.validPrefs(r) };
});

const TOKEN = "f0f0".padEnd(64, "0"); // fake
const SERVER = "https://sync.example.test";
let n = 0;
const open: HubDB[] = [];
afterEach(async () => {
  older.on = false;
  for (const d of open.splice(0)) {
    d.close();
    await Dexie.delete(d.name);
  }
});
async function device() {
  const d = new HubDB(`goals-v2-sync-${++n}`);
  open.push(d);
  await saveSyncSettings(d, { serverUrl: SERVER, token: TOKEN });
  return d;
}

const dream = { id: "d1", kind: "dream", title: "Pretend dream", why: "x", areaId: "mind", milestones: [], createdAt: "2026-11-30" } as unknown as Goal;
const goal: Goal = {
  id: "g1", title: "Pretend goal", areaId: "writing", kind: "finite", deadline: "2028-04-19", milestones: [], createdAt: "2026-11-30",
  dreamId: "d1", focus: 1, ifThen: [{ id: "p", if: "a", then: "b" }], checkpoints: [{ id: "c", by: "2026-12-31", target: 3 }],
  measure: { unit: "pages", target: 10, log: [{ on: "2026-11-30", value: 2 }] }, journalLinks: [{ id: "j", source: "checkin", perWeek: 3 }],
};
const habit: Item = {
  id: "h1", kind: "task", title: "Pretend habit", links: [], areaId: "writing", priority: 2, status: "open", recur: ["mon"],
  after: "feed the pretend cat", createdAt: "2026-11-30", touchedAt: "2026-11-30",
};

describe("goals v2 sync", () => {
  it("dreams, the new goal fields, a link and the settings rows reach the other device as they were", async () => {
    const server = new FakeSyncServer(TOKEN);
    const mac = await device();
    const phone = await device();
    await mac.goals.bulkAdd([dream, goal]);
    await mac.items.add(habit);
    await mac.prefs.put({ id: "goals-v2:start", month: "2026-11" } as never);
    await syncOnce({ db: mac, fetch: server.fetch });
    await syncOnce({ db: phone, fetch: server.fetch });
    expect(await phone.goals.get("d1")).toMatchObject({ kind: "dream", title: "Pretend dream" });
    const { updatedAt: _u, ...got } = (await phone.goals.get("g1"))!;
    expect(got).toEqual(goal);
    expect(await phone.prefs.get("goals-v2:start")).toMatchObject({ month: "2026-11" });

    await phone.items.update("h1", { goalId: "g1" });
    await syncOnce({ db: phone, fetch: server.fetch });
    await syncOnce({ db: mac, fetch: server.fetch });
    expect(await mac.items.get("h1")).toMatchObject({ goalId: "g1", after: "feed the pretend cat" });
  });

  it("an older version quarantines the dream and settings, keeps the new fields when it edits the goal, and applies all after updating", async () => {
    const server = new FakeSyncServer(TOKEN);
    const mac = await device();
    await mac.goals.bulkAdd([dream, goal]);
    await mac.prefs.put({ id: "goals-v2:setup", doneOn: "2026-11-30" } as never);
    await syncOnce({ db: mac, fetch: server.fetch });

    older.on = true;
    const old = await device();
    expect((await syncOnce({ db: old, fetch: server.fetch })).kind).toBe("ok");
    expect(await old.goals.get("d1")).toBeUndefined();
    expect(await old.quarantine.get(["goals", "d1"])).toBeTruthy();
    expect(await old.quarantine.get(["prefs", "goals-v2:setup"])).toBeTruthy();
    // The older version renames the goal the way it writes: spreading the row it has.
    const had = (await old.goals.get("g1"))!;
    await old.goals.put({ ...had, title: "Renamed on the old version" });
    await syncOnce({ db: old, fetch: server.fetch });
    await syncOnce({ db: mac, fetch: server.fetch });
    expect(await mac.goals.get("g1")).toMatchObject({ title: "Renamed on the old version", focus: 1, dreamId: "d1", ifThen: goal.ifThen, measure: goal.measure });

    older.on = false; // it updates
    await syncOnce({ db: old, fetch: server.fetch });
    expect(await old.goals.get("d1")).toMatchObject({ kind: "dream" });
    expect(await old.prefs.get("goals-v2:setup")).toMatchObject({ doneOn: "2026-11-30" });
  });

  it.each([["Mac first", true], ["phone first", false]])(
    "review I2: the start month is the EARLIEST across devices (Mac 30 Nov, phone 1 Dec before its sync; %s)",
    async (_name, macFirst) => {
      const server = new FakeSyncServer(TOKEN);
      const mac = await device();
      const phone = await device();
      // Both paired before: their first pull is long done, so the migration may run before this session's sync.
      for (const d of [mac, phone]) await d.syncMeta.put({ key: "firstPullDone", value: true });
      await migrateGoalsV2("2026-11-30", mac);
      await migrateGoalsV2("2026-12-01", phone);
      const order = macFirst ? [mac, phone, mac, phone] : [phone, mac, phone, mac];
      for (const d of order) expect((await syncOnce({ db: d, fetch: server.fetch })).kind).toBe("ok");
      expect(await readGoalsStart(mac)).toBe("2026-11");
      expect(await readGoalsStart(phone)).toBe("2026-11");
      expect(server.data("prefs", "goals-v2:start")).toMatchObject({ month: "2026-11" });
    },
  );

  it.each([["Mac first", true], ["phone first", false]])(
    "review N1: the earned record is a union across devices, never last-write-wins (%s)",
    async (_name, macFirst) => {
      const server = new FakeSyncServer(TOKEN);
      const mac = await device();
      const phone = await device();
      // Both add before pulling: each has an entry the other lacks.
      await addEarned(["shared|2026-10", "maconly|2026-10"], ["mac-whole"], mac);
      await addEarned(["shared|2026-10", "phoneonly|2026-11"], [], phone);
      const [a, b] = macFirst ? [mac, phone] : [phone, mac];
      for (const d of [a, b, a, b, a]) expect((await syncOnce({ db: d, fetch: server.fetch })).kind).toBe("ok");
      for (const d of [mac, phone]) {
        const e = await readEarned(d);
        expect([...e.hits].sort()).toEqual(["maconly|2026-10", "phoneonly|2026-11", "shared|2026-10"]);
        expect([...e.whole]).toEqual(["mac-whole"]);
      }
      expect((server.data("prefs", "goals-v2:earned") as { hits: string[] }).hits.sort()).toEqual(["maconly|2026-10", "phoneonly|2026-11", "shared|2026-10"]);
    },
  );
});
