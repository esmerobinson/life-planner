// Goals v2, the Dream board's dreams (design 5.11; Esme 6 Nov 2026: Vision board → Dream board).
// Each dream: its title and line, its goals as strips with their status words, "N things done this
// month", "+ Add a goal", "Link a goal", and "…" (Edit, Delete). "For later" holds dreams no active
// goal points at (worked out, never stored). Where the dreams sit and how a dream card looks are for
// the Design session: placeholders (magenta outline, system font) above the collage.

import { useCallback, useContext, useState } from "react";
import { createDream, deleteDream, restoreGoalFromBin, setGoalDream, updateDream } from "../../data/repo";
import { monthOf } from "../../domain/dates";
import { dreamActive, dreamGoals, itemMonth } from "../../domain/goalsV2";
import { MAX_DREAM_WHY, MAX_TITLE } from "../../domain/goalsV2Limits";
import type { AreaId, Dream, ISODate } from "../../domain/types";
import { GOAL_AREAS } from "../areas";
import { IconPopover } from "../IconPopover";
import { useSaveError } from "../messages";
import { ShellContext } from "../shellContext";
import { useShellUndo } from "../undoContext";
import { Sheet, StatusLine, useGoalActions, type LinkKind } from "./bits";
import { GoalTitleLink } from "./cards";
import { LinkSheet, NewGoalSheet } from "./sheets";
import { useGoalsModel } from "./useGoalsModel";
import { GOAL_WORDS } from "./words";

export function DreamsSection({ today }: { today: ISODate }) {
  const { goals, dreams, items, linked, months, refresh } = useGoalsModel(today);
  const shell = useContext(ShellContext);
  const [open, setOpen] = useState<
    | { kind: "new-goal"; dreamId: string }
    | { kind: "link-goal"; dream: Dream }
    | { kind: "edit"; dream?: Dream }
    | { kind: "link"; goalId: string; linkKind?: LinkKind; needStep?: boolean }
    | null
  >(null);
  const saved = useCallback(async () => {
    await refresh();
    await shell?.refresh();
  }, [refresh, shell]);
  const actions = useGoalActions(today, saved, (g, linkKind, needStep) => setOpen({ kind: "link", goalId: g.id, linkKind, needStep }));
  const { attempt, saveError } = useSaveError();
  const undoNote = useShellUndo();
  const working = dreams.filter((d) => dreamActive(d, goals));
  const later = dreams.filter((d) => !dreamActive(d, goals));
  const month = monthOf(today);
  const doneThisMonth = (d: Dream) =>
    dreamGoals(d, goals).reduce((n, g) => n + (linked.get(g.id) ?? []).reduce((m, it) => m + itemMonth(it, month, today).d, 0), 0);

  const remove = (d: Dream) =>
    void attempt(() => deleteDream(d.id, today)).then(async (ok) => {
      if (!ok) return;
      await saved();
      undoNote({
        message: GOAL_WORDS.dreamDeleted,
        undo: async () => {
          try {
            await restoreGoalFromBin(d.id, today);
            return true;
          } catch {
            return false;
          }
        },
      });
    });

  const card = (d: Dream) => (
    <li key={d.id} className="gv2-dream" aria-label={d.title}>
      <div className="gv2-dream-top">
        <h3>{d.title}</h3>
        <IconPopover icon={<span aria-hidden="true">…</span>} label={GOAL_WORDS.menu(d.title)} tooltip={GOAL_WORDS.menu(d.title)} groupLabel={GOAL_WORDS.menu(d.title)}>
          {(close) => (
            <div className="gv2-menu">
              <button type="button" onClick={() => { close(); setOpen({ kind: "edit", dream: d }); }}>{GOAL_WORDS.editDream}</button>
              <button type="button" onClick={() => { close(); remove(d); }}>{GOAL_WORDS.deleteDream}</button>
            </div>
          )}
        </IconPopover>
      </div>
      {d.why && <p className="gv2-dream-why">{d.why}</p>}
      {dreamGoals(d, goals).length > 0 && (
        <ul className="gv2-dream-goals" aria-label={`${GOAL_WORDS.page}: ${d.title}`}>
          {dreamGoals(d, goals).map((g) => (
            <li key={g.id} className="strip gv2-strip">
              <GoalTitleLink goal={g} className="gv2-strip-title" />
              <StatusLine goal={g} month={months.get(g.id)!} mini />
            </li>
          ))}
        </ul>
      )}
      <p className="gv2-muted">{GOAL_WORDS.thingsDone(doneThisMonth(d))}</p>
      <div className="btn-group">
        <button type="button" className="btn-secondary gv2-xs" onClick={() => setOpen({ kind: "new-goal", dreamId: d.id })}>
          {`+ ${GOAL_WORDS.addGoal}`}
        </button>
        <button type="button" className="btn-secondary gv2-xs" onClick={() => setOpen({ kind: "link-goal", dream: d })}>
          {GOAL_WORDS.linkGoal}
        </button>
      </div>
    </li>
  );

  const linkGoal = open?.kind === "link" ? goals.find((g) => g.id === open.goalId) : undefined;
  return (
    <section className="gv2-dreams gv2-placeholder" aria-labelledby="dreams-heading">
      <div className="gv2-sub">
        <h2 id="dreams-heading">{GOAL_WORDS.dreams}</h2>
        <button type="button" className="quiet-link" onClick={() => setOpen({ kind: "edit" })}>
          {GOAL_WORDS.newDream}
        </button>
      </div>
      {saveError && <p className="form-message">{saveError}</p>}
      {actions.ui}
      {working.length > 0 && <ul className="gv2-dream-list">{working.map(card)}</ul>}
      {later.length > 0 && (
        <>
          <h3 className="gv2-sub">{GOAL_WORDS.forLater}</h3>
          <ul className="gv2-dream-list">{later.map(card)}</ul>
        </>
      )}
      {open?.kind === "edit" && <DreamSheet dream={open.dream} today={today} onClose={() => setOpen(null)} onChanged={saved} />}
      {open?.kind === "new-goal" && (
        <NewGoalSheet dreams={dreams} goals={goals} items={items} today={today} dreamId={open.dreamId} onClose={() => setOpen(null)} onChanged={saved} />
      )}
      {open?.kind === "link-goal" && (
        <Sheet label={`${GOAL_WORDS.linkGoal}: ${open.dream.title}`} onClose={() => setOpen(null)}>
          <div className="choose-top">
            <h2>{`${GOAL_WORDS.linkGoal}: ${open.dream.title}`}</h2>
            <button type="button" onClick={() => setOpen(null)}>
              {GOAL_WORDS.doneButton}
            </button>
          </div>
          <ul className="gv2-paged">
            {goals
              .filter((g) => g.dreamId !== open.dream.id)
              .map((g) => (
                <li key={g.id}>
                  <button type="button" className="choose-card" onClick={() => void attempt(() => setGoalDream(g.id, open.dream.id)).then((ok) => (ok ? saved() : undefined))}>
                    <span>{g.title}</span>
                    <span className="gv2-muted">{g.dreamId ? GOAL_WORDS.partOf(dreams.find((x) => x.id === g.dreamId)?.title ?? "") : GOAL_WORDS.noDream}</span>
                  </button>
                </li>
              ))}
          </ul>
        </Sheet>
      )}
      {open?.kind === "link" && linkGoal && (
        <LinkSheet goal={linkGoal} kind={open.linkKind} needStep={open.needStep} items={items} goals={goals} today={today} onClose={() => setOpen(null)} onChanged={saved} />
      )}
    </section>
  );
}

/** New dream / Edit: title, her line, area (for its tile; Mind by default). */
function DreamSheet({ dream, today, onClose, onChanged }: { dream?: Dream; today: ISODate; onClose: () => void; onChanged: () => Promise<void> }) {
  const [title, setTitle] = useState(dream?.title ?? "");
  const [why, setWhy] = useState(dream?.why ?? "");
  const [areaId, setAreaId] = useState<AreaId>(dream?.areaId ?? "mind");
  const { attempt, saveError } = useSaveError();
  const label = dream ? GOAL_WORDS.editDream : GOAL_WORDS.newDream.replace(/^\+ /, "");
  return (
    <Sheet label={label} onClose={onClose} className="gv2-ask">
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          void attempt(() => (dream ? updateDream(dream.id, { title, why, areaId }) : createDream({ title, why, areaId }, today))).then(async (ok) => {
            if (!ok) return;
            await onChanged();
            onClose();
          });
        }}
      >
        <div className="choose-top form-full">
          <h2>{label}</h2>
          <button type="submit">{GOAL_WORDS.save}</button>
        </div>
        <label className="form-field form-full">
          <span className="form-label">{GOAL_WORDS.title}</span>
          <input type="text" maxLength={MAX_TITLE} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="form-field form-full">
          <span className="form-label">{GOAL_WORDS.dreamLine}</span>
          <textarea maxLength={MAX_DREAM_WHY} value={why} onChange={(e) => setWhy(e.target.value)} />
        </label>
        <label className="form-field">
          <span className="form-label">{GOAL_WORDS.area}</span>
          <select value={areaId} onChange={(e) => setAreaId(e.target.value as AreaId)}>
            {GOAL_AREAS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        {saveError && <p className="form-message form-full">{saveError}</p>}
      </form>
    </Sheet>
  );
}
