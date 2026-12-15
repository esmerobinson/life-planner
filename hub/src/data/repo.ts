import { db } from "./db";
import { MAX_GOAL_NOTES, MAX_GOAL_TEXT, MAX_MONTH_GOALS, MAX_MONTH_LOG, MAX_MONTH_TARGET, MAX_MONTH_TITLE } from "./validate";
import { newId } from "../domain/ids";
import { pictureIds, shownPictureIds } from "../domain/page";
import { deferBinPhotos, noteRemovedPhotos, purgeAllowed, sweepIn } from "./photoPurge";
import { COPIES_KEY, picturesOf, splitCopiesFor } from "./restoreCopies";
import { addDays, isValidISODate, mondayOf, monthOf } from "../domain/dates";
import { plannedFromLastMonth } from "../domain/goalCounts";
import { isHabit, validPerWeek, withDoneDate, withoutDoneDate } from "../domain/habits";
import { milestoneTask } from "../domain/milestones";
import { noteSessionTicks } from "./sessionTicks";
import { tickFields } from "./togetherTicks";
import {
  DEFAULT_SESSIONS, MAX_SESSION_DETAILS, MAX_SESSION_TITLE, MAX_SESSIONS, MIN_SESSIONS, doneTodayIndex, isProject, newSessions,
  nextSessionIndex, withSessions,
} from "../domain/projects";
import { SUGGESTED_GOALS, suggestedGoalRow } from "../domain/suggestedGoals";
import { BOOK_AREA, BOOK_FIELDS, BOOK_LIMITS, isBook, isWebLink } from "../domain/books";
import { MAX_FORMER_GOALS } from "../domain/goalsV2Limits";
export * from "./journalRepo";
export * from "./highlightRepo";
export * from "./routineRepo";
export * from "./didRepo";
export * from "./meetingsRepo";
export * from "./suggestionsRepo";
export * from "./goalsV2Repo";
export * from "./triggerRepo";
import { meetingTombstone } from "./meetingsRepo";
export * from "./contentRepo";
import { briefTombstone, cardTombstone, relinkReminder } from "./contentRepo";
import type { BriefRow } from "../domain/content";
import {
  AREA_IDS, type AreaId, type BookStatus, type CountSource, type FileRow, type Goal, type ISODate, type Item, type Milestone, type MonthGoal,
  type Session, type Weekday, WEEKDAYS,
} from "../domain/types";

export async function createItem(
  input: Omit<Item, "id" | "status" | "links" | "createdAt" | "touchedAt"> & { links?: string[] },
  today: ISODate,
): Promise<Item> {
  const item: Item = {
    ...input,
    id: newId(),
    status: "open",
    links: input.links ?? [],
    createdAt: today,
    touchedAt: today,
  };
  await db.items.add(item);
  return (await db.items.get(item.id)) ?? item; // as stored, with its updatedAt
}

/**
 * Creates a goal. Milestones given here become milestone-flagged linked tasks in the
 * goal's area (round 3: there is no separate milestones list), in the same transaction;
 * the goal's own list stays empty.
 */
export async function createGoal(
  input: Omit<Goal, "id" | "createdAt" | "milestones"> & { milestones?: Milestone[] },
  today: ISODate,
): Promise<Goal> {
  if (input.kind === "finite" && !input.deadline) {
    throw new Error("finite goals need a deadline");
  }
  const { milestones = [], ...rest } = input;
  const goal: Goal = {
    ...rest,
    id: newId(),
    milestones: [],
    createdAt: today,
  };
  return db.transaction("rw", db.goals, db.items, async () => {
    await db.goals.add(goal);
    if (milestones.length) await db.items.bulkAdd(milestones.map((m, i) => milestoneTask(goal, m, today, i)));
    return (await db.goals.get(goal.id)) ?? goal; // as stored, with its updatedAt
  });
}

/** The goal fields the panel's Edit mode may change. */
export interface GoalPatch {
  title?: string;
  areaId?: AreaId;
  /** "finite" (finish by a date) or "practice". Practice drops the deadline. */
  kind?: Goal["kind"];
  deadline?: ISODate | undefined;
  monthlyTarget?: number | undefined;
  /** Blank text removes them. At most MAX_GOAL_TEXT characters each (notes: MAX_GOAL_NOTES). */
  why?: string | undefined;
  cadence?: string | undefined;
  notes?: string | undefined;
  /** "daily" makes it a daily goal (and a practice); undefined takes that off. */
  rhythm?: "daily" | undefined;
  /** What counts for it by itself; an empty list or undefined removes the field. */
  countsFrom?: CountSource[] | undefined;
}

/**
 * Edits a goal in one transaction, with the same rules as createGoal (a finite goal keeps
 * a real deadline; goals are never in the inbox). A key that is present with the value
 * undefined clears that field. Milestones and source are never touched.
 */
export async function updateGoal(id: string, patch: GoalPatch, _today: ISODate): Promise<void> {
  await db.transaction("rw", db.goals, async () => {
    const goal = await db.goals.get(id);
    if (!goal) throw new Error("that goal does not exist");
    const next: Goal = { ...goal };
    if ("title" in patch) {
      const title = (patch.title ?? "").trim();
      if (!title) throw new Error("a goal needs a title");
      next.title = title;
    }
    if ("areaId" in patch) {
      if (!patch.areaId || patch.areaId === "inbox" || !(AREA_IDS as readonly string[]).includes(patch.areaId)) {
        throw new Error("a goal needs an area other than the inbox");
      }
      next.areaId = patch.areaId;
    }
    if ("kind" in patch) {
      if (patch.kind !== "finite" && patch.kind !== "practice") throw new Error("a goal is finite or practice");
      next.kind = patch.kind;
      if (patch.kind === "practice") delete next.deadline;
      if (patch.kind === "finite" && patch.rhythm !== "daily") delete next.rhythm; // a daily goal is a practice
    }
    for (const key of ["why", "cadence", "notes"] as const) {
      if (!(key in patch)) continue;
      const text = patch[key];
      if (text === undefined || !text.trim()) delete next[key];
      else if (text.length > (key === "notes" ? MAX_GOAL_NOTES : MAX_GOAL_TEXT)) {
        throw new Error(`at most ${key === "notes" ? MAX_GOAL_NOTES : MAX_GOAL_TEXT} characters`);
      }
      else next[key] = text;
    }
    if ("deadline" in patch) {
      if (patch.deadline === undefined) delete next.deadline;
      else next.deadline = patch.deadline;
    }
    if (next.deadline !== undefined && !isValidISODate(next.deadline)) throw new Error("that deadline is not a real date");
    if (next.kind === "finite" && !next.deadline) throw new Error("finite goals need a deadline");
    if ("monthlyTarget" in patch) {
      const t = patch.monthlyTarget;
      if (t === undefined) delete next.monthlyTarget;
      else if (!Number.isInteger(t) || t < 1) throw new Error("a monthly target is a whole number, 1 or more");
      else next.monthlyTarget = t;
    }
    if ("rhythm" in patch) {
      if (patch.rhythm === "daily") {
        next.rhythm = "daily";
        next.kind = "practice";
        delete next.deadline;
      } else delete next.rhythm;
    }
    if ("countsFrom" in patch) {
      const seen = new Set<string>();
      const list = (patch.countsFrom ?? []).filter((s) => {
        const k = typeof s === "string" ? s : `area:${s.area}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      if (list.length) next.countsFrom = list;
      else delete next.countsFrom;
    }
    await db.goals.put(next);
  });
}

/**
 * Updates an item. A key that is present with the value undefined is REMOVED from the
 * row (e.g. `{ kind: "idea", due: undefined, recur: undefined }`); keys left out of the
 * patch are untouched.
 */
export async function updateItem(id: string, patch: Partial<Item>, today: ISODate): Promise<void> {
  if (!("goalId" in patch)) {
    await db.items.update(id, { ...patch, touchedAt: today });
    return;
  }
  // A goal change from any form (the side panel's Edit, …) notes the goal it left, as linkItem
  // does, so that goal's past months never drop (review N3).
  await db.transaction("rw", db.items, async () => {
    const it = await db.items.get(id);
    if (!it) return;
    const had = it.goalId;
    const extra: Partial<Item> =
      had && had !== patch.goalId ? { formerGoals: [...(it.formerGoals ?? []), { goalId: had, until: today }].slice(-MAX_FORMER_GOALS) } : {};
    await db.items.update(id, { ...patch, ...extra, touchedAt: today });
  });
}

/**
 * Turns an item into a practice goal in ONE transaction: the goal is created (title and
 * notes from the item) and the item is archived, never deleted, with "Became a goal:
 * <title>" appended to its notes. Goals cannot live in the inbox, so an inbox area
 * becomes admin. Returns the new goal.
 */
export async function itemToGoal(itemId: string, areaId: AreaId, today: ISODate): Promise<Goal> {
  const area: AreaId = areaId === "inbox" ? "admin" : areaId;
  if (!(AREA_IDS as readonly string[]).includes(area)) throw new Error("that area does not exist");
  return db.transaction("rw", db.items, db.goals, async () => {
    const item = await db.items.get(itemId);
    if (!item) throw new Error("that item does not exist");
    if (item.status !== "open") throw new Error("only an open item can become a goal");
    const goal: Goal = {
      id: newId(),
      title: item.title,
      areaId: area,
      kind: "practice",
      milestones: [],
      // Goals v2 (design 5.8): a goal with nothing to do yet is saved inactive ("Add a next step").
      active: false,
      createdAt: today,
    };
    // A goal's notes are limited to 4000 characters (the backup validator's rule); the full text stays on the item.
    if (item.notes) goal.notes = item.notes.slice(0, 4000);
    await db.goals.add(goal);
    const line = `Became a goal: ${goal.title}`;
    await db.items.update(itemId, {
      status: "archived",
      touchedAt: today,
      notes: item.notes ? `${item.notes}\n${line}` : line,
    });
    return (await db.goals.get(goal.id)) ?? goal; // as stored, with its updatedAt
  });
}

/**
 * Ticks an item off. A to-do becomes done (completedAt today). A habit (an open recurring
 * to-do) instead logs today in its doneDates and stays open: it never goes to Done.
 */
export async function tickItem(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, db.syncMeta, async () => {
    const item = await db.items.get(id);
    if (!item || item.status === "done") return;
    if (isProject(item)) {
      // A project logs its next session today; with every session done already, it is just done.
      const i = nextSessionIndex(item, today);
      const sessions = item.sessions!.map((s, k) => (k === i ? { ...s, doneOn: today } : s));
      await putProject(item, { ...withSessions(item, sessions, today), touchedAt: today });
      return;
    }
    if (isHabit(item) && item.status === "open") {
      if (item.doneDates?.includes(today)) return;
      await db.items.update(id, { doneDates: withDoneDate(item.doneDates, today), touchedAt: today });
      return;
    }
    // One of Oliver's to-dos: her tick goes with it, for Together (data/togetherTicks.ts).
    await db.items.update(id, { status: "done", completedAt: today, touchedAt: today, ...(await tickFields(item, true)) });
  });
}

/** Unticks: a done item is open again; a habit loses today from its doneDates. */
export async function untickItem(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, db.syncMeta, async () => {
    const item = await db.items.get(id);
    if (!item) return;
    if (isProject(item)) {
      // A done project with open sessions left (an older app ticked it as a plain to-do, or
      // a done to-do became a project) just reopens; its sessions stay as they are.
      if (item.status === "done" && item.sessions!.some((s) => s.doneOn === undefined)) {
        const { completedAt: _c, ...rest } = item;
        await db.items.put({ ...rest, status: "open", touchedAt: today });
        return;
      }
      // Otherwise today's session comes off; a done project (its last session ticked)
      // reopens with that last-ticked session unticked.
      let i = doneTodayIndex(item, today);
      if (i < 0 && item.status === "done") i = lastTicked(item.sessions!);
      if (i < 0) return;
      const sessions = item.sessions!.map((s, k) => (k === i ? withoutDone(s) : s));
      await putProject(item, { ...withSessions(item, sessions, today), touchedAt: today });
      return;
    }
    if (isHabit(item) && item.status === "open") {
      if (!item.doneDates?.includes(today)) return;
      const { doneDates, ...rest } = item;
      const left = withoutDoneDate(doneDates, today);
      await db.items.put({ ...rest, ...(left ? { doneDates: left } : {}), touchedAt: today });
      return;
    }
    // A one-off that was a habit (Stop repeating) may keep its completion day among its done
    // days (a habit ticked that day): unticking takes it off there too, so nothing counts it.
    const { completedAt, doneDates, ...rest } = item;
    const left = completedAt ? withoutDoneDate(doneDates, completedAt) : doneDates;
    const tick = item.status === "done" ? await tickFields(item, false) : {};
    await db.items.put({ ...rest, ...(left ? { doneDates: left } : {}), ...tick, status: "open", touchedAt: today });
  });
}

/**
 * Writes a project and notes any session it ticked or unticked, so a newer row from another
 * device cannot wipe the tick out (data/sessionTicks.ts). Inside a transaction over items and syncMeta.
 */
async function putProject(before: Item, next: Item): Promise<void> {
  await db.items.put(next);
  const stamp = (await db.items.get(next.id))?.updatedAt ?? 0;
  await noteSessionTicks(db, next.id, before.sessions, next.sessions ?? [], stamp);
}

/** A session without its tick. */
function withoutDone(s: Session): Session {
  const { doneOn: _d, ...rest } = s;
  return rest;
}

/** The session ticked last (latest doneOn; on a tie the later one in the list), or -1. */
function lastTicked(list: Session[]): number {
  let best = -1;
  list.forEach((s, k) => {
    if (s.doneOn !== undefined && (best < 0 || s.doneOn >= list[best].doneOn!)) best = k;
  });
  return best;
}

/**
 * Changes a live project's sessions in one transaction: `fn` gets a copy and returns the new
 * list. The status follows (done when every session is). Throws for anything not a project.
 */
async function editSessions(itemId: string, today: ISODate, fn: (list: Session[]) => Session[]): Promise<void> {
  await db.transaction("rw", db.items, db.syncMeta, async () => {
    const item = await db.items.get(itemId);
    if (!item || !isProject(item) || (item.status !== "open" && item.status !== "done")) {
      throw new Error("that project does not exist");
    }
    const next = fn(item.sessions!.map((s) => ({ ...s })));
    if (next.length < MIN_SESSIONS || next.length > MAX_SESSIONS) throw new Error(`a project has ${MIN_SESSIONS} to ${MAX_SESSIONS} sessions`);
    await putProject(item, { ...withSessions(item, next, today), touchedAt: today });
  });
}

/** A session box: ticks that session (today's date) or unticks it. Ticking the last makes the project done. */
export async function setSessionDone(itemId: string, sessionId: string, done: boolean, today: ISODate): Promise<void> {
  await editSessions(itemId, today, (list) =>
    list.map((s) => (s.id !== sessionId ? s : done ? { ...s, doneOn: s.doneOn ?? today } : withoutDone(s))),
  );
}

/**
 * A session's title, details or planned day. A key present with blank text (or undefined)
 * removes that field. Title at most 120 characters, details 1000.
 */
export async function updateSession(
  itemId: string,
  sessionId: string,
  patch: { title?: string; details?: string; plannedFor?: ISODate | undefined },
  today: ISODate,
): Promise<void> {
  if (patch.title !== undefined && patch.title.trim().length > MAX_SESSION_TITLE) {
    throw new Error(`a session title is at most ${MAX_SESSION_TITLE} characters`);
  }
  if (patch.details !== undefined && patch.details.length > MAX_SESSION_DETAILS) {
    throw new Error(`session details are at most ${MAX_SESSION_DETAILS} characters`);
  }
  if (patch.plannedFor !== undefined && !isValidISODate(patch.plannedFor)) throw new Error("that is not a real date");
  await editSessions(itemId, today, (list) =>
    list.map((s) => {
      if (s.id !== sessionId) return s;
      const next: Session = { ...s };
      if ("title" in patch) {
        const t = patch.title?.trim() ?? "";
        if (t) next.title = t;
        else delete next.title;
      }
      if ("details" in patch) {
        if (patch.details?.trim()) next.details = patch.details;
        else delete next.details;
      }
      if ("plannedFor" in patch) {
        if (patch.plannedFor !== undefined) next.plannedFor = patch.plannedFor;
        else delete next.plannedFor;
      }
      return next;
    }),
  );
}

/** "+ Add a session": an unnamed one at the end (a done project is open again). Returns its id. */
export async function addSession(itemId: string, today: ISODate): Promise<string> {
  const [s] = newSessions(1);
  await editSessions(itemId, today, (list) => [...list, s]);
  return s.id;
}

/** Removes a session that is not done (a project keeps at least one). */
export async function removeSession(itemId: string, sessionId: string, today: ISODate): Promise<void> {
  await editSessions(itemId, today, (list) => {
    const s = list.find((x) => x.id === sessionId);
    if (!s) return list;
    if (s.doneOn !== undefined) throw new Error("a done session cannot be removed");
    if (list.length <= MIN_SESSIONS) throw new Error("a project keeps at least one session");
    return list.filter((x) => x.id !== sessionId);
  });
}

/**
 * "Change to → Project": an open to-do or idea becomes a project to-do, keeping its title,
 * area, notes and deadline, with DEFAULT_SESSIONS unnamed sessions (`count` to choose). A
 * project does not repeat, so a habit's repeat days are dropped.
 */
export async function changeToProject(itemId: string, today: ISODate, count = DEFAULT_SESSIONS): Promise<void> {
  if (!Number.isInteger(count) || count < MIN_SESSIONS || count > MAX_SESSIONS) throw new Error("that is not a session count");
  await db.transaction("rw", db.items, async () => {
    const item = await db.items.get(itemId);
    if (!item || item.status !== "open") throw new Error("only an open item can become a project");
    if (isProject(item)) return;
    // Sessions an older app left on an idea or habit (dormant) come back as they were.
    const { recur: _r, ...rest } = item;
    await db.items.put({ ...rest, kind: "task", sessions: item.sessions ?? newSessions(count), touchedAt: today });
  });
}

/**
 * "Change to → Project" for a goal (fix round 1): a project to-do in its area with its title,
 * notes and deadline (`with` overrides the title, area and deadline from the panel's Edit),
 * as many sessions as its monthly target (1–20) or 4; the goal goes to the Bin (restorable),
 * never destroyed. Its linked tasks keep their goalId, as a binned goal's do. Returns the
 * project's id. One transaction.
 */
export async function goalToProject(
  goalId: string,
  today: ISODate,
  with_: { title?: string; areaId?: AreaId; deadline?: ISODate; sessions?: number } = {},
): Promise<string> {
  return db.transaction("rw", db.goals, db.items, async () => {
    const goal = await db.goals.get(goalId);
    if (!goal || goal.status !== undefined) throw new Error("that goal does not exist");
    const title = (with_.title ?? goal.title).trim();
    if (!title) throw new Error("a project needs a title");
    const areaId = with_.areaId ?? goal.areaId;
    const due = "deadline" in with_ ? with_.deadline : goal.deadline;
    if (due !== undefined && !isValidISODate(due)) throw new Error("that deadline is not a real date");
    const count = Math.min(MAX_SESSIONS, Math.max(MIN_SESSIONS, with_.sessions ?? goal.monthlyTarget ?? DEFAULT_SESSIONS));
    const item = await createItem(
      { kind: "task", title, areaId, priority: 2, ...(goal.notes ? { notes: goal.notes } : {}), ...(due ? { due } : {}) },
      today,
    );
    await changeToProject(item.id, today, count);
    await db.goals.put({ ...goal, status: "deleted", deletedAt: today });
    return item.id;
  });
}

/**
 * "Change to → Idea" / "→ To-do" for a goal: an idea (or a plain to-do) in the goal's area
 * with its title and notes (`with` overrides the title and area from the panel's Edit; a
 * to-do keeps the deadline, an idea has no due date). The goal, with everything only a goal
 * has (why, how often, month goals and log, deadline), goes to the Bin and is never
 * destroyed, so Undo can restore it. Its linked tasks keep their goalId, as a binned goal's
 * do. Returns the new item's id. One transaction.
 */
export async function goalToItem(
  goalId: string,
  kind: "idea" | "task",
  today: ISODate,
  with_: { title?: string; areaId?: AreaId; deadline?: ISODate } = {},
): Promise<string> {
  return db.transaction("rw", db.goals, db.items, async () => {
    const goal = await db.goals.get(goalId);
    if (!goal || goal.status !== undefined) throw new Error("that goal does not exist");
    const title = (with_.title ?? goal.title).trim();
    if (!title) throw new Error(`${kind === "idea" ? "an idea" : "a to-do"} needs a title`);
    const areaId = with_.areaId ?? goal.areaId;
    const due = kind === "task" ? ("deadline" in with_ ? with_.deadline : goal.deadline) : undefined;
    if (due !== undefined && !isValidISODate(due)) throw new Error("that deadline is not a real date");
    const item = await createItem(
      { kind, title, areaId, priority: 2, ...(goal.notes ? { notes: goal.notes } : {}), ...(due ? { due } : {}) },
      today,
    );
    await db.goals.put({ ...goal, status: "deleted", deletedAt: today });
    return item.id;
  });
}

export async function moveTo(
  id: string,
  list: "today" | "tomorrow" | "week",
  today: ISODate,
): Promise<void> {
  await db.transaction("rw", db.items, async () => {
    const item = await db.items.get(id);
    if (!item) return;
    const { hiddenOn: _h, pinnedDate: _p, ...rest } = item;
    const next: Item = { ...rest, touchedAt: today };
    if (list === "today") next.pinnedDate = today;
    else if (list === "tomorrow") next.pinnedDate = addDays(today, 1);
    else {
      next.weekOf = mondayOf(today);
      next.hiddenOn = today; // off Today for the rest of today, like Remove from today
    }
    await db.items.put(next);
  });
}

/**
 * Schedule for: pins the item to a day (it shows on Today that day) or, with undefined,
 * clears the pin. Pinning also clears a "Remove from today" hide so a pin for today shows
 * at once. The due date is never changed.
 */
export async function pinTo(id: string, date: ISODate | undefined, today: ISODate): Promise<void> {
  if (date !== undefined && !isValidISODate(date)) throw new Error("that is not a real date");
  await db.transaction("rw", db.items, async () => {
    const item = await db.items.get(id);
    if (!item) return;
    const { pinnedDate: _p, hiddenOn, ...rest } = item;
    const next: Item = { ...rest, touchedAt: today };
    if (date !== undefined) next.pinnedDate = date;
    else if (hiddenOn !== undefined) next.hiddenOn = hiddenOn;
    await db.items.put(next);
  });
}

export async function removeFromToday(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, async () => {
    const item = await db.items.get(id);
    if (!item) return;
    const { pinnedDate: _p, ...rest } = item;
    await db.items.put({ ...rest, hiddenOn: today, touchedAt: today });
  });
}

export async function archiveItem(id: string, today: ISODate): Promise<void> {
  await db.items.update(id, { status: "archived", touchedAt: today });
}

/**
 * Archives many items in ONE transaction (all or nothing). Never deletes; unknown ids are
 * skipped silently. Returns how many items were archived.
 */
export async function archiveItems(ids: string[], today: ISODate): Promise<number> {
  return db.transaction("rw", db.items, async () => {
    let n = 0;
    for (const id of ids) {
      if (!(await db.items.get(id))) continue;
      await db.items.update(id, { status: "archived", touchedAt: today });
      n++;
    }
    return n;
  });
}

export async function restoreItem(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, async () => {
    const item = await db.items.get(id);
    if (!item) return;
    await db.items.update(id, {
      status: item.completedAt ? "done" : "open",
      touchedAt: today,
    });
  });
}

/** Rows in the Bin, or emptied from it: never shown outside the Bin page (purged: nowhere). */
const BINNED: readonly Item["status"][] = ["deleted", "purged"];

/**
 * Oldest first: by the day made, then by id (new ids sort by when they were made, domain/ids.ts),
 * so every list (and search) has the same order on every device and every reload.
 */
const oldestFirst = <T extends { createdAt: string; id: string }>(a: T, b: T) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/**
 * Items for every list and count in the app, oldest first. Never returns Bin rows (deleted or
 * purged); without a status it returns open and done items.
 */
export async function listItems(
  filter: {
    areaId?: AreaId;
    goalId?: string;
    status?: "open" | "done" | "archived";
    kind?: Item["kind"];
  } = {},
): Promise<Item[]> {
  const all = await db.items.toArray();
  return all
    .filter(
      (i) =>
        !BINNED.includes(i.status) &&
        (filter.status ? i.status === filter.status : i.status !== "archived") &&
        (!filter.areaId || i.areaId === filter.areaId) &&
        (!filter.goalId || i.goalId === filter.goalId) &&
        (!filter.kind || i.kind === filter.kind),
    )
    .sort(oldestFirst);
}

/**
 * Live goals, oldest first, for every list, picker and count. Bin goals (deleted or purged) never
 * appear, and neither do dreams (goals v2: they share the table; listDreams returns them).
 */
export async function listGoals(): Promise<Goal[]> {
  return (await db.goals.toArray()).filter((g) => g.status === undefined && (g.kind as string) !== "dream").sort(oldestFirst);
}

/** Flags a task as one of its goal's milestones, or unflags it (the field is then removed). */
export async function setMilestone(id: string, milestone: boolean, today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, async () => {
    const item = await db.items.get(id);
    if (!item) return;
    const { milestone: _m, ...rest } = item;
    await db.items.put(milestone ? { ...rest, milestone: true, touchedAt: today } : { ...rest, touchedAt: today });
  });
}

/** "Show on Home": picks a goal for the Home goals column, or takes it off (the field is then removed). */
export async function setGoalOnHome(id: string, onHome: boolean): Promise<void> {
  await db.transaction("rw", db.goals, async () => {
    const goal = await db.goals.get(id);
    if (!goal || goal.status !== undefined) return;
    const { onHome: _o, ...rest } = goal;
    await db.goals.put(onHome ? { ...rest, onHome: true } : rest);
  });
}

/** Active / Inactive (goals redesign). Active is the default, so the field is then removed. */
export async function setGoalActive(id: string, active: boolean): Promise<void> {
  await db.transaction("rw", db.goals, async () => {
    const goal = await db.goals.get(id);
    if (!goal || goal.status !== undefined) return;
    const { active: _a, ...rest } = goal;
    await db.goals.put(active ? rest : { ...rest, active: false });
  });
}

/**
 * Changes a live goal's monthly goals in one transaction. `fn` gets a copy of the list and
 * returns the new one (or null for no change). Concurrent edits on two devices: the goal row
 * is last-write-wins, so one of two +1s made at the same moment may be lost.
 */
async function editMonthGoals(goalId: string, fn: (list: MonthGoal[], goal: Goal) => MonthGoal[] | null): Promise<void> {
  await db.transaction("rw", db.goals, async () => {
    const goal = await db.goals.get(goalId);
    if (!goal || goal.status !== undefined) throw new Error("that goal does not exist");
    const next = fn((goal.monthGoals ?? []).map((m) => ({ ...m, ...(m.log ? { log: [...m.log] } : {}) })), goal);
    if (next === null) return;
    if (next.length > MAX_MONTH_GOALS) throw new Error("that goal has too many monthly goals");
    const { monthGoals: _m, ...rest } = goal;
    await db.goals.put(next.length ? { ...rest, monthGoals: next } : rest);
  });
}

function cleanTitle(title: string): string {
  const t = title.trim();
  if (!t) throw new Error("a monthly goal needs a title");
  if (t.length > MAX_MONTH_TITLE) throw new Error(`at most ${MAX_MONTH_TITLE} characters`);
  return t;
}

function cleanTarget(target: number | undefined): number {
  if (target === undefined || !Number.isInteger(target) || target < 1 || target > MAX_MONTH_TARGET) {
    throw new Error("a count's target is a whole number, 1 or more");
  }
  return target;
}

/** "+ Add a <Month> goal": a count (with a target) or a step, for this month. */
export async function addMonthGoal(
  goalId: string,
  input: { kind: MonthGoal["kind"]; title: string; target?: number },
  today: ISODate,
): Promise<string> {
  const id = crypto.randomUUID();
  const m: MonthGoal = { id, month: monthOf(today), kind: input.kind, title: cleanTitle(input.title) };
  if (input.kind === "count") m.target = cleanTarget(input.target);
  await editMonthGoals(goalId, (list) => [...list, m]);
  return id;
}

/** Edit mode: a monthly goal's title and (counts) target. */
export async function updateMonthGoal(goalId: string, id: string, patch: { title?: string; target?: number }): Promise<void> {
  await editMonthGoals(goalId, (list) =>
    list.map((m) => {
      if (m.id !== id) return m;
      const next = { ...m };
      if (patch.title !== undefined) next.title = cleanTitle(patch.title);
      if (patch.target !== undefined && m.kind === "count") next.target = cleanTarget(patch.target);
      return next;
    }),
  );
}

/** Edit mode: removes a monthly goal. */
export async function removeMonthGoal(goalId: string, id: string): Promise<void> {
  await editMonthGoals(goalId, (list) => (list.some((m) => m.id === id) ? list.filter((m) => m.id !== id) : null));
}

/** One change made to a monthly goal during an Edit session (what Cancel may undo). */
export type MonthEdit =
  | { kind: "retitle"; id: string; from: string; to: string }
  | { kind: "retarget"; id: string; from: number; to: number }
  | { kind: "remove"; entry: MonthGoal; index: number }
  | { kind: "add"; id: string };

/**
 * Edit mode's Cancel: undoes this session's own changes, newest first, and only where the
 * goal still holds what the session set. A title or target that has changed since (say by
 * sync) stays; a removed goal comes back only if its id is still missing; an added one is
 * taken out again. Ticks and logs are never touched. Writes nothing when nothing applies.
 */
export async function undoMonthEdits(goalId: string, edits: readonly MonthEdit[]): Promise<void> {
  if (edits.length === 0) return;
  await editMonthGoals(goalId, (list) => {
    let next = list;
    for (const e of [...edits].reverse()) {
      if (e.kind === "add") next = next.filter((m) => m.id !== e.id);
      else if (e.kind === "remove") {
        if (next.some((m) => m.id === e.entry.id)) continue;
        const back = { ...e.entry, ...(e.entry.log ? { log: [...e.entry.log] } : {}) };
        next = [...next.slice(0, e.index), back, ...next.slice(e.index)];
      } else if (e.kind === "retitle") {
        next = next.map((m) => (m.id === e.id && m.title === e.to ? { ...m, title: e.from } : m));
      } else {
        next = next.map((m) => (m.id === e.id && m.target === e.to ? { ...m, target: e.from } : m));
      }
    }
    return JSON.stringify(next) === JSON.stringify(list) ? null : next;
  });
}

/** Ticks a step goal, or unticks it. */
export async function setMonthStep(goalId: string, id: string, done: boolean): Promise<void> {
  await editMonthGoals(goalId, (list) =>
    list.map((m) => {
      if (m.id !== id || m.kind !== "step") return m;
      const { done: _d, ...rest } = m;
      return done ? { ...rest, done: true } : rest;
    }),
  );
}

/** +1 on a manual count: today goes on its log (a daily goal counts days, so once a day: review M4). */
export async function plusOne(goalId: string, id: string, today: ISODate): Promise<void> {
  await editMonthGoals(goalId, (list, goal) =>
    list.map((m) => {
      if (m.id !== id || m.kind !== "count") return m;
      if (goal.rhythm === "daily" && m.log?.includes(today)) return m;
      const log = [...(m.log ?? []), today];
      if (log.length > MAX_MONTH_LOG) throw new Error("that count is full");
      return { ...m, log };
    }),
  );
}

/** −1: undoes the last +1 on a manual count. */
export async function minusOne(goalId: string, id: string): Promise<void> {
  await editMonthGoals(goalId, (list) =>
    list.map((m) => {
      if (m.id !== id || !m.log?.length) return m;
      const { log, ...rest } = m;
      const left = log.slice(0, -1);
      return left.length ? { ...rest, log: left } : rest;
    }),
  );
}

/** "Plan <Month>": this month's counts copied from last month's (steps aren't copied). */
export async function planMonth(goalId: string, today: ISODate): Promise<void> {
  await editMonthGoals(goalId, (list, goal) => {
    const plan = plannedFromLastMonth({ ...goal, monthGoals: list }, today, () => crypto.randomUUID());
    return plan.length ? [...list, ...plan] : null;
  });
}

/**
 * Adds one of the Suggested goals (only on her tap). Its id is fixed, so a second tap (or
 * another device's) changes nothing. One in the Bin is restored as it was (its monthly goals and
 * notes kept, review M2); only an emptied (purged) one is made fresh.
 */
export async function addSuggestedGoal(id: string, today: ISODate): Promise<void> {
  const s = SUGGESTED_GOALS.find((g) => g.id === id);
  if (!s) throw new Error("that is not a suggested goal");
  await db.transaction("rw", db.goals, async () => {
    const there = await db.goals.get(id);
    if (there && there.status === undefined) return;
    if (there?.status === "deleted") {
      const { status: _s, deletedAt: _d, ...rest } = there;
      await db.goals.put(rest);
      return;
    }
    await db.goals.put(suggestedGoalRow(s, today));
  });
}

/** Saves a goal's notes (the panel's page); blank text removes them. `shown`: as saveItemNotes. */
export async function saveGoalNotes(id: string, notes: string, shown?: string): Promise<void> {
  if (notes.length > MAX_GOAL_NOTES) throw new Error(`at most ${MAX_GOAL_NOTES} characters`);
  await db.transaction("rw", db.goals, db.syncMeta, async () => {
    const goal = await db.goals.get(id);
    if (!goal || goal.status !== undefined) return;
    const { notes: _n, ...rest } = goal;
    await db.goals.put(notes.trim() ? { ...rest, notes } : rest);
    await noteRemovedPhotos(id, shown === undefined ? [] : gonePictures(shown, notes));
  });
}

/** The pictures a page had that its new text no longer shows (data/photoPurge.ts deletes them later). */
function gonePictures(before: string | undefined, after: string): string[] {
  const now = new Set(pictureIds(after));
  return pictureIds(before ?? "").filter((id) => !now.has(id));
}

/** Bulk filing: one transaction, unknown ids skipped, only the patched fields (plus touchedAt) change. */
export async function updateItems(
  ids: string[],
  patch: Pick<Partial<Item>, "areaId" | "goalId" | "priority" | "due">,
  today: ISODate,
): Promise<void> {
  await db.transaction("rw", db.items, async () => {
    for (const id of ids) {
      const item = await db.items.get(id);
      if (!item) continue;
      // Copy only the four fields meant to change, so a cast-in field cannot ride along.
      const changes: Pick<Partial<Item>, "areaId" | "goalId" | "priority" | "due"> = {};
      if (patch.areaId !== undefined) changes.areaId = patch.areaId;
      if (patch.goalId !== undefined) changes.goalId = patch.goalId;
      if (patch.priority !== undefined) changes.priority = patch.priority;
      if (patch.due !== undefined) changes.due = patch.due;
      await db.items.update(id, { ...changes, touchedAt: today });
    }
  });
}

/**
 * Stop repeating: the item stays in its area as a one-off to-do, done or not exactly as it
 * was, with its done days kept. The days it repeated on are put away in its stash (types.ts
 * ItemStash) so Repeat again, or Undo, brings them back. Does nothing to an item that does not repeat.
 * One exception: an open habit ticked today (today is in its done days) becomes a DONE one-off,
 * completed today, so it moves to Done today instead of reappearing open.
 */
export async function stopRepeating(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, db.syncMeta, async () => {
    const item = await db.items.get(id);
    if (!item || !item.recur?.length || (item.status !== "open" && item.status !== "done")) return;
    const { recur, ...rest } = item;
    const tickedToday = item.status === "open" && item.doneDates?.includes(today) === true;
    await db.items.put({
      ...withStash(rest, "task", { ...item.stash?.task, recur }),
      ...(tickedToday ? { status: "done" as const, completedAt: today } : {}),
      touchedAt: today,
    });
  });
}

/** Repeat again: the days Stop repeating put away come back. Does nothing when none are put away. */
export async function repeatAgain(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, db.syncMeta, async () => {
    const item = await db.items.get(id);
    const parked = item?.stash?.task?.recur;
    if (!item || item.recur?.length || !parked?.length || (item.status !== "open" && item.status !== "done")) return;
    const { recur: _drop, ...task } = item.stash!.task!;
    // A repeating item is never "done" (its ticks are its done days), so a done one-off opens again.
    const { completedAt: _c, ...open } = item;
    const base: Item = item.status === "done" ? { ...open, status: "open" } : item;
    await db.items.put({ ...withStash({ ...base, recur: parked }, "task", task), touchedAt: today });
  });
}

/** How a habit repeats: on these days, or N times a week on any days. */
export type RepeatChoice = { days: Weekday[] } | { perWeek: number };

/**
 * Changes how an open habit repeats, keeping its done days (its history): on these days (perWeek
 * goes), or N times a week, any day (its days stay, as the days an older app version shows it
 * on; types.ts perWeek). Throws on no days or an N outside 1–7. Does nothing to what is not an
 * open habit.
 */
export async function setRepeat(id: string, choice: RepeatChoice, today: ISODate): Promise<void> {
  if ("days" in choice ? choice.days.length === 0 : !validPerWeek(choice.perWeek)) throw new Error("not a repeat");
  await db.transaction("rw", db.items, db.syncMeta, async () => {
    const item = await db.items.get(id);
    if (!item || !isHabit(item) || item.status !== "open") return;
    if ("days" in choice) {
      const { perWeek: _p, ...rest } = item;
      await db.items.put({ ...rest, recur: WEEKDAYS.filter((d) => choice.days.includes(d)), touchedAt: today });
    } else {
      await db.items.put({ ...item, perWeek: choice.perWeek, touchedAt: today });
    }
  });
}

/** Delete: the item goes to the Bin (restorable from the Bin page). */
export async function deleteItem(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, async () => {
    const item = await db.items.get(id);
    if (!item || BINNED.includes(item.status)) return;
    await db.items.update(id, { status: "deleted", deletedAt: today, touchedAt: today });
  });
}

/** The Bin: deleted items, newest deletion first. Purged rows never appear. */
export async function listBin(): Promise<Item[]> {
  const bin = await db.items.where("status").equals("deleted").toArray();
  return bin.sort(
    (a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? "") || (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
  );
}

/** Restore from the Bin, in the area it was in: done if it had been done, else open. */
export async function restoreFromBin(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, async () => {
    const item = await db.items.get(id);
    if (!item || item.status !== "deleted") return;
    const { deletedAt: _d, ...rest } = item;
    await db.items.put({ ...rest, status: item.completedAt ? "done" : "open", touchedAt: today });
  });
  // A card's "Post: …" reminder is its card's again, in step (content planning, review I2).
  await relinkReminder(id, today);
}

/**
 * Empty the Bin, in ONE transaction. Sync never hard-deletes, so each deleted row is
 * replaced by a content-free tombstone (status "purged": no title, notes, links, tags,
 * source or dates beyond createdAt/touchedAt) that syncs like any other change. Deleted
 * goals become tombstones the same way (no title, why, cadence, notes, milestones,
 * deadline, target or source). Pictures on their pages that no other page shows become
 * tombstones too (no image data). Binned meetings become tombstones with none of her words or
 * times, and binned content cards with none of her words. Returns how many were emptied (items,
 * goals, meetings and cards).
 */
export async function emptyBin(
  today: ISODate,
  only?: { items: string[]; goals: string[]; meetings?: string[]; cards?: string[]; briefs?: string[] },
): Promise<number> {
  // With `only` (the rows the confirmation showed), nothing binned since is purged unasked.
  const pickItem = (i: Item) => !only || only.items.includes(i.id);
  const pickGoal = (g: Goal) => !only || only.goals.includes(g.id);
  const pickMeeting = (id: string) => !only || (only.meetings ?? []).includes(id);
  const pickCard = (id: string) => !only || (only.cards ?? []).includes(id);
  const pickBrief = (id: string) => !only || (only.briefs ?? []).includes(id);
  return db.transaction("rw", [db.items, db.goals, db.files, db.syncMeta, db.meetings, db.content], async () => {
    // Meetings (Phase 1): tombstones with none of her words or times; they hold no pictures.
    const meetings = (await db.meetings.where("status").equals("deleted").toArray()).filter((m) => pickMeeting(m.id));
    if (meetings.length) await db.meetings.bulkPut(meetings.map(meetingTombstone));
    // Content cards: tombstones with none of her words, days or links; they hold no pictures.
    const cards = (await db.content.where("status").equals("deleted").toArray()).filter((c) => c.kind === "card" && pickCard(c.id));
    if (cards.length) await db.content.bulkPut(cards.map((c) => cardTombstone(c as Parameters<typeof cardTombstone>[0])));
    // Deleted Reel Lab briefs: tombstones that keep them hidden for good, with none of their words.
    const briefs = (await db.content.where("status").equals("deleted").toArray()).filter((c): c is BriefRow => c.kind === "brief" && pickBrief(c.id));
    if (briefs.length) await db.content.bulkPut(briefs.map(briefTombstone));
    const bin = (await db.items.where("status").equals("deleted").toArray()).filter(pickItem);
    const tombs: Item[] = bin.map((i) => ({
      id: i.id,
      kind: i.kind,
      title: "",
      links: [],
      areaId: i.areaId,
      priority: i.priority,
      status: "purged",
      createdAt: i.createdAt,
      touchedAt: today,
    }));
    if (tombs.length) await db.items.bulkPut(tombs);
    const goals = (await db.goals.toArray()).filter((g) => g.status === "deleted" && pickGoal(g));
    const goalTombs: Goal[] = goals.map((g) => ({
      id: g.id,
      title: "",
      areaId: g.areaId,
      kind: g.kind,
      milestones: [],
      createdAt: g.createdAt,
      status: "purged",
    }));
    if (goalTombs.length) await db.goals.bulkPut(goalTombs);
    const rows = new Set([...bin.map((i) => i.id), ...goals.map((g) => g.id)]);
    const gone = bin.flatMap((i) => i.didPhotosGone ?? []);
    // Their older copies from a backup go too (bug #50 fix round 1, I2): none of her words stay,
    // and their pictures go through the same purge as the rows' own.
    const copies = splitCopiesFor((await db.syncMeta.get(COPIES_KEY))?.value, rows);
    if (copies.gone.length) {
      if (copies.keep.length) await db.syncMeta.put({ key: COPIES_KEY, value: copies.keep });
      else await db.syncMeta.delete(COPIES_KEY);
    }
    const shownByCopies = copies.gone.flatMap(picturesOf);
    if (!(await purgeAllowed())) {
      // Sync set up and not caught up yet this session: the photos wait (re-review RM1).
      await deferBinPhotos(rows, [...[...bin, ...goals].flatMap(shownPictureIds), ...shownByCopies, ...gone]);
      return tombs.length + goalTombs.length + meetings.length + cards.length + briefs.length;
    }
    await purgePictures([...[...bin, ...goals].flatMap(shownPictureIds), ...shownByCopies]);
    // Photos removed earlier from what was just emptied go too, grace period or not (review I1),
    // with the ones its notes list as removed (on any device).
    await sweepIn(Date.now(), rows, gone);
    return tombs.length + goalTombs.length + meetings.length + cards.length + briefs.length;
  });
}

/** Delete a goal: it goes to the Bin. Its tasks keep their goalId (it shows again on restore). */
export async function deleteGoal(id: string, today: ISODate): Promise<void> {
  await db.transaction("rw", db.goals, async () => {
    const goal = await db.goals.get(id);
    if (!goal || goal.status !== undefined) return;
    await db.goals.put({ ...goal, status: "deleted", deletedAt: today });
  });
}

/** Deleted goals in the Bin, newest deletion first. */
export async function listGoalBin(): Promise<Goal[]> {
  const bin = (await db.goals.toArray()).filter((g) => g.status === "deleted");
  return bin.sort(
    (a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? "") || (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
  );
}

/** Restore a goal from the Bin, as it was. */
export async function restoreGoalFromBin(id: string, _today: ISODate): Promise<void> {
  await db.transaction("rw", db.goals, async () => {
    const goal = await db.goals.get(id);
    if (!goal || goal.status !== "deleted") return;
    const { status: _s, deletedAt: _d, ...rest } = goal;
    await db.goals.put(rest);
  });
}

export type SortType = "task" | "idea" | "goal";

/**
 * Files an inbox item from the sort card with the type chosen there: To-do and Idea set
 * the kind and the area (an idea drops due, repeat and day pins); Goal turns it into a
 * practice goal in that area (itemToGoal). Returns the new goal for Goal.
 */
export async function fileItem(id: string, type: SortType, areaId: AreaId, today: ISODate): Promise<Goal | undefined> {
  if (areaId === "inbox" || !(AREA_IDS as readonly string[]).includes(areaId)) {
    throw new Error("choose an area other than the inbox");
  }
  return db.transaction("rw", db.items, db.goals, async () => {
    const item = await db.items.get(id);
    // A stale card (filed or binned elsewhere meanwhile) must not re-file a sorted row.
    if (!item || item.status !== "open" || item.areaId !== "inbox") throw new Error("that item is no longer in the inbox");
    if (type === "goal") return itemToGoal(id, areaId, today);
    if (type === "idea") {
      // An idea has no sessions either (a project added to the inbox, filed as an idea).
      const { due: _d, recur: _r, pinnedDate: _p, hiddenOn: _h, sessions: _s, ...rest } = item;
      await db.items.put({ ...rest, kind: "idea", areaId, touchedAt: today });
    } else {
      await db.items.put({ ...item, kind: "task", areaId, touchedAt: today });
    }
    return undefined;
  });
}

/**
 * Saves an item's notes; blank text removes them. `shown`: the text the editor last loaded or saved
 * (useDraft). Only a picture in `shown` and not in `notes` counts as removed (its photo is deleted
 * later, data/photoPurge.ts): never one the stored row gained meanwhile from another device (RI1).
 */
export async function saveItemNotes(id: string, notes: string, today: ISODate, shown?: string): Promise<void> {
  await db.transaction("rw", db.items, db.syncMeta, async () => {
    const item = await db.items.get(id);
    if (!item) return;
    const { notes: _n, ...rest } = item;
    await db.items.put(notes.trim() ? { ...rest, notes, touchedAt: today } : { ...rest, touchedAt: today });
    await noteRemovedPhotos(id, shown === undefined ? [] : gonePictures(shown, notes));
  });
}

/** One item as stored (for an undo snapshot). */
export async function getItem(id: string): Promise<Item | undefined> {
  return db.items.get(id);
}

/** Undo: puts an item back exactly as it was (the change tracker re-stamps it). */
export async function putItemBack(snapshot: Item, today: ISODate): Promise<void> {
  const { updatedAt: _u, ...row } = snapshot;
  await db.items.put({ ...row, touchedAt: today });
}

/**
 * Pictures on pages (and photos on "What I did" notes) that were just emptied from the Bin
 * become content-free tombstones, unless another page or note (anything not purged, the Bin
 * included) still shows them. Runs inside emptyBin's transaction, after the tombstones are written.
 */
async function purgePictures(ids: string[]): Promise<void> {
  const gone = new Set(ids);
  if (gone.size === 0) return;
  const stillShown = new Set<string>();
  await db.items.each((i) => shownPictureIds(i).forEach((id) => stillShown.add(id)));
  await db.goals.each((g) => shownPictureIds(g).forEach((id) => stillShown.add(id)));
  const tombs: FileRow[] = [];
  for (const id of gone) {
    if (stillShown.has(id)) continue;
    const f = await db.files.get(id);
    if (!f || f.status === "purged" || f.encrypted === true) continue; // journal photos are never a page's
    tombs.push({ id, mime: f.mime, data: "", width: 0, height: 0, createdAt: f.createdAt, status: "purged" });
  }
  if (tombs.length) await db.files.bulkPut(tombs);
}

/** A picture as stored (undefined until it has arrived on this device). */
export async function getFile(id: string): Promise<FileRow | undefined> {
  const f = await db.files.get(id);
  return f?.encrypted === true ? undefined : f; // a journal photo is never shown on a page
}

/** Stores a new picture for a page; returns its id (the page refers to it as `![](file:<id>)`). */
export async function addPicture(
  picture: { mime: string; data: string; width: number; height: number },
  today: ISODate,
): Promise<string> {
  const id = crypto.randomUUID();
  await db.files.add({
    id, mime: picture.mime, data: picture.data, width: picture.width, height: picture.height, createdAt: today,
  });
  return id;
}

// ---- reading list (books are ideas under Mind) ---------------------------------------------

/** The book fields the panel's Edit may change. Blank text (or undefined) removes a field. */
export interface BookPatch {
  author?: string | undefined;
  pages?: number | undefined;
  pageAt?: number | undefined;
  link?: string | undefined;
}

/** Applies a BookPatch to a row (throws on a value the validator would refuse). */
function withBookPatch(row: Item, patch: BookPatch): Item {
  const next: Item = { ...row };
  if ("author" in patch) {
    const a = (patch.author ?? "").trim();
    if (a.length > BOOK_LIMITS.author) throw new Error(`An author is at most ${BOOK_LIMITS.author} characters.`);
    if (a) next.author = a;
    else delete next.author;
  }
  if ("link" in patch) {
    const l = (patch.link ?? "").trim();
    if (l && (l.length > BOOK_LIMITS.link || !isWebLink(l))) throw new Error("A link starts with https:// (or http://).");
    if (l) next.link = l;
    else delete next.link;
  }
  for (const key of ["pages", "pageAt"] as const) {
    if (!(key in patch)) continue;
    const n = patch[key];
    if (n === undefined) {
      delete next[key];
      continue;
    }
    const min = key === "pages" ? 1 : 0;
    if (!Number.isInteger(n) || n < min || n > BOOK_LIMITS.pages) {
      throw new Error(key === "pages" ? "Pages is a whole number, 1 or more." : "The page is a whole number, 0 or more.");
    }
    next[key] = n;
  }
  // The page reached is never past the last page (fewer pages pull it back).
  if (next.pages !== undefined && next.pageAt !== undefined && next.pageAt > next.pages) next.pageAt = next.pages;
  return next;
}

/** A new book on the reading list: an idea under Mind. Read sets finishedOn to today. */
export async function createBook(
  input: { title: string; bookStatus: BookStatus; author?: string; notes?: string },
  today: ISODate,
): Promise<Item> {
  const title = input.title.trim();
  if (!title) throw new Error("a book needs a title");
  const checked = withBookPatch(
    { id: "", kind: "idea", title, links: [], areaId: BOOK_AREA, priority: 2, status: "open", createdAt: today, touchedAt: today },
    { author: input.author },
  );
  return createItem(
    {
      kind: "idea",
      title,
      areaId: BOOK_AREA,
      priority: 2,
      bookStatus: input.bookStatus,
      ...(checked.author ? { author: checked.author } : {}),
      ...(input.bookStatus === "read" ? { finishedOn: today } : {}),
      ...(input.notes?.trim() ? { notes: input.notes } : {}),
    },
    today,
  );
}

const TASK_STASH_FIELDS = ["due", "recur", "pinnedDate", "hiddenOn", "milestone", "completedAt"] as const;

/** Moves `keys` that are set on `row` into a plain object (removing them from `row`). */
function takeFields<K extends keyof Item>(row: Item, keys: readonly K[]): Partial<Pick<Item, K>> {
  const out: Partial<Pick<Item, K>> = {};
  for (const k of keys) {
    if (row[k] === undefined) continue;
    out[k] = row[k];
    delete row[k];
  }
  return out;
}

/** Copies `keys` from `from` onto `row` where the row has none (fields on the row win). */
function putBack<K extends keyof Item>(row: Item, from: Partial<Pick<Item, K>>, keys: readonly K[]): void {
  for (const k of keys) if (row[k] === undefined && from[k] !== undefined) Object.assign(row, { [k]: from[k] });
}

/** The row with `part` of its stash replaced (`fields` empty: that part removed; nothing left: no stash). */
function withStash(row: Item, part: "task" | "book", fields: Record<string, unknown> | undefined): Item {
  const stash = { ...row.stash };
  if (fields && Object.keys(fields).length) (stash as Record<string, unknown>)[part] = fields;
  else delete stash[part];
  const next: Item = { ...row };
  if (Object.keys(stash).length) next.stash = stash;
  else delete next.stash;
  return next;
}

/**
 * "Change to → Book": the item becomes an idea on the reading list under Mind. A to-do's due
 * date, repeat, day on Today, hide, milestone flag and done date are put away in its stash
 * (fix round 1, I-5: Change to → To-do brings them back); a project's sessions go (Undo keeps
 * them). Book fields put away earlier come back (I-3). A done to-do is a Read book finished the
 * day it was done (I-4); a book keeps its status; anything else starts as Want to read. A book
 * an older device moved to another area comes home to Mind. Returns the row as it was (for
 * Undo), or undefined when there was nothing to change.
 */
export async function makeBook(id: string, today: ISODate): Promise<Item | undefined> {
  return db.transaction("rw", db.items, async () => {
    const item = await db.items.get(id);
    if (!item || BINNED.includes(item.status)) return undefined;
    let next: Item = { ...item, kind: "idea", areaId: BOOK_AREA, touchedAt: today };
    delete next.sessions;
    if (!isBook(item)) {
      const wasDone = item.status === "done";
      const doneOn = item.completedAt;
      const task = takeFields(next, TASK_STASH_FIELDS);
      if (wasDone) next.status = "open"; // a book is on the list; Read says it's finished
      next = withStash(next, "task", { ...item.stash?.task, ...task });
      // Book fields put away earlier come back; any still on the row (an older device) win.
      putBack(next, item.stash?.book ?? {}, BOOK_FIELDS);
      next = withStash(next, "book", undefined);
      if (wasDone) {
        next.bookStatus = "read";
        next.finishedOn = doneOn ?? today;
      }
      next.bookStatus ??= "want";
    }
    await db.items.put(next);
    return item;
  });
}

/** A book's status. Marking it Read sets finishedOn (today, unless it was already Read); leaving Read clears it. */
export async function setBookStatus(id: string, status: BookStatus, today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, async () => {
    const item = await db.items.get(id);
    if (!item) return;
    const { finishedOn, ...rest } = item;
    const next: Item = { ...rest, bookStatus: status, touchedAt: today };
    if (status === "read") next.finishedOn = item.bookStatus === "read" && finishedOn ? finishedOn : today;
    await db.items.put(next);
  });
}

/** Edits a book's author, pages, page reached and link (only the keys present). */
export async function updateBook(id: string, patch: BookPatch, today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, async () => {
    const item = await db.items.get(id);
    if (!item) throw new Error("that book does not exist");
    await db.items.put({ ...withBookPatch(item, patch), touchedAt: today });
  });
}

/**
 * A book stops being one (fix round 1, I-3: nothing is deleted): its status, author, pages,
 * page, finished date and link are put away in the stash, so Change to → Book brings them
 * back. To a to-do, the to-do fields it had before it was a book come back (done again if it
 * was done). To a project, in the same write: a to-do with unnamed sessions and no repeat.
 */
export async function unBook(id: string, to: Item["kind"] | "project", today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, async () => {
    const item = await db.items.get(id);
    if (!item) return;
    let next: Item = { ...item, kind: to === "idea" ? "idea" : "task", touchedAt: today };
    const book = takeFields(next, BOOK_FIELDS);
    next = withStash(next, "book", { ...item.stash?.book, ...book });
    if (to !== "idea") {
      putBack(next, item.stash?.task ?? {}, TASK_STASH_FIELDS);
      next = withStash(next, "task", undefined);
      if (next.completedAt && to === "task") next.status = "done";
    }
    if (to === "project") {
      delete next.recur; // a project does not repeat
      delete next.completedAt;
      next.status = "open";
      next.sessions = item.sessions ?? newSessions(DEFAULT_SESSIONS);
    }
    await db.items.put(next);
  });
}
