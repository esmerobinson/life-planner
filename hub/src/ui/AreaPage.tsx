import { useContext, useEffect, useState, type ReactNode } from "react";
import { isActive } from "../domain/goalCounts";
import { Link, useParams } from "react-router-dom";
import { listItems, restoreItem, untickItem } from "../data/repo";
import { doneToday, HABIT_WORDS, isHabit } from "../domain/habits";
import type { ISODate, Item } from "../domain/types";
import { useAddDefaults } from "./addContext";
import { BOOK_AREA, isBook } from "../domain/books";
import { ReadingList } from "./ReadingList";
import { REPEAT_GLYPH } from "./IconPopover";
import { HabitCount } from "./HabitsTab";
import { GOAL_AREAS } from "./areas";
import { DoneSection } from "./DoneSection";
import { GoalCard, MonthProgress } from "./GoalProgress";
import { JournalHabitRows } from "./JournalCard";
import { DATA_ERROR, useSaveError } from "./messages";
import { ShellContext } from "./shellContext";
import { TaskRow, useTick } from "./TaskRow";
import { useHubData } from "./useHubData";

type View = "all" | "tasks" | "ideas" | "books" | "goals";
const FILTERS: { id: View; label: string }[] = [
  { id: "all", label: "All" },
  { id: "tasks", label: "To-dos" },
  { id: "ideas", label: "Ideas" },
  { id: "books", label: "Books" },
  { id: "goals", label: "Goals" },
];

export function AreaPage({
  today,
  tabs,
  panelId,
  tabLabelledBy,
}: {
  today: ISODate;
  /** A tab row under the title (the Content area's Board / Reel Lab / Posting schedule / To-dos). */
  tabs?: ReactNode;
  /** With `tabs`: this page is the open tab's panel (its id, and the tab that names it). */
  panelId?: string;
  tabLabelledBy?: string;
}) {
  const { areaId } = useParams();
  const area = GOAL_AREAS.find((a) => a.id === areaId);
  const { items, goals, refresh, loaded, error } = useHubData(today);
  const { tick, message } = useTick(today, refresh);
  const { attempt, saveError } = useSaveError();
  const [view, setView] = useState<View>("all");
  const [archived, setArchived] = useState<Item[]>([]);
  const [archiveFailed, setArchiveFailed] = useState(false);
  const shell = useContext(ShellContext);
  // Add opens in this area, as the filter shown (All: a to-do).
  useAddDefaults(view === "ideas" ? "idea" : view === "books" ? "book" : view === "goals" ? "goal" : "task", area?.id);

  // Archived items are not in useHubData; re-read whenever the open items change.
  const id = area?.id;
  useEffect(() => {
    if (!id) return;
    let live = true;
    listItems({ status: "archived", areaId: id }).then(
      (a) => {
        if (!live) return;
        setArchived(a);
        setArchiveFailed(false);
      },
      () => live && setArchiveFailed(true),
    );
    return () => {
      live = false;
    };
  }, [items, id]);

  if (!area) return <p>That area does not exist.</p>;
  if (error) {
    return (
      <section className="area-page">
        <h1>{area.label}</h1>
        {tabs}
        <p>{error}</p>
      </section>
    );
  }

  /** Re-read here and tell the shell so every other page re-reads too. */
  async function changed() {
    await refresh();
    await shell?.refresh();
  }

  /** Write, then re-read everywhere. */
  async function save(fn: () => Promise<unknown>) {
    if (!(await attempt(fn))) return;
    await changed();
  }

  /** With tabs (Content), the page below them is the open tab's panel; otherwise it is as it always was. */
  const wrap = (body: ReactNode) =>
    tabs ? (
      <div role="tabpanel" id={panelId} aria-labelledby={tabLabelledBy}>
        {body}
      </div>
    ) : (
      body
    );

  const mine = items.filter((i) => i.areaId === area.id && i.status === "open");
  // Habits live in their own box at the top, not in the To-dos list (round 3).
  const habits = view === "all" || view === "tasks" ? mine.filter(isHabit) : [];
  const tasks = view === "all" || view === "tasks" ? mine.filter((i) => i.kind === "task" && !isHabit(i)) : [];
  const ideas = view === "all" || view === "ideas" ? mine.filter((i) => i.kind === "idea" && !isBook(i)) : [];
  // Books group under "Reading list" inside Ideas (2026-11-04); they always live under Mind,
  // so Mind always shows the list (with "+ Add a book") and has a Books pill.
  const hasBooksPill = area.id === BOOK_AREA;
  const books = view === "all" || view === "ideas" || view === "books" ? mine.filter(isBook) : [];
  const showReading = (view === "all" || view === "ideas" || view === "books") && (hasBooksPill || books.length > 0);
  const areaGoals = view === "all" || view === "goals" ? goals.filter((g) => g.areaId === area.id && isActive(g)) : [];
  const empty = loaded && habits.length + tasks.length + ideas.length + books.length + areaGoals.length === 0;
  // Mind's Habits box also holds the three Journal rows, after her own habits (Journal v2).
  const journalHabits = area.id === "mind" && (view === "all" || view === "tasks");

  return (
    <section className="area-page">
      <h1>{area.label}</h1>
      {tabs}
      {wrap(<>
      {/* The month box: at the top of every area page, directly under the h1 (2026-11-02). */}
      {loaded && <MonthProgress areaId={area.id} items={items} today={today} />}
      {(habits.length > 0 || journalHabits) && (
        <section className="habits" aria-labelledby="habits-heading">
          <h2 className="habits-head" id="habits-heading">
            <span className="strip-glyph" aria-hidden="true">
              {REPEAT_GLYPH}
            </span>
            {HABIT_WORDS.heading}
          </h2>
          <ul aria-label={HABIT_WORDS.heading} className="strip-list">
            {habits.map((it) => (
              <TaskRow
                key={it.id}
                item={it}
                today={today}
                onTick={tick}
                onUntick={(id) => save(() => untickItem(id, today))}
                crossed={doneToday(it, today)}
                onMoved={changed}
                extra={<HabitCount item={it} today={today} />}
              />
            ))}
            {journalHabits && <JournalHabitRows today={today} />}
          </ul>
          <Link to="/repeating" className="quiet-link">
            Manage repeats
          </Link>
        </section>
      )}
      <div role="group" aria-label="Show" className="btn-group">
        {FILTERS.filter((t) => t.id !== "books" || hasBooksPill).map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={view === t.id}
            onClick={() => setView(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {message}
      {saveError && <p className="form-message">{saveError}</p>}
      {empty && <p>Nothing here yet.</p>}
      {tasks.length > 0 && (
        <section>
          {view === "all" && <h2>To-dos</h2>}
          <ul aria-label="To-dos" className="strip-list">
            {tasks.map((it) => (
              <TaskRow key={it.id} item={it} today={today} onTick={tick} onMoved={changed} />
            ))}
          </ul>
        </section>
      )}
      {(view === "all" || view === "tasks") && (
        <DoneSection
          items={items.filter((i) => i.areaId === area.id)}
          today={today}
          onUndo={(itemId) => void save(() => untickItem(itemId, today))}
        />
      )}
      {(ideas.length > 0 || showReading) && (
        <section>
          {view === "all" && <h2>Ideas</h2>}
          {ideas.length > 0 && (
            <ul aria-label="Ideas" className="strip-list">
              {ideas.map((it) => (
                <TaskRow key={it.id} item={it} today={today} onMoved={changed} />
              ))}
            </ul>
          )}
          {showReading && loaded && <ReadingList books={books} today={today} onMoved={changed} />}
        </section>
      )}
      {areaGoals.length > 0 && (
        <section>
          {view === "all" && <h2>Goals</h2>}
          <ul aria-label="Goals" className="goal-list">
            {areaGoals.map((g) => (
              <GoalCard key={g.id} goal={g} items={items} today={today} />
            ))}
          </ul>
        </section>
      )}
      <h2>Archive</h2>
      {archiveFailed ? (
        <p>{DATA_ERROR}</p>
      ) : archived.length === 0 ? (
        <p>Nothing archived.</p>
      ) : (
        <ul aria-label="Archive" className="strip-list">
          {archived.map((it) => (
            <li key={it.id} className="strip no-tick">
              <div className="strip-body">
                <div className="strip-title">{it.title}</div>
              </div>
              <div className="strip-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  aria-label={`Restore: ${it.title}`}
                  onClick={() => void save(() => restoreItem(it.id, today))}
                >
                  Restore
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      </>)}
    </section>
  );
}
