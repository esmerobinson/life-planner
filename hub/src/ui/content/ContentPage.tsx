import { lazy, Suspense, useContext, useEffect, useRef, type KeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import type { ISODate } from "../../domain/types";
import { AreaPage } from "../AreaPage";
import { useAddDefaults } from "../addContext";
import { ShellContext } from "../shellContext";
import { useHubData } from "../useHubData";
import { ContentBoard } from "./ContentBoard";
import { ContentSchedule } from "./ContentSchedule";
import { CONTENT_WORDS as W } from "./contentWords";
import { ReelLabTab } from "./ReelLabTab";
import { useReelLab } from "./useReelLab";

/** Creator advice loads only when its tab opens. */
const CreatorAdvice = lazy(() => import("./reelLab/CreatorAdvice").then((m) => ({ default: m.CreatorAdvice })));

/** The Style tab (her style board and moodboard) loads only when its tab opens. */
const StyleTab = lazy(() => import("./style/StyleTab").then((m) => ({ default: m.StyleTab })));

/** Her style board from the last Reel Lab import (it syncs with the rest of the import). */
function StylePanel() {
  const { lab, loaded } = useReelLab();
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <StyleTab style={lab?.style} />
    </Suspense>
  );
}

/** The playbook from the last Reel Lab import (it syncs with the rest of the import). */
function AdviceTab() {
  const { lab, loaded } = useReelLab();
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <CreatorAdvice playbook={lab?.playbook} boardUrl={lab?.boardUrl} />
    </Suspense>
  );
}

/**
 * The Content area's tabs (Esme, 1 Dec 2026): the Board with her content to-dos under it, Reel Lab,
 * Posting schedule, and Creator advice (3 Dec 2026: "all content stuff in the content section"),
 * and Style (10 Dec 2026: her style board and moodboard; its own tab, one job per tab like the
 * others, rather than on top of the already long Creator advice).
 * ("todos", the separate tab of the first build, opens the first tab.)
 */
export const CONTENT_TABS = ["board", "reellab", "schedule", "advice", "style"] as const;
export type ContentTab = (typeof CONTENT_TABS)[number];

/** The URL parameter naming the open tab (`?tab=schedule`), so a link or Back lands on it. */
export const TAB_PARAM = "tab";
/** Where this device remembers the last tab (never synced). */
export const CONTENT_TAB_KEY = "esmeworld.contentTab";

const isTab = (v: unknown): v is ContentTab => typeof v === "string" && (CONTENT_TABS as readonly string[]).includes(v);
/** A tab from a link or this device's memory; the first build's "todos" is the first tab now. */
const tabOf = (v: unknown): ContentTab | undefined => (v === "todos" ? "board" : isTab(v) ? v : undefined);

function readTab(): ContentTab {
  try {
    return tabOf(localStorage.getItem(CONTENT_TAB_KEY)) ?? "board";
  } catch {
    return "board";
  }
}

function saveTab(tab: ContentTab) {
  try {
    localStorage.setItem(CONTENT_TAB_KEY, tab);
  } catch {
    // Blocked storage: the tab just isn't remembered.
  }
}

const tabId = (t: ContentTab) => `content-tab-${t}`;
const panelId = (t: ContentTab) => `content-panel-${t}`;

/** The tab that takes the focus once the row is drawn again. */
let focusNext: ContentTab | null = null;

/** Board & to-dos | Reel Lab | Posting schedule | Creator advice | Style: Home's tab row (the app's pressed pills), arrow keys move along. */
function ContentTabList({ tab, onChoose }: { tab: ContentTab; onChoose: (t: ContentTab) => void }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusNext !== tab) return;
    focusNext = null;
    row.current?.querySelector<HTMLButtonElement>(`#${tabId(tab)}`)?.focus();
  }, [tab]);
  function choose(t: ContentTab) {
    if (row.current?.contains(document.activeElement)) focusNext = t;
    onChoose(t);
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const to = e.key === "Home" ? 0 : e.key === "End" ? CONTENT_TABS.length - 1 : null;
    if (!step && to === null) return;
    e.preventDefault();
    choose(CONTENT_TABS[to ?? (CONTENT_TABS.indexOf(tab) + step + CONTENT_TABS.length) % CONTENT_TABS.length]);
  }
  return (
    <div ref={row} role="tablist" aria-label={W.tabList} className="btn-group home-tabs content-tabs" onKeyDown={onKeyDown}>
      {CONTENT_TABS.map((t) => (
        <button
          key={t}
          id={tabId(t)}
          type="button"
          role="tab"
          aria-selected={t === tab}
          aria-controls={t === tab ? panelId(t) : undefined}
          tabIndex={t === tab ? 0 : -1}
          onClick={() => choose(t)}
        >
          {W.tabs[t]}
        </button>
      ))}
    </div>
  );
}

/**
 * The Content area page (content planning, 1 Dec 2026): Board & to-dos (the Board, then the area
 * page every area has: her content to-dos, ideas, habits, goals), Reel Lab and Posting schedule.
 * The Board and the Schedule show the SAME cards: a post day set on either puts the card on the
 * Schedule. The tab is in the URL (?tab=) and remembered on this device.
 */
export function ContentPage({ today }: { today: ISODate }) {
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get(TAB_PARAM);
  const tab: ContentTab = tabOf(fromUrl) ?? readTab();
  const { cards, refresh, loaded, error } = useHubData(today);
  const shell = useContext(ShellContext);
  // The shell's Add opens as a to-do in Content here, as on the area page's All view (the first tab
  // shows that page under the Board, and it sets its own). Cards are added on the Board ("Add idea").
  useAddDefaults("task", tab === "board" ? undefined : "content");

  function choose(t: ContentTab) {
    saveTab(t);
    const next = new URLSearchParams(params);
    next.set(TAB_PARAM, t);
    setParams(next, { replace: true });
  }

  async function changed() {
    await refresh();
    await shell?.refresh();
  }

  return (
    <section className="area-page content-page">
      <h1>{W.tabList}</h1>
      <ContentTabList tab={tab} onChoose={choose} />
      <div role="tabpanel" id={panelId(tab)} aria-labelledby={tabId(tab)} className="content-panel">
        {error ? (
          <p>{error}</p>
        ) : !loaded ? null : tab === "board" ? (
          // The Board on top, her content to-dos below (Esme, 1 Dec 2026); stacked at every width.
          <div className="content-board-and-todos">
            <ContentBoard cards={cards} today={today} onChanged={changed} />
            <AreaPage today={today} embedded={W.todosHeading} />
          </div>
        ) : tab === "schedule" ? (
          <ContentSchedule cards={cards} today={today} onChanged={changed} />
        ) : tab === "advice" ? (
          <AdviceTab />
        ) : tab === "style" ? (
          <StylePanel />
        ) : (
          <ReelLabTab cards={cards} today={today} onChanged={changed} />
        )}
      </div>
    </section>
  );
}
