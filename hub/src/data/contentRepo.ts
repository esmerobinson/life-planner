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

import { db, type HubDB } from "./db";
import { keepOwnStamps } from "./changeTracking";
import { newId } from "../domain/ids";
import {
  cardFromPlannerPost, cardFromReel, compact, CONTENT_LIMITS, isLiveCard, isReelCode, REELLAB_ID, stagePatch, starId,
  type ContentCard, type LibraryReel, type PlannerPost, type ContentRow, type ContentStage, type ReelLabSnapshot, type ReelStar,
} from "../domain/content";
import type { ISODate, Item } from "../domain/types";
import { isResultCount, isSkipRate, RESULT_COUNTS, type Shot } from "../domain/content";
import { tidyShots } from "../domain/contentShots";
import { momentMs, nextFreeSlot, readyCardFromReel, type ReelForCard } from "../domain/contentWorkflow";
import {
  defaultPostTime, focusId, INBOX_ID, isContentMoment, isContentMonth, TRIAGE_CHOICES, triageId,
  type FocusNote, type InboxMark, type ReelTriage, type TriageChoice,
  briefRowId, type BriefRow, type ReelLabBrief,
} from "../domain/content";

/** What she fills in when adding a card; the rest (id, status, dates) is the app's. */
export type CardInput = Pick<ContentCard, "title"> &
  Partial<Pick<ContentCard, "id" | "stage" | "postDate" | "postTime" | "notes" | "link" | "postedUrl" | "from" | "goalId" | "series" | "format" | "sound" | "hook" | "refs" | "shots" | "views" | "likes" | "sends" | "saves" | "follows" | "skip" | "learned" | "mine" | "why" | "structure">>;

/** An edit: a field given as undefined is removed. */
export type CardPatch = Partial<{ [K in Exclude<keyof CardInput, "id">]: CardInput[K] | undefined }>;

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
  // Series, format, sound, hook: trimmed and cut; blank removes them.
  for (const [k, max] of [["series", CONTENT_LIMITS.short], ["format", CONTENT_LIMITS.short], ["sound", CONTENT_LIMITS.sound], ["hook", CONTENT_LIMITS.hook]] as const) {
    if (!(k in out)) continue;
    const v = typeof out[k] === "string" ? (out[k] as string).trim().slice(0, max) : "";
    out[k] = v || undefined;
  }
  if ("refs" in out) {
    const refs = Array.isArray(out.refs) ? [...new Set((out.refs as unknown[]).filter(isReelCode))].slice(0, CONTENT_LIMITS.refs) : [];
    out.refs = refs.length ? refs : undefined;
  }
  if ("notes" in out) {
    const v = typeof out.notes === "string" ? (out.notes as string).trimEnd().slice(0, CONTENT_LIMITS.notes) : "";
    out.notes = v || undefined;
  }
  // Content studio (10 Dec 2026): the shot list made valid; results kept only when they are ones.
  if ("shots" in out) {
    const shots = tidyShots(out.shots);
    out.shots = shots.length ? shots : undefined;
  }
  for (const k of RESULT_COUNTS) if (k in out && !isResultCount(out[k])) out[k] = undefined;
  if ("skip" in out && !isSkipRate(out.skip)) out.skip = undefined;
  for (const [k, max] of [["mine", CONTENT_LIMITS.mine], ["why", CONTENT_LIMITS.why], ["structure", CONTENT_LIMITS.structure]] as const) {
    if (!(k in out)) continue;
    const v = typeof out[k] === "string" ? (out[k] as string).trimEnd().slice(0, max) : "";
    out[k] = v || undefined;
  }
  if ("learned" in out) {
    const v = typeof out.learned === "string" ? (out.learned as string).trim().slice(0, CONTENT_LIMITS.learned) : "";
    out.learned = v || undefined;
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
export async function createCard(input: CardInput, today: ISODate, opts: { lowStamp?: boolean } = {}): Promise<ContentCard> {
  return db.transaction("rw", db.content, db.items, async () => {
    // Made by Plan this or an import (review content-reel-lab I1): the row (and its reminder) keep
    // a stamp older than any real edit, so a copy another device made or edited first always wins.
    if (opts.lowStamp) keepOwnStamps();
    const row = compact({
      stage: "idea" as ContentStage,
      ...tidy(input),
      id: input.id ?? newId(),
      kind: "card" as const,
      status: "on" as const,
      createdAt: today,
      updatedAt: opts.lowStamp ? 1 : undefined,
    }) as ContentCard;
    if (row.stage === "posted") Object.assign(row, compact(stagePatch(row, "posted", today)));
    await db.content.add(row);
    // A card made with a post day gets its reminder at once (Esme, 1 Dec: it switches on by itself).
    await keepReminder(row, today, { dayChanged: Boolean(row.postDate) });
    return ((await db.content.get(row.id)) as ContentCard | undefined) ?? row; // as stored, with its updatedAt
  });
}

/**
 * The id of a card's post reminder (fix round 1, review I1/I2): the link lives in the to-do's own id,
 * so a card row that loses a sync conflict, or a Bin round trip, never orphans it, and two devices
 * switching it on before they sync make the same row (one reminder, never two).
 */
export const reminderIdFor = (cardId: string) => `post:${cardId}`;

/** Why the reminder is being looked at (what may bring a missing one back or reopen a done one). */
interface ReminderWhy {
  /** The card just moved back out of Posted: a reminder Posted ticked off opens again. */
  leftPosted?: boolean;
  /** The card has a new post day: switched on by itself (unless she switched it off for this card). */
  dayChanged?: boolean;
  /** "Remind me to post" ticked, or the card restored from the Bin. */
  bringBack?: boolean;
}

const isLive = (i: Item | undefined): boolean => Boolean(i && (i.status === "open" || i.status === "done"));

/**
 * Keeps a card's post reminder ("post:<card id>", "Post: <title>" in Content on the post day at its
 * time) in step with the card, inside a transaction on content and items:
 * - card in the Bin, or no post day: an open reminder goes to the Bin (a done one stays done);
 * - no live reminder: one is made (or the binned one brought back) only for a new day, Remind me, or
 *   a Restore, never when she switched it off for this card, never for a day gone or a posted card;
 * - Posted ticks it off; a new title, day or time follow; a done one opens again only when the card
 *   moved back out of Posted or got a new day still to come.
 */
async function keepReminder(card: ContentCard, today: ISODate, why: ReminderWhy = {}): Promise<void> {
  const id = reminderIdFor(card.id);
  if (id.length > CONTENT_LIMITS.id) return; // never with the app's own ids
  const todo = await db.items.get(id);
  if (card.status !== "on" || !card.postDate) {
    if (todo?.status === "open") await db.items.update(id, { status: "deleted", deletedAt: today, touchedAt: today });
    return;
  }
  const want = { title: postReminderTitle(card.title), pinnedDate: card.postDate, time: card.postTime };
  if (!todo || !isLive(todo)) {
    if (card.noReminder || !(why.dayChanged || why.bringBack)) return;
    if (card.stage === "posted" || card.postDate < today) return;
    const kept = todo && todo.status !== "purged" ? todo : undefined;
    const { updatedAt: _u, deletedAt: _d, completedAt: _c, ...base } = kept ?? ({} as Item);
    await db.items.put(compact({
      ...base,
      links: base.links ?? [],
      priority: base.priority ?? (2 as const),
      ...want,
      id,
      kind: "task" as const,
      areaId: "content" as const,
      status: "open" as const,
      contentId: card.id,
      createdAt: kept?.createdAt ?? today,
      touchedAt: today,
    }) as Item);
    return;
  }
  if (card.stage === "posted") {
    if (todo.status === "open") await db.items.update(id, { status: "done", completedAt: today, touchedAt: today });
    return;
  }
  const reopen = todo.status === "done" && card.postDate >= today && Boolean(why.leftPosted || why.dayChanged);
  if (reopen || todo.title !== want.title || todo.pinnedDate !== want.pinnedDate || todo.time !== want.time || todo.contentId !== card.id) {
    const { updatedAt: _u, completedAt: _c, ...rest } = todo;
    const done = todo.status === "done" && !reopen ? { completedAt: todo.completedAt } : {};
    await db.items.put(compact({ ...rest, ...want, ...done, contentId: card.id, ...(reopen ? { status: "open" as const } : {}), touchedAt: today }) as Item);
  }
}

/** Edits a live card. A field given as undefined is removed. Its post reminder follows. */
export async function updateCard(id: string, patch: CardPatch, today: ISODate): Promise<void> {
  await db.transaction("rw", db.content, db.items, async () => {
    const c = await getCard(id);
    if (!c || c.status !== "on") return;
    let next = compact({ ...strip(c), ...tidy(patch) }) as ContentCard;
    if (patch.stage !== undefined && patch.stage !== c.stage) next = compact({ ...next, ...stagePatch(c, patch.stage, today) }) as ContentCard;
    await db.content.put(next);
    await keepReminder(next, today, {
      leftPosted: c.stage === "posted" && next.stage !== "posted",
      dayChanged: next.postDate !== undefined && next.postDate !== c.postDate,
    });
  });
}

/**
 * Changes a card's shot list (Projects): `change` gets the list as saved NOW (read inside the write,
 * so two quick edits never undo each other) and gives the new one.
 */
export async function changeShots(id: string, change: (shots: Shot[]) => Shot[], today: ISODate): Promise<void> {
  await db.transaction("rw", db.content, db.items, async () => {
    const c = await getCard(id);
    if (!c || c.status !== "on") return;
    const next = change(c.shots ?? []);
    if (next === c.shots) return;
    await updateCard(id, { shots: next }, today);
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
 * "Remind me to post". On by itself once a card has a post day (Esme, 1 Dec 2026); here she switches
 * it off for this card (the reminder goes to the Bin and stays off when the day changes) or on again
 * (the same reminder comes back, on the card's day). Returns whether a reminder is on now.
 */
export async function setPostReminder(id: string, on: boolean, today: ISODate): Promise<boolean> {
  return db.transaction("rw", db.content, db.items, async () => {
    const c = await getCard(id);
    if (!c || c.status !== "on") return false;
    const rid = reminderIdFor(c.id);
    if (!on) {
      const todo = await db.items.get(rid);
      if (isLive(todo)) await db.items.update(rid, { status: "deleted", deletedAt: today, touchedAt: today });
      if (!c.noReminder) await db.content.put({ ...strip(c), noReminder: true } as ContentCard);
      return false;
    }
    if (!c.postDate) return false;
    const { noReminder: _n, ...rest } = strip(c);
    if (c.noReminder) await db.content.put(rest as ContentCard);
    await keepReminder(rest as ContentCard, today, { bringBack: true });
    return isLive(await db.items.get(rid));
  });
}

/**
 * After sync replaced cards with another device's copy (review content-reel-lab I1): an open post
 * reminder that only Plan this or an import made (still on its low stamp, never written since) follows
 * the card that won. Its card in the Bin, or with no post day: the reminder goes to the Bin; posted:
 * ticked off; a new title, day or time: moved. Never makes one. A reminder she or the app wrote for
 * real is left alone (content-planning I1: it survives a card conflict). A tracked write, so the
 * change reaches every device. `d` is the device's database.
 */
export async function keepRemindersInStep(d: HubDB, cardIds: readonly string[], today: ISODate): Promise<void> {
  if (!cardIds.length) return;
  await d.transaction("rw", d.content, d.items, async () => {
    for (const cid of cardIds) {
      const rid = reminderIdFor(cid);
      const todo = await d.items.get(rid);
      if (todo?.status !== "open") continue;
      // Still on the stamp an import gives (its createdAt, keepOwnStamps): never written since.
      const made = Date.parse(todo.createdAt);
      if (!(typeof todo.updatedAt === "number" && Number.isFinite(made) && todo.updatedAt <= made)) continue;
      const row = (await d.content.get(cid)) as ContentRow | undefined;
      const card = row?.kind === "card" ? row : undefined;
      if (!card || card.status !== "on" || !card.postDate) {
        await d.items.update(rid, { status: "deleted", deletedAt: today, touchedAt: today });
      } else if (card.stage === "posted") {
        await d.items.update(rid, { status: "done", completedAt: today, touchedAt: today });
      } else {
        const want = { title: postReminderTitle(card.title), pinnedDate: card.postDate, time: card.postTime };
        if (todo.title !== want.title || todo.pinnedDate !== want.pinnedDate || todo.time !== want.time) {
          const { updatedAt: _u, ...rest } = todo;
          await d.items.put(compact({ ...rest, ...want, touchedAt: today }) as Item);
        }
      }
    }
  });
}

/**
 * A "Post: …" to-do just restored from the Bin (repo.ts restoreFromBin): it is its card's reminder
 * again, in step with the card (or back in the Bin, when the card has no day or is binned itself).
 */
export async function relinkReminder(itemId: string, today: ISODate): Promise<void> {
  if (!itemId.startsWith("post:")) return;
  await db.transaction("rw", db.content, db.items, async () => {
    const card = await getCard(itemId.slice("post:".length));
    if (card?.status === "on") await keepReminder(card, today);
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
  const reminder = reminderIdFor(card.id);
  return items
    .filter((i) => i.contentId === card.id && i.id !== reminder && i.id !== card.reminderId && (i.status === "open" || i.status === "done"))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Whether a card's post reminder is on (its to-do is open or done), from the lists a page holds. */
export const reminderOn = (items: readonly Item[], card: ContentCard) =>
  items.some((i) => i.id === reminderIdFor(card.id) && (i.status === "open" || i.status === "done"));

/** Delete: the card goes to the Bin, and its open post reminder with it. Its other to-dos stay (still linked). */
export async function deleteCard(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.content, db.items, async () => {
    const c = await getCard(id);
    if (!c || c.status !== "on") return;
    const binned = { ...strip(c), status: "deleted", deletedAt: today } as ContentCard;
    await db.content.put(binned);
    await keepReminder(binned, today);
  });
}

/** Binned cards, newest deletion first. */
export async function listCardBin(): Promise<ContentCard[]> {
  const bin = (await db.content.where("status").equals("deleted").toArray()).filter((r): r is ContentCard => r.kind === "card");
  return bin.sort((a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? "") || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

/** Restore: the card comes back, and its post reminder with it (unless she had switched it off). */
export async function restoreCardFromBin(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.content, db.items, async () => {
    const c = await getCard(id);
    if (!c || c.status !== "deleted") return;
    const { deletedAt: _d, ...rest } = strip(c);
    const back = { ...rest, status: "on" } as ContentCard;
    await db.content.put(back);
    await keepReminder(back, today, { bringBack: true });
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
export function cardFrom(cards: readonly ContentCard[], kind: NonNullable<ContentCard["from"]>["kind"], ref: string): ContentCard | undefined {
  return cards.find((c) => c.status === "on" && c.from?.kind === kind && c.from.ref === ref);
}

/** Make it a card: a new card from a Reel Lab brief or reel, unless one is on the Board already (one transaction: review M4). */
export async function makeCardFrom(input: CardInput & { from: NonNullable<ContentCard["from"]> }, today: ISODate): Promise<ContentCard> {
  return db.transaction("rw", db.content, db.items, async () => {
    const there = cardFrom(await listCards(), input.from.kind, input.from.ref);
    return there ?? createCard(input, today);
  });
}

/** A Plan this card's id: from the reel's code, so two devices planning it make the same card. */
export const reelCardId = (code: string) => `reel-${code}`;

/**
 * Plan this (the Library, 3 Dec 2026): a card made from the reel, with the reel as its source,
 * unless a live card from that reel is on the Board already (then that one). Never two: one
 * transaction, and its id comes from the reel's code (a new id only when that one is in the Bin).
 */
export async function planReel(reel: LibraryReel, today: ISODate): Promise<ContentCard> {
  return db.transaction("rw", db.content, db.items, async () => {
    const input = cardFromReel(reel);
    const there = cardFrom(await listCards(), "pick", reel.code);
    if (there) return there;
    const id = reelCardId(reel.code);
    return createCard({ ...input, id: (await db.content.get(id)) ? newId() : id }, today, { lowStamp: true });
  });
}

// ---- Stars (3 Dec 2026): one row per reel, never deleted ----

/** The reels she has starred (codes). */
export async function listStars(): Promise<Set<string>> {
  const rows = (await db.content.where("kind").equals("star").toArray()) as ReelStar[];
  return new Set(rows.filter((r) => r.on).map((r) => r.code));
}

/** Stars or unstars a reel (its row stays, on: false, so the change syncs). Throws for a code that isn't one. */
export async function setStar(code: string, on: boolean, today: ISODate): Promise<void> {
  if (!isReelCode(code)) throw new Error("not a reel code");
  await db.transaction("rw", db.content, async () => {
    const r = (await db.content.get(starId(code))) as ContentRow | undefined;
    if (r?.kind === "star") {
      if (r.on !== on) await db.content.put({ ...strip(r), on } as ReelStar);
      return;
    }
    await db.content.put({ id: starId(code), kind: "star", code, on, createdAt: today });
  });
}

/**
 * The claude.ai board's stars (the export's): each reel with no star row here gets one, on. A reel
 * she starred or unstarred here is left as she set it. Returns how many were new.
 */
export async function importStars(codes: readonly string[], today: ISODate): Promise<number> {
  return db.transaction("rw", db.content, async () => {
    let made = 0;
    for (const code of new Set(codes)) {
      if (!isReelCode(code) || (await db.content.get(starId(code)))) continue;
      // A stamp older than any real star or unstar (review M4): one made on another device wins.
      keepOwnStamps();
      await db.content.put({ id: starId(code), kind: "star", code, on: true, createdAt: today, updatedAt: 1 });
      made++;
    }
    return made;
  });
}

/**
 * The Reel Lab artifact's Planner posts (Esme, 1 Dec 2026: keep both planners): each becomes a Board
 * card "From Reel Lab planner", its id from the post's, so it is made once (on any device), with its
 * series, format, sound, hook, notes and reels (3 Dec), and a dated one the default post time in
 * `zone` (this device's when not given). One way for now: a card already made (edited, or in the
 * Bin) is left as it is. Returns how many were new.
 */
export async function importPlannerPosts(posts: readonly PlannerPost[], today: ISODate, zone?: string): Promise<number> {
  const here = zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return db.transaction("rw", db.content, db.items, async () => {
    let made = 0;
    for (const p of posts) {
      const input = cardFromPlannerPost(p, here);
      if (await db.content.get(input.id)) continue;
      await createCard(input, today, { lowStamp: true });
      made++;
    }
    return made;
  });
}

// ---- Content workflow (15 Dec 2026): triage, the New saves inbox, a ready card, the month's focus ----

/** Her triage of each reel (code → choice). */
export async function listTriage(): Promise<Map<string, TriageChoice>> {
  const rows = (await db.content.where("kind").equals("triage").toArray()) as ReelTriage[];
  return new Map(rows.map((r) => [r.code, r.choice]));
}

/** Triages a reel (Make this week, Make someday, Just inspo, Skip): one row per reel, the last choice wins. */
export async function setTriage(code: string, choice: TriageChoice, today: ISODate): Promise<void> {
  if (!isReelCode(code) || !TRIAGE_CHOICES.includes(choice)) throw new Error("not a reel code or a choice");
  await db.transaction("rw", db.content, async () => {
    const r = (await db.content.get(triageId(code))) as ContentRow | undefined;
    if (r?.kind === "triage" && r.choice === choice) return;
    await db.content.put({ id: triageId(code), kind: "triage", code, choice, createdAt: r?.createdAt ?? today });
  });
}

/** The New saves inbox mark, if she ever cleared it. */
export async function getInbox(): Promise<InboxMark | undefined> {
  const r = (await db.content.get(INBOX_ID)) as ContentRow | undefined;
  return r?.kind === "inbox" ? r : undefined;
}

/** Clears New saves up to `upTo` (the newest first-fetched moment shown). Only ever moves forward. */
export async function clearInbox(upTo: string, today: ISODate): Promise<void> {
  if (!isContentMoment(upTo)) throw new Error("not a moment");
  await db.transaction("rw", db.content, async () => {
    const before = await getInbox();
    if (before && momentMs(before.clearedAt) >= momentMs(upTo)) return;
    // Its sync stamp is the mark itself (review 4): of two devices' marks the later one always wins,
    // whichever synced last (last write wins by stamp), so the inbox never moves back.
    keepOwnStamps();
    const stamp = Math.max(1, Math.floor(momentMs(upTo)), (before?.updatedAt ?? 0) + 1);
    await db.content.put({ id: INBOX_ID, kind: "inbox", clearedAt: upTo, createdAt: before?.createdAt ?? today, updatedAt: stamp });
  });
}

/** This month's focus note ("YYYY-MM"), if she wrote one. */
export async function getFocus(month: string): Promise<FocusNote | undefined> {
  const r = (await db.content.get(focusId(month))) as ContentRow | undefined;
  return r?.kind === "focus" ? r : undefined;
}

/** Saves a month's focus note (trimmed; blank keeps the row, empty, so the clearing syncs). */
export async function setFocus(month: string, text: string, today: ISODate): Promise<void> {
  if (!isContentMonth(month)) throw new Error("not a month");
  const t = text.trim().slice(0, CONTENT_LIMITS.focus);
  await db.transaction("rw", db.content, async () => {
    const before = await getFocus(month);
    if (before?.text === t) return;
    await db.content.put({ id: focusId(month), kind: "focus", month, text: t, createdAt: before?.createdAt ?? today });
  });
}

/** What a ready card is for: this week (a day), someday (no day), or Plan this (a day, like this week). */
export type ReadyWhen = "week" | "someday" | "plan";

/**
 * A ready card from a reel (domain/contentWorkflow.ts readyCardFromReel), never two for one reel: an
 * existing live card from it is used (and, for this week with no day yet, gets the next free slot).
 * A new one takes its id from the reel's code and a low stamp (like Plan this), so a copy another
 * device made or edited first always wins. Make this week / someday also triage the reel.
 */
export async function planReady(
  reel: ReelForCard,
  opts: { when: ReadyWhen; series?: string; shotbank?: unknown },
  today: ISODate,
  zone?: string,
): Promise<ContentCard> {
  return db.transaction("rw", db.content, db.items, async () => {
    if (opts.when !== "plan") await setTriage(reel.code, opts.when === "week" ? "week" : "someday", today);
    const cards = await listCards();
    const there = cardFrom(cards, "pick", reel.code);
    const dated = opts.when !== "someday";
    const day = dated ? nextFreeSlot(cards, today) : undefined;
    const time = day ? defaultPostTime(day, zone) : undefined;
    if (there) {
      const patch: CardPatch = {};
      if (day && !there.postDate) Object.assign(patch, { postDate: day, postTime: time });
      if (opts.series?.trim() && !there.series) patch.series = opts.series;
      if (Object.keys(patch).length) await updateCard(there.id, patch, today);
      return (await getCard(there.id)) ?? there;
    }
    const input = readyCardFromReel(reel, { postDate: day, postTime: time, series: opts.series, shotbank: opts.shotbank });
    // The reel's own id, else the next one free after a binned card (reel-<code>-2, -3…): the same on
    // every device, so two devices planning it again still make one card (review: never two).
    let id = reelCardId(reel.code);
    for (let n = 2; (await db.content.get(id)) && n < 50; n++) id = `${reelCardId(reel.code)}-${n}`;
    if (await db.content.get(id)) id = newId();
    return createCard({ ...input, id }, today, { lowStamp: true });
  });
}

// ---- Deleted briefs (15 Dec 2026): one synced row per brief, so an import never brings one back ----

const briefRow = async (id: string): Promise<BriefRow | undefined> => {
  const r = (await db.content.get(id)) as ContentRow | undefined;
  return r?.kind === "brief" ? r : undefined;
};

/** The briefs she deleted (in the Bin, or emptied from it): their brief ids. */
export async function hiddenBriefs(): Promise<Set<string>> {
  const rows = (await db.content.where("kind").equals("brief").toArray()) as BriefRow[];
  return new Set(rows.filter((r) => r.status === "deleted" || r.status === "purged").map((r) => r.brief));
}

/** Delete: the brief is hidden and goes to the Bin (its title kept there). A card made from it is never touched. */
export async function deleteBrief(brief: Pick<ReelLabBrief, "id" | "title">, today: ISODate): Promise<void> {
  const id = briefRowId(brief.id);
  await db.transaction("rw", db.content, async () => {
    const before = await briefRow(id);
    if (before?.status === "deleted") return;
    const title = brief.title.trim().slice(0, CONTENT_LIMITS.briefTitle) || brief.id;
    await db.content.put({ id, kind: "brief", brief: brief.id, status: "deleted", title, deletedAt: today, createdAt: before?.createdAt ?? today });
  });
}

/** Deleted briefs in the Bin, newest deletion first. */
export async function listBriefBin(): Promise<BriefRow[]> {
  const rows = ((await db.content.where("kind").equals("brief").toArray()) as BriefRow[]).filter((r) => r.status === "deleted");
  return rows.sort((a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? "") || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

/** Restore: the brief shows again (its row stays, on, so the restore syncs). */
export async function restoreBriefFromBin(id: string): Promise<void> {
  await db.transaction("rw", db.content, async () => {
    const r = await briefRow(id);
    if (!r || r.status !== "deleted") return;
    const { title: _t, deletedAt: _d, ...rest } = strip(r);
    await db.content.put({ ...rest, status: "on" } as BriefRow);
  });
}

/** The tombstone of an emptied brief: still hidden, none of its words (repo.ts emptyBin). */
export const briefTombstone = (r: BriefRow): BriefRow => ({ id: r.id, kind: "brief", brief: r.brief, status: "purged", createdAt: r.createdAt });
