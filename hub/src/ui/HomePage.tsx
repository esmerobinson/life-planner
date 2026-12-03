import { useContext, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAddDefaults } from "./addContext";
import { isActive } from "../domain/goalCounts";
import { monthlyProgress } from "../domain/progress";
import type { Goal, ISODate, Item } from "../domain/types";
import { NAV } from "./areas";
import { byArea, ChooseGoalsSheet } from "./ChooseGoalsSheet";
import { GoalMiniCard } from "./GoalTile";
import { ShellContext } from "./shellContext";
import { useGoalSources } from "./useGoalSources";
import { FooterLinks } from "./Sidebar";
import { usePhone } from "./usePhone";
import { JournalRows } from "./JournalCard";
import { LogTriggerLink } from "./journal/TriggersTab";
import { TodayPanel } from "./TodayPanel";
import { useHubData } from "./useHubData";
import { DailyRoutine } from "./DailyRoutine";
import { HabitsTab } from "./HabitsTab";
import { useHomeTab, type HomeTab } from "./homeTab";
import { HOME_WORDS, HomeTabList, panelId, tabId } from "./HomeTabs";
import { WeekView } from "./WeekView";
import { AppointmentsSection } from "./AppointmentsSection";

/**
 * What Today's list starts with on Home: her Appointments/meetings (Meetings Phase 1; placement
 * provisional, for Esme and Design), then the three Journal rows.
 */
/**
 * Triggers' quick log on Home (Esme, 1 Dec 2026): one calm tap, none of her words. After the to-dos
 * and before "Done today", so the green rows keep their gap to the to-dos (PROVISIONAL placement and
 * PLACEHOLDER look, for Design).
 */
const todayTail = <LogTriggerLink className="home-trigger-log" />;

function TodayLead({ today }: { today: ISODate }) {
  return (
    <>
      <AppointmentsSection today={today} />
      <JournalRows today={today} />
    </>
  );
}

export function HomePage({ today }: { today: ISODate }) {
  useAddDefaults("task", "inbox"); // Home: Add opens as a to-do (in the inbox, as before)
  // Today | This week | Habits (Esme, 25 Nov 2026): remembered on this device for the day.
  const [tab, choose] = useHomeTab(today);
  const tabs = <HomeTabList tab={tab} onChoose={choose} />;
  return usePhone() ? <PhoneHome today={today} tab={tab} tabs={tabs} /> : <DesktopHome today={today} tab={tab} tabs={tabs} />;
}

/** The open tab's panel: named by its tab. */
const panelProps = (tab: HomeTab) => ({ role: "tabpanel", id: panelId(tab), "aria-labelledby": tabId(tab) }) as const;

/** This week or Habits: the tab's own page under the tabs. */
function TabBody({ today, tab }: { today: ISODate; tab: Exclude<HomeTab, "today"> }) {
  return (
    <div {...panelProps(tab)} className="home-tab-panel">
      {tab === "week" ? <WeekView today={today} /> : <HabitsTab today={today} />}
    </div>
  );
}

/**
 * Phone Home (mockup-phone.html tab A, VISUAL-LANGUAGE.md "Phone layout"): the app grid
 * of every sidebar destination except Home, then Today's list (the three Journal rows first,
 * as on desktop), then Today's routine, then the quiet footer links (the sidebar's own list). The "Esmeworld" title
 * is in the shell's top bar.
 */
function PhoneHome({ today, tab, tabs }: { today: ISODate; tab: HomeTab; tabs: ReactNode }) {
  return (
    <div className="phone-home">
      <nav aria-label="Main">
        <ul className="phone-apps">
          {NAV.filter((n) => n.id !== "home").map((n) => (
            <li key={n.id}>
              <Link to={n.path} className="phone-app">
                <span className="phone-app-tile" style={{ background: n.tile }}>
                  <img src={n.icon} alt="" />
                </span>
                <span>{n.label}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {tab === "today" ? (
        <>
          <TodayPanel today={today} headingLevel={2} lead={<TodayLead today={today} />} tail={todayTail} top={tabs} bodyProps={panelProps("today")} />
          {/* The phone has no goals column: the routine follows Today, where the goals column
              lands on a narrow window (placement for the Design session to confirm). */}
          <DailyRoutine today={today} headingLevel={2} />
        </>
      ) : (
        <div className="home-tab-section">
          {tabs}
          <TabBody today={today} tab={tab} />
        </div>
      )}
      <nav aria-label="More" className="phone-footer">
        <FooterLinks />
      </nav>
    </div>
  );
}

/**
 * The Home goals column: the active goals she chose ("Show on Home"), by area with Mind
 * first; when none are chosen, every active goal with a monthly target (the column before
 * choosing existed). Inactive goals never show.
 */
export function homeGoals(goals: Goal[], items: Item[], today: ISODate): { goals: Goal[]; chosen: boolean } {
  const live = goals.filter(isActive);
  const chosen = live.filter((g) => g.onHome === true);
  if (chosen.length > 0) return { goals: byArea(chosen), chosen: true };
  return { goals: live.filter((g) => monthlyProgress(g, items, today) !== null), chosen: false };
}

/**
 * The Mac (and any wide window): Today is the Home she had (Today's list and the goals column,
 * the tabs where the "Today" title was); This week and Habits take the whole width.
 */
function DesktopHome({ today, tab, tabs }: { today: ISODate; tab: HomeTab; tabs: ReactNode }) {
  if (tab === "today") return <DesktopToday today={today} tabs={tabs} />;
  return (
    <div className="home-page home-wide">
      <h1 className="visually-hidden">{HOME_WORDS.tabs[tab]}</h1>
      {tabs}
      <TabBody today={today} tab={tab} />
    </div>
  );
}

function DesktopToday({ today, tabs }: { today: ISODate; tabs: ReactNode }) {
  const { items, goals, loaded, error, refresh } = useHubData(today);
  const { sources } = useGoalSources(items);
  const shell = useContext(ShellContext);
  const [choosing, setChoosing] = useState(false);
  const shown = homeGoals(goals, items, today);
  const active = goals.filter(isActive);

  // One line for the whole page; the Today panel would otherwise repeat it.
  if (error) {
    return (
      <div className="home-page">
        <p>{error}</p>
      </div>
    );
  }

  return (
    <div className="home-page">
      {/* Esme, 2026-11-04: Home is the Today page; its list starts with the Journal rows. */}
      <div className="home-centre">
        <TodayPanel today={today} lead={<TodayLead today={today} />} tail={todayTail} top={tabs} bodyProps={panelProps("today")} />
      </div>
      <aside className="home-goals" aria-label="Goals this month">
        <h2>Goals this month</h2>
        <div className="home-goals-body">
          {loaded && active.length === 0 && (
            <p>
              No monthly targets yet. <Link to="/goals">Go to goals</Link>
            </p>
          )}
          {loaded && active.length > 0 && shown.goals.length === 0 && <p>Choose which goals show here.</p>}
          {shown.goals.length > 0 && (
            <ul className="goal-mini-list">
              {shown.goals.map((g) => (
                <GoalMiniCard key={g.id} goal={g} today={today} sources={sources} />
              ))}
            </ul>
          )}
          {loaded && active.length > 0 && (
            <p className="home-choose">
              <button type="button" className="quiet-link" aria-haspopup="dialog" onClick={() => setChoosing(true)}>
                Choose goals
              </button>
            </p>
          )}
          {/* Today's routine, directly under the goals (Esme approved, 17 Nov 2026). */}
          <DailyRoutine today={today} />
        </div>
      </aside>
      {choosing && (
        <ChooseGoalsSheet
          goals={goals}
          onChanged={async () => {
            await refresh();
            await shell?.refresh();
          }}
          onClose={() => setChoosing(false)}
        />
      )}
    </div>
  );
}
