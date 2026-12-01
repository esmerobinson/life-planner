import { db } from "./db";
import {
  addCardTodo, cardFrom, cardTodos, createCard, deleteCard, deleteItem, emptyBin, getCard, getReelLab, importReelLab, listCardBin, listCards,
  importPlannerPosts, makeCardFrom, postReminderTitle, reminderIdFor, restoreCardFromBin, restoreFromBin, setCardStage, setPostDate, setPostReminder, tickItem,
  updateCard,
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
const reminderOf = (c: ContentCard) => db.items.get(reminderIdFor(c.id));
/** Live "Post:" to-dos for a card (open or done): there must never be more than one. */
const liveReminders = async (c: ContentCard) =>
  (await items()).filter((i) => i.contentId === c.id && i.title.startsWith("Post:") && (i.status === "open" || i.status === "done"));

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

  it("posted early: it went out today, not on the day it was planned for (review M1)", async () => {
    const c = await createCard({ title: "Pretend", postDate: "2026-12-04" }, today);
    await setCardStage(c.id, "posted", today);
    expect(await getCard(c.id)).toMatchObject({ postedOn: today });
    const late = await createCard({ title: "Pretend late", postDate: "2026-11-27" }, today);
    await setCardStage(late.id, "posted", today);
    expect(await getCard(late.id)).toMatchObject({ postedOn: "2026-11-27" });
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

describe("the post reminder: an ordinary to-do on the post day, its id 'post:<card>'", () => {
  it("needs a post day", async () => {
    const c = await createCard({ title: "Pretend" }, today);
    expect(await setPostReminder(c.id, true, today)).toBe(false);
    expect(await items()).toEqual([]);
  });

  it("switches ON by itself when a card gets a post day (Esme, 1 Dec): 'Post: …' in Content on that day at that time", async () => {
    const c = await createCard({ title: "Pretend lamp" }, today);
    await setPostDate(c.id, "2026-12-04", "18:00", today);
    const todo = (await reminderOf(c))!;
    expect(todo).toMatchObject({
      id: reminderIdFor(c.id), kind: "task", title: postReminderTitle("Pretend lamp"), areaId: "content", status: "open",
      pinnedDate: "2026-12-04", time: "18:00", contentId: c.id,
    });
    expect(await db.pending.get(["items", todo.id])).toBeTruthy();
    // A card made with a day (Make it a card, the planner) gets one too.
    const made = await createCard({ title: "Pretend made", postDate: "2026-12-08" }, today);
    expect((await reminderOf(made))!.status).toBe("open");
    // Turning it on again never makes a second one.
    await setPostReminder(c.id, true, today);
    expect(await liveReminders(c)).toHaveLength(1);
  });

  it("not for a day already gone, nor for a card already Posted (review M5)", async () => {
    const past = await createCard({ title: "Pretend past", postDate: "2026-11-27" }, today);
    expect(await reminderOf(past)).toBeUndefined();
    const went = await createCard({ title: "Pretend went", stage: "posted", postDate: "2026-12-04" }, today);
    expect(await reminderOf(went)).toBeUndefined();
  });

  it("switched off stays off for that card, even when its day changes; on again brings back the same one", async () => {
    const c = await createCard({ title: "Pretend", postDate: "2026-12-04" }, today);
    expect(await setPostReminder(c.id, false, today)).toBe(false);
    expect((await reminderOf(c))!.status).toBe("deleted");
    expect(await getCard(c.id)).toMatchObject({ noReminder: true });
    await setPostDate(c.id, "2026-12-11", undefined, today);
    expect((await reminderOf(c))!.status).toBe("deleted");
    expect(await setPostReminder(c.id, true, today)).toBe(true);
    expect(await reminderOf(c)).toMatchObject({ status: "open", pinnedDate: "2026-12-11" });
    expect(await getCard(c.id)).not.toHaveProperty("noReminder");
    expect(await liveReminders(c)).toHaveLength(1);
  });

  it("follows the card: a new day or time moves it, a new title renames it, Posted ticks it off, moving back reopens it", async () => {
    const c = await createCard({ title: "Pretend lamp", postDate: "2026-12-04" }, today);
    await setPostDate(c.id, "2026-12-08", "09:30", today);
    expect(await reminderOf(c)).toMatchObject({ pinnedDate: "2026-12-08", time: "09:30" });
    await updateCard(c.id, { title: "Pretend lamp, take 2" }, today);
    expect((await reminderOf(c))!.title).toBe("Post: Pretend lamp, take 2");
    await setCardStage(c.id, "posted", today);
    expect(await reminderOf(c)).toMatchObject({ status: "done", completedAt: today });
    await setCardStage(c.id, "scheduled", today);
    expect((await reminderOf(c))!.status).toBe("open");
  });

  it("no day any more: the reminder goes to the Bin; a new day brings the same one back", async () => {
    const c = await createCard({ title: "Pretend", postDate: "2026-12-04" }, today);
    await setPostDate(c.id, undefined, undefined, today);
    expect((await reminderOf(c))!.status).toBe("deleted");
    await setPostDate(c.id, "2026-12-11", undefined, today);
    expect(await reminderOf(c)).toMatchObject({ status: "open", pinnedDate: "2026-12-11" });
    expect(await liveReminders(c)).toHaveLength(1);
  });

  it("one she ticked off on Today stays done on other edits; a new day still to come opens it again (review M6)", async () => {
    const c = await createCard({ title: "Pretend", postDate: "2026-12-01" }, today);
    await tickItem(reminderIdFor(c.id), today);
    await updateCard(c.id, { notes: "went well" }, today);
    expect((await reminderOf(c))!.status).toBe("done");
    await setPostDate(c.id, "2026-12-08", undefined, today);
    expect(await reminderOf(c)).toMatchObject({ status: "open", pinnedDate: "2026-12-08" });
  });

  it("an edit that only says 'still Scheduled' never reopens a reminder Posted ticked off (review I3)", async () => {
    const c = await createCard({ title: "Pretend", postDate: "2026-12-04" }, today);
    await setCardStage(c.id, "posted", today);
    await updateCard(c.id, { stage: "posted", notes: "a note" }, today);
    expect((await reminderOf(c))!.status).toBe("done");
  });
});

describe("a card's to-dos", () => {
  it("adds a to-do in Content linked to the card; the post reminder isn't one of them", async () => {
    const c = await createCard({ title: "Pretend projection piece", postDate: "2026-12-04" }, today);
    const t = (await addCardTodo(c.id, "  Film the pretend projection piece ", today))!;
    expect(t).toMatchObject({ kind: "task", areaId: "content", contentId: c.id, title: "Film the pretend projection piece", status: "open" });
    expect(await addCardTodo(c.id, "   ", today)).toBeUndefined();
    const fresh = (await getCard(c.id))!;
    expect(cardTodos(await items(), fresh).map((i: Item) => i.id)).toEqual([t.id]);
  });
});

describe("the Bin", () => {
  it("Delete bins the card and its post reminder; its other to-dos stay", async () => {
    const c = await createCard({ title: "Pretend", postDate: "2026-12-04" }, today);
    const todo = (await addCardTodo(c.id, "Pretend step", today))!;
    await deleteCard(c.id, today);
    expect(await listCards()).toEqual([]);
    expect((await listCardBin()).map((x) => x.id)).toEqual([c.id]);
    expect((await reminderOf(c))!.status).toBe("deleted");
    expect((await db.items.get(todo.id))!.status).toBe("open");
  });

  it("Restore brings the card back WITH its reminder (review I2)", async () => {
    const c = await createCard({ title: "Pretend", postDate: "2026-12-04", postTime: "18:00" }, today);
    await deleteCard(c.id, today);
    await restoreCardFromBin(c.id, today);
    expect(await getCard(c.id)).toMatchObject({ status: "on" });
    expect(await getCard(c.id)).not.toHaveProperty("deletedAt");
    expect(await reminderOf(c)).toMatchObject({ status: "open", pinnedDate: "2026-12-04", time: "18:00" });
    expect(await liveReminders(c)).toHaveLength(1);
  });

  it("Restore keeps a reminder she had switched off, off", async () => {
    const c = await createCard({ title: "Pretend", postDate: "2026-12-04" }, today);
    await setPostReminder(c.id, false, today);
    await deleteCard(c.id, today);
    await restoreCardFromBin(c.id, today);
    expect((await reminderOf(c))!.status).toBe("deleted");
  });

  it("a 'Post:' to-do restored from the Bin is the card's reminder again, in step; never a second (review I2)", async () => {
    const c = await createCard({ title: "Pretend", postDate: "2026-12-04" }, today);
    await deleteItem(reminderIdFor(c.id), today);
    await setPostDate(c.id, "2026-12-11", undefined, today);
    await restoreFromBin(reminderIdFor(c.id), today);
    expect(await reminderOf(c)).toMatchObject({ status: "open", pinnedDate: "2026-12-11" });
    await setPostReminder(c.id, true, today);
    await setPostDate(c.id, "2026-12-15", undefined, today);
    expect(await liveReminders(c)).toHaveLength(1);
    expect((await reminderOf(c))!.pinnedDate).toBe("2026-12-15");
  });

  it("restoring both, in either order, leaves exactly one open reminder", async () => {
    const c = await createCard({ title: "Pretend", postDate: "2026-12-04" }, today);
    await deleteCard(c.id, today);
    await restoreFromBin(reminderIdFor(c.id), today);
    await restoreCardFromBin(c.id, today);
    expect(await liveReminders(c)).toHaveLength(1);
    expect((await reminderOf(c))!.status).toBe("open");
  });

  it("Empty bin leaves a content-free tombstone that syncs", async () => {
    const c = await createCard({ title: "Pretend secret", notes: "words", postDate: "2026-12-04", link: "https://example.com/x" }, today);
    await deleteCard(c.id, today);
    await db.pending.clear();
    // The card and its post reminder (made by itself for the post day), both binned by Delete.
    expect(await emptyBin(today)).toBe(2);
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

describe("the Reel Lab Planner's posts (Esme, 1 Dec: keep both planners; one way, Reel Lab → Board)", () => {
  const posts = [
    { id: "p000pretend1", title: "Pretend tarot box", stage: "filmed" as const, date: "2026-12-04", hook: "you won't guess" },
    { id: "p000pretend2", title: "Pretend gravy", stage: "idea" as const },
  ];

  it("each post becomes a Board card, marked as from the Planner; a dated one gets its reminder", async () => {
    expect(await importPlannerPosts(posts, today)).toBe(2);
    const tarot = (await getCard("rlp-p000pretend1"))!;
    expect(tarot).toMatchObject({ title: "Pretend tarot box", stage: "filmed", postDate: "2026-12-04", from: { kind: "planner", ref: "p000pretend1" } });
    expect((await db.items.get(reminderIdFor(tarot.id)))!.status).toBe("open");
  });

  it("never twice: an import again makes nothing new and leaves her edits; a card she binned isn't brought back", async () => {
    await importPlannerPosts(posts, today);
    await updateCard("rlp-p000pretend1", { title: "Pretend tarot box, my words", stage: "edited" }, today);
    await deleteCard("rlp-p000pretend2", today);
    expect(await importPlannerPosts([...posts, { id: "p000pretend3", title: "Pretend new one", stage: "idea" as const }], today)).toBe(1);
    expect((await getCard("rlp-p000pretend1"))!).toMatchObject({ title: "Pretend tarot box, my words", stage: "edited" });
    expect((await getCard("rlp-p000pretend2"))!.status).toBe("deleted");
    expect((await listCards()).map((c) => c.id).sort()).toEqual(["rlp-p000pretend1", "rlp-p000pretend3"]);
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
