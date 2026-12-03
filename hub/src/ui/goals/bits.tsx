// Goals v2's shared pieces: the month bar with its pace line, the sheet frame, paging that never
// scrolls, the "…" menu, and the goal actions (Done, Make inactive / active, Make it an idea,
// Delete, Focus) with their one question and their Undo lines.

import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  deleteGoal, deleteItem, goalHasOpenThings, goalToItem, makeGoalActive, makeGoalInactive, markGoalDone, notDoneYet, putInFocus,
  restoreGoalFromBin, takeOutOfFocus, undoGoalClose,
} from "../../data/repo";
import { shortDate } from "../../domain/display";
import {
  goalMonth, type GoalContext, type GoalMonthView,
} from "../../domain/goalsV2";
import type { Dream, Goal, ISODate, Item } from "../../domain/types";
import { sheetKeys } from "../ChooseGoalsSheet";
import { IconPopover } from "../IconPopover";
import { useSaveError } from "../messages";
import { usePanel } from "../panelContext";
import { ShellContext } from "../shellContext";
import { useShellUndo } from "../undoContext";
import { GOAL_WORDS, statusWord } from "./words";

const clamp = (r: number) => (Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 0);

/** A bar with a pace line (Layout A's S1): the fill is done, the line where you'd be by today. */
export function PaceBar({ done, of, pace, label, mini = false }: { done: number; of: number; pace: number; label: string; mini?: boolean }) {
  const ratio = of > 0 ? clamp(done / of) : 0;
  const at = of > 0 ? clamp(pace / of) : 0;
  return (
    <div
      className={mini ? "progress-bar gv2-pace is-mini" : "progress-bar gv2-pace"}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(ratio * 100)}
    >
      <div className="progress-fill" style={{ width: `${Math.round(ratio * 100)}%` }} />
      {of > 0 && <span className="gv2-pace-line" aria-hidden="true" style={{ left: `${Math.round(at * 100)}%` }} />}
    </div>
  );
}

/** "On track · 12 of 23 this month" and the bar (or the Needs a next step pill). */
export function StatusLine({
  goal, month, onAddStep, mini = false,
}: { goal: Goal; month: GoalMonthView; onAddStep?: () => void; mini?: boolean }) {
  if (month.status === "needs-step") {
    return (
      <div className="gv2-status is-needs">
        <span className="gv2-status-word">{statusWord("needs-step")}</span>
        {onAddStep && (
          <button type="button" className="btn-secondary gv2-xs" onClick={onAddStep}>
            {GOAL_WORDS.addNextStep}
          </button>
        )}
      </div>
    );
  }
  const unknown = month.status === "unknown";
  return (
    <div className="gv2-status">
      <div className="gv2-status-row">
        <span className="gv2-status-word">{statusWord(month.status)}</span>
        {!unknown && month.planned > 0 && <span className="gv2-muted">{GOAL_WORDS.thisMonth(month.done, month.planned)}</span>}
      </div>
      {!unknown && (
        <PaceBar
          mini={mini}
          done={month.done}
          of={month.planned}
          pace={month.plannedSoFar}
          label={`${goal.title}: ${statusWord(month.status)}, ${GOAL_WORDS.thisMonth(month.done, month.planned)}`}
        />
      )}
    </div>
  );
}

/** The deadline chip: "By 19 Apr", "19 Apr has passed" or "Ongoing". */
export function deadlineChip(goal: Goal, today: ISODate): string {
  if (!goal.deadline) return GOAL_WORDS.ongoing;
  const d = shortDate(goal.deadline, today);
  return goal.deadline < today && goal.doneOn === undefined ? GOAL_WORDS.deadlinePassed(d) : GOAL_WORDS.by(d);
}

/** A goal's month view for the page (one pass: the caller indexes items by goal). */
export function useMonthViews(goals: readonly Goal[], ctx: GoalContext, linked: Map<string, Item[]>, today: ISODate) {
  return useMemo(() => new Map(goals.map((g) => [g.id, goalMonth(g, ctx, today, linked.get(g.id) ?? [])])), [goals, ctx, linked, today]);
}

export const dreamOf = (goal: Goal, dreams: readonly Dream[]) => dreams.find((d) => d.id === goal.dreamId);

// ---- sheets and paging ----------------------------------------------------------------------

/** A pop-up sheet (the Choose goals frame): dimmed page, focus kept inside, Escape closes. */
export function Sheet({
  label, onClose, children, className = "",
}: { label: string; onClose: () => void; children: ReactNode; className?: string }) {
  const sheet = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    opener.current = document.activeElement;
    sheet.current?.focus();
    return () => {
      const back = opener.current as HTMLElement | null;
      if (back && back.isConnected && typeof back.focus === "function") back.focus();
    };
  }, []);
  return (
    <div className="choose-shade" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={sheet}
        className={`choose-sheet gv2-sheet ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => sheetKeys(e, sheet.current, onClose)}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * How many rows of `rowPx` fit in the element's height (paging, "+N more"). Re-measured when it
 * resizes. Without layout (tests, first paint) it is `fallback`.
 */
export function useFitCount(rowPx: number, fallback: number): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [n, setN] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const h = el.clientHeight;
      if (h > 0) setN(Math.max(1, Math.floor(h / rowPx)));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rowPx]);
  return [ref, n];
}

/** A list paged to fit, never scrolled: "1–8 of 19 ›". */
export function Paged<T>({
  items, size, render, label,
}: { items: readonly T[]; size: number; render: (t: T) => ReactNode; label: string }) {
  const [page, setPage] = useState(0);
  // `size` is the rows that fit; when there is more than one page, one row is the pager's (review M3).
  size = items.length > size ? Math.max(1, size - 1) : Math.max(1, size);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const at = Math.min(page, pages - 1);
  const shown = items.slice(at * size, at * size + size);
  return (
    <>
      <ul className="gv2-paged" aria-label={label}>
        {shown.map(render)}
      </ul>
      {pages > 1 && (
        <div className="gv2-pager">
          <button type="button" className="btn-secondary gv2-xs" aria-label={GOAL_WORDS.prevPage} disabled={at === 0} onClick={() => setPage(at - 1)}>
            ‹
          </button>
          <span>{GOAL_WORDS.pageOf(at * size + 1, Math.min(items.length, at * size + size), items.length)}</span>
          <button type="button" className="btn-secondary gv2-xs" aria-label={GOAL_WORDS.nextPage} disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>
            ›
          </button>
        </div>
      )}
    </>
  );
}

// ---- actions ----------------------------------------------------------------------------------

export type LinkKind = "habit" | "project" | "todo";

export interface GoalActions {
  done: (g: Goal) => void;
  inactive: (g: Goal) => void;
  active: (g: Goal) => void;
  idea: (g: Goal) => void;
  remove: (g: Goal) => void;
  focus: (g: Goal) => void;
  unfocus: (g: Goal) => void;
  /** A Done goal back to resting (inactive, not done). */
  notDoneYet: (g: Goal) => void;
  /** Opens the Link sheet on this goal (preset kind; `needStep` adds "Add a next step to make it active"). */
  link: (g: Goal, kind?: LinkKind, needStep?: boolean) => void;
  /** The question sheet and any message: render once on the page. */
  ui: ReactNode;
}

/**
 * Every goal action with its Undo line. `openLink` opens the page's Link sheet. Done and Make
 * inactive ask once when the goal has habits that still repeat: keep them (default) or stop them.
 */
export function useGoalActions(today: ISODate, onChanged: () => Promise<void>, openLink: GoalActions["link"]): GoalActions {
  const { attempt, saveError } = useSaveError();
  const undoNote = useShellUndo();
  const panel = usePanel();
  const shell = useContext(ShellContext);
  const [asking, setAsking] = useState<{ goal: Goal; done: boolean; habits: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const changed = useCallback(async () => {
    await onChanged();
    await shell?.refresh();
  }, [onChanged, shell]);

  const close = useCallback(
    async (goal: Goal, done: boolean, stop: boolean) => {
      setAsking(null);
      let undo: Awaited<ReturnType<typeof markGoalDone>> | null = null;
      const ok = await attempt(async () => {
        undo = done ? await markGoalDone(goal.id, today, stop) : await makeGoalInactive(goal.id, today, stop);
      });
      if (!ok || !undo) return;
      const u = undo;
      await changed();
      undoNote({
        message: done ? GOAL_WORDS.doneUndo : GOAL_WORDS.inactiveUndo,
        undo: async () => {
          try {
            await undoGoalClose(u, today);
            return true;
          } catch {
            return false;
          }
        },
      });
    },
    [attempt, today, changed, undoNote],
  );

  const ask = useCallback(
    async (goal: Goal, done: boolean) => {
      setMessage(null);
      const open = await goalHasOpenThings(goal.id).catch(() => ({ habits: 0, todos: 0 }));
      if (open.habits > 0) setAsking({ goal, done, habits: open.habits });
      else await close(goal, done, false);
    },
    [close],
  );

  const actions: Omit<GoalActions, "ui"> = useMemo(
    () => ({
      done: (g) => void ask(g, true),
      inactive: (g) => void ask(g, false),
      active: (g) =>
        void attempt(async () => {
          if (await makeGoalActive(g.id)) await changed();
          else openLink(g, undefined, true);
        }),
      idea: (g) =>
        void (async () => {
          let id = "";
          if (!(await attempt(async () => (id = await goalToItem(g.id, "idea", today))))) return;
          panel?.open(id);
          await changed();
          undoNote({
            message: GOAL_WORDS.ideaUndo,
            undo: async () => {
              try {
                await restoreGoalFromBin(g.id, today);
                await deleteItem(id, today);
                return true;
              } catch {
                return false;
              }
            },
          });
        })(),
      remove: (g) =>
        void (async () => {
          if (!(await attempt(() => deleteGoal(g.id, today)))) return;
          if (panel?.openId === g.id) panel.close();
          await changed();
          undoNote({
            message: GOAL_WORDS.deletedUndo,
            undo: async () => {
              try {
                await restoreGoalFromBin(g.id, today);
                return true;
              } catch {
                return false;
              }
            },
          });
        })(),
      focus: (g) =>
        void attempt(async () => {
          if (await putInFocus(g.id)) await changed();
          else setMessage(GOAL_WORDS.focusFull);
        }),
      unfocus: (g) =>
        void attempt(async () => {
          await takeOutOfFocus(g.id);
          await changed();
        }),
      notDoneYet: (g) =>
        void attempt(async () => {
          await notDoneYet(g.id);
          await changed();
        }),
      link: openLink,
    }),
    [ask, attempt, changed, openLink, panel, today, undoNote],
  );

  const ui = (
    <>
      {(saveError || message) && (
        <p className="form-message gv2-message" role="status">
          {saveError ?? message}
        </p>
      )}
      {asking && (
        <Sheet label={asking.goal.title} onClose={() => setAsking(null)} className="gv2-ask">
          <p>{GOAL_WORDS.habitsQuestion(asking.habits)}</p>
          <div className="btn-group">
            <button type="button" onClick={() => void close(asking.goal, asking.done, false)}>
              {GOAL_WORDS.keepHabits}
            </button>
            <button type="button" className="btn-secondary" onClick={() => void close(asking.goal, asking.done, true)}>
              {GOAL_WORDS.stopHabits}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setAsking(null)}>
              {GOAL_WORDS.cancel}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
  return { ...actions, ui };
}

/** The "…" menu on every card and strip (Layout A's order, plus Focus and Make active). */
export function GoalMenu({ goal, actions, inFocus }: { goal: Goal; actions: GoalActions; inFocus: boolean }) {
  const active = goal.active !== false && goal.doneOn === undefined;
  return (
    <IconPopover icon={<span aria-hidden="true">…</span>} label={GOAL_WORDS.menu(goal.title)} tooltip={GOAL_WORDS.menu(goal.title)} groupLabel={GOAL_WORDS.menu(goal.title)}>
      {(close) => {
        const run = (fn: () => void) => () => {
          close();
          fn();
        };
        return (
          <div className="gv2-menu">
            <span className="gv2-menu-head">{GOAL_WORDS.menuHeading}</span>
            <button type="button" onClick={run(() => actions.link(goal, "habit"))}>{GOAL_WORDS.addHabit}</button>
            <button type="button" onClick={run(() => actions.link(goal, "project"))}>{GOAL_WORDS.addProject}</button>
            <button type="button" onClick={run(() => actions.link(goal, "todo"))}>{GOAL_WORDS.addTodo}</button>
            {active && (inFocus ? (
              <button type="button" onClick={run(() => actions.unfocus(goal))}>{GOAL_WORDS.takeOutOfFocus}</button>
            ) : (
              <button type="button" onClick={run(() => actions.focus(goal))}>{GOAL_WORDS.putInFocus}</button>
            ))}
            <hr />
            {goal.doneOn === undefined && <button type="button" onClick={run(() => actions.done(goal))}>{GOAL_WORDS.done}</button>}
            {active ? (
              <button type="button" onClick={run(() => actions.inactive(goal))}>{GOAL_WORDS.makeInactive}</button>
            ) : (
              <button type="button" onClick={run(() => actions.active(goal))}>{GOAL_WORDS.makeActive}</button>
            )}
            <button type="button" onClick={run(() => actions.idea(goal))}>{GOAL_WORDS.makeIdea}</button>
            <button type="button" onClick={run(() => actions.remove(goal))}>{GOAL_WORDS.delete}</button>
          </div>
        );
      }}
    </IconPopover>
  );
}
