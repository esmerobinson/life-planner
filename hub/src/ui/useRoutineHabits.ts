import Dexie from "dexie";
import { useContext, useEffect, useMemo, useState } from "react";
import { readRoutineSteps } from "../data/dailyRoutineRepo";
import { routineHabitIds, routineSteps, type RoutineStep, type RoutineStepRow } from "../domain/dailyRoutine";
import type { ISODate, Item } from "../domain/types";
import { ShellContext } from "./shellContext";

/**
 * The habits shown in Today's routine instead of Home's lists on `day` (domain/dailyRoutine.ts
 * shownInRoutine, the one rule; Esme, 30 Nov 2026). Re-read on any change here, in another tab
 * or from sync. `loaded` is false until the steps are first read; a read that fails counts as
 * no steps, so a habit then shows on the main list rather than nowhere.
 */
export function useRoutineHabitIds(day: ISODate, items: Item[]): { loaded: boolean; ids: ReadonlySet<string> } {
  const steps = useRoutineSteps();
  const ids = useMemo(() => (steps ? routineHabitIds(steps, items, day) : new Set<string>()), [steps, items, day]);
  return useMemo(() => ({ loaded: steps !== null, ids }), [steps, ids]);
}

/**
 * The routine's steps (null until first read; a read that fails counts as none), re-read on any
 * change here, in another tab or from sync. For a view of several days (This week), which asks
 * shownInRoutine day by day.
 */
export function useRoutineSteps(): RoutineStep[] | null {
  const [rows, setRows] = useState<RoutineStepRow[] | null>(null);
  const version = useContext(ShellContext)?.version ?? 0;
  useEffect(() => {
    let live = true;
    let latest = 0;
    const read = () => {
      const id = ++latest;
      readRoutineSteps().then(
        (r) => live && id === latest && setRows(r),
        () => live && id === latest && setRows((was) => was ?? []),
      );
    };
    read();
    Dexie.on.storagemutated.subscribe(read);
    return () => {
      live = false;
      Dexie.on.storagemutated.unsubscribe(read);
    };
  }, [version]);
  return useMemo(() => (rows ? routineSteps(rows) : null), [rows]);
}
