import Dexie from "dexie";
import { db } from "../../../data/db";
import {
  addPictures, deletePicture, INSPO_DB_NAME, listMarks, listPictures, MAX_INSPO_BYTES, readTags, resetInspoDb, setPinMark, updatePicture,
} from "./localInspo";

// Made-up pictures only (a few bytes each).
const pic = (name: string, type = "image/png", size = 4) => new File([new Uint8Array(size).fill(7)], name, { type });

beforeEach(async () => {
  await resetInspoDb();
});

describe("her own inspo pictures, on this device only", () => {
  it("adds pictures (newest first) with blank words; a screenshot is named one", async () => {
    const r = await addPictures([pic("a.png"), pic("Screenshot 2026.png")], "Pretend project");
    expect(r.added).toHaveLength(2);
    const all = await listPictures();
    expect(all).toHaveLength(2);
    expect(all.find((p) => p.kind === "screenshot")).toBeTruthy();
    expect(all[0]).toMatchObject({ note: "", tags: [], project: "Pretend project", mood: false });
    expect(new Uint8Array(all[0].data)[0]).toBe(7);
  });

  it("refuses what isn't a picture, or is too big, and counts it", async () => {
    const r = await addPictures([pic("x.txt", "text/plain"), pic("big.png", "image/png", MAX_INSPO_BYTES + 1), pic("ok.jpg", "image/jpeg")]);
    expect(r.added).toHaveLength(1);
    expect(r.refused).toBe(2);
  });

  it("saves its words: note, tags (tidied), project, mood, kind, an https source only", async () => {
    const [p] = (await addPictures([pic("a.png")])).added;
    await updatePicture(p.id, { note: "  the light  ", tags: readTags("Lighting, desk ,lighting,  "), project: "Pretend", mood: true, kind: "photo", source: "http://no" });
    const [got] = await listPictures();
    expect(got).toMatchObject({ note: "the light", tags: ["lighting", "desk"], project: "Pretend", mood: true, kind: "photo", source: "" });
    await updatePicture(p.id, { source: "https://example.com/pretend-pin" });
    expect((await listPictures())[0].source).toBe("https://example.com/pretend-pin");
  });

  it("deletes one", async () => {
    const [p] = (await addPictures([pic("a.png")])).added;
    await deletePicture(p.id);
    expect(await listPictures()).toEqual([]);
  });

  it("hearts on the Mac's pins are kept here", async () => {
    await setPinMark("pm1", true);
    await setPinMark("pm2", false);
    expect([...(await listMarks())]).toEqual([["pm1", true], ["pm2", false]]);
  });

  it("is its own database: nothing goes in the synced one (no table, nothing pending)", async () => {
    await addPictures([pic("a.png")]);
    expect(db.tables.map((t) => t.name)).not.toContain("pictures");
    expect(await db.pending.count()).toBe(0);
    expect(await Dexie.exists(INSPO_DB_NAME)).toBe(true);
  });
});
