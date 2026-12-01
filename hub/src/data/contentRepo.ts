// Content planning (1 Dec 2026): cards, their stage and post day, their to-dos and post reminder,
// the Bin, and the Reel Lab import. Every write goes through the change tracker
// (data/changeTracking.ts), which checks the row (domain/content.ts validContent) and marks it to
// sync. Emptying the Bin (repo.ts emptyBin) turns binned cards into content-free tombstones.
//
// The post reminder is an ordinary to-do in Content: "Post: <title>", on the card's post day ("Do
// it on") at its time, linked both ways (card.reminderId, item.contentId). So it shows on Today that
// day and Due reminds her through the timed to-do path, with no Worker change. It is kept in step
// here: a new day or time moves it, a new title renames it, Posted ticks it off, no day (or Delete)
// bins it.

import { db } from "./db";
import { newId } from "../domain/ids";
import {
  compact, CONTENT_LIMITS, isLiveCard, REELLAB_ID, stagePatch,
  type ContentCard, type ContentRow, type ContentStage, type ReelLabSnapshot,
} from "../domain/content";
import type { ISODate, Item } from "../domain/types";

/** What she fills in when adding a card; the rest (id, status, dates) is the app's. */
export type CardInput = Pick<ContentCard, "title"> &
  Partial<Pick<ContentCard, "stage" | "postDate" | "postTime" | "notes" | "link" | "postedUrl" | "from" | "goalId">>;

/** An edit: a field given as undefined is removed. */
export type CardPatch = Partial<{ [K in keyof CardInput]: CardInput[K] | undefined }>;

/** The words of a card's post reminder (PROVISIONAL WORDING, for Esme). */
export const postReminderTitle = (title: string) => `Post: ${title}`.slice(0, 200);

const tidyTitle = (t: string) => t.trim().slice(0, CONTENT_LIMITS.title);

function tidy<T extends CardPatch>(p: T): T {
  const out: Record<string, unknown> = { ...p };
  if (typeof out.title === "string") out.title = tidyTitle(out.title);
  for (const k of ["link", "postedUrl"] as const) {
    if (!(k in out)) continue;
    const v = typeof out[k] === "string" ? (out[k] as string).trim() : "";
    out[k] = v || undefined;
  }
  if ("notes" in out) {
    const v = typeof out.notes === "string" ? (out.notes as string).trimEnd().slice(0, CONTENT_LIMITS.notes) : "";
    out.notes = v || undefined;
  }
  // A time means something only on a day.
  if ("postDate" in out && !out.postDate) out.postTime = undefined;
  return out as T;
}

const strip = <T extends { updatedAt?: number }>(row: T): Omit<T, "updatedAt"> => {
  const { updatedAt: _u, ...rest } = row;
  return rest;
};

/** Live cards (not in the Bin). */
export async function listCards(): Promise<ContentCard[]> {
  const all = await db.content.where("kind").equals("card").toArray();
  return all.filter(isLiveCard);
}

export async function getCard(id: string): Promise<ContentCard | undefined> {
  const r = await db.content.get(id);
  return r?.kind === "card" ? r : undefined;
}

/** Adds a card (an Idea unless a stage is given). Throws, storing nothing, when it isn't one. */
export async function createCard(input: CardInput, today: ISODate): Promise<ContentCard> {
  const row = compact({
    stage: "idea" as ContentStage,
    ...tidy(input),
    id: newId(),
    kind: "card" as const,
    status: "on" as const,
    createdAt: today,
  }) as ContentCard;
  if (row.stage === "posted") Object.assign(row, compact(stagePatch(row, "posted", today)));
  await db.content.add(row);
  return ((await db.content.get(row.id)) as ContentCard | undefined) ?? row; // as stored, with its updatedAt
}

/**
 * Keeps the card's post reminder in step with the card (inside a transaction on content and items).
 * `leftPosted`: the card just moved back out of Posted, so a reminder Posted ticked off opens again
 * (only then: one she ticked off on Today stays done).
 */
async function syncReminder(card: ContentCard, today: ISODate, leftPosted = false): Promise<ContentCard> {
  if (!card.reminderId) return card;
  const todo = await db.items.get(card.reminderId);
  const gone = !todo || todo.status === "deleted" || todo.status === "purged";
  if (gone || !card.postDate || card.status !== "on") {
    // No day any more (or the card went to the Bin): the reminder goes to the Bin, the link goes.
    if (!gone && todo.status !== "done") await db.items.update(todo.id, { status: "deleted", deletedAt: today, touchedAt: today });
    const { reminderId: _r, ...rest } = card;
    return rest;
  }
  if (card.stage === "posted") {
    if (todo.status === "open") await db.items.update(todo.id, { status: "done", completedAt: today, touchedAt: today });
    return card;
  }
  const want: Partial<Item> = { title: postReminderTitle(card.title), pinnedDate: card.postDate, time: card.postTime };
  // Moved back out of Posted, with the post day still to come: the reminder is open again.
  const reopen = leftPosted && todo.status === "done" && card.postDate >= today;
  if (reopen || todo.title !== want.title || todo.pinnedDate !== want.pinnedDate || todo.time !== want.time) {
    const { updatedAt: _u, completedAt: _c, ...rest } = todo;
    const done = todo.status === "done" && !reopen ? { completedAt: todo.completedAt } : {};
    await db.items.put(compact({ ...rest, ...want, ...done, ...(reopen ? { status: "open" as const } : {}), touchedAt: today }) as Item);
  }
  return card;
}

/** Edits a live card. A field given as undefined is removed. Its post reminder follows. */
export async function updateCard(id: string, patch: CardPatch, today: ISODate): Promise<void> {
  await db.transaction("rw", db.content, db.items, async () => {
    const c = await getCard(id);
    if (!c || c.status !== "on") return;
    let next = compact({ ...strip(c), ...tidy(patch) }) as ContentCard;
    if (patch.stage !== undefined && patch.stage !== c.stage) next = compact({ ...next, ...stagePatch(c, patch.stage, today) }) as ContentCard;
    next = await syncReminder(next, today, c.stage === "posted" && next.stage !== "posted");
    await db.content.put(next);
  });
}

/** Moves a card to another column (the Board's drag, or Move to…). */
export async function setCardStage(id: string, stage: ContentStage, today: ISODate): Promise<void> {
  await updateCard(id, { stage }, today);
}

/** Sets (or, with no day, clears) a card's post day and time: it shows on the Schedule that day. */
export async function setPostDate(id: string, date: ISODate | undefined, time: string | undefined, today: ISODate): Promise<void> {
  await updateCard(id, { postDate: date, postTime: date ? time : undefined }, today);
}

/**
 * "Remind me to post": on, a to-do "Post: <title>" in Content on the post day (at its time, if
 * any), so it is on Today that day and Due reminds her at the time; off, that to-do goes to the
 * Bin. Needs a post day. Returns whether a reminder is on now.
 */
export async function setPostReminder(id: string, on: boolean, today: ISODate): Promise<boolean> {
  return db.transaction("rw", db.content, db.items, async () => {
    const c = await getCard(id);
    if (!c || c.status !== "on") return false;
    const existing = c.reminderId ? await db.items.get(c.reminderId) : undefined;
    const live = existing && (existing.status === "open" || existing.status === "done");
    if (!on) {
      if (existing && live) await db.items.update(existing.id, { status: "deleted", deletedAt: today, touchedAt: today });
      if (c.reminderId) {
        const { reminderId: _r, ...rest } = strip(c);
        await db.content.put(rest as ContentCard);
      }
      return false;
    }
    if (!c.postDate) return false;
    if (live) {
      await syncReminder(c, today);
      return true;
    }
    const todo: Item = compact({
      id: newId(),
      kind: "task" as const,
      title: postReminderTitle(c.title),
      links: [],
      areaId: "content" as const,
      priority: 2 as const,
      status: (c.stage === "posted" ? "done" : "open") as Item["status"],
      completedAt: c.stage === "posted" ? today : undefined,
      pinnedDate: c.postDate,
      time: c.postTime,
      contentId: c.id,
      createdAt: today,
      touchedAt: today,
    });
    await db.items.add(todo);
    await db.content.put({ ...strip(c), reminderId: todo.id } as ContentCard);
    return true;
  });
}

/** Adds a to-do for a card (e.g. "Film the projection piece"), in Content, linked to the card. */
export async function addCardTodo(cardId: string, title: string, today: ISODate): Promise<Item | undefined> {
  const t = title.trim();
  if (!t) return undefined;
  return db.transaction("rw", db.content, db.items, async () => {
    const c = await getCard(cardId);
    if (!c || c.status !== "on") return undefined;
    const todo: Item = { id: newId(), kind: "task", title: t, links: [], areaId: "content", priority: 2, status: "open", contentId: c.id, createdAt: today, touchedAt: today };
    await db.items.add(todo);
    return ((await db.items.get(todo.id)) ?? todo) as Item;
  });
}

/** The to-dos linked to a card (open and done, not its post reminder), in the order they were added. */
export function cardTodos(items: readonly Item[], card: ContentCard): Item[] {
  return items
    .filter((i) => i.contentId === card.id && i.id !== card.reminderId && (i.status === "open" || i.status === "done"))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Delete: the card goes to the Bin, and its post reminder with it. Its other to-dos stay (still linked). */
export async function deleteCard(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.content, db.items, async () => {
    const c = await getCard(id);
    if (!c || c.status !== "on") return;
    const binned = await syncReminder({ ...strip(c), status: "deleted", deletedAt: today } as ContentCard, today);
    await db.content.put(binned);
  });
}

/** Binned cards, newest deletion first. */
export async function listCardBin(): Promise<ContentCard[]> {
  const bin = (await db.content.where("status").equals("deleted").toArray()).filter((r): r is ContentCard => r.kind === "card");
  return bin.sort((a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? "") || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

export async function restoreCardFromBin(id: string): Promise<void> {
  await db.transaction("rw", db.content, async () => {
    const c = await getCard(id);
    if (!c || c.status !== "deleted") return;
    const { deletedAt: _d, ...rest } = strip(c);
    await db.content.put({ ...rest, status: "on" } as ContentCard);
  });
}

/** The tombstone of an emptied card: none of her words, days or links (repo.ts emptyBin). */
export function cardTombstone(c: ContentCard): ContentCard {
  return { id: c.id, kind: "card", status: "purged", createdAt: c.createdAt } as ContentCard;
}

// ---- Reel Lab ----

/** The last Reel Lab import (synced), if any. */
export async function getReelLab(): Promise<ReelLabSnapshot | undefined> {
  const r = (await db.content.get(REELLAB_ID)) as ContentRow | undefined;
  return r?.kind === "reellab" ? r : undefined;
}

/** Saves an import, replacing the one before (it keeps its first day as createdAt). */
export async function importReelLab(snapshot: ReelLabSnapshot): Promise<void> {
  await db.transaction("rw", db.content, async () => {
    const before = await getReelLab();
    const { updatedAt: _u, ...rest } = snapshot;
    await db.content.put({ ...rest, createdAt: before?.createdAt ?? snapshot.createdAt } as ReelLabSnapshot);
  });
}

/** The live card made from this brief or reel, if there is one (Make it a card never makes two). */
export function cardFrom(cards: readonly ContentCard[], kind: "brief" | "pick", ref: string): ContentCard | undefined {
  return cards.find((c) => c.status === "on" && c.from?.kind === kind && c.from.ref === ref);
}

/** Make it a card: a new card from a Reel Lab brief or reel, unless one is on the Board already. */
export async function makeCardFrom(input: CardInput & { from: NonNullable<ContentCard["from"]> }, today: ISODate): Promise<ContentCard> {
  const there = cardFrom(await listCards(), input.from.kind, input.from.ref);
  return there ?? createCard(input, today);
}
