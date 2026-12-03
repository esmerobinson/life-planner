// Goals v2's setup sheet (design 4.7 and 5.7; Esme's answer 3, 25 Nov 2026; review fix round 1):
// three short paged steps, shown by itself once (the synced "goals-v2:setup" row remembers it was
// offered and when it was finished), and only once her goals file is in and this session's sync is
// done. (1) Older goals: all to Inactive by default, per goal Keep / Inactive / Idea / Delete, with
// the goals file's presets (to the Bin, folded into another goal). (2) Habits and projects on an
// older goal: each shows a suggested new goal, but the default is to KEEP it as it is; she moves
// them one by one or with "Move all suggested", and Undo puts them back. A moved item remembers the
// goal it fed, so that goal's past months and the farm and Rio counts never drop. (3) Up to 4 focus
// goals. "Do this later" leaves only the quiet "Finish setting up" link.

import { useEffect, useMemo, useState } from "react";
import {
  deleteGoal, goalToItem, makeGoalInactive, readPresets, relinkItems, setFocusOrder, setSetupDone, undoLinkMoves, type LinkMove,
  type SetupReadiness,
} from "../../data/repo";
import { focusGoals, isActiveGoal } from "../../domain/goalsV2";
import { MAX_FOCUS } from "../../domain/goalsV2Limits";
import type { GoalsPresetsRow } from "../../domain/goalPrefs";
import type { Goal, ISODate, Item } from "../../domain/types";
import { areaLabel } from "../GoalProgress";
import { useSaveError } from "../messages";
import { useShellUndo } from "../undoContext";
import { Paged, Sheet, useFitCount } from "./bits";
import { linkKindOf } from "./sheets";
import { GOAL_WORDS } from "./words";

export type OlderChoice = "keep" | "inactive" | "idea" | "delete";

/** A goal from before goals v2: none of the new fields (no dream, focus, plans, checkpoints or measure). */
export const isOlderGoal = (g: Goal): boolean =>
  g.dreamId === undefined && g.focus === undefined && g.ifThen === undefined && g.checkpoints === undefined && g.measure === undefined && g.doneOn === undefined;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The presets name this goal for the Bin. */
const presetBin = (g: Goal, presets: GoalsPresetsRow | undefined) => presets?.bin?.some((t) => same(t, g.title)) ?? false;

/** Each older goal's starting choice: Inactive (recommended), or the presets' Delete; folded ones stay Inactive. */
export function olderDefaults(older: readonly Goal[], presets: GoalsPresetsRow | undefined): Record<string, OlderChoice> {
  const out: Record<string, OlderChoice> = {};
  for (const g of older) out[g.id] = presetBin(g, presets) ? "delete" : "inactive";
  return out;
}

/**
 * A new goal suggested for a habit or project. Only a suggestion: the default is always to keep it as
 * it is. An active new goal in its area (focus first), unless it is on that one already.
 */
export function suggestGoal(it: Item, goals: readonly Goal[]): string | undefined {
  const here = goals.filter((g) => isActiveGoal(g) && !isOlderGoal(g) && g.areaId === it.areaId);
  const pick = (here.find((g) => g.focus !== undefined) ?? here[0])?.id;
  return pick === it.goalId ? undefined : pick;
}

/** Step 2's rows: habits and projects on an older goal or on none (the ones a new goal may want). */
export function setupLinkRows(items: readonly Item[], goals: readonly Goal[]): Item[] {
  const older = new Set(goals.filter(isOlderGoal).map((g) => g.id));
  return items.filter((it) => {
    const k = linkKindOf(it);
    return (k === "habit" || k === "project") && (!it.goalId || older.has(it.goalId) || !goals.some((g) => g.id === it.goalId));
  });
}

/** Keep it as it is (the default for every row). */
const KEEP = "keep";

export function SetupSheet({
  goals, items, today, readiness, onClose, onChanged,
}: {
  goals: readonly Goal[]; items: readonly Item[]; today: ISODate; readiness: SetupReadiness; onClose: () => void; onChanged: () => Promise<void>;
}) {
  const [step, setStep] = useState(1);
  const [presets, setPresets] = useState<GoalsPresetsRow | undefined>(undefined);
  // The older goals as the sheet opened (they become inactive in step 1; step 2 still lists their items).
  const [older] = useState(() => goals.filter((g) => isOlderGoal(g) && isActiveGoal(g)));
  const [choices, setChoices] = useState<Record<string, OlderChoice>>({});
  const [links, setLinks] = useState<Record<string, string>>({});
  const [moved, setMoved] = useState<LinkMove[]>([]);
  const [focus, setFocus] = useState<string[]>(() => focusGoals(goals).map((g) => g.id));
  const { attempt, saveError } = useSaveError();
  const undoNote = useShellUndo();
  const [busy, setBusy] = useState(false);
  const [ref, fit] = useFitCount(48, 6);

  useEffect(() => {
    void readPresets().then((p) => {
      setPresets(p);
      setChoices((c) => ({ ...olderDefaults(older, p), ...c }));
    }, () => setChoices((c) => ({ ...olderDefaults(older, undefined), ...c })));
  }, [older]);

  const foldInto = goals.find((g) => g.id === presets?.foldInto);
  const isFolded = (g: Goal) => presets?.fold?.some((t) => same(t, g.title)) ?? false;
  const rows = useMemo(() => setupLinkRows(items, goals), [items, goals]);
  const newGoals = goals.filter((g) => isActiveGoal(g) && !isOlderGoal(g));
  const titleOf = (id: string | undefined) => goals.find((g) => g.id === id)?.title ?? (older.find((g) => g.id === id)?.title);
  const choiceOf = (it: Item) => links[it.id] ?? KEEP;

  async function run(fn: () => Promise<void>, next: () => void) {
    setBusy(true);
    try {
      if (await attempt(fn)) {
        await onChanged();
        next();
      }
    } finally {
      setBusy(false);
    }
  }

  const applyOlder = () =>
    run(async () => {
      for (const g of older) {
        const c = choices[g.id] ?? "inactive";
        if (c === "inactive") await makeGoalInactive(g.id, today);
        else if (c === "idea") await goalToItem(g.id, "idea", today);
        else if (c === "delete") await deleteGoal(g.id, today);
      }
    }, () => setStep(2));

  // Only the rows she changed are written; each move is remembered for Undo.
  const applyLinks = () => {
    let done: LinkMove[] = [];
    return run(async () => {
      const wanted = rows.filter((it) => choiceOf(it) !== KEEP).map((it) => ({ itemId: it.id, to: choiceOf(it) || undefined }));
      done = await relinkItems(wanted, today);
    }, () => {
      setMoved(done);
      setLinks({});
      if (done.length) {
        undoNote({
          message: GOAL_WORDS.movedCount(done.length),
          undo: async () => {
            try {
              await undoLinkMoves(done, today);
              return true;
            } catch {
              return false;
            }
          },
        });
      }
      setStep(3);
    });
  };

  const undoMoves = () =>
    run(async () => {
      await undoLinkMoves(moved, today);
    }, () => {
      setMoved([]);
      setStep(2);
    });

  const finish = () =>
    run(async () => {
      await setFocusOrder(focus.filter((id) => goals.some((g) => g.id === id && isActiveGoal(g))).slice(0, MAX_FOCUS));
      await setSetupDone(today);
    }, onClose);

  const active = goals.filter(isActiveGoal);
  const suggested = rows.filter((it) => suggestGoal(it, goals));

  return (
    <Sheet label={GOAL_WORDS.setupHeading} onClose={onClose} className="gv2-setup gv2-placeholder">
      <div className="choose-top">
        <div>
          <h2>{GOAL_WORDS.setupHeading}</h2>
          {readiness === "ready" && <div className="choose-muted">{GOAL_WORDS.setupStep(step)}</div>}
        </div>
        <button type="button" className="btn-secondary" onClick={onClose}>
          {GOAL_WORDS.setupLater}
        </button>
      </div>
      {saveError && <p className="form-message">{saveError}</p>}

      {readiness !== "ready" && (
        <p className="gv2-muted" role="status">
          {readiness === "no-file" ? GOAL_WORDS.setupWaitFile : GOAL_WORDS.setupWaitSync}
        </p>
      )}

      {readiness === "ready" && step === 1 && (
        <>
          <h3 className="gv2-sub">{GOAL_WORDS.setupOlder}</h3>
          <p className="gv2-muted">{GOAL_WORDS.setupOlderHint}</p>
          {older.length > 0 && (
            // Keeps the goals file's "to the Bin" choices (review M1).
            <button type="button" className="btn-secondary" onClick={() => setChoices(olderDefaults(older, presets))}>
              {GOAL_WORDS.moveAllInactive}
            </button>
          )}
          <div className="gv2-fill" ref={ref}>
            <Paged
              items={older}
              size={fit}
              label={GOAL_WORDS.setupOlder}
              render={(g) => (
                <li key={g.id} className="gv2-setup-row">
                  <span className="gv2-setup-title">
                    {g.title}
                    {isFolded(g) && foldInto && <span className="gv2-muted">{` · ${GOAL_WORDS.folded(foldInto.title)}`}</span>}
                    {(presetBin(g, presets) || isFolded(g)) && <span className="gv2-muted">{` · ${GOAL_WORDS.fromYourNotes}`}</span>}
                  </span>
                  <span className="btn-group" role="group" aria-label={g.title}>
                    {(["keep", "inactive", "idea", "delete"] as const).map((c) => (
                      <button key={c} type="button" className="gv2-xs" aria-pressed={(choices[g.id] ?? "inactive") === c} onClick={() => setChoices({ ...choices, [g.id]: c })}>
                        {{ keep: GOAL_WORDS.keep, inactive: GOAL_WORDS.inactive, idea: GOAL_WORDS.idea, delete: GOAL_WORDS.delete }[c]}
                      </button>
                    ))}
                  </span>
                </li>
              )}
            />
          </div>
          <div className="btn-group">
            <button type="button" disabled={busy} onClick={() => void applyOlder()}>
              {GOAL_WORDS.next}
            </button>
          </div>
        </>
      )}

      {readiness === "ready" && step === 2 && (
        <>
          <h3 className="gv2-sub">{GOAL_WORDS.setupLink}</h3>
          <p className="gv2-muted">{GOAL_WORDS.setupLinkHint}</p>
          {suggested.length > 0 && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setLinks({ ...links, ...Object.fromEntries(suggested.map((it) => [it.id, suggestGoal(it, goals)!])) })}
            >
              {GOAL_WORDS.moveAllSuggested}
            </button>
          )}
          <div className="gv2-fill" ref={ref}>
            <Paged
              items={rows}
              size={fit}
              label={GOAL_WORDS.setupLink}
              render={(it) => {
                const s = suggestGoal(it, goals);
                return (
                  <li key={it.id} className="gv2-setup-row">
                    <span className="gv2-setup-title">
                      {`${it.title} · ${areaLabel(it.areaId)} · ${GOAL_WORDS.now(titleOf(it.goalId) ?? GOAL_WORDS.noGoal)}`}
                    </span>
                    {s && (
                      <button
                        type="button"
                        className="gv2-xs"
                        aria-pressed={choiceOf(it) === s}
                        onClick={() => setLinks({ ...links, [it.id]: choiceOf(it) === s ? KEEP : s })}
                      >
                        {GOAL_WORDS.moveTo(titleOf(s) ?? "")}
                      </button>
                    )}
                    <select aria-label={`Goal for ${it.title}`} value={choiceOf(it)} onChange={(e) => setLinks({ ...links, [it.id]: e.target.value })}>
                      <option value={KEEP}>{GOAL_WORDS.keepAsIs}</option>
                      {newGoals.filter((g) => g.id !== it.goalId).map((g) => (
                        <option key={g.id} value={g.id}>
                          {GOAL_WORDS.moveTo(g.title)}
                        </option>
                      ))}
                    </select>
                  </li>
                );
              }}
            />
          </div>
          <div className="btn-group">
            <button type="button" className="btn-secondary" onClick={() => setStep(1)}>
              {GOAL_WORDS.back}
            </button>
            <button type="button" disabled={busy} onClick={() => void applyLinks()}>
              {GOAL_WORDS.next}
            </button>
          </div>
        </>
      )}

      {readiness === "ready" && step === 3 && (
        <>
          <h3 className="gv2-sub">{GOAL_WORDS.setupFocus}</h3>
          {moved.length > 0 && (
            <p className="gv2-muted" role="status">
              {GOAL_WORDS.movedCount(moved.length)}{" "}
              <button type="button" className="quiet-link" disabled={busy} onClick={() => void undoMoves()}>
                {GOAL_WORDS.undo}
              </button>
            </p>
          )}
          <div className="gv2-fill" ref={ref}>
            <Paged
              items={active}
              size={fit}
              label={GOAL_WORDS.setupFocus}
              render={(g) => (
                <li key={g.id}>
                  <button
                    type="button"
                    className={focus.includes(g.id) ? "choose-card is-on" : "choose-card"}
                    aria-pressed={focus.includes(g.id)}
                    disabled={!focus.includes(g.id) && focus.length >= MAX_FOCUS}
                    onClick={() => setFocus(focus.includes(g.id) ? focus.filter((x) => x !== g.id) : [...focus, g.id])}
                  >
                    {focus.includes(g.id) ? `${focus.indexOf(g.id) + 1}. ${g.title}` : g.title}
                  </button>
                </li>
              )}
            />
          </div>
          <div className="btn-group">
            <button type="button" className="btn-secondary" onClick={() => setStep(2)}>
              {GOAL_WORDS.back}
            </button>
            <button type="button" disabled={busy} onClick={() => void finish()}>
              {GOAL_WORDS.finish}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
