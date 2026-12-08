import { beforeEach, describe, expect, it } from "vitest";
import { db } from "./db";
import { finishChapter, flagEntry, readPt, saveCard, setHabitLink, suggestHabitLink, syncHabitTick, unfinishChapter, unsaveCard } from "./portugueseRepo";
import { cardId } from "../portuguese/rows";
import type { Item } from "../domain/types";

const TODAY = "2026-11-17";
const habit = (id: string, title: string, extra: Partial<Item> = {}): Item => ({
  id, kind: "task", title, links: [], areaId: "mind", priority: 2, status: "open",
  createdAt: "2026-11-01", touchedAt: "2026-11-01", recur: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], perWeek: 5, ...extra,
});

beforeEach(async () => {
  await Promise.all([db.prefs.clear(), db.items.clear(), db.pending.clear(), db.syncMeta.clear()]);
  await db.items.put(habit("h-pt", "Portuguese"));
  await setHabitLink("h-pt");
});

describe("progress and the habit tick", () => {
  it("finishing chapter 1 records it and ticks the habit", async () => {
    await finishChapter(1, TODAY);
    expect((await readPt()).progress?.lastFinished).toBe(1);
    expect((await db.items.get("h-pt"))!.doneDates).toContain(TODAY);
    expect((await db.prefs.get(`pt:day:${TODAY}`)) as any).toMatchObject({ tickedByReader: true });
    expect(await db.prefs.get("pt:done:1")).toMatchObject({ n: 1, date: TODAY });
    expect(await db.prefs.get("pt:progress")).toBeUndefined();
  });
  it("never moves lastFinished backwards", async () => {
    await db.prefs.bulkPut([1, 2, 3].map((n) => ({ id: `pt:done:${n}`, n, date: "2026-11-10" })));
    await finishChapter(2, TODAY);
    expect((await readPt()).progress?.lastFinished).toBe(3);
  });
  it("two devices: a stale newer-stamped put of chapter 3 cannot lower lastFinished from 4", async () => {
    await db.prefs.bulkPut([1, 2, 3, 4].map((n) => ({ id: `pt:done:${n}`, n, date: "2026-11-10" })));
    await db.prefs.put({ id: "pt:done:3", n: 3, date: TODAY, updatedAt: Date.now() + 1000 });
    expect((await readPt()).progress?.lastFinished).toBe(4);
  });
  it("re-finishing a chapter finished on an earlier day keeps its date", async () => {
    await finishChapter(1, "2026-11-10");
    await finishChapter(1, TODAY);
    expect(await db.prefs.get("pt:done:1")).toMatchObject({ date: "2026-11-10" });
  });
  it("unfinish on a chapter finished yesterday does nothing", async () => {
    await finishChapter(1, "2026-11-16");
    await unfinishChapter(1, TODAY);
    expect(((await db.prefs.get("pt:done:1")) as any).removed).toBeUndefined();
    expect((await readPt()).progress?.lastFinished).toBe(1);
  });
  it("unfinish leaves earlier chapters alone", async () => {
    await finishChapter(1, "2026-11-16");
    await finishChapter(2, TODAY);
    await unfinishChapter(2, TODAY);
    expect((await readPt()).progress?.lastFinished).toBe(1);
  });
  it("leaves a hand tick alone", async () => {
    await db.items.update("h-pt", { doneDates: [TODAY] });
    await finishChapter(1, TODAY);
    await unfinishChapter(1, TODAY);
    expect((await db.items.get("h-pt"))!.doneDates).toContain(TODAY);
  });
  it("removes its own tick on unfinish", async () => {
    await finishChapter(1, TODAY);
    await unfinishChapter(1, TODAY);
    expect((await db.items.get("h-pt"))!.doneDates ?? []).not.toContain(TODAY);
    expect((await readPt()).progress?.lastFinished).toBe(0);
  });
  it("an archived and a missing habit change nothing and do not throw", async () => {
    await db.items.update("h-pt", { status: "archived" });
    await finishChapter(1, TODAY);
    expect((await db.items.get("h-pt"))!.doneDates).toBeUndefined();
    await db.items.delete("h-pt");
    await expect(syncHabitTick(TODAY)).resolves.toBeUndefined();
  });
  it("no link: nothing happens", async () => {
    await setHabitLink(null);
    await finishChapter(1, TODAY);
    expect((await db.items.get("h-pt"))!.doneDates).toBeUndefined();
  });
  it("a binned linked habit changes nothing and does not throw", async () => {
    await db.items.update("h-pt", { status: "deleted" });
    await finishChapter(1, TODAY);
    await syncHabitTick(TODAY);
    expect((await db.items.get("h-pt"))!.doneDates).toBeUndefined();
  });
});

describe("cards and flags", () => {
  it("saving twice is one row; unsave keeps the row", async () => {
    await saveCard("vocab", "casa", 1, 2, "a casa");
    await saveCard("vocab", "casa", 1, 2, "a casa");
    expect((await readPt()).cards).toHaveLength(1);
    await unsaveCard("vocab", "casa");
    expect(await db.prefs.get(cardId("vocab", "casa"))).toMatchObject({ removed: true });
    await saveCard("vocab", "casa", 1, 2);
    expect(((await db.prefs.get(cardId("vocab", "casa"))) as any).removed).toBeUndefined();
  });
  it("flags are kept", async () => {
    await flagEntry("casa", 1, 2, "wrong");
    await flagEntry("casa", 1, 2, "wrong again");
    expect(await db.prefs.where("id").startsWith("pt:flag:").count()).toBe(2);
  });
});

describe("habit link", () => {
  beforeEach(async () => { await db.prefs.clear(); });
  it("suggests the one match", async () => {
    await suggestHabitLink();
    expect((await readPt()).link).toMatchObject({ habitId: "h-pt", suggested: true });
  });
  it("two matches: no link", async () => {
    await db.items.put(habit("h2", "Estudar português"));
    await suggestHabitLink();
    expect((await readPt()).link).toBeUndefined();
  });
  it("an existing link is unchanged", async () => {
    await setHabitLink(null);
    await suggestHabitLink();
    expect((await readPt()).link).toMatchObject({ habitId: null });
  });
});
