import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

/** This page asked for the setup sheet already (the synced "offered" mark follows, review I4). */
let setupOffered = false;
/** Tests: offer it again. */
export const resetSetupOffer = () => {
  setupOffered = false;
};
import { focusGoals, isActiveGoal, shelfGoals } from "../domain/goalsV2";
import type { ISODate } from "../domain/types";
import { useAddDefaults } from "./addContext";
import { GOAL_AREAS_MIND_FIRST, NAV } from "./areas";
import { useGoalActions, type LinkKind } from "./goals/bits";
import { setSetupOffered } from "../data/repo";
import { FocusCard, PhoneFocusCard, ShelfStrip, useShelves } from "./goals/cards";
import { SetupSheet } from "./goals/setup";
import { phoneLayout } from "./goals/fit";
import { cutBy, spills, useDropLevel } from "./goals/useDrop";

/** The page's squeeze steps: fold "Other goals", hide the section headings, move "Other goals" to the header. */
const PAGE_DROPS = 3;

/** Something essential doesn't fit: a focus card's status line is cut, or a card or the phone's strips run past the page. */
/** A shelf's last strip or its "+N more" is cut off by the shelves' box. */
function shelfCut(body: HTMLElement): boolean {
  const box = body.closest(".gv2-shelves");
  const last = [...body.querySelectorAll(".gv2-strip, .gv2-more")].pop();
  return !!box && !!last && cutBy(last, box);
}

export function pageOverflows(main: HTMLElement): boolean {
  for (const card of main.querySelectorAll(".gv2-card")) {
    const status = card.querySelector(".gv2-status");
    if ((status && cutBy(status, card)) || cutBy(card, main)) return true;
  }
  return main.closest(".gv2.is-phone") !== null && spills(main.querySelector(".gv2-shelves"));
}
import { ChangeFocusSheet, GoalListSheet, InactiveSheet, LinkSheet, NewGoalSheet } from "./goals/sheets";
import { useGoalsModel } from "./goals/useGoalsModel";
import { GOAL_WORDS } from "./goals/words";
import { ShellContext } from "./shellContext";
import { usePanel } from "./panelContext";
import { usePhone } from "./usePhone";

/**
 * The page fills the window below where it starts and never scrolls (Esme, 7 Nov 2026): its height
 * is measured, and everything inside fits by showing less, never by shrinking text.
 */
function useFillHeight(): [React.RefObject<HTMLElement>, number | undefined] {
  const ref = useRef<HTMLElement>(null);
  const [h, setH] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current;
      if (!el || typeof window === "undefined" || !window.innerHeight) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      // The content area's REAL bottom padding (review I6): room for the round + button and, on the
      // phone, the farm nook and the home bar (add.css: 96px Mac, 126px + safe area phone), plus any
      // extra the page asks for (--gv2-bottom-room).
      const content = el.closest(".app-content");
      const padding = content ? parseFloat(getComputedStyle(content).paddingBottom) || 0 : 0;
      const bottom = padding + (parseFloat(getComputedStyle(el).getPropertyValue("--gv2-bottom-room")) || 0);
      setH(Math.max(0, Math.floor(window.innerHeight - top - bottom)));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return [ref, h];
}

/** The element's height, measured (undefined without layout, as in tests). */
function useElementHeight(): [React.RefObject<HTMLDivElement>, number | undefined, number | undefined] {
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState<number | undefined>(undefined);
  const [w, setW] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      setH(el.clientHeight > 0 ? el.clientHeight : undefined);
      setW(el.clientWidth > 0 ? el.clientWidth : undefined);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, h, w];
}

type Open =
  | { kind: "link"; goalId: string; linkKind?: LinkKind; needStep?: boolean }
  | { kind: "inactive" }
  | { kind: "focus" }
  | { kind: "new"; dreamId?: string }
  | { kind: "setup" }
  | { kind: "list"; title: string; ids: string[] }
  | null;

/**
 * Goals v2, Layout A "Spotlight and shelves" (Esme, 7 Nov 2026; goals-redesign design 5.1–5.3):
 * up to 4 focus goals in the spotlight, the other active goals on one shelf per area (Mind first),
 * "Inactive goals (N)" and "+ New goal" in the header. On a phone the focus cards stack, compact,
 * and the shelves are strips.
 */
export function GoalsPage({ today }: { today: ISODate }) {
  const model = useGoalsModel(today);
  const { goals, dreams, items, linked, months, ctx, loaded, error, refresh } = model;
  const setupDone = model.goalsSetupDone !== undefined;
  const readiness = model.goalsSetupReady;
  const shell = useContext(ShellContext);
  const phone = usePhone();
  const [open, setOpen] = useState<Open>(null);
  const [line, setLine] = useState<string | null>(null);
  const [ref, height] = useFillHeight();
  const [mainRef, mainHeight, mainWidth] = useElementHeight();

  const saved = useCallback(async () => {
    await refresh();
    await shell?.refresh();
  }, [refresh, shell]);
  const openLink = useCallback((g: { id: string }, linkKind?: LinkKind, needStep?: boolean) => setOpen({ kind: "link", goalId: g.id, linkKind, needStep }), []);
  const actions = useGoalActions(today, saved, openLink);
  // Opening a goal from a list sheet (Inactive goals, "+N more") closes the sheet, so the goal's
  // panel is never left underneath it (fix round 4: its Delete couldn't be reached).
  const panel = usePanel();
  const openId = panel?.openId ?? null;
  useEffect(() => {
    if (openId && goals.some((g) => g.id === openId)) setOpen((o) => (o && (o.kind === "inactive" || o.kind === "list") ? null : o));
  }, [openId, goals]);
  // Setup opens by itself ONCE, ever (synced), and only when it can run: her goals file is in and
  // this session's sync is done (review I3, I4). After that only the quiet "Finish setting up" link.
  useEffect(() => {
    if (!loaded || setupDone || setupOffered || model.goalsSetupOffered || readiness !== "ready" || goals.length === 0) return;
    setupOffered = true;
    setOpen({ kind: "setup" });
    void setSetupOffered(today).catch(() => undefined);
  }, [loaded, setupDone, model.goalsSetupOffered, readiness, goals.length, today]);

  const focus = focusGoals(goals);
  const shelf = shelfGoals(goals);
  const shelves = useShelves(shelf, GOAL_AREAS_MIND_FIRST);
  const inactiveCount = goals.filter((g) => !isActiveGoal(g)).length;
  // Phone (design 5.2, review I7): "Other goals" folds into one strip when the cards and every strip
  // can't share the height; the cards then take the room back.
  // The phone's estimate is only a starting point; the page then measures itself (fix round 3): while
  // a focus card's status line is cut off (or the phone's strips spill), it folds "Other goals" into
  // one strip, then hides the two section headings, then moves "Other goals" behind a header button.
  const fit = phone && mainHeight !== undefined ? phoneLayout(mainHeight, focus.length, shelf.length, mainWidth) : null;
  const start = !fit ? 0 : fit.tight ? 2 : fit.fold ? 1 : 0;
  const [squeezeRef, squeeze] = useDropLevel<HTMLDivElement>(PAGE_DROPS, pageOverflows, start, (el) => el.closest(".gv2"));
  const collapsed = squeeze >= 1 && shelf.length > 0;
  const tight = squeeze >= 2;
  const hideOthers = squeeze >= 3 && shelf.length > 0;
  // The round + on this page adds a goal (in the first shelf's area, else Mind).
  useAddDefaults("goal", (shelves[0]?.area.id ?? GOAL_AREAS_MIND_FIRST[0]!.id) as never);

  if (error) {
    return (
      <section className="goals-page">
        <h1>{GOAL_WORDS.page}</h1>
        <p>{error}</p>
      </section>
    );
  }

  const linkGoal = open?.kind === "link" ? goals.find((g) => g.id === open.goalId) : undefined;
  const nothing = loaded && focus.length === 0 && shelf.length === 0;

  return (
    <section
      ref={ref}
      className={`goals-page gv2${phone ? " is-phone" : ""}${tight ? " is-tight" : ""}${hideOthers ? " is-hidden-others" : ""}${focus.length === 0 ? " no-focus" : ""}${shelf.length === 0 ? " no-shelf" : ""}`}
      style={height !== undefined ? { height } : undefined}
    >
      <header className="gv2-head">
        <h1>{GOAL_WORDS.page}</h1>
        <div className="gv2-head-actions">
          {loaded && !setupDone && (
            <button type="button" className="quiet-link" onClick={() => setOpen({ kind: "setup" })}>
              {GOAL_WORDS.finishSetup}
            </button>
          )}
          {tight && focus.length > 0 && (
            // The "Focus · Change" heading is hidden visually when it's tight: Change moves here.
            <button type="button" className="quiet-link" onClick={() => setOpen({ kind: "focus" })}>
              {GOAL_WORDS.changeFocusShort}
            </button>
          )}
          {hideOthers && (
            <button type="button" className="quiet-link" onClick={() => setOpen({ kind: "list", title: GOAL_WORDS.otherGoals, ids: shelf.map((g) => g.id) })}>
              {GOAL_WORDS.otherGoalsCount(shelf.length)}
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={() => setOpen({ kind: "inactive" })}>
            {phone ? GOAL_WORDS.inactiveShort(inactiveCount) : GOAL_WORDS.inactiveGoals(inactiveCount)}
          </button>
          <button type="button" onClick={() => setOpen({ kind: "new" })}>
            {GOAL_WORDS.newGoal}
          </button>
        </div>
      </header>
      {line && (
        <p className="gv2-muted gv2-line" role="status">
          {line}
        </p>
      )}
      {actions.ui}
      {nothing && (
        <div className="gv2-empty">
          <p>{GOAL_WORDS.empty}</p>
          {dreams.length > 0 && (
            <>
              <p>{GOAL_WORDS.emptyWithDreams}</p>
              <ul className="gv2-empty-dreams">
                {dreams.slice(0, 6).map((d) => (
                  <li key={d.id}>
                    <span>{d.title}</span>{" "}
                    <button type="button" className="btn-secondary gv2-xs" onClick={() => setOpen({ kind: "new", dreamId: d.id })}>
                      {GOAL_WORDS.addGoal}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      <div className="gv2-main" ref={(el) => {
        (mainRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
        (squeezeRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
      }}>
      {focus.length > 0 && (
        <div className="gv2-sub">
          <h2>{GOAL_WORDS.focus}</h2>
          <button type="button" className="quiet-link" onClick={() => setOpen({ kind: "focus" })}>
            {phone ? GOAL_WORDS.changeFocusShort : GOAL_WORDS.changeFocus}
          </button>
          {!phone && <span className="gv2-muted gv2-explainer">{GOAL_WORDS.paceExplainer}</span>}
        </div>
      )}
      {focus.length > 0 && (
        <div className={`gv2-focus n${focus.length}`} style={{ ["--gv2-n" as string]: focus.length }}>
          {focus.map((g) =>
            phone ? (
              <PhoneFocusCard key={g.id} goal={g} month={months.get(g.id)!} linked={linked.get(g.id) ?? []} actions={actions} />
            ) : (
              <FocusCard
                key={g.id}
                goal={g}
                month={months.get(g.id)!}
                ctx={ctx}
                linked={linked.get(g.id) ?? []}
                dreams={dreams}
                today={today}
                actions={actions}
              />
            ),
          )}
        </div>
      )}
      {shelf.length > 0 && (
        <div className="gv2-sub gv2-sub-others">
          <h2>{GOAL_WORDS.otherGoals}</h2>
          {focus.length === 0 && (
            <button type="button" className="quiet-link" onClick={() => setOpen({ kind: "focus" })}>
              {GOAL_WORDS.changeFocus}
            </button>
          )}
        </div>
      )}
      {shelf.length > 0 && (
        <div className={collapsed ? "gv2-shelves is-collapsed" : "gv2-shelves"}>
          {phone || collapsed ? (
            !collapsed ? (
              <ul className="gv2-strips" aria-label={GOAL_WORDS.otherGoals}>
                {shelf.map((g) => (
                  <ShelfStrip key={g.id} goal={g} month={months.get(g.id)!} today={today} actions={actions} withTile />
                ))}
              </ul>
            ) : (
              <button
                type="button"
                className="strip gv2-other-all"
                onClick={() => setOpen({ kind: "list", title: GOAL_WORDS.otherGoals, ids: shelf.map((g) => g.id) })}
              >
                {GOAL_WORDS.otherGoalsCount(shelf.length)}
              </button>
            )
          ) : (
            shelves.map(({ area, goals: mine }) => {
              const nav = NAV.find((n) => n.id === area.id);
              return (
                <section key={area.id} className="gv2-shelf" style={{ ["--gv2-span" as string]: Math.min(mine.length, 3) }} aria-label={area.label}>
                  <h3 className="gv2-shelf-h">
                    {nav && (
                      <span className="gv2-strip-tile" style={{ background: nav.tile }}>
                        <img src={nav.icon} alt="" width={18} height={18} />
                      </span>
                    )}
                    {area.label}
                  </h3>
                  <ShelfList goals={mine} months={months} today={today} actions={actions} onMore={() => setOpen({ kind: "list", title: area.label, ids: mine.map((g) => g.id) })} />
                </section>
              );
            })
          )}
        </div>
      )}
      </div>
      {open?.kind === "link" && linkGoal && (
        <LinkSheet
          goal={linkGoal}
          kind={open.linkKind}
          needStep={open.needStep}
          items={items}
          goals={goals}
          today={today}
          onClose={() => setOpen(null)}
          onChanged={saved}
        />
      )}
      {open?.kind === "inactive" && (
        <InactiveSheet
          goals={goals}
          months={months}
          today={today}
          actions={actions}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === "list" && (
        <GoalListSheet
          title={open.title}
          goals={goals.filter((g) => open.ids.includes(g.id))}
          months={months}
          today={today}
          actions={actions}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === "focus" && <ChangeFocusSheet goals={goals} onClose={() => setOpen(null)} onChanged={saved} />}
      {open?.kind === "new" && (
        <NewGoalSheet
          dreams={dreams}
          goals={goals}
          items={items}
          today={today}
          dreamId={open.dreamId}
          onClose={() => setOpen(null)}
          onChanged={saved}
          onSaved={(active) => setLine(active ? null : GOAL_WORDS.savedInactive)}
        />
      )}
      {open?.kind === "setup" && (
        <SetupSheet goals={goals} items={items} today={today} readiness={readiness} onClose={() => setOpen(null)} onChanged={saved} />
      )}
    </section>
  );
}

/** A shelf's strips: as many as fit, then "+N more" (opens the area's goals in the Inactive sheet's frame). */
function ShelfList({
  goals, months, today, actions, onMore,
}: {
  goals: Parameters<typeof ShelfStrip>[0]["goal"][]; months: Map<string, Parameters<typeof ShelfStrip>[0]["month"]>; today: ISODate;
  actions: Parameters<typeof ShelfStrip>[0]["actions"]; onMore: () => void;
}) {
  // Measured (fix round 3): while the last strip (or "+N more") is cut off by the shelves' box, one
  // more goal waits behind "+N more".
  const [ref, hidden] = useDropLevel<HTMLDivElement>(Math.max(0, goals.length - 1), shelfCut, 0, (el) => el.closest(".gv2-main"));
  const shown = goals.slice(0, goals.length - hidden);
  return (
    <div className="gv2-shelf-body" ref={ref}>
      <ul className="gv2-shelf-goals" style={{ ["--gv2-n" as string]: Math.min(shown.length, 3) }}>
        {shown.map((g) => (
          <ShelfStrip key={g.id} goal={g} month={months.get(g.id)!} today={today} actions={actions} />
        ))}
      </ul>
      {shown.length < goals.length && (
        <button type="button" className="quiet-link gv2-more" onClick={onMore}>
          {GOAL_WORDS.more(goals.length - shown.length)}
        </button>
      )}
    </div>
  );
}
