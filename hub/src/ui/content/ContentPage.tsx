import { lazy, Suspense, useContext, useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type { ISODate } from "../../domain/types";
import { AreaPage } from "../AreaPage";
import { useAddDefaults } from "../addContext";
import { ShellContext } from "../shellContext";
import { useHubData } from "../useHubData";
import { ContentBoard } from "./ContentBoard";
import {
  CONTENT_SPACES, rememberedTab, rememberTab, spaceOf, TAB_PARAM, tabForSpace, tabOf, tabsOf, type ContentSpace, type ContentTab,
} from "./contentNav";
import { ContentSchedule } from "./ContentSchedule";
import { CONTENT_WORDS as W } from "./contentWords";
import { ReelLabTab } from "./ReelLabTab";
import { useReelLab } from "./useReelLab";
import { ReelsProvider } from "./reelLab/reelsContext";

export { CONTENT_TAB_KEY, TAB_PARAM, type ContentTab } from "./contentNav";

/** Each tab past the first screens loads only when it opens. */
const CreatorAdvice = lazy(() => import("./reelLab/CreatorAdvice").then((m) => ({ default: m.CreatorAdvice })));
const StyleTab = lazy(() => import("./style/StyleTab").then((m) => ({ default: m.StyleTab })));
const TodayTab = lazy(() => import("./today/TodayTab").then((m) => ({ default: m.TodayTab })));
const ProjectsTab = lazy(() => import("./projects/ProjectsTab").then((m) => ({ default: m.ProjectsTab })));
const ResultsView = lazy(() => import("./results/ResultsView").then((m) => ({ default: m.ResultsView })));
const CreatorsTab = lazy(() => import("./creators/CreatorsTab").then((m) => ({ default: m.CreatorsTab })));
const InspoTab = lazy(() => import("./inspo/InspoTab").then((m) => ({ default: m.InspoTab })));
const DirectionTab = lazy(() => import("./workflow/DirectionTab").then((m) => ({ default: m.DirectionTab })));
const CoachTab = lazy(() => import("./coach/CoachTab").then((m) => ({ default: m.CoachTab })));

/** The Planner's view: the Board (with her content to-dos) or Results (`?view=results`). */
export const VIEW_PARAM = "view";
type PlannerView = "board" | "results";

const tabId = (t: ContentTab) => `content-tab-${t}`;
const spaceId = (s: ContentSpace) => `content-space-${s}`;
const panelId = "content-panel";

/** One row of tabs (a role="tablist"), arrow keys, Home and End moving along it. */
function TabRow<T extends string>({
  ids, chosen, label, className, idOf, nameOf, onChoose, controls,
}: {
  ids: readonly T[];
  chosen: T;
  label: string;
  className: string;
  idOf: (t: T) => string;
  nameOf: (t: T) => ReactNode;
  onChoose: (t: T) => void;
  /** Whether the chosen tab names the panel (the sub-row's, or the space row when it has no sub-row). */
  controls: boolean;
}) {
  const row = useRef<HTMLDivElement>(null);
  const focusNext = useRef<T | null>(null);
  useEffect(() => {
    if (focusNext.current !== chosen) return;
    focusNext.current = null;
    row.current?.querySelector<HTMLButtonElement>(`#${idOf(chosen)}`)?.focus();
  }, [chosen, idOf]);
  function choose(t: T) {
    if (row.current?.contains(document.activeElement)) focusNext.current = t;
    onChoose(t);
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const to = e.key === "Home" ? 0 : e.key === "End" ? ids.length - 1 : null;
    if (!step && to === null) return;
    e.preventDefault();
    choose(ids[to ?? (ids.indexOf(chosen) + step + ids.length) % ids.length]);
  }
  return (
    <div ref={row} role="tablist" aria-label={label} className={className} onKeyDown={onKeyDown}>
      {ids.map((t) => (
        <button
          key={t}
          id={idOf(t)}
          type="button"
          role="tab"
          aria-selected={t === chosen}
          aria-controls={t === chosen && controls ? panelId : undefined}
          tabIndex={t === chosen ? 0 : -1}
          onClick={() => choose(t)}
        >
          {nameOf(t)}
        </button>
      ))}
    </div>
  );
}

/** The Planner's two views (pressed pills), in the URL as ?view=results. */
function PlannerViews({ view, onChoose }: { view: PlannerView; onChoose: (v: PlannerView) => void }) {
  return (
    <div className="cs-viewrow" role="group" aria-label={W.plannerViews}>
      {(["board", "results"] as const).map((v) => (
        <button key={v} type="button" className="cs-pill" aria-pressed={v === view} onClick={() => onChoose(v)}>
          {W.views[v]}
        </button>
      ))}
    </div>
  );
}

/** Her style board from the last Reel Lab import (it syncs with the rest of the import). */
function StylePanel({ go }: { go: (t: ContentTab, extra?: Record<string, string>) => void }) {
  const { lab, loaded } = useReelLab();
  if (!loaded) return null;
  return <StyleTab style={lab?.style} onMoodboard={() => go("inspo", { inspo: "mood" })} />;
}

/** The playbook from the last Reel Lab import. */
function AdviceTab() {
  const { lab, loaded } = useReelLab();
  if (!loaded) return null;
  return <CreatorAdvice playbook={lab?.playbook} boardUrl={lab?.boardUrl} />;
}

/**
 * The Content area page. Since 10 Dec 2026 (Esme chose the claude.ai Reel Lab board's look,
 * sections and navigation for Content): four spaces, Today · Make · Study · Guide, each with its
 * sub-tabs (contentNav.ts), the open one in the URL (?tab=) and each space's last one remembered on
 * this device. Everything from before is here, regrouped: the Board with her content to-dos (Make ›
 * Planner), the Posting schedule, the Reel library and its import (Study › Reel library), Creator
 * advice and Style. The Board, Schedule, Projects and Results all show the SAME cards.
 * The look is scoped to `.cs` (content.css): nothing leaks into other areas.
 */
export function ContentPage({ today }: { today: ISODate }) {
  const [params, setParams] = useSearchParams();
  const tab: ContentTab = tabOf(params.get(TAB_PARAM)) ?? rememberedTab();
  const space = spaceOf(tab);
  const subs = tabsOf(space);
  const view: PlannerView = params.get(VIEW_PARAM) === "results" ? "results" : "board";
  const { cards, refresh, loaded, error } = useHubData(today);
  const shell = useContext(ShellContext);
  // The shell's Add opens as a to-do in Content here, as on the area page's All view (the Planner
  // shows that page under the Board, and it sets its own). Cards are added on the Board ("Add idea").
  useAddDefaults("task", tab === "board" && view === "board" ? undefined : "content");

  /** Opens a tab (and, given, its own URL parameters: ?ep=, ?view=, ?inspo=). */
  function go(t: ContentTab, extra: Record<string, string> = {}) {
    rememberTab(t);
    // Other parameters (the side panel's ?open=) stay; the tabs' own are set afresh.
    const next = new URLSearchParams(params);
    for (const k of [VIEW_PARAM, "ep", "inspo"]) next.delete(k);
    next.set(TAB_PARAM, t);
    for (const [k, v] of Object.entries(extra)) next.set(k, v);
    setParams(next, { replace: true });
  }

  async function changed() {
    await refresh();
    await shell?.refresh();
  }

  function panel(): ReactNode {
    if (error) return <p>{error}</p>;
    if (!loaded) return null;
    switch (tab) {
      case "today":
        return <TodayTab cards={cards} today={today} go={go} onChanged={changed} />;
      case "board":
        return (
          <>
            <PlannerViews view={view} onChoose={(v) => go("board", v === "results" ? { [VIEW_PARAM]: "results" } : {})} />
            {view === "results" ? (
              <ResultsView cards={cards} today={today} />
            ) : (
              // The Board on top, her content to-dos below (Esme, 1 Dec 2026); stacked at every width.
              <div className="content-board-and-todos">
                <ContentBoard cards={cards} today={today} onChanged={changed} />
                <AreaPage today={today} embedded={W.todosHeading} />
              </div>
            )}
          </>
        );
      case "schedule":
        return <ContentSchedule cards={cards} today={today} onChanged={changed} />;
      case "projects":
        return <ProjectsTab cards={cards} today={today} onChanged={changed} />;
      case "reellab":
        return <ReelLabTab cards={cards} today={today} onChanged={changed} />;
      case "creators":
        return <CreatorsTab />;
      case "inspo":
        return <InspoTab cards={cards} />;
      case "direction":
        return <DirectionTab cards={cards} today={today} go={go} />;
      case "advice":
        return <AdviceTab />;
      case "style":
        return <StylePanel go={go} />;
      case "coach":
        return <CoachTab />;
    }
  }

  return (
    <section className="area-page content-page cs">
      <h1 className="cs-title">{W.tabList}</h1>
      <nav className="cs-spaces" aria-label={W.tabList}>
        <TabRow
          ids={CONTENT_SPACES.map((s) => s.id)}
          chosen={space}
          label={W.spacesLabel}
          className="cs-spacerow"
          idOf={spaceId}
          nameOf={(s) => W.spaces[s]}
          onChoose={(s) => go(tabForSpace(s))}
          controls={subs.length < 2}
        />
        {subs.length > 1 && (
          <TabRow
            ids={subs}
            chosen={tab}
            label={W.subTabsLabel(W.spaces[space])}
            className="cs-subrow"
            idOf={tabId}
            nameOf={(t) => W.tabs[t]}
            onChoose={(t) => go(t)}
            controls
          />
        )}
      </nav>
      <div role="tabpanel" id={panelId} aria-labelledby={subs.length > 1 ? tabId(tab) : spaceId(space)} className="content-panel">
        {/* One copy of the reels for every view (the Mac's reels.json, else the synced library). */}
        <ReelsProvider>
          <Suspense fallback={null}>{panel()}</Suspense>
        </ReelsProvider>
      </div>
    </section>
  );
}
