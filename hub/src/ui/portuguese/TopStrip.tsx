import { useId, useState } from "react";
import { setHabitLink } from "../../data/portugueseRepo";
import { HABIT_WORDS, sessions } from "../../domain/habits";
import type { ISODate, Item } from "../../domain/types";
import { rowStatus } from "../../journal/rows";
import type { PtLinkRow } from "../../portuguese/rows";
import { useSaveError } from "../messages";
import { ProgressBar } from "../ProgressBar";
import { Streak } from "../Streak";

export const LINK_HABIT = "Link your Portuguese habit";

export interface TopStripProps {
  link?: PtLinkRow;
  /** Live habits she can link (isLinkableHabit). */
  habits: Item[];
  today: ISODate;
}

/**
 * The strip over the page (Sample.dc.html): with a linked habit, "Portuguese · N of M this month"
 * over its month bar, and the habit's streak (the one <Streak>). With no link, or a linked habit
 * that is gone (binned, archived, deleted), a picker to link one.
 */
export function TopStrip({ link, habits, today }: TopStripProps) {
  const habit = link?.habitId ? habits.find((h) => h.id === link.habitId) : undefined;
  const [changing, setChanging] = useState(false);
  const { attempt, saveError } = useSaveError();
  const pickId = useId();
  const sorted = [...habits].sort((a, b) => a.title.localeCompare(b.title));

  async function pick(id: string) {
    if (id === "") return;
    if (await attempt(() => setHabitLink(id))) setChanging(false);
  }

  const picker = (
    <div className="pt-strip-main">
      <div className="pt-strip-title" id={pickId}>
        {LINK_HABIT}
      </div>
      <select aria-labelledby={pickId} className="pt-strip-pick" value="" onChange={(e) => void pick(e.target.value)}>
        <option value="">Choose a habit</option>
        {sorted.map((h) => (
          <option key={h.id} value={h.id}>
            {h.title}
          </option>
        ))}
      </select>
    </div>
  );

  if (!habit || changing) {
    return (
      <div className="pt-strip">
        {picker}
        {habit && (
          <button type="button" className="pt-link pt-muted" onClick={() => setChanging(false)}>
            Cancel
          </button>
        )}
        {saveError && <p className="form-message">{saveError}</p>}
      </div>
    );
  }

  const s = sessions(habit, today);
  const text = `Portuguese · ${HABIT_WORDS.session(today, s.done, s.planned)}`;
  const row = rowStatus(new Set(habit.doneDates ?? []), today);
  return (
    <div className="pt-strip">
      <div className="pt-strip-main">
        <div className="pt-strip-title">{text}</div>
        <ProgressBar ratio={s.planned ? s.done / s.planned : 0} label={text} />
      </div>
      <Streak week={row.week} n={row.streak} />
      <button type="button" className="pt-link pt-muted" onClick={() => setChanging(true)}>
        Change habit
      </button>
    </div>
  );
}
