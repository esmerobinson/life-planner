import Dexie from "dexie";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { db } from "../data/db";
import { homeworkDoneItems, listCheckinDays, listJournalledDays, listMorningDone, readExerciseProgress } from "../data/repo";
import type { GoalSources } from "../domain/goalCounts";
import type { ISODate, Item } from "../domain/types";
import { loadJournalKey } from "../journal/keyStore";
import { journalRowDays } from "../journal/rows";
import { HOMEWORK_PREFIX } from "../journal/therapy";
import type { GoalJournal } from "../domain/goalsV2";
import { goalJournalOf } from "../farm/earning";
import { readJournalFacts } from "../farm/journalFacts";

/** A changed-part key (`idb://<db>/<table>/<index>`) in the journal or the key's table. */
export const touchesJournal = (part: string): boolean => /^idb:\/\/[^/]+\/(journal|syncMeta)(\/|$)/.test(part);

/** What the goals count from, and what this device can't see. */
export interface GoalSourcesView {
  sources: GoalSources;
  /** The journal is locked here, so exercise cards can't be counted on this device. */
  exerciseLocked: boolean;
  /** The journal reads have answered (until then, counts from them are 0). */
  loaded: boolean;
  /** Goals v2's Journal links read from here (null while the journal is locked on this device). */
  journal: GoalJournal | null;
}

/**
 * The goals' automatic sources (goals redesign): the journalled days from the journal rows'
 * clear dates (no key needed), and the exercise cards marked done, read through the journal
 * repo with this device's confirmed key (the same read the Home Exercise row ticks from).
 * Read only: goals never write journal rows. Re-read whenever the database changes.
 */
export function useGoalSources(items: readonly Item[]): GoalSourcesView {
  const [journal, setJournal] = useState<{
    days: Set<ISODate>;
    exercise: { date: ISODate; card: string }[] | null;
    loaded: boolean;
    v2: GoalJournal | null;
  }>({ days: new Set(), exercise: null, loaded: false, v2: null });
  const latest = useRef(0);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    const id = ++latest.current;
    let days: Set<ISODate> | null = null;
    let exercise: { date: ISODate; card: string }[] | null = null;
    let v2: GoalJournal | null = null;
    try {
      const jk = await loadJournalKey(db);
      if (jk) {
        // With the confirmed key: exactly the days the Journal rows tick (fix round 1, I1),
        // through the journal repo's key-gated reads, held in memory only.
        const [morning, checkins, progress, homework] = await Promise.all([
          listMorningDone(jk), listCheckinDays(jk), readExerciseProgress(jk), homeworkDoneItems(jk).catch(() => []),
        ]);
        days = journalRowDays(morning, checkins);
        // A therapy homework item ticked done counts like an exercise card done that day (Esme, 1 Dec 2026).
        exercise = [
          ...progress.marks.filter((m) => m.done || m.logged).map((m) => ({ date: m.date, card: m.id })),
          ...homework.map((h) => ({ date: h.date, card: `${HOMEWORK_PREFIX}${h.id}` })),
        ];
        // Goals v2's Journal links: the farm's own in-memory facts (cached, each row opened once).
        v2 = goalJournalOf(await readJournalFacts(jk).catch(() => null));
      }
    } catch {
      days = null;
      exercise = null;
    }
    if (days === null) {
      // Locked (or unreadable) here: the rows' clear dates (a page, a photo or an answer).
      try {
        days = await listJournalledDays();
      } catch {
        days = new Set(); // nothing counts from the journal on this device
      }
    }
    if (mounted.current && id === latest.current) setJournal({ days, exercise, loaded: true, v2 });
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);
  // Re-read only when the journal or the key could have changed (review M8): a to-do or sync
  // bookkeeping write never decrypts the exercise rows again. A change naming no tables re-reads.
  useEffect(() => {
    const onMutated = (parts: Record<string, unknown> | undefined) => {
      const keys = Object.keys(parts ?? {});
      if (keys.length === 0 || keys.some(touchesJournal)) void load();
    };
    Dexie.on.storagemutated.subscribe(onMutated);
    return () => Dexie.on.storagemutated.unsubscribe(onMutated);
  }, [load]);

  return useMemo(
    () => ({
      sources: { journalDays: journal.days, exercise: journal.exercise, items },
      exerciseLocked: journal.loaded && journal.exercise === null,
      loaded: journal.loaded,
      journal: journal.v2,
    }),
    [journal, items],
  );
}
