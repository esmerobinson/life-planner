import { useContext, useEffect, useMemo, type HTMLAttributes, type ReactNode } from "react";
import { tickItem, untickItem } from "../data/repo";
import { markTodayTouched, pruneTodayFill, recordTodayFill, shouldRecord } from "../data/todayFillRepo";
import { tickedOffToday, todayFill, todayList } from "../domain/triage";
import type { ISODate, Item } from "../domain/types";
import { DoneSection } from "./DoneSection";
import { useSaveError } from "./messages";
import { ShellContext } from "./shellContext";
import { TaskRow } from "./TaskRow";
import { useHubData } from "./useHubData";
import { useTodayFill } from "./useTodayFill";
import { useRoutineHabitIds } from "./useRoutineHabits";

/**
 * Today's list, on Home (there is no separate Today page since 2026-11-04). `lead` comes first
 * under the heading, as its own group (Home: the three Journal rows). `headingLevel` 2 when the
 * panel sits under another page title (the phone Home). The heading and everything under it
 * are two boxes (the heading and .today-body), so Home can line the list up with its goals.
 */
export function TodayPanel({
  today, headingLevel = 1, lead, tail, top, bodyProps,
}: {
  today: ISODate;
  headingLevel?: 1 | 2;
  lead?: ReactNode;
  /** After the to-dos, before "Done today" (Home: Triggers' "Log a trigger" link, placement provisional). */
  tail?: ReactNode;
  /** Shown where the heading was (Home: its tabs); the heading then stays for screen readers only. */
  top?: ReactNode;
  /** Home's tab panel attributes for the list under the heading. */
  bodyProps?: HTMLAttributes<HTMLDivElement>;
}) {
  const H = headingLevel === 2 ? "h2" : "h1";
  const heading = top ? (
    <>
      <H className="visually-hidden">Today</H>
      {top}
    </>
  ) : (
    <H>Today</H>
  );
  const { items, goals, refresh, loaded, error } = useHubData(today);
  const { attempt, saveError } = useSaveError();
  const shell = useContext(ShellContext);

  /**
   * Re-read locally, then tell the shell so every other useHubData consumer re-reads too. She
   * has used Today here: the list she is working from stays this device's for the day (I3).
   */
  async function changed() {
    await markTodayTouched(today, kept.frozen).catch(() => undefined);
    await refresh();
    await shell?.refresh();
  }

  // Habits and started projects ticked today stay, crossed out, at the bottom of their list;
  // a to-do done today moves to the "Done today" dropdown.
  // Inactive goals don't count (goals redesign).
  // The day's picks are kept (synced): one she removes, moves or ticks off is never replaced;
  // the list just gets shorter (Esme, 2026-11-06 and 2026-11-18). The next day starts fresh.
  // With sync on they are kept only after this session's first FULL sync of the day (I2, R-M1);
  // until then the list is worked out as it stands (provisional).
  const kept = useTodayFill(today);
  // A habit in Today's routine shows there instead (Esme, 30 Nov 2026). Until the routine's steps
  // are read the habits wait, so one never shows here for a moment and then jumps away.
  const routine = useRoutineHabitIds(today, items);
  const list = useMemo(
    () => todayList(items, goals, today, kept.frozen, routine.ids),
    [items, goals, today, kept.frozen, routine.ids],
  );
  const { picks, alsoDue, doneToday } = list;
  const rhythm = routine.loaded ? list.rhythm : [];
  // Offline before the day's full sync the picks stay on this device; once that sync is in they
  // are published, or given up for a row another device kept first (re-review R-I1).
  useEffect(() => {
    if (!loaded || error || !kept.loaded || kept.mode === "wait") return;
    const next = todayFill(items, goals, today, kept.frozen);
    const publishNow = kept.mode === "publish" && kept.unpublished;
    if (shouldRecord(kept.frozen, next) || publishNow) {
      void recordTodayFill(today, next, Date.now(), undefined, kept.mode).catch(() => undefined);
    }
  }, [loaded, error, kept.loaded, kept.mode, kept.unpublished, kept.frozen, items, goals, today]);
  useEffect(() => void pruneTodayFill(today).catch(() => undefined), [today]);

  async function tick(id: string, saved?: () => void): Promise<boolean> {
    if (!(await attempt(() => tickItem(id, today)))) return false;
    saved?.(); // the sparkle, on the ticked box (TaskRow)
    await changed();
    return true;
  }

  async function untick(id: string) {
    if (await attempt(() => untickItem(id, today))) await changed();
  }

  function row(it: Item) {
    return (
      <TaskRow
        key={it.id}
        item={it}
        today={today}
        onTick={tick}
        onUntick={untick}
        crossed={tickedOffToday(it, today)}
        onMoved={changed}
        onTodayList
      />
    );
  }

  if (error) {
    return (
      <section className="today-panel">
        {heading}
        <div className="today-body" {...bodyProps}>
          <p>{error}</p>
        </div>
      </section>
    );
  }

  const empty = loaded && routine.loaded && rhythm.length + picks.length + alsoDue.length === 0;

  return (
    <section className="today-panel">
      {heading}
      <div className="today-body" {...bodyProps}>
        {lead}
        {saveError && <p className="form-message">{saveError}</p>}
        {empty && <p>Nothing planned for today.</p>}
        {/* The to-dos (and project sessions) above the habits, by priority then deadline
            (Esme, 2026-11-23: "To dos appear above habits, and in order of priority/deadlines"). */}
        {picks.length > 0 && <ul aria-label="Today" className="strip-list">{picks.map(row)}</ul>}
        {rhythm.length > 0 && (
          <ul aria-label="Rhythm" className="strip-list">{rhythm.map(row)}</ul>
        )}
        {tail}
        {doneToday.length > 0 && <DoneSection title="Done today" items={doneToday} today={today} onUndo={untick} />}
        {/* Only things due in the next few days that didn't fit: anything due today or overdue is
            always on the list above (Esme, 2026-11-06). "Coming up (N)": Esme's pick A,
            2026-11-17 (app design queue, part 4). */}
        {alsoDue.length > 0 && (
          <details>
            <summary>{`Coming up (${alsoDue.length})`}</summary>
            <ul aria-label="Coming up" className="strip-list">{alsoDue.map(row)}</ul>
          </details>
        )}
      </div>
    </section>
  );
}
