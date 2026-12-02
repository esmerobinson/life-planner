// The item side panel's Goal property as a one-tap picker (goals v2, design 5.12), and a habit's
// "After I…" anchor. Both save at once, no Edit needed.

import { useEffect, useState } from "react";
import { linkItem, setAfter } from "../../data/repo";
import { focusGoals, isActiveGoal } from "../../domain/goalsV2";
import { MAX_AFTER } from "../../domain/goalsV2Limits";
import type { Goal, ISODate, Item } from "../../domain/types";
import { byArea } from "../ChooseGoalsSheet";
import { useSaveError } from "../messages";
import { GOAL_WORDS } from "./words";

/** Focus goals first (in focus order), then other active goals by area (Mind first); an inactive current one last. */
export function goalChoices(goals: readonly Goal[], currentId: string | undefined): Goal[] {
  const focus = focusGoals(goals);
  const rest = byArea(goals.filter((g) => isActiveGoal(g) && !focus.includes(g)));
  const current = goals.find((g) => g.id === currentId && !isActiveGoal(g));
  return [...focus, ...rest, ...(current ? [current] : [])];
}

export function GoalPicker({ item, goals, today, onChanged }: { item: Item; goals: readonly Goal[]; today: ISODate; onChanged: () => Promise<void> }) {
  const { attempt, saveError } = useSaveError();
  return (
    <span>
      <select
        aria-label="Goal"
        value={item.goalId && goals.some((g) => g.id === item.goalId) ? item.goalId : ""}
        onChange={(e) =>
          void attempt(() => linkItem(item.id, e.target.value || undefined, today)).then((ok) => (ok ? onChanged() : undefined))
        }
      >
        {goalChoices(goals, item.goalId).map((g) => (
          <option key={g.id} value={g.id}>
            {g.title}
          </option>
        ))}
        <option value="">{GOAL_WORDS.noGoal}</option>
      </select>
      {saveError && <span className="form-message">{saveError}</span>}
    </span>
  );
}

/** "After I…": the habit's anchor (placement and look are for the Design session: placeholder). */
export function AfterField({ item, today, onChanged }: { item: Item; today: ISODate; onChanged: () => Promise<void> }) {
  const [text, setText] = useState(item.after ?? "");
  const { attempt, saveError } = useSaveError();
  useEffect(() => setText(item.after ?? ""), [item.after]);
  return (
    <span className="gv2-placeholder">
      <input
        type="text"
        aria-label="After I…"
        placeholder="After I…"
        maxLength={MAX_AFTER}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text.trim() === (item.after ?? "")) return;
          void attempt(() => setAfter(item.id, text, today)).then((ok) => (ok ? onChanged() : undefined));
        }}
      />
      {saveError && <span className="form-message">{saveError}</span>}
    </span>
  );
}
