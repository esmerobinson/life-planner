import { useEffect, useRef, type KeyboardEvent } from "react";
import { HOME_TABS, type HomeTab } from "./homeTab";

/**
 * PROVISIONAL WORDING (for Esme and Design): every line Home's tabs, This week and the Habits
 * tab say, in one place so it can be reworded at once.
 */
export const HOME_WORDS = {
  tabs: { today: "Today", week: "This week", habits: "Habits" } satisfies Record<HomeTab, string>,
  /** The tab row's name for screen readers. */
  tabList: "Home",
  // This week
  thisWeek: "This week",
  lastWeek: "Last week",
  nextWeek: "Next week",
  /** Another week's heading: "Week of 7 Dec". */
  weekOf: (mondayShort: string) => `Week of ${mondayShort}`,
  previous: "Previous week",
  next: "Next week",
  backToThisWeek: "Back to this week",
  /** On today's column: what is still open from an earlier day. */
  fromBefore: "From before",
  /** After the day's short date on today's column: "25 · today". */
  todayMark: "today",
  /** Screen-reader words before a row done on its day. */
  doneLead: "Done: ",
  // Habits
  habitsToday: "Today",
  habitsOtherDays: "Other days this week",
  /** "N times a week, any day" habits until the week is met. */
  habitsAnyDay: "Any day this week",
  noHabits: "No habits yet.",
  /** A habit linked to a step of Today's routine (shown there, not on Today's list). 30 Nov 2026. */
  inRoutine: "In your routine",
  manageRepeats: "Manage repeats",
};

/** The tab that takes the focus once the row is drawn again (see HomeTabList). */
let focusNext: HomeTab | null = null;

/** The tab's id and its panel's, for aria-controls / aria-labelledby. */
export const tabId = (t: HomeTab) => `home-tab-${t}`;
export const panelId = (t: HomeTab) => `home-panel-${t}`;

/**
 * Today | This week | Habits (Esme, 25 Nov 2026: "an easy tab in home"). The app's pressed
 * pills (the area pages' Show row), as a tab row: a tap switches, arrow keys move along.
 * It stands where the "Today" title was, so Home is no taller (the title stays for screen readers).
 */
export function HomeTabList({ tab, onChoose }: { tab: HomeTab; onChoose: (t: HomeTab) => void }) {
  const row = useRef<HTMLDivElement>(null);
  // Switching to or from Today moves the row to another part of the page (it is drawn again
  // there): the focus, if it was on the row, follows to the chosen tab.
  useEffect(() => {
    if (focusNext !== tab) return;
    focusNext = null;
    row.current?.querySelector<HTMLButtonElement>(`#${tabId(tab)}`)?.focus();
  }, [tab]);
  function choose(t: HomeTab) {
    if (row.current?.contains(document.activeElement)) focusNext = t;
    onChoose(t);
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const to = e.key === "Home" ? 0 : e.key === "End" ? HOME_TABS.length - 1 : null;
    if (!step && to === null) return;
    e.preventDefault();
    choose(HOME_TABS[to ?? (HOME_TABS.indexOf(tab) + step + HOME_TABS.length) % HOME_TABS.length]);
  }
  return (
    <div ref={row} role="tablist" aria-label={HOME_WORDS.tabList} className="btn-group home-tabs" onKeyDown={onKeyDown}>
      {HOME_TABS.map((t) => (
        <button
          key={t}
          id={tabId(t)}
          type="button"
          role="tab"
          aria-selected={t === tab}
          // Only the open tab's panel is on the page, so only that tab names it (review, 30 Nov 2026).
          aria-controls={t === tab ? panelId(t) : undefined}
          tabIndex={t === tab ? 0 : -1}
          onClick={() => choose(t)}
        >
          {HOME_WORDS.tabs[t]}
        </button>
      ))}
    </div>
  );
}
