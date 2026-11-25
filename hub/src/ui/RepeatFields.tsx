import { HABIT_WORDS, MAX_PER_WEEK, MIN_PER_WEEK } from "../domain/habits";
import { WEEKDAYS, type Weekday } from "../domain/types";

/** How a habit repeats, as the form holds it: on these days, or N times a week, any day. */
export interface RepeatDraft {
  weekly: boolean;
  days: Weekday[];
  perWeek: number;
}

/**
 * "Repeats" (Add, and Change how it repeats in the side panel): "On these days" (the day boxes)
 * or "Times a week, any day" (a number, 1–7). Built only from existing controls: the soft pills
 * (button[aria-pressed]) for the choice, the form's check boxes and select. Their grouping is new,
 * so it is the magenta placeholder (.repeat-choice) until Design places it.
 */
export function RepeatFields({ value, onChange }: { value: RepeatDraft; onChange: (next: RepeatDraft) => void }) {
  const toggleDay = (d: Weekday) =>
    onChange({ ...value, days: value.days.includes(d) ? value.days.filter((x) => x !== d) : [...value.days, d] });
  const counts = Array.from({ length: MAX_PER_WEEK - MIN_PER_WEEK + 1 }, (_, i) => MIN_PER_WEEK + i);
  return (
    <fieldset className="form-full repeat-choice">
      <legend>{HABIT_WORDS.repeatsLegend}</legend>
      <div className="repeat-choice-modes" role="group" aria-label={HABIT_WORDS.repeatsLegend}>
        <button type="button" aria-pressed={!value.weekly} onClick={() => onChange({ ...value, weekly: false })}>
          {HABIT_WORDS.chooseDays}
        </button>
        <button type="button" aria-pressed={value.weekly} onClick={() => onChange({ ...value, weekly: true })}>
          {HABIT_WORDS.chooseWeekly}
        </button>
      </div>
      {value.weekly ? (
        <label className="form-field">
          <span className="form-label">{HABIT_WORDS.timesLabel}</span>
          <select value={value.perWeek} onChange={(e) => onChange({ ...value, perWeek: Number(e.target.value) })}>
            {counts.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <div className="form-checks">
          {WEEKDAYS.map((d) => (
            <label key={d} className="form-check">
              <input type="checkbox" checked={value.days.includes(d)} onChange={() => toggleDay(d)} />
              {d}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
