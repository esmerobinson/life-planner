import { useEffect, useState, type ChangeEvent, type MouseEvent, type ReactNode } from "react";
import { tickItem } from "../data/repo";
import { dueLine } from "../domain/display";
import { habitLine, isHabit } from "../domain/habits";
import type { ISODate, Item } from "../domain/types";
import { FLAG_GLYPH, REPEAT_GLYPH } from "./IconPopover";
import { useSaveError } from "./messages";
import { MoveToMenu } from "./MoveToMenu";
import { ProjectEdge, ProjectLine, SessionBoxes } from "./ProjectBits";
import { isProject, lastTickedSession, nextSessionIndex } from "../domain/projects";
import { asksWhatIDid, focusAfterTick, useDidPrompt } from "./whatIDid/context";
import { isBook } from "../domain/books";
import { usePanel } from "./panelContext";
import { ScheduleMenu } from "./ScheduleMenu";
import { playTickSparkle } from "./tickSparkle";
import { FROM_OLIVER } from "../together/todos";

/**
 * A strip's tick handler. `saved` (from TaskRow) plays the sparkle on the ticked box: call it as
 * soon as the tick is saved, before re-reading the list moves the strip away. Resolve to false
 * when the save failed.
 */
export type TickHandler = (id: string, saved?: () => void) => void | Promise<boolean | void>;

/** Tick handler plus the save message if a tick fails (the sparkle plays from TaskRow). */
export function useTick(today: ISODate, refresh: () => Promise<void>) {
  const { attempt, saveError } = useSaveError();
  /** Returns whether the tick saved. */
  async function tick(id: string, saved?: () => void): Promise<boolean> {
    if (!(await attempt(() => tickItem(id, today)))) return false;
    saved?.();
    await refresh();
    return true;
  }
  return {
    tick,
    message: saveError ? <p className="form-message">{saveError}</p> : null,
  };
}

/** The small line under a task's title (2D): due date, red with how late when overdue; and the pinned day. */
export function DueLine({ item, today }: { item: Item; today: ISODate }) {
  const line = dueLine(item, today);
  if (!line.due && !line.on && !line.time) return null;
  return (
    <div className="strip-meta">
      {line.due && <span className={line.late ? "strip-late" : undefined}>{line.due}</span>}
      {line.due && line.on && " · "}
      {line.on && <span>{line.on}</span>}
      {(line.due || line.on) && line.time && " · "}
      {line.time && <span className="strip-time">{line.time}</span>}
    </div>
  );
}

/** Interactive things inside a strip body that must not also open the panel. */
const OWN_CLICK = "button, a, input, select, textarea, summary, label";

/**
 * A strip's title: the repeat symbol for a habit, the flag for a milestone, then the
 * title, and "From Oliver" on a to-do Oliver gave her in Together (together/todos.ts).
 * Inside the app shell it is a button that opens the side panel.
 */
export function StripTitle({ item, untyped = false }: { item: Item; untyped?: boolean }) {
  const panel = usePanel();
  const body = (
    <>
      {!untyped && isHabit(item) && (
        <span className="strip-glyph" aria-hidden="true">
          {REPEAT_GLYPH}
        </span>
      )}
      {!untyped && item.milestone && (
        <span className="strip-glyph" title="Milestone">
          {FLAG_GLYPH}
          <span className="visually-hidden">Milestone: </span>
        </span>
      )}
      {item.title}
      {item.together && (
        // PLACEHOLDER (magenta outline, system font): wording and look are the Design session's.
        <span className="from-together"> {FROM_OLIVER}</span>
      )}
    </>
  );
  return panel ? (
    <button type="button" className="strip-title strip-open" onClick={() => panel.open(item.id)}>
      {body}
    </button>
  ) : (
    <div className="strip-title">{body}</div>
  );
}

/** Clicking anywhere in a strip (not its own controls, the icons or the tray) opens the panel too. */
export function useOpenOnBodyClick(id: string) {
  const panel = usePanel();
  return panel
    ? (e: MouseEvent<HTMLElement>) => {
        const t = e.target as Element;
        if (t.closest(OWN_CLICK) || t.closest(".strip-actions, .strip-tray")) return;
        panel.open(id);
      }
    : undefined;
}

/**
 * Whether an item has more than its strip shows (compact strips, 2026-11-02): a page of
 * notes or tags. The strip then offers a small "See more" that opens the side panel.
 */
export function hasMoreInfo(item: Item): boolean {
  return (
    Boolean(item.notes?.trim()) ||
    (item.tags?.length ?? 0) > 0 ||
    // A project's session details show in its panel (projects round).
    (item.sessions ?? []).some((s) => s.details !== undefined)
  );
}

/** The small muted "See more" under a strip's title; opens the item in the side panel. */
export function SeeMore({ item }: { item: Item }) {
  const panel = usePanel();
  if (!panel || !hasMoreInfo(item)) return null;
  return (
    <div className="strip-more">
      <button type="button" className="quiet-link" aria-label={`See more: ${item.title}`} onClick={() => panel.open(item.id)}>
        See more
      </button>
    </div>
  );
}

/**
 * A to-do's tick box, as every strip has it: ticking saves through `onTick`, then plays the
 * sparkle on the box (where it was, if the strip has moved away) and asks "What did you do?"
 * for a to-do (never a habit); a crossed-off box unticks through `onUntick`. The box shows
 * ticked until the refresh removes or crosses off the row (a project's only while `crossed`).
 */
export function useTickBox(
  item: Item,
  today: ISODate,
  { onTick, onUntick, crossed = false }: { onTick?: TickHandler; onUntick?: (id: string) => void | Promise<unknown>; crossed?: boolean },
) {
  const [ticked, setTicked] = useState(false);
  // Unticked (no longer crossed off): the box shows unticked in that same render, never a frame
  // labelled "Mark done" but still ticked (it was an effect; a test caught that frame under load).
  const [wasCrossed, setWasCrossed] = useState(crossed);
  if (wasCrossed !== crossed) {
    setWasCrossed(crossed);
    if (!crossed) setTicked(false);
  }
  const askDid = useDidPrompt();
  const project = isProject(item);
  const checked = crossed || (ticked && !project);
  const label = crossed ? `Done: ${item.title}` : project ? `Log a session: ${item.title}` : `Mark done: ${item.title}`;
  async function onChange(e: ChangeEvent<HTMLInputElement>) {
    if (crossed) {
      await onUntick?.(item.id); // unticking plays nothing
      return;
    }
    if (ticked || !onTick) return;
    // The sparkle plays on this box once the tick is saved; if the strip has left the
    // list by then, where the box was.
    const box = e.currentTarget;
    const was = box.getBoundingClientRect();
    let played = false;
    const celebrate = () => {
      if (played) return;
      played = true;
      playTickSparkle(box.isConnected ? box : was);
    };
    setTicked(true);
    const back = focusAfterTick(box); // worked out now, before the row moves
    // The session this tick logs (a project), worked out before the tick changes it.
    // Every session already done: the note goes with the last one ticked (review M9).
    const k = project ? nextSessionIndex(item, today) : -1;
    const session = k >= 0 ? item.sessions![k]!.id : project ? lastTickedSession(item)?.id : undefined;
    const ok = await onTick(item.id, celebrate);
    if (ok === false || project) setTicked(false);
    if (ok !== false) {
      celebrate();
      // "What did you do?" (Esme, 19 Nov 2026): every to-do tick, skippable; never a habit.
      if (askDid && asksWhatIDid(item)) askDid(item, session, back);
    }
  }
  return { checked, label, onChange };
}

/**
 * One task (or idea) as a strip: tick box on the left (Done; tasks only), title with the
 * due line under it, and the Schedule for (tasks only) and Move to icons on the right.
 * Compact (2026-11-02): only the title and its due line show; anything more (notes, tags)
 * is behind a small "See more". Clicking the title (or anywhere in the strip but its
 * controls) opens it in the side panel.
 * `extra` sits before the icons, `tray` is a second line under the title for a page's own
 * controls, `trail` sits after the icons.
 * `untyped` is for Inbox items, which have no type until they are sorted: no tick box,
 * and nothing that depends on the stored kind (the calendar shows, Move to has no
 * "Change to").
 * `crossed`: ticked off today and kept in place (a habit done today; a to-do done today on
 * the Today list): ticked box, struck-through title; unticking calls `onUntick`.
 * A habit (recurring to-do) shows the repeat symbol and its schedule, or "Done for today"; one
 * done N times a week shows this week's count (domain/habits.ts habitLine).
 */
export function TaskRow({
  item,
  today,
  onTick,
  onUntick,
  crossed = false,
  onMoved,
  extra,
  tray,
  trail,
  untyped = false,
  className,
  onTodayList,
  meta,
  lead,
}: {
  /** Small lines under the title (a book's author and page). */
  meta?: ReactNode;
  /** Before the title, on its line (Home's Habits tab: the area tile). */
  lead?: ReactNode;
  item: Item;
  today: ISODate;
  /** Marks it done; resolving to false (the save failed) unticks the box again. */
  onTick?: TickHandler;
  /** Unticks a crossed-off strip. */
  onUntick?: (id: string) => void | Promise<unknown>;
  crossed?: boolean;
  onMoved: () => void | Promise<void>;
  extra?: ReactNode;
  tray?: ReactNode;
  trail?: ReactNode;
  untyped?: boolean;
  className?: string;
  /** This strip is on the Today list (offers Remove from today). */
  onTodayList?: boolean;
}) {
  const openOnClick = useOpenOnBodyClick(item.id);
  const isTask = untyped || item.kind === "task";
  const habit = !untyped && isHabit(item);
  // A project (2C) stays on its list after a tick (it logs a session), so its box shows only `crossed`.
  const project = !untyped && isProject(item);
  // One of Oliver's to-dos can be ticked even unsorted in the Inbox (it goes to Together).
  const tick = (!untyped || !!item.together) && isTask && onTick !== undefined;
  const box = useTickBox(item, today, { onTick, onUntick, crossed });
  return (
    <li
      className={[
        "strip", tick ? "" : "no-tick", crossed ? "crossed" : "", openOnClick ? "openable" : "", project ? "project-row" : "",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={openOnClick}
    >
      {tick && (
        <input
          type="checkbox"
          className="tick"
          data-reload-safe=""
          aria-label={box.label}
          checked={box.checked}
          onChange={box.onChange}
        />
      )}
      <div className="strip-body">
        {lead ? (
          <div className="strip-head">
            {lead}
            <StripTitle item={item} untyped={untyped} />
          </div>
        ) : (
          <StripTitle item={item} untyped={untyped} />
        )}
        {project ? (
          <ProjectLine item={item} today={today} onToday={onTodayList ?? false} />
        ) : (
          isTask && !crossed && <DueLine item={item} today={today} />
        )}
        {/* Its schedule or "Done for today"; N a week: this week's count ("0 of 1 this week"). */}
        {habit && <div className="strip-meta">{habitLine(item, today, crossed)}</div>}
        {meta}
        <SeeMore item={item} />
      </div>
      <div className="strip-actions">
        {project && <SessionBoxes item={item} today={today} onChanged={onMoved} />}
        {extra}
        {isTask && !habit && !crossed && (
          <ScheduleMenu
            itemId={item.id}
            pinnedDate={item.pinnedDate}
            due={item.due}
            today={today}
            onScheduled={onMoved}
            label={item.title}
          />
        )}
        <MoveToMenu
          itemId={item.id}
          areaId={item.areaId}
          kind={untyped ? undefined : item.kind}
          project={project}
          book={!untyped && isBook(item)}
          isOpen={item.status === "open"}
          untyped={untyped}
          today={today}
          onMoved={onMoved}
          label={item.title}
          onTodayList={onTodayList}
          milestone={!untyped && item.kind === "task" && item.goalId ? item.milestone === true : undefined}
        />
        {trail}
      </div>
      {tray && <div className="strip-tray">{tray}</div>}
      {project && <ProjectEdge item={item} today={today} />}
    </li>
  );
}
