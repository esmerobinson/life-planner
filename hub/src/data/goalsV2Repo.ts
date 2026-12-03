// Goals v2 writes and reads (design sections 4–5): dreams, focus, Done / Inactive, linking, if-then
// plans, checkpoints, the measure, Journal links, the synced settings rows and the one-time
// migration. Every write is one transaction on the rows it changes; the change tracker stamps and
// queues them for sync, and validates them (data/validate.ts).

import { db as defaultDb, type HubDB } from "./db";
import { keepOwnStamps, legacyStamp } from "./changeTracking";
import { mergeBlocked, readSyncGate } from "./syncGate";
import { createGoal, deleteGoal, stopRepeating, repeatAgain } from "./repo";
import { isValidISODate, monthOf } from "../domain/dates";
import { focusGoals, hasNextStep, isActiveGoal, isLiveAction } from "../domain/goalsV2";
import { isHabit } from "../domain/habits";
import {
  MAX_AFTER, MAX_FORMER_GOALS, MAX_CHECKPOINTS, MAX_DREAM_WHY, MAX_FOCUS, MAX_IF_THEN, MAX_IF_THEN_TEXT, MAX_JOURNAL_LINKS, MAX_MEASURE_LOG,
  MAX_MEASURE_NUMBER, MAX_MEASURE_UNIT, MAX_TITLE,
} from "../domain/goalsV2Limits";
import {
  GOALS_EARNED_ID, GOALS_PRESETS_ID, GOALS_SETUP_ID, GOALS_START_ID, earnedCovers, unionEarned, type GoalsEarnedRow,
  type GoalsPresetsRow, type GoalsSetupRow, type GoalsStartRow,
} from "../domain/goalPrefs";
import { newId } from "../domain/ids";
import {
  AREA_IDS, type AreaId, type Checkpoint, type Dream, type Goal, type IfThen, type ISODate, type Item, type JournalLink,
  type OverallKind,
} from "../domain/types";

const db = defaultDb;
const isDream = (g: { kind: string }) => g.kind === "dream";

/** Live goals only (never a dream, never the Bin). */
export async function listGoalsOnly(): Promise<Goal[]> {
  return (await db.goals.toArray()).filter((g) => g.status === undefined && !isDream(g));
}

/** Live dreams, oldest first. */
export async function listDreams(): Promise<Dream[]> {
  const rows = (await db.goals.toArray()) as unknown as (Goal | Dream)[];
  return rows
    .filter((g): g is Dream => isDream(g) && g.status === undefined)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

const cleanTitle = (t: string, what: string) => {
  const title = t.trim();
  if (!title) throw new Error(`${what} needs a title`);
  if (title.length > MAX_TITLE) throw new Error(`at most ${MAX_TITLE} characters`);
  return title;
};
const goodArea = (a: AreaId) => {
  if (a === "inbox" || !(AREA_IDS as readonly string[]).includes(a)) throw new Error("choose an area other than the inbox");
  return a;
};

// ---- dreams ---------------------------------------------------------------------------------

export async function createDream(input: { title: string; why?: string; areaId?: AreaId }, today: ISODate): Promise<Dream> {
  const why = input.why?.trim();
  if (why && why.length > MAX_DREAM_WHY) throw new Error(`at most ${MAX_DREAM_WHY} characters`);
  const dream: Dream = {
    id: newId(),
    kind: "dream",
    title: cleanTitle(input.title, "a dream"),
    ...(why ? { why } : {}),
    areaId: goodArea(input.areaId ?? "mind"),
    milestones: [],
    createdAt: today,
  };
  await db.goals.add(dream as unknown as Goal);
  return dream;
}

export async function updateDream(id: string, patch: { title?: string; why?: string; areaId?: AreaId }): Promise<void> {
  await db.transaction("rw", db.goals, async () => {
    const d = (await db.goals.get(id)) as unknown as Dream | undefined;
    if (!d || !isDream(d) || d.status !== undefined) throw new Error("that dream does not exist");
    const next: Dream = { ...d };
    if (patch.title !== undefined) next.title = cleanTitle(patch.title, "a dream");
    if (patch.areaId !== undefined) next.areaId = goodArea(patch.areaId);
    if (patch.why !== undefined) {
      const why = patch.why.trim();
      if (why.length > MAX_DREAM_WHY) throw new Error(`at most ${MAX_DREAM_WHY} characters`);
      if (why) next.why = why;
      else delete next.why;
    }
    await db.goals.put(next as unknown as Goal);
  });
}

/** To the Bin (restorable). Its goals keep their dreamId, so a restore links them again. */
export const deleteDream = (id: string, today: ISODate) => deleteGoal(id, today);

// ---- a goal's own fields --------------------------------------------------------------------

/** Edits one live goal (never a dream) in a transaction: `fn` returns the new row, or null for no change. */
async function editGoal(id: string, fn: (g: Goal) => Goal | null): Promise<void> {
  await db.transaction("rw", db.goals, async () => {
    const g = await db.goals.get(id);
    if (!g || g.status !== undefined || isDream(g)) throw new Error("that goal does not exist");
    const next = fn({ ...g });
    if (next) await db.goals.put(next);
  });
}

/** Its parent dream, or none ("Not part of a dream yet"). */
export async function setGoalDream(id: string, dreamId: string | undefined): Promise<void> {
  if (dreamId !== undefined) {
    const d = await db.goals.get(dreamId);
    if (!d || !isDream(d) || d.status !== undefined) throw new Error("that dream does not exist");
  }
  await editGoal(id, (g) => {
    if (dreamId === undefined) delete g.dreamId;
    else g.dreamId = dreamId;
    return g;
  });
}

/** The optional deadline (kept in step with `kind`: finite with a deadline, else practice). */
export async function setGoalDeadline(id: string, deadline: ISODate | undefined): Promise<void> {
  if (deadline !== undefined && !isValidISODate(deadline)) throw new Error("that deadline is not a real date");
  await editGoal(id, (g) => {
    if (deadline === undefined) {
      delete g.deadline;
      g.kind = "practice";
    } else {
      g.deadline = deadline;
      g.kind = "finite";
      delete g.rhythm;
    }
    return g;
  });
}

const cleanText = (t: string) => {
  const s = t.trim();
  if (!s) throw new Error("write something in both parts");
  if (s.length > MAX_IF_THEN_TEXT) throw new Error(`at most ${MAX_IF_THEN_TEXT} characters`);
  return s;
};

export async function addIfThen(id: string, plan: { if: string; then: string }): Promise<string> {
  const p: IfThen = { id: newId(), if: cleanText(plan.if), then: cleanText(plan.then) };
  await editGoal(id, (g) => {
    if ((g.ifThen?.length ?? 0) >= MAX_IF_THEN) throw new Error(`at most ${MAX_IF_THEN} if-then plans`);
    g.ifThen = [...(g.ifThen ?? []), p];
    return g;
  });
  return p.id;
}

export async function updateIfThen(id: string, planId: string, plan: { if: string; then: string }): Promise<void> {
  const next = { if: cleanText(plan.if), then: cleanText(plan.then) };
  await editGoal(id, (g) => {
    if (!g.ifThen?.some((p) => p.id === planId)) return null;
    g.ifThen = g.ifThen.map((p) => (p.id === planId ? { ...p, ...next } : p));
    return g;
  });
}

export async function removeIfThen(id: string, planId: string): Promise<void> {
  await editGoal(id, (g) => {
    const rest = (g.ifThen ?? []).filter((p) => p.id !== planId);
    if (rest.length === (g.ifThen ?? []).length) return null;
    if (rest.length) g.ifThen = rest;
    else delete g.ifThen;
    return g;
  });
}

const cleanNumber = (n: number, min = 0) => {
  if (!Number.isFinite(n) || n < min || n > MAX_MEASURE_NUMBER) throw new Error("that isn't a number the goal can use");
  return n;
};

export async function addCheckpoint(id: string, cp: { by: ISODate; target: number }): Promise<string> {
  if (!isValidISODate(cp.by)) throw new Error("that isn't a real date");
  const row: Checkpoint = { id: newId(), by: cp.by, target: cleanNumber(cp.target) };
  await editGoal(id, (g) => {
    if ((g.checkpoints?.length ?? 0) >= MAX_CHECKPOINTS) throw new Error(`at most ${MAX_CHECKPOINTS} checkpoints`);
    g.checkpoints = [...(g.checkpoints ?? []), row];
    return g;
  });
  return row.id;
}

export async function updateCheckpoint(id: string, cpId: string, cp: { by: ISODate; target: number }): Promise<void> {
  if (!isValidISODate(cp.by)) throw new Error("that isn't a real date");
  const target = cleanNumber(cp.target);
  await editGoal(id, (g) => {
    if (!g.checkpoints?.some((c) => c.id === cpId)) return null;
    g.checkpoints = g.checkpoints.map((c) => (c.id === cpId ? { ...c, by: cp.by, target } : c));
    return g;
  });
}

export async function removeCheckpoint(id: string, cpId: string): Promise<void> {
  await editGoal(id, (g) => {
    const rest = (g.checkpoints ?? []).filter((c) => c.id !== cpId);
    if (rest.length === (g.checkpoints ?? []).length) return null;
    if (rest.length) g.checkpoints = rest;
    else delete g.checkpoints;
    return g;
  });
}

/** Sets the measure's unit and target (keeping its log), or removes it (undefined). */
export async function setMeasure(id: string, m: { unit: string; target: number } | undefined): Promise<void> {
  await editGoal(id, (g) => {
    // Never deletes her updates (review I5): taking the number away hides it, log kept.
    if (m === undefined) {
      if (!g.measure) return null;
      g.measure = { ...g.measure, hidden: true };
      return g;
    }
    const unit = m.unit.trim();
    if (!unit || unit.length > MAX_MEASURE_UNIT) throw new Error(`a unit of 1 to ${MAX_MEASURE_UNIT} characters`);
    const { hidden: _h, ...was } = g.measure ?? { unit, target: 1 };
    g.measure = { ...was, unit, target: cleanNumber(m.target, Number.MIN_VALUE) };
    return g;
  });
}

/** Hides the number (its updates kept) or shows it again. */
export async function setMeasureHidden(id: string, hidden: boolean): Promise<void> {
  await editGoal(id, (g) => {
    if (!g.measure) return null;
    const { hidden: _h, ...m } = g.measure;
    g.measure = hidden ? { ...m, hidden: true } : m;
    return g;
  });
}

/** Several goal writes as one save (review M9): all of them, or none. */
export function inOneSave<T>(fn: () => Promise<T>): Promise<T> {
  return db.transaction("rw", db.goals, fn);
}

/** "Update": today's number (replacing an update made earlier today), the latest MAX_MEASURE_LOG kept. */
export async function logMeasure(id: string, value: number, today: ISODate): Promise<void> {
  const v = cleanNumber(value);
  await editGoal(id, (g) => {
    if (!g.measure) throw new Error("this goal has no number to update");
    const log = (g.measure.log ?? []).filter((e) => e.on !== today);
    g.measure = { ...g.measure, log: [...log, { on: today, value: v }].sort((a, b) => a.on.localeCompare(b.on)).slice(-MAX_MEASURE_LOG) };
    return g;
  });
}

/** Which Overall the bar shows; undefined: worked out. */
export async function setOverall(id: string, overall: OverallKind | undefined): Promise<void> {
  await editGoal(id, (g) => {
    if (overall === undefined) delete g.overall;
    else g.overall = overall;
    return g;
  });
}

/** The goal's Journal links. An empty list stays as [] (so the migration never adds them back). */
export async function setJournalLinks(id: string, links: Omit<JournalLink, "id">[] , today: ISODate): Promise<void> {
  if (links.length > MAX_JOURNAL_LINKS) throw new Error(`at most ${MAX_JOURNAL_LINKS}`);
  await editGoal(id, (g) => {
    const had = g.journalLinks ?? [];
    g.journalLinks = links.map((l) => {
      const same = had.find((h) => h.source === l.source && h.perWeek === l.perWeek);
      return same ?? { id: newId(), source: l.source, ...(l.perWeek !== undefined ? { perWeek: l.perWeek } : {}), since: l.since ?? today };
    });
    return g;
  });
}

// ---- focus ----------------------------------------------------------------------------------

/**
 * The spotlight, in order (at most MAX_FOCUS active goals): those get slots 1..n; every other
 * goal with a slot loses it. One transaction, so two goals never share a slot from one device.
 */
export async function setFocusOrder(ids: string[]): Promise<void> {
  if (ids.length > MAX_FOCUS) throw new Error(`at most ${MAX_FOCUS} focus goals`);
  await db.transaction("rw", db.goals, async () => {
    const all = (await db.goals.toArray()).filter((g) => g.status === undefined && !isDream(g));
    for (const g of all) {
      const at = ids.indexOf(g.id);
      if (at >= 0) {
        if (!isActiveGoal(g)) throw new Error("only active goals can be in focus");
        if (g.focus !== at + 1) await db.goals.put({ ...g, focus: at + 1 });
      } else if (g.focus !== undefined) {
        const { focus: _f, ...rest } = g;
        await db.goals.put(rest);
      }
    }
  });
}

/** Puts a goal in the spotlight's next free place. False when focus is full. */
export async function putInFocus(id: string): Promise<boolean> {
  const goals = await listGoalsOnly();
  const now = focusGoals(goals).map((g) => g.id);
  if (now.includes(id)) return true;
  if (now.length >= MAX_FOCUS) return false;
  await setFocusOrder([...now, id]);
  return true;
}

export async function takeOutOfFocus(id: string): Promise<void> {
  await editGoal(id, (g) => {
    if (g.focus === undefined) return null;
    delete g.focus;
    return g;
  });
}

// ---- Done, inactive, active ----------------------------------------------------------------

/** What Done / Make inactive changed, for its Undo. */
export interface GoalCloseUndo {
  goal: Goal;
  stopped: string[];
}

/** The goal's habits that still repeat. */
async function repeatingHabits(goalId: string): Promise<Item[]> {
  return (await db.items.where("goalId").equals(goalId).toArray()).filter((it) => isHabit(it) && it.status === "open");
}

/** Open to-dos or repeating habits: Done / Make inactive asks once what to do with the habits. */
export async function goalHasOpenThings(goalId: string): Promise<{ habits: number; todos: number }> {
  const mine = (await db.items.where("goalId").equals(goalId).toArray()).filter(isLiveAction);
  const habits = mine.filter(isHabit).length;
  return { habits, todos: mine.length - habits };
}

async function close(id: string, today: ISODate, done: boolean, stopHabits: boolean): Promise<GoalCloseUndo> {
  const before = await db.goals.get(id);
  if (!before || before.status !== undefined || isDream(before)) throw new Error("that goal does not exist");
  await editGoal(id, (g) => {
    const { focus: _f, ...rest } = g;
    return { ...rest, active: false, ...(done ? { doneOn: today } : {}) };
  });
  const stopped: string[] = [];
  if (stopHabits) {
    for (const h of await repeatingHabits(id)) {
      await stopRepeating(h.id, today);
      stopped.push(h.id);
    }
  }
  return { goal: before, stopped };
}

/** Done: `doneOn`, inactive, out of focus; its habits keep going unless `stopHabits`. */
export const markGoalDone = (id: string, today: ISODate, stopHabits = false) => close(id, today, true, stopHabits);
/** Make inactive: inactive, out of focus; its habits keep going unless `stopHabits`. */
export const makeGoalInactive = (id: string, today: ISODate, stopHabits = false) => close(id, today, false, stopHabits);

/** Undo for Done / Make inactive: the goal as it was, and its habits repeating again. */
export async function undoGoalClose(u: GoalCloseUndo, today: ISODate): Promise<void> {
  for (const h of u.stopped) await repeatAgain(h, today);
  await db.transaction("rw", db.goals, async () => {
    const now = await db.goals.get(u.goal.id);
    if (!now || now.status !== undefined) return;
    const { updatedAt: _u, ...was } = u.goal;
    await db.goals.put(was as Goal);
  });
}

/** "Not done yet": the done day goes; the goal stays inactive. */
export async function notDoneYet(id: string): Promise<void> {
  await editGoal(id, (g) => {
    if (g.doneOn === undefined) return null;
    delete g.doneOn;
    g.active = false;
    return g;
  });
}

/**
 * Make active: only with something feeding it (a live action, or Journal links). Returns false
 * (nothing written) when it has none, so the Link sheet can offer a next step first.
 */
export async function makeGoalActive(id: string): Promise<boolean> {
  const g = await db.goals.get(id);
  if (!g || g.status !== undefined || isDream(g)) throw new Error("that goal does not exist");
  const items = await db.items.where("goalId").equals(id).toArray();
  if (!hasNextStep(g, items)) return false;
  await editGoal(id, (x) => {
    const { active: _a, doneOn: _d, ...rest } = x;
    return rest;
  });
  return true;
}

// ---- linking and the habit anchor -----------------------------------------------------------

/**
 * Links an item to a goal (one parent: it moves from any other), or unlinks it (undefined).
 * Never changes the item's area. Returns the goal it had, for "Moved from X to Y · Undo".
 */
export async function linkItem(itemId: string, goalId: string | undefined, today: ISODate): Promise<string | undefined> {
  return db.transaction("rw", db.items, db.goals, async () => {
    const it = await db.items.get(itemId);
    if (!it || (it.status !== "open" && it.status !== "done")) throw new Error("that is no longer there");
    if (goalId !== undefined) {
      const g = await db.goals.get(goalId);
      if (!g || g.status !== undefined || isDream(g)) throw new Error("that goal does not exist");
    }
    const had = it.goalId;
    if (had === goalId) return had;
    const { goalId: _g, formerGoals: former, ...rest } = it;
    // The goal it leaves keeps its ticks up to today (review C1).
    const keep = had ? [...(former ?? []), { goalId: had, until: today }].slice(-MAX_FORMER_GOALS) : former;
    const next: Item = { ...rest, ...(keep?.length ? { formerGoals: keep } : {}), touchedAt: today };
    await db.items.put(goalId === undefined ? next : { ...next, goalId });
    return had;
  });
}

/** One link change, for Undo. */
export interface LinkMove {
  itemId: string;
  from: string | undefined;
  to: string | undefined;
}

/** Links each item as given (only those that change), and returns what moved, for Undo. */
export async function relinkItems(moves: readonly { itemId: string; to: string | undefined }[], today: ISODate): Promise<LinkMove[]> {
  const done: LinkMove[] = [];
  for (const m of moves) {
    const from = await linkItem(m.itemId, m.to, today);
    if (from !== m.to) done.push({ itemId: m.itemId, from, to: m.to });
  }
  return done;
}

/**
 * Undo for link changes: each item back on the goal it had, and the "fed it until today" note the
 * move added taken off again (so Undo leaves no trace).
 */
export async function undoLinkMoves(moves: readonly LinkMove[], today: ISODate): Promise<void> {
  await db.transaction("rw", db.items, async () => {
    for (const m of [...moves].reverse()) {
      const it = await db.items.get(m.itemId);
      if (!it || it.goalId !== m.to) continue;
      const { goalId: _g, formerGoals: former, ...rest } = it;
      const list = [...(former ?? [])];
      if (m.from !== undefined && list.length && list[list.length - 1]!.goalId === m.from) list.pop();
      const next: Item = { ...rest, ...(list.length ? { formerGoals: list } : {}), touchedAt: today };
      await db.items.put(m.from === undefined ? next : { ...next, goalId: m.from });
    }
  });
}

/** A habit's "After I…" anchor (stored without the words "After I"); blank removes it. */
export async function setAfter(itemId: string, text: string, today: ISODate): Promise<void> {
  const after = text.trim().replace(/^after i\s+/i, "").replace(/…$/, "").trim();
  if (after.length > MAX_AFTER) throw new Error(`at most ${MAX_AFTER} characters`);
  await db.transaction("rw", db.items, async () => {
    const it = await db.items.get(itemId);
    if (!it) throw new Error("that is no longer there");
    const { after: _a, ...rest } = it;
    await db.items.put(after ? { ...rest, after, touchedAt: today } : { ...rest, touchedAt: today });
  });
}

// ---- New goal -------------------------------------------------------------------------------

export interface NewGoalInput {
  title: string;
  areaId: AreaId;
  dreamId?: string;
  deadline?: ISODate;
  ifThen?: { if: string; then: string };
  /** Put in focus (only if it ends up active and focus has room). */
  focus?: boolean;
  /** Items to link to it straight away (made or chosen in the sheet). */
  link?: string[];
}

/**
 * New goal (design 5.8): saved with its links; active only with a next step, otherwise inactive
 * ("Saved under Inactive goals"). Returns the goal and whether it is active.
 */
export async function createGoalV2(input: NewGoalInput, today: ISODate): Promise<{ goal: Goal; active: boolean }> {
  const title = cleanTitle(input.title, "a goal");
  const plan = input.ifThen && (input.ifThen.if.trim() || input.ifThen.then.trim())
    ? [{ id: newId(), if: cleanText(input.ifThen.if), then: cleanText(input.ifThen.then) }]
    : undefined;
  const goal = await createGoal(
    {
      title,
      areaId: goodArea(input.areaId),
      kind: input.deadline ? "finite" : "practice",
      ...(input.deadline ? { deadline: input.deadline } : {}),
      ...(input.dreamId ? { dreamId: input.dreamId } : {}),
      ...(plan ? { ifThen: plan } : {}),
      active: false,
    },
    today,
  );
  for (const id of input.link ?? []) await linkItem(id, goal.id, today);
  const active = await makeGoalActive(goal.id);
  if (active && input.focus) await putInFocus(goal.id);
  return { goal: (await db.goals.get(goal.id))!, active };
}

// ---- synced settings ------------------------------------------------------------------------

export async function readGoalsStart(d: HubDB = db): Promise<string | undefined> {
  return ((await d.prefs.get(GOALS_START_ID)) as GoalsStartRow | undefined)?.month;
}

export async function readSetupDone(d: HubDB = db): Promise<ISODate | undefined> {
  return ((await d.prefs.get(GOALS_SETUP_ID)) as GoalsSetupRow | undefined)?.doneOn;
}

export async function readSetupOffered(d: HubDB = db): Promise<ISODate | undefined> {
  return ((await d.prefs.get(GOALS_SETUP_ID)) as GoalsSetupRow | undefined)?.offeredOn;
}

async function patchSetup(patch: Partial<GoalsSetupRow>): Promise<void> {
  await db.transaction("rw", db.prefs, async () => {
    const had = (await db.prefs.get(GOALS_SETUP_ID)) as GoalsSetupRow | undefined;
    await db.prefs.put({ ...had, ...patch, id: GOALS_SETUP_ID } as GoalsSetupRow);
  });
}

export const setSetupDone = (today: ISODate) => patchSetup({ doneOn: today });
/** The setup sheet opened by itself (review I4: once, on any device; after that only the quiet link). */
export const setSetupOffered = (today: ISODate) => patchSetup({ offeredOn: today });

/** When this app session began (setup waits for a full sync after it). */
const SESSION_STARTED = Date.now();

export type SetupReadiness = "ready" | "no-file" | "syncing";

/**
 * Setup may run (review I3) only once her goals file is in (its presets row: Core runs the loader,
 * then Backup → Merge) and, when sync is on, once this session's full sync has finished.
 */
export async function setupReadiness(d: HubDB = db, startedAt = SESSION_STARTED): Promise<SetupReadiness> {
  if (!(await d.prefs.get(GOALS_PRESETS_ID))) return "no-file";
  const token = (await d.syncMeta.get("token"))?.value;
  const waiting = (await d.syncMeta.get("needsPassphrase"))?.value === true;
  if (!token && !waiting) return "ready";
  const last = (await d.syncMeta.get("lastFullSyncAt"))?.value;
  return typeof last === "number" && last >= startedAt ? "ready" : "syncing";
}

// ---- what the farm and Rio have counted (review I1) ------------------------------------------

export async function readEarned(d: HubDB = db): Promise<{ hits: Set<string>; whole: Set<string> }> {
  const r = (await d.prefs.get(GOALS_EARNED_ID)) as GoalsEarnedRow | undefined;
  return { hits: new Set(r?.hits ?? []), whole: new Set(r?.whole ?? []) };
}

/**
 * Adds what was just counted to the record (never takes anything out). Writes only when something
 * is new. Joins with the stored row inside the write, so another device's additions already here stay.
 */
export async function addEarned(hits: Iterable<string>, whole: Iterable<string>, d: HubDB = db): Promise<boolean> {
  return d.transaction("rw", d.prefs, async () => {
    const r = (await d.prefs.get(GOALS_EARNED_ID)) as GoalsEarnedRow | undefined;
    const had = { hits: r?.hits ?? [], whole: r?.whole ?? [] };
    const next = unionEarned(had, { hits, whole });
    if (earnedCovers(had, next)) return false;
    await d.prefs.put({ id: GOALS_EARNED_ID, ...next } as GoalsEarnedRow);
    return true;
  });
}

/**
 * The start row's stamp (review I2): the EARLIER month gets the LARGER stamp, so wherever two
 * devices' rows meet (the server, a pull) last-write-wins keeps the earliest month. A fixed past
 * time, so the server never sees a stamp from the future. Nothing else writes this row.
 */
export function startStamp(month: string): number {
  return 1_000_000_000_000 - (Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)));
}

export async function readPresets(d: HubDB = db): Promise<GoalsPresetsRow | undefined> {
  return (await d.prefs.get(GOALS_PRESETS_ID)) as GoalsPresetsRow | undefined;
}

/**
 * The one-time goals v2 migration (design 4.7), on start and after every sync, idempotent, and
 * only once this device has finished its first full pull (the gate Merge uses):
 * 1. write `goals-v2:start` (this month) if no device has yet;
 * 2. give each live goal counting from "exercise" or "journal" its matching Journal links
 *    ("journal" becomes morning pages and check-in), once: a goal that has `journalLinks`, even
 *    an empty list, is left alone. `countsFrom` stays. Old stamps, so edits elsewhere win.
 * Nothing else is written. Returns how many rows it wrote.
 */
export async function migrateGoalsV2(today: ISODate, d: HubDB = db): Promise<number> {
  const needsLinks = (g: Goal) =>
    g.status === undefined && !isDream(g) && g.journalLinks === undefined &&
    (g.countsFrom ?? []).some((s) => s === "exercise" || s === "journal");
  const [start, goals] = await Promise.all([d.prefs.get(GOALS_START_ID), d.goals.toArray()]);
  if (start && !goals.some(needsLinks)) return 0;
  return d.transaction("rw", d.goals, d.prefs, d.syncMeta, async () => {
    keepOwnStamps();
    if (mergeBlocked(await readSyncGate(d.syncMeta))) return 0;
    let n = 0;
    if (!(await d.prefs.get(GOALS_START_ID))) {
      const month = monthOf(today);
      await d.prefs.put({ id: GOALS_START_ID, month, updatedAt: startStamp(month) } as GoalsStartRow);
      n++;
    }
    const since = `${monthOf(today)}-01`;
    for (const g of (await d.goals.toArray()).filter(needsLinks)) {
      const links: JournalLink[] = [];
      const add = (source: JournalLink["source"]) => links.push({ id: `${g.id}-${source}`, source, since });
      for (const s of g.countsFrom ?? []) {
        if (s === "exercise") add("exercise");
        if (s === "journal") {
          add("morning");
          add("checkin");
        }
      }
      await d.goals.put({ ...g, journalLinks: links, updatedAt: legacyStamp(g) + 1 });
      n++;
    }
    return n;
  });
}
