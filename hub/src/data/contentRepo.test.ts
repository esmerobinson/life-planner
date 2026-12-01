import { db } from "./db";
import {
  addCardTodo, cardFrom, cardTodos, createCard, deleteCard, emptyBin, getCard, getReelLab, importReelLab, listCardBin, listCards,
  makeCardFrom, postReminderTitle, restoreCardFromBin, setCardStage, setPostDate, setPostReminder, tickItem, updateCard,
} from "./repo";
import { exportBackup, NEWER_BACKUP, parseBackup, restoreBackup } from "./backup";
import type { ContentCard, ReelLabSnapshot } from "../domain/content";
import type { Item } from "../domain/types";

// Made-up cards only (the repo is public).
const today = "2026-12-01";

beforeEach(async () => {
  await db.content.clear();
  await db.items.clear();
  await db.goals.clear();
  await db.meetings.clear();
  await db.pending.clear();
  await db.quarantine.clear();
});

const items = () => db.items.toArray();
const reminderOf = async (c: ContentCard) => db.items.get((await getCard(c.id))!.reminderId!);

describe("content cards: adding, moving, the post day", () => {
  it("adds an Idea, stamped and waiting to sync; trims what she typed", async () => {
    const c = await createCard({ title: "  Pretend lamp  ", notes: "", link: " " }, today);
    expect(c).toMatchObject({ kind: "card", status: "on", stage: "idea", title: "Pretend lamp", createdAt: today });
    expect(c).not.toHaveProperty("notes");
    expect(c).not.toHaveProperty("link");
    expect(typeof c.updatedAt).toBe("number");
    expect(await db.pending.get(["content", c.id])).toBeTruthy();
    expect((await listCards()).map((x) => x.id)).toEqual([c.id]);
  });

  it("a card that isn't one is never stored", async () => {
    await expect(createCard({ title: "   " }, today)).rejects.toThrow();
    await expect(createCard({ title: "Pretend", link: "not a link" }, today)).rejects.toThrow();
    expect(await db.content.count()).toBe(0);
  });

  it("moving to Posted notes the day; moving back clears it", async () => {
    const c = await createCard({ title: "Pretend" }, today);
    await setCardStage(c.id, "posted", today);
    expect(await getCard(c.id)).toMatchObject({ stage: "posted", postedOn: today });
    await setCardStage(c.id, "edited", today);
    expect(await getCard(c.id)).not.toHaveProperty("postedOn");
  });

  it("a post day (and time) puts it on the schedule; No day clears both", async () => {
    const c = await createCard({ title: "Pretend" }, today);
    await setPostDate(c.id, "2026-12-04", "18:00", today);
    expect(await getCard(c.id)).toMatchObject({ postDate: "2026-12-04", postTime: "18:00" });
    await setPostDate(c.id, undefined, "18:00", today);
    const after = await getCard(c.id);
    expect(after).not.toHaveProperty("postDate");
    expect(after).not.toHaveProperty("postTime");
  });

  it("editing never touches a card in the Bin", async () => {
    const c = await createCard({ title: "Pretend" }, today);
    await deleteCard(c.id, today);
    await updateCard(c.id, { title: "Changed" }, today);
    expect((await getCard(c.id))!.title).toBe("Pretend");
  });
});

describe("the post reminder: an ordinary to-do on the post day", () => {
  it("needs a post day", async () => {
    const c = await createCard({ title: "Pretend" }, today);
    expect(await setPostReminder(c.id, true, today)).toBe(false);
    expect(await items()).toEqual([]);
  });

  it("on: 'Post: …' in Content, on that day at that time, linked both ways; Due reads it as a timed to-do", async () => {
    const c = await createCard({ title: "Pretend lamp", postDate: "2026-12-04", postTime: "18:00" }, today);
    expect(await setPostReminder(c.id, true, today)).toBe(true);
    const todo = (await reminderOf(c))!;
    expect(todo).toMatchObject({
      kind: "task", title: postReminderTitle("Pretend lamp"), areaId: "content", status: "open", pinnedDate: "2026-12-04", time: "18:00", contentId: c.id,
    });
    expect(await db.pending.get(["items", todo.id])).toBeTruthy();
    // Turning it on again doesn't make a second one.
    await setPostReminder(c.id, true, today);
    expect(await db.items.count()).toBe(1);
  });

  it("follows the card: a new day or time moves it, a new title renames it, Posted ticks it off, moving back reopens it", async () => {
    const c = await createCard({ title: "Pretend lamp", postDate: "2026-12-04" }, today);
    await setPostReminder(c.id, true, today);
    await setPostDate(c.id, "2026-12-08", "09:30", today);
    expect(await reminderOf(c)).toMatchObject({ pinnedDate: "2026-12-08", time: "09:30" });
    await updateCard(c.id, { title: "Pretend lamp, take 2" }, today);
    expect((await reminderOf(c))!.title).toBe("Post: Pretend lamp, take 2");
    await setCardStage(c.id, "posted", today);
    expect(await reminderOf(c)).toMatchObject({ status: "done", completedAt: today });
    await setCardStage(c.id, "scheduled", today);
    expect((await reminderOf(c))!.status).toBe("open");
  });

  it("no day any more, or off: the reminder goes to the Bin and the link goes", async () => {
    const c = await createCard({ title: "Pretend", postDate: "2026-12-04" }, today);
    await setPostReminder(c.id, true, today);
    const id = (await getCard(c.id))!.reminderId!;
    await setPostDate(c.id, undefined, undefined, today);
    expect((await db.items.get(id))!.status).toBe("deleted");
    expect(await getCard(c.id)).not.toHaveProperty("reminderId");

    await setPostDate(c.id, "2026-12-11", undefined, today);
    await setPostReminder(c.id, true, today);
    const second = (await getCard(c.id))!.reminderId!;
    expect(second).not.toBe(id);
    await setPostReminder(c.id, false, today);
    expect((await db.items.get(second))!.status).toBe("deleted");
    expect(await getCard(c.id)).not.toHaveProperty("reminderId");
  });

  it("a reminder ticked off on Today stays done", async () => {
    const c = await createCard({ title: "Pretend", postDate: "2026-12-01" }, today);
    await setPostReminder(c.id, true, today);
    const id = (await getCard(c.id))!.reminderId!;
    await tickItem(id, today);
    await updateCard(c.id, { notes: "went well" }, today);
    expect((await db.items.get(id))!.status).toBe("done");
  });
});

describe("a card's to-dos", () => {
  it("adds a to-do in Content linked to the card; the post reminder isn't one of them", async () => {
    const c = await createCard({ title: "Pretend projection piece", postDate: "2026-12-04" }, today);
    await setPostReminder(c.id, true, today);
    const t = (await addCardTodo(c.id, "  Film the pretend projection piece ", today))!;
    expect(t).toMatchObject({ kind: "task", areaId: "content", contentId: c.id, title: "Film the pretend projection piece", status: "open" });
    expect(await addCardTodo(c.id, "   ", today)).toBeUndefined();
    const fresh = (await getCard(c.id))!;
    expect(cardTodos(await items(), fresh).map((i: Item) => i.id)).toEqual([t.id]);
  });
});

describe("the Bin", () => {
  it("Delete bins the card and its post reminder; its other to-dos stay; Restore brings the card back", async () => {
    const c = await createCard({ title: "Pretend", postDate: "2026-12-04" }, today);
    await setPostReminder(c.id, true, today);
    const reminder = (await getCard(c.id))!.reminderId!;
    const todo = (await addCardTodo(c.id, "Pretend step", today))!;
    await deleteCard(c.id, today);
    expect(await listCards()).toEqual([]);
    expect((await listCardBin()).map((x) => x.id)).toEqual([c.id]);
    expect((await db.items.get(reminder))!.status).toBe("deleted");
    expect((await db.items.get(todo.id))!.status).toBe("open");
    await restoreCardFromBin(c.id);
    expect(await getCard(c.id)).toMatchObject({ status: "on" });
    expect(await getCard(c.id)).not.toHaveProperty("deletedAt");
  });

  it("Empty bin leaves a content-free tombstone that syncs", async () => {
    const c = await createCard({ title: "Pretend secret", notes: "words", postDate: "2026-12-04", link: "https://example.com/x" }, today);
    await deleteCard(c.id, today);
    await db.pending.clear();
    expect(await emptyBin(today)).toBe(1);
    const t = await db.content.get(c.id);
    expect(t).toMatchObject({ id: c.id, kind: "card", status: "purged", createdAt: today });
    expect(JSON.stringify(t)).not.toMatch(/secret|words|example/);
    expect(await db.pending.get(["content", c.id])).toBeTruthy();
  });

  it("Empty bin with a confirmed list empties only the cards it named", async () => {
    const a = await createCard({ title: "Pretend a" }, today);
    const b = await createCard({ title: "Pretend b" }, today);
    await deleteCard(a.id, today);
    await deleteCard(b.id, today);
    await emptyBin(today, { items: [], goals: [], cards: [a.id] });
    expect((await getCard(a.id))!.status).toBe("purged");
    expect((await getCard(b.id))!.status).toBe("deleted");
  });
});

const lab = (briefs = 1): ReelLabSnapshot => ({
  id: "reellab", kind: "reellab", createdAt: today, importedAt: today, boardUrl: "https://example.com/pretend-board",
  briefs: Array.from({ length: briefs }, (_, i) => ({ id: `I-90${i}`, title: `Pretend brief ${i}`, status: "scripted" })),
  picks: [{ code: "PRETEND01" }],
});

describe("Reel Lab", () => {
  it("an import replaces the one before (keeping its first day) and syncs", async () => {
    await importReelLab(lab(1));
    await importReelLab({ ...lab(2), createdAt: "2026-12-05", importedAt: "2026-12-05" });
    const r = (await getReelLab())!;
    expect(r.briefs).toHaveLength(2);
    expect(r).toMatchObject({ createdAt: today, importedAt: "2026-12-05" });
    expect(await db.pending.get(["content", "reellab"])).toBeTruthy();
    expect(await listCards()).toEqual([]);
  });

  it("Make it a card never makes two from the same brief", async () => {
    const input = { title: "Pretend brief", stage: "scripted" as const, from: { kind: "brief" as const, ref: "I-900" } };
    const a = await makeCardFrom(input, today);
    const b = await makeCardFrom(input, today);
    expect(b.id).toBe(a.id);
    expect(cardFrom(await listCards(), "brief", "I-900")?.id).toBe(a.id);
    // Once that card is in the Bin, a new one can be made.
    await deleteCard(a.id, today);
    expect((await makeCardFrom(input, today)).id).not.toBe(a.id);
  });
});

describe("backup and restore", () => {
  it("a backup holds the cards and the Reel Lab import; Replace brings them back", async () => {
    const c = await createCard({ title: "Pretend" }, today);
    await importReelLab(lab());
    const file = JSON.parse(JSON.stringify(await exportBackup(today)));
    expect(file.content.map((r: { id: string }) => r.id).sort()).toEqual([c.id, "reellab"].sort());
    await db.content.clear();
    await restoreBackup(file, "replace");
    expect(await getCard(c.id)).toMatchObject({ title: "Pretend" });
    expect(await getReelLab()).toBeTruthy();
  });

  it("Merge adds only the missing rows; an older backup (no content) leaves the cards here alone", async () => {
    const here = await createCard({ title: "Pretend here" }, today);
    const file = JSON.parse(JSON.stringify(await exportBackup(today)));
    await updateCard(here.id, { title: "Pretend edited" }, today);
    const other = { id: "c-other", kind: "card", status: "on", title: "Pretend other", stage: "idea", createdAt: today, updatedAt: 5 };
    file.content.push(other);
    await restoreBackup(file, "merge");
    expect((await getCard(here.id))!.title).toBe("Pretend edited");
    expect(await getCard("c-other")).toBeTruthy();

    const older = JSON.parse(JSON.stringify(await exportBackup(today)));
    delete older.content;
    await restoreBackup(older, "replace");
    expect(await getCard(here.id)).toBeTruthy();
  });

  it("a content row only a later version reads makes the file 'newer', and nothing changes", async () => {
    const file = JSON.parse(JSON.stringify(await exportBackup(today)));
    file.content = [{ id: "x", kind: "sticker", createdAt: today }];
    expect(() => parseBackup(file)).toThrow(NEWER_BACKUP);
  });
});
