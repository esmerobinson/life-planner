import { useContext, useEffect, useRef, useState } from "react";
import { updateItem } from "../data/repo";
import { useUpdateHold } from "../native/updateHolds";
import { HABIT_WORDS, isFlexible, isRepeating, scheduleOf } from "../domain/habits";
import type { AreaId, ISODate, Item, Weekday } from "../domain/types";
import { AREA_CHOICES, GOAL_AREAS_MIND_FIRST } from "./areas";
import { DOTS_GLYPH, IconPopover } from "./IconPopover";
import { useSaveError } from "./messages";
import { ShellContext } from "./shellContext";
import { StripTitle } from "./TaskRow";
import { useHubData } from "./useHubData";
import { useRepeatActions } from "./useRepeatActions";
import { WeekView } from "./WeekView";

/** Monday first, as the day buttons read. */
export const WEEK: Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const LETTER: Record<Weekday, string> = { mon: "M", tue: "T", wed: "W", thu: "T", fri: "F", sat: "S", sun: "S" };
const NAME: Record<Weekday, string> = {
  mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday",
};

/** What she is told when she taps the only day left on (a repeat needs at least one day). */
export const LAST_DAY = "It has to repeat on at least one day. To stop it repeating, use Stop repeating in the … menu.";

/** Every repeating item by area: Mind first, then the sidebar's order, and the Inbox (older imports) last. */
export function repeatGroups(items: Item[]): { areaId: AreaId; label: string; items: Item[] }[] {
  const order = [...GOAL_AREAS_MIND_FIRST, ...AREA_CHOICES.filter((a) => a.id === "inbox")];
  const repeating = items.filter(isRepeating);
  return order
    .map((a) => ({
      areaId: a.id,
      label: a.label,
      items: repeating.filter((i) => i.areaId === a.id).sort((x, y) => x.title.localeCompare(y.title)),
    }))
    .filter((g) => g.items.length > 0);
}

/** The same days (order as stored, Monday first). */
const sameDays = (a: Weekday[] | undefined, b: Weekday[] | undefined) => (a ?? []).join() === (b ?? []).join();

/** `days` with `day` switched (Monday-first order), or null when that would leave no day on. */
export function toggledDays(days: Weekday[] | undefined, day: Weekday): Weekday[] | null {
  const on = new Set(days ?? []);
  if (on.has(day)) on.delete(day);
  else on.add(day);
  const next = WEEK.filter((d) => on.has(d));
  return next.length ? next : null;
}

/**
 * The Repeating page: everything that repeats, across all areas. Each row has its seven day
 * buttons (a tap saves), and a "…" menu with Stop repeating (kept as a one-off to-do) and
 * Delete (to the Bin). "This week" shows the week's repeats in Home's This week view, the same
 * component with only the repeats (Esme's picks 1·2 A and 1·3 A, app design queue, 2026-11-17).
 */
export function RepeatingPage({ today }: { today: ISODate }) {
  const { items, refresh, loaded, error } = useHubData(today);
  const shell = useContext(ShellContext);
  const after = async () => {
    await refresh();
    await shell?.refresh();
  };
  const actions = useRepeatActions(today, after);
  const groups = repeatGroups(items);
  const [view, setView] = useState<"area" | "week">("area");

  return (
    <section className="repeating-page">
      <h1>Repeating</h1>
      {error && <p>{error}</p>}
      <p>
        Everything that repeats. Tap a day to switch it on or off; it saves straight away. Stop repeating (it stays as a
        one-off to-do) and Delete (to the Bin) are in each row's … menu.
      </p>
      {actions.saveError && <p className="form-message">{actions.saveError}</p>}
      {loaded && !error && groups.length === 0 && <p>Nothing repeats.</p>}
      {groups.length > 0 && (
        <div className="btn-group repeat-views" role="group" aria-label="Show">
          <button type="button" aria-pressed={view === "area"} onClick={() => setView("area")}>
            By area
          </button>
          <button type="button" aria-pressed={view === "week"} onClick={() => setView("week")}>
            This week
          </button>
        </div>
      )}
      {view === "area" ? (
        groups.map((g) => (
          <section key={g.areaId}>
            <h2>{g.label}</h2>
            <ul aria-label={`Repeating in ${g.label}`} className="strip-list">
              {g.items.map((it) => (
                <RepeatRow key={it.id} item={it} today={today} actions={actions} onSaved={after} />
              ))}
            </ul>
          </section>
        ))
      ) : (
        <WeekView today={today} only="repeats" />
      )}
    </section>
  );
}

/**
 * One repeat: its title, the seven day buttons, and the "…" menu. A habit done N times a week,
 * any day (flex habits, 25 Nov, after the pick) has no set days to tap: it keeps its line
 * ("Once a week, any day"); Change how it repeats is in its side panel.
 */
function RepeatRow({
  item,
  today,
  actions,
  onSaved,
}: {
  item: Item;
  today: ISODate;
  actions: ReturnType<typeof useRepeatActions>;
  onSaved: () => Promise<void>;
}) {
  const { attempt, saveError } = useSaveError();
  // The days as last tapped, shown at once and kept until the re-read row comes back from the
  // save, so quick taps each build on the one before and a slower re-read (another view's
  // refresh, the shell's start-up work) can never flip a tapped day back (fix round 1).
  const [pending, setPending] = useState<Weekday[] | null>(null);
  const latest = useRef<Weekday[] | null>(null);
  // The row's days when the first tap of a run was made: any re-read that differs from them is
  // the save (or newer) coming back.
  const before = useRef<Weekday[] | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [lastDay, setLastDay] = useState(false);
  const days = pending ?? item.recur ?? [];
  const flexible = isFlexible(item);
  // While a tap is being written, the phone's automatic update waits (native/updateHolds.ts).
  useUpdateHold(saving, "saving");

  useEffect(() => {
    if (pending === null || saving) return; // nothing shown ahead, or still saving
    if (sameDays(item.recur, pending) || !sameDays(item.recur, before.current)) setPending(null);
  }, [item.recur, pending, saving]);

  async function toggle(day: Weekday) {
    const next = toggledDays(latest.current ?? pending ?? item.recur, day);
    if (!next) {
      setLastDay(true);
      return;
    }
    setLastDay(false);
    if (latest.current === null && pending === null) before.current = item.recur;
    latest.current = next;
    setPending(next);
    setSaving(true);
    const ok = await attempt(() => updateItem(item.id, { recur: next }, today));
    if (latest.current !== next) return; // a later tap is on its way; it settles the row
    if (ok) await onSaved();
    if (latest.current !== next) return;
    latest.current = null;
    setSaving(false);
    // A failed save shows the stored days again (with the message); a good one waits for its row (the effect above).
    if (!ok) setPending(null);
  }

  return (
    <li className="strip no-tick repeat-row">
      <div className="strip-body">
        <StripTitle item={item} />
        {flexible ? (
          <div className="strip-meta">{scheduleOf(item)}</div>
        ) : (
          <>
            <div className="day-buttons" role="group" aria-label={`Repeats on: ${item.title}`} aria-busy={saving}>
              {WEEK.map((d) => (
                <button
                  key={d}
                  type="button"
                  className="day-button"
                  aria-pressed={days.includes(d)}
                  aria-label={NAME[d]}
                  title={NAME[d]}
                  onClick={() => void toggle(d)}
                >
                  {LETTER[d]}
                </button>
              ))}
            </div>
            <span className="visually-hidden">{HABIT_WORDS.schedule(days)}</span>
          </>
        )}
        {lastDay && <p className="form-message">{LAST_DAY}</p>}
        {saveError && <p className="form-message">{saveError}</p>}
      </div>
      <div className="strip-actions">
        <IconPopover icon={DOTS_GLYPH} label={`More: ${item.title}`} tooltip="More" groupLabel={`More for ${item.title}`}>
          {(close) => (
            <>
              <button
                type="button"
                aria-label={`Stop repeating: ${item.title}`}
                onClick={() => {
                  close();
                  void actions.stop(item);
                }}
              >
                Stop repeating
              </button>
              <button
                type="button"
                aria-label={`Delete: ${item.title}`}
                onClick={() => {
                  close();
                  void actions.remove(item);
                }}
              >
                Delete
              </button>
            </>
          )}
        </IconPopover>
      </div>
    </li>
  );
}
