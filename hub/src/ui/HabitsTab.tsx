import { useContext } from "react";
import { Link } from "react-router-dom";
import { tickItem, untickItem } from "../data/repo";
import { doneToday, HABIT_WORDS, habitGroups, sessions } from "../domain/habits";
import type { ISODate, Item } from "../domain/types";
import { HOME_WORDS } from "./HomeTabs";
import { useSaveError } from "./messages";
import { ProgressBar } from "./ProgressBar";
import { repeatGroups } from "./RepeatingPage";
import { ShellContext } from "./shellContext";
import { TaskRow, type TickHandler } from "./TaskRow";
import { useHubData } from "./useHubData";
import { useRoutineSteps } from "./useRoutineHabits";
import { routineStepFor } from "../domain/dailyRoutine";
import { AreaTile } from "./WeekView";

/** A habit's month count over its small bar: "20 of 28 this month" (never a streak). */
export function HabitCount({ item, today }: { item: Item; today: ISODate }) {
  const s = sessions(item, today);
  const text = HABIT_WORDS.session(today, s.done, s.planned);
  return (
    <div className="habit-session">
      <div className="habit-count">{text}</div>
      <ProgressBar ratio={s.planned ? s.done / s.planned : 0} label={text} />
    </div>
  );
}

/**
 * Home's Habits tab (Esme, 25 Nov 2026: "Better way to view habits instead of ugly underlined
 * word, it should be an easy tab in home"). Every active habit as the area pages' habit strips,
 * with its area tile, its days and this month's count: today's first (tick them here), then
 * the ones for other days this week; "N times a week, any day" habits under "Any day this week"
 * until the week is met (domain/habits.ts habitGroups). One linked to a step of Today's routine
 * says "In your routine" (it is ticked there on Home; ticking it here is the same). Order: Mind
 * first, then the sidebar's (the Repeating page's). "Manage repeats" opens the Repeating page.
 */
export function HabitsTab({ today }: { today: ISODate }) {
  const { items, refresh, loaded, error } = useHubData(today);
  const shell = useContext(ShellContext);
  const { attempt, saveError } = useSaveError();
  // A habit in Today's routine is still listed here, marked so (Esme, 30 Nov 2026): this is the
  // list of all her habits, not a day's to-do list.
  const steps = useRoutineSteps() ?? [];
  const groups = habitGroups(
    repeatGroups(items).flatMap((g) => g.items),
    today,
  );

  async function changed() {
    await refresh();
    await shell?.refresh();
  }
  const tick: TickHandler = async (id, saved) => {
    if (!(await attempt(() => tickItem(id, today)))) return false;
    saved?.();
    await changed();
    return true;
  };
  async function untick(id: string) {
    if (await attempt(() => untickItem(id, today))) await changed();
  }

  const list = (label: string, habits: Item[], ticks: boolean) =>
    habits.length > 0 && (
      <section className="habits-group">
        <h2>{label}</h2>
        <ul aria-label={label} className="strip-list">
          {habits.map((it) => (
            <TaskRow
              key={it.id}
              item={it}
              today={today}
              lead={<AreaTile areaId={it.areaId} />}
              onTick={ticks ? tick : undefined}
              onUntick={untick}
              crossed={doneToday(it, today)}
              onMoved={changed}
              extra={<HabitCount item={it} today={today} />}
              meta={routineStepFor(it, steps) ? <div className="strip-meta habit-in-routine">{HOME_WORDS.inRoutine}</div> : undefined}
            />
          ))}
        </ul>
      </section>
    );

  const none = loaded && !error && groups.today.length + groups.otherDays.length + groups.flexible.length === 0;
  return (
    <div className="habits-tab">
      {error && <p>{error}</p>}
      {saveError && <p className="form-message">{saveError}</p>}
      {none && <p>{HOME_WORDS.noHabits}</p>}
      {list(HOME_WORDS.habitsToday, groups.today, true)}
      {list(HOME_WORDS.habitsOtherDays, groups.otherDays, false)}
      {/* "N times a week, any day": until the week is met (they tick here, as on Today). */}
      {list(HOME_WORDS.habitsAnyDay, groups.flexible, true)}
      {loaded && !error && (
        <p>
          <Link to="/repeating" className="btn-secondary">
            {HOME_WORDS.manageRepeats}
          </Link>
        </p>
      )}
    </div>
  );
}
