import { tickItem, untickItem } from "../../data/repo";
import type { ISODate, Item } from "../../domain/types";
import { plainTodo } from "../../together/todos";
import { useSaveError } from "../messages";
import { TOGETHER_WORDS as W } from "./wording";

/**
 * PLACEHOLDER (magenta, system font): in the side panel of one of Oliver's to-dos, a Done tick
 * that ticks it off (or back on) here and, through her action, in Together (together/todos.ts).
 * Shown only on a plain to-do that is open or done; wording and look are the Design session's.
 */
export function OliverTodoTick({ item, today, onChanged }: { item: Item; today: ISODate; onChanged: () => void | Promise<void> }) {
  const { attempt, saveError } = useSaveError();
  if (!item.together || !plainTodo(item) || (item.status !== "open" && item.status !== "done")) return null;
  const done = item.status === "done";
  async function toggle() {
    if (await attempt(() => (done ? untickItem(item.id, today) : tickItem(item.id, today)))) await onChanged();
  }
  return (
    <div className="together-placeholder from-together-tick">
      <label>
        <input type="checkbox" checked={done} onChange={() => void toggle()} /> {W.panelDone}
      </label>
      {saveError && <p className="form-message">{saveError}</p>}
    </div>
  );
}
