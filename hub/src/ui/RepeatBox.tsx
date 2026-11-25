import { useState } from "react";
import { Link } from "react-router-dom";
import { HABIT_WORDS, isHabit, perWeek, stoppedRepeat, stoppedRepeatLine } from "../domain/habits";
import { WEEKDAYS, type ISODate, type Item } from "../domain/types";
import { areaLabel } from "./GoalProgress";
import { RepeatFields, type RepeatDraft } from "./RepeatFields";
import { useRepeatActions } from "./useRepeatActions";

/** Where an area's name links to: its page (the Inbox has its own). */
export const areaPath = (areaId: string) => (areaId === "inbox" ? "/inbox" : `/area/${areaId}`);

/** The form's starting point: how the habit repeats now. */
const draftOf = (item: Item): RepeatDraft => {
  const n = perWeek(item);
  return { weekly: n !== undefined, days: n !== undefined ? [] : [...(item.recur ?? [])], perWeek: n ?? 1 };
};

/**
 * Near the top of a repeating item's side panel: what it repeats on and where it lives
 * ("Repeats Mondays, Wednesdays and Fridays · in Body", or "Repeats once a week, any day", the
 * area a link), then Change how it repeats, Stop repeating and Delete. Change how it repeats
 * (2026-11-25) switches between "On these days" and "Times a week, any day", keeping the done
 * days. After Stop repeating the days are put away, so the panel says what it used to repeat on
 * and offers Repeat again. Ticking it never stops the repeat; only these do.
 */
export function RepeatBox({ item, today, onChanged }: { item: Item; today: ISODate; onChanged: () => Promise<void> }) {
  const actions = useRepeatActions(today, onChanged);
  const [draft, setDraft] = useState<RepeatDraft | null>(null);
  const [message, setMessage] = useState("");
  const open = item.status === "open" || item.status === "done";
  const parked = open ? stoppedRepeat(item) : undefined;
  if (!(open && isHabit(item)) && !parked) return null;

  async function save(d: RepeatDraft) {
    if (!d.weekly && d.days.length === 0) return setMessage(HABIT_WORDS.needDays);
    setMessage("");
    await actions.change(item, d.weekly ? { perWeek: d.perWeek } : { days: WEEKDAYS.filter((x) => d.days.includes(x)) });
    setDraft(null);
  }

  return (
    <div className="repeat-box">
      {isHabit(item) ? (
        <>
          <p>
            {HABIT_WORDS.repeatsLine(item)} · in <Link to={areaPath(item.areaId)}>{areaLabel(item.areaId)}</Link>
          </p>
          {draft ? (
            <div className="repeat-change">
              <RepeatFields value={draft} onChange={setDraft} />
              {message && <p className="form-message">{message}</p>}
              <div className="btn-group">
                <button type="button" onClick={() => void save(draft)}>
                  {HABIT_WORDS.saveRepeat}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setDraft(null);
                    setMessage("");
                  }}
                >
                  {HABIT_WORDS.cancelRepeat}
                </button>
              </div>
            </div>
          ) : (
            <div className="btn-group">
              {item.status === "open" && (
                <button type="button" className="btn-secondary" onClick={() => setDraft(draftOf(item))}>
                  {HABIT_WORDS.changeRepeat}
                </button>
              )}
              <button type="button" className="btn-secondary" onClick={() => void actions.stop(item)}>
                Stop repeating
              </button>
              <button type="button" className="btn-secondary" onClick={() => void actions.remove(item)}>
                Delete
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <p>{stoppedRepeatLine(item)}</p>
          <div className="btn-group">
            <button type="button" className="btn-secondary" onClick={() => void actions.again(item)}>
              Repeat again
            </button>
          </div>
        </>
      )}
      {actions.saveError && <p className="form-message">{actions.saveError}</p>}
    </div>
  );
}
