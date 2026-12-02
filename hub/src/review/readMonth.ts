// Monthly review: reads what the month letter is worked out from (review/monthLetter.ts). Read
// only, on this device: it never writes, and nothing read here leaves the device. The journal is
// read only with the confirmed key passed in, in memory (farm/journalFacts.ts, the same read the
// farm counts from); without it the letter leaves the journal out.

import { db } from "../data/db";
import { readRoutineSteps } from "../data/dailyRoutineRepo";
import { routineSteps, TICK_PREFIX, type RoutineTickRow } from "../domain/dailyRoutine";
import type { Goal, Item } from "../domain/types";
import type { JournalKey } from "../journal/crypto";
import { readJournalFacts } from "../farm/journalFacts";
import { farmState } from "../farm/state";
import { bookIndex } from "../farm/world";
import { monthLetterFacts, type MonthLetterFacts } from "./monthLetter";

export async function readMonthLetter(month: string, jk: JournalKey | null): Promise<MonthLetterFacts> {
  const [items, goals, farmRows, stepRows, ticks, journal] = await Promise.all([
    db.items.filter((i) => i.status !== "deleted" && i.status !== "purged").toArray() as Promise<Item[]>,
    db.goals.filter((g) => !g.status).toArray() as Promise<Goal[]>,
    db.farm.toArray(),
    readRoutineSteps(),
    db.prefs.where("id").startsWith(`${TICK_PREFIX}${month}-`).toArray() as Promise<RoutineTickRow[]>,
    jk ? readJournalFacts(jk).catch(() => null) : Promise.resolve(null),
  ]);
  const farm = farmState(farmRows);
  return monthLetterFacts({
    month,
    items,
    goals,
    stickersSeenOn: farm.start ? farm.seenOn : null,
    bookIndex,
    routine: { steps: routineSteps(stepRows), ticks },
    journal,
  });
}
