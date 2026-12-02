// Goals v2, Layout A ("Spotlight and shelves", Esme 7 Nov 2026): the focus card and the shelf strip.
// The look follows the approved mockup (frameA.png): --panel cards with the area-colour band, chips,
// bars, the --row "What feeds it" box; shelves of --row strips. New parts with no approved look (the
// if-then block, the Journal-link line on cards) carry the magenta placeholder outline.

import { useMemo, useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { shortDate } from "../../domain/display";
import { monthOf } from "../../domain/dates";
import {
  habitMonth, isWorkbookLink, liveActions, linkMonth, mostDays, nextCheckpoint, overallOf, type GoalContext, type GoalMonthView,
} from "../../domain/goalsV2";
import { isHabit } from "../../domain/habits";
import { doneCount, isProject } from "../../domain/projects";
import type { Dream, Goal, ISODate, Item, JournalLink } from "../../domain/types";
import { NAV } from "../areas";
import { FLAG_GLYPH, REPEAT_GLYPH } from "../IconPopover";
import { usePanel } from "../panelContext";
import { ProgressBar } from "../ProgressBar";
import { deadlineChip, GoalMenu, StatusLine, useFitCount, type GoalActions } from "./bits";
import { cutBy, dropClasses, spills, useDropLevel } from "./useDrop";

/** A focus card's drop order (design 5.1): if-then to one line, checkpoint to a chip, the chips, Overall, if-then, What feeds it. */
export const CARD_DROPS = 6;

/** The card's content doesn't fit: its body spills, the status line is cut, or What feeds it has no room for one line. */
export function cardOverflows(card: HTMLElement): boolean {
  const body = card.querySelector(".gv2-body");
  const status = card.querySelector(".gv2-status");
  const feed = card.querySelector<HTMLElement>(".gv2-feed-lines");
  const feedShown = feed && feed.offsetParent !== null && feed.querySelector("li");
  return spills(body) || (!!status && cutBy(status, card)) || (!!feedShown && feed!.clientHeight < 19);
}
import { GOAL_WORDS } from "./words";

/** The goal's title, opening it in the side panel (full screen on the phone). */
export function GoalTitleLink({ goal, className }: { goal: Goal; className?: string }) {
  const panel = usePanel();
  return (
    <Link
      className={className}
      to={panel ? panel.href(goal.id) : { search: `?open=${encodeURIComponent(goal.id)}` }}
      onClick={(e: MouseEvent) => {
        if (!panel || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        panel.open(goal.id);
      }}
    >
      {goal.title}
    </Link>
  );
}

/** One line of What feeds it: its kind's symbol, title, and its month in words. */
export function feedLine(it: Item, today: ISODate): { glyph: "habit" | "project" | "todo"; right: string } {
  if (isHabit(it)) {
    const m = habitMonth(it, monthOf(today), today);
    return { glyph: "habit", right: `${GOAL_WORDS.thisMonth(m.d, m.P)}${mostDays(m) ? ` · ${GOAL_WORDS.mostDays}` : ""}` };
  }
  if (isProject(it)) return { glyph: "project", right: GOAL_WORDS.sessions(doneCount(it), it.sessions?.length ?? 0) };
  return { glyph: "todo", right: GOAL_WORDS.todo };
}

/** A Journal link's line: "Daily check-in · 3 a week · 9 of 12 this month" ("—" while locked). */
export function journalLine(goal: Goal, link: JournalLink, ctx: GoalContext, today: ISODate): { name: string; right: string } {
  const name = `${GOAL_WORDS.journal[link.source]}${link.perWeek ? ` · ${GOAL_WORDS.perWeek(link.perWeek)}` : ""}`;
  if (isWorkbookLink(link)) {
    const v = ctx.journal?.workbooks[link.source as "workbook-bpd" | "workbook-dbt"];
    return { name, right: v === null || v === undefined ? "—" : `${v}` };
  }
  const m = linkMonth(goal, link, monthOf(today), today, ctx.journal);
  return { name, right: m ? GOAL_WORDS.thisMonth(m.d, m.P) : "—" };
}

const GLYPH = { habit: REPEAT_GLYPH, project: FLAG_GLYPH, todo: <span className="gv2-box" aria-hidden="true" /> };

/** Layout A's focus card. Parts drop from the bottom of the importance order when its height runs out (CSS container queries). */
export function FocusCard({
  goal, month, ctx, linked, dreams, today, actions,
}: {
  goal: Goal; month: GoalMonthView; ctx: GoalContext; linked: Item[]; dreams: readonly Dream[]; today: ISODate; actions: GoalActions;
}) {
  const nav = NAV.find((n) => n.id === goal.areaId);
  const overall = overallOf(goal, ctx);
  const cp = nextCheckpoint(goal, ctx, today);
  const dream = dreams.find((d) => d.id === goal.dreamId);
  const live = liveActions(goal, linked);
  const links = goal.journalLinks ?? [];
  const [planAt, setPlanAt] = useState(0);
  const plans = goal.ifThen ?? [];
  const plan = plans[planAt % Math.max(1, plans.length)];
  const lines = live.length + links.length;
  const [feedRef, fits] = useFitCount(26, lines);
  const shown = Math.min(lines, lines > fits ? Math.max(0, fits - 1) : fits);
  const panel = usePanel();
  const [cardRef, drop] = useDropLevel<HTMLElement>(CARD_DROPS, cardOverflows);

  return (
    <article ref={cardRef} className={`gv2-card${dropClasses(drop)}`} data-drop={drop} aria-label={goal.title}>
      <div className="gv2-band" style={{ background: nav?.tile }}>
        {nav && <img src={nav.icon} alt="" width={30} height={30} />}
        <h3 className="gv2-band-title">
          <GoalTitleLink goal={goal} />
        </h3>
        <GoalMenu goal={goal} actions={actions} inFocus />
      </div>
      <div className="gv2-body">
        <StatusLine goal={goal} month={month} onAddStep={() => actions.link(goal)} />
        <div className="gv2-chips gv2-drop-chips">
          <span className="goal-chip">{deadlineChip(goal, today)}</span>
          {dream && <span className="goal-chip gv2-dream-chip">{GOAL_WORDS.partOf(dream.title)}</span>}
          {/* The checkpoint as a chip joins this row when its own line has to go (drop step 2). */}
          {cp && <span className="goal-chip gv2-cp-chip">{GOAL_WORDS.checkpointChip(cp.cp.target, shortDate(cp.cp.by, today))}</span>}
        </div>
        {overall && (
          <div className="gv2-overall gv2-drop-overall">
            <div className="goal-lbl">
              <span>{GOAL_WORDS.overall}</span>
              <span>{overall.kind === "measure" && overall.value === null ? GOAL_WORDS.notUpdated : GOAL_WORDS.overallValue(overall.kind, overall.value, overall.of, overall.unit)}</span>
            </div>
            <ProgressBar ratio={overall.value === null || overall.of === 0 ? 0 : overall.value / overall.of} label={`${goal.title}: ${GOAL_WORDS.overall}`} />
          </div>
        )}
        {cp && (
          <div className="gv2-checkpoint">
            <span className="gv2-cp-full">
              {cp.state === "passed"
                ? GOAL_WORDS.checkpointPassed(shortDate(cp.cp.by, today), cp.at, cp.cp.target)
                : GOAL_WORDS.checkpoint(cp.cp.target, shortDate(cp.cp.by, today), cp.state === "next" ? cp.toGo : 0)}
            </span>
          </div>
        )}
        {plan && (
          // Placeholder: the if-then block's look is for the Design session (magenta outline).
          <div className="gv2-ifthen gv2-placeholder">
            <button type="button" className="gv2-ifthen-open" onClick={() => panel?.open(goal.id)}>
              <span className="gv2-ifthen-full">{GOAL_WORDS.ifThen(plan.if, plan.then)}</span>
              <span className="gv2-ifthen-short">{GOAL_WORDS.ifThenCount(plans.length)}</span>
            </button>
            {plans.length > 1 && (
              <button type="button" className="quiet-link gv2-ifthen-step" onClick={() => setPlanAt((planAt + 1) % plans.length)}>
                {GOAL_WORDS.ifThenStep((planAt % plans.length) + 1, plans.length)}
              </button>
            )}
          </div>
        )}
        <div className="gv2-feed">
          <div className="gv2-feed-head">
            <span>{GOAL_WORDS.feedsHeading}</span>
            <button type="button" className="quiet-link" onClick={() => actions.link(goal)}>
              {GOAL_WORDS.linkOrAdd}
            </button>
          </div>
          <div className="gv2-feed-lines" ref={feedRef}>
            <ul aria-label={`${GOAL_WORDS.feedsHeading}: ${goal.title}`}>
              {live.slice(0, shown).map((it) => {
                const f = feedLine(it, today);
                return (
                  <li key={it.id} className="gv2-feed-i" title={it.after ? GOAL_WORDS.afterI(it.after) : undefined}>
                    <span className="gv2-feed-glyph">{GLYPH[f.glyph]}</span>
                    <button type="button" className="gv2-feed-name" onClick={() => panel?.open(it.id)}>
                      {it.title}
                    </button>
                    <span className="gv2-feed-n">{f.right}</span>
                  </li>
                );
              })}
              {links.slice(0, Math.max(0, shown - live.length)).map((l) => {
                const j = journalLine(goal, l, ctx, today);
                return (
                  <li key={l.id} className="gv2-feed-i gv2-feed-journal">
                    <Link to="/journal" className="gv2-feed-name">{j.name}</Link>
                    <span className="gv2-feed-n">{j.right}</span>
                  </li>
                );
              })}
            </ul>
            {lines > shown && (
              <button type="button" className="quiet-link gv2-more" onClick={() => panel?.open(goal.id)}>
                {GOAL_WORDS.more(lines - shown)}
              </button>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

/** The phone's compact focus card: band, status with its bar, and "Next: …" (or + Add a next step). */
export function PhoneFocusCard({
  goal, month, linked, actions,
}: { goal: Goal; month: GoalMonthView; linked: Item[]; actions: GoalActions }) {
  const nav = NAV.find((n) => n.id === goal.areaId);
  const next = liveActions(goal, linked)[0];
  return (
    <article className="gv2-card is-phone" aria-label={goal.title}>
      <div className="gv2-band" style={{ background: nav?.tile }}>
        {nav && <img src={nav.icon} alt="" width={24} height={24} />}
        <h3 className="gv2-band-title">
          <GoalTitleLink goal={goal} />
        </h3>
        <GoalMenu goal={goal} actions={actions} inFocus />
      </div>
      <div className="gv2-body">
        <StatusLine goal={goal} month={month} onAddStep={() => actions.link(goal)} />
        {next && <div className="gv2-next gv2-drop-next">{GOAL_WORDS.nextLine(next.title)}</div>}
      </div>
    </article>
  );
}

/** A shelf strip (Layout A): title, "…", status word and mini bar, "By …" chip (or + Add a next step). */
export function ShelfStrip({
  goal, month, today, actions, withTile = false,
}: { goal: Goal; month: GoalMonthView; today: ISODate; actions: GoalActions; withTile?: boolean }) {
  const nav = NAV.find((n) => n.id === goal.areaId);
  return (
    <li className="strip gv2-strip" aria-label={goal.title}>
      <div className="gv2-strip-top">
        {withTile && (
          <span className="gv2-strip-tile" style={{ background: nav?.tile }}>
            {nav && <img src={nav.icon} alt="" width={20} height={20} />}
          </span>
        )}
        <GoalTitleLink goal={goal} className="gv2-strip-title" />
        <GoalMenu goal={goal} actions={actions} inFocus={goal.focus !== undefined} />
      </div>
      <StatusLine goal={goal} month={month} mini onAddStep={() => actions.link(goal)} />
      <div className="gv2-strip-foot">
        <span className="goal-chip">{deadlineChip(goal, today)}</span>
      </div>
    </li>
  );
}

/** Goals in Mind-first area order, grouped (one shelf per area with goals). */
export function useShelves(goals: readonly Goal[], order: readonly { id: string; label: string }[]) {
  return useMemo(() => {
    const known = new Set(order.map((a) => a.id));
    const extra = [...new Set(goals.map((g) => g.areaId).filter((a) => !known.has(a)))].map((id) => ({ id, label: id }));
    return [...order, ...extra]
      .map((a) => ({ area: a, goals: goals.filter((g) => g.areaId === a.id) }))
      .filter((s) => s.goals.length > 0);
  }, [goals, order]);
}

/**
 * A focus goal in Home's goals column (design 8: the approved mini card, the streak swapped for the
 * status word and this month's bar; the month dots stay). The whole band opens the goal.
 */
export function HomeGoalCard({
  goal, month, dots,
}: { goal: Goal; month: GoalMonthView; dots: { month: string; hit: boolean | null; now: boolean }[] }) {
  const nav = NAV.find((n) => n.id === goal.areaId);
  const onTrack = dots.filter((d) => d.hit === true).length;
  return (
    <li className="goal-mini">
      <div className="goal-mini-band" style={{ background: nav?.tile }}>
        {nav && <img src={nav.icon} alt="" width={18} height={18} />}
        <GoalTitleLink goal={goal} className="goal-mini-link" />
      </div>
      <div className="goal-mini-body">
        <StatusLine goal={goal} month={month} mini />
        <span className="goal-dots" title={GOAL_WORDS.onTrackIn(onTrack)}>
          <span className="goal-dots-row" aria-hidden="true">
            {dots.map((d) => (
              <span key={d.month} className={`goal-dot${d.hit ? " on" : ""}${d.now ? " now" : ""}`} />
            ))}
          </span>
          <span className="visually-hidden">{GOAL_WORDS.onTrackIn(onTrack)}</span>
        </span>
      </div>
    </li>
  );
}
