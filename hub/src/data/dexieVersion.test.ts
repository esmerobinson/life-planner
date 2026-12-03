import Dexie from "dexie";
import { HubDB } from "./db";

// Content planning takes Dexie v10 (v9 is Meetings Phase 2's, merging separately): a database left
// at v8 (live, before either) opens with the content store, its rows kept.
it("opens a v8 database at v10 with the content store, keeping what was there", async () => {
  const name = "dexie-version-v8";
  const old = new Dexie(name);
  old.version(1).stores({ items: "id, status, areaId, goalId, due", goals: "id" });
  old.version(8).stores({ syncMeta: "key", pending: "[table+id]", quarantine: "[table+id]", files: "id", journal: "id, kind, date", farm: "id, kind", prefs: "id", meetings: "id, status, date" });
  await old.open();
  await old.table("meetings").put({ id: "m1" });
  old.close();
  const db = new HubDB(name);
  await db.open();
  expect(db.verno).toBe(10);
  expect(db.tables.map((t) => t.name)).toContain("content");
  expect(await db.table("meetings").get("m1")).toEqual({ id: "m1" });
  db.close();
  await Dexie.delete(name);
});
