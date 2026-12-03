// Goals v2's sheets (design 5.4–5.10, 5.12): the Link sheet, Inactive goals, Change focus and New
// goal. Every list is paged to fit, never scrolled. Their grouping is new, so the frame carries the
// magenta placeholder outline until the Design session places it.

import { useContext, useMemo, useRef, useState } from "react";
import {
  changeToProject, createGoalV2, createItem, linkItem, makeGoalActive, setFocusOrder, undoLinkMoves,
} from "../../data/repo";
import { DEFAULT_SESSIONS, isProject, MAX_SESSIONS, MIN_SESSIONS } from "../../domain/projects";
import { isHabit } from "../../domain/habits";
import { focusGoals, isActiveGoal } from "../../domain/goalsV2";
import { MAX_FOCUS, MAX_IF_THEN_TEXT, MAX_TITLE } from "../../domain/goalsV2Limits";
import { WEEKDAYS, type AreaId, type Dream, type Goal, type ISODate, type Item } from "../../domain/types";
import { GOAL_AREAS, GOAL_AREAS_MIND_FIRST } from "../areas";
import { areaLabel } from "../GoalProgress";
import { useSaveError } from "../messages";
import { usePanel } from "../panelContext";
import { RepeatFields, type RepeatDraft } from "../RepeatFields";
import { ShellContext } from "../shellContext";
import { useShellUndo } from "../undoContext";
import { Paged, Sheet, useFitCount, type GoalActions, type LinkKind } from "./bits";
import { GoalTitleLink, ShelfStrip } from "./cards";
import { GOAL_WORDS } from "./words";
import type { GoalMonthView } from "../../domain/goalsV2";

/** What kind of thing an item is, for the Link sheet's switch. */
export function linkKindOf(it: Item): LinkKind | null {
  if (it.kind !== "task" || it.areaId === "inbox" || it.status !== "open") return null;
  if (isHabit(it)) return "habit";
  if (isProject(it)) return "project";
  return "todo";
}

/** The Link sheet's order: unlinked first, then the goal's area, then the rest (each by title). */
export function linkOrder(items: readonly Item[], goal: Goal): Item[] {
  const rank = (it: Item) => (!it.goalId ? 0 : it.areaId === goal.areaId ? 1 : 2);
  return [...items].sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
}

const NEW_REPEAT: RepeatDraft = { weekly: false, days: [], perWeek: 3 };

/**
 * The Link sheet (design 5.12): Habit · Project · To-do; make a new one in the goal's area, linked;
 * or link one she has (search, paged). One parent: moving says so, with Undo. Linking never
 * changes a thing's area. `needStep`: opened by Make active; the goal turns active once it has one.
 */
export function LinkSheet({
  goal, kind: startKind, needStep = false, items, goals, today, onClose, onChanged,
}: {
  goal: Goal; kind?: LinkKind; needStep?: boolean; items: readonly Item[]; goals: readonly Goal[]; today: ISODate;
  onClose: () => void; onChanged: () => Promise<void>;
}) {
  const [kind, setKind] = useState<LinkKind>(startKind ?? "habit");
  const [title, setTitle] = useState("");
  const [repeat, setRepeat] = useState<RepeatDraft>(NEW_REPEAT);
  const [sessions, setSessions] = useState(DEFAULT_SESSIONS);
  const [query, setQuery] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const { attempt, saveError } = useSaveError();
  const undoNote = useShellUndo();
  const [listRef, fit] = useFitCount(44, 8);
  const titleOf = (id: string | undefined) => goals.find((g) => g.id === id)?.title;

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return linkOrder(items.filter((it) => linkKindOf(it) === kind && (!q || it.title.toLowerCase().includes(q))), goal);
  }, [items, kind, query, goal]);

  async function afterLink() {
    if (needStep) await makeGoalActive(goal.id);
    await onChanged();
  }

  async function toggle(it: Item) {
    const to = it.goalId === goal.id ? undefined : goal.id;
    let from: string | undefined;
    if (!(await attempt(async () => (from = await linkItem(it.id, to, today))))) return;
    await afterLink();
    const fromTitle = titleOf(from);
    const message = to === undefined ? GOAL_WORDS.unlinked(goal.title) : fromTitle ? GOAL_WORDS.movedFrom(fromTitle, goal.title) : GOAL_WORDS.linkedTo(goal.title);
    setNote(message);
    undoNote({
      message,
      undo: async () => {
        try {
          await undoLinkMoves([{ itemId: it.id, from, to }], today);
          return true;
        } catch {
          return false;
        }
      },
    });
  }

  /** A save is under way: the second click of a double-click must not add it again. */
  const adding = useRef(false);
  async function addNew() {
    const t = title.trim();
    if (!t || adding.current) return;
    if (kind === "habit" && !repeat.weekly && repeat.days.length === 0) return setNote("Pick at least one day.");
    adding.current = true;
    const ok = await attempt(async () => {
      const base = { kind: "task" as const, title: t, areaId: goal.areaId, priority: 2 as const, goalId: goal.id };
      if (kind === "habit") {
        await createItem(
          repeat.weekly ? { ...base, recur: [...WEEKDAYS], perWeek: repeat.perWeek } : { ...base, recur: WEEKDAYS.filter((d) => repeat.days.includes(d)) },
          today,
        );
      } else {
        const made = await createItem(base, today);
        if (kind === "project") await changeToProject(made.id, today, sessions);
      }
    });
    if (ok) setTitle("");
    adding.current = false;
    if (!ok) return;
    setNote(GOAL_WORDS.linkedTo(goal.title));
    await afterLink();
  }

  return (
    <Sheet label={GOAL_WORDS.linkHeading(goal.title)} onClose={onClose} className="gv2-link gv2-placeholder">
      <div className="choose-top">
        <h2>{GOAL_WORDS.linkHeading(goal.title)}</h2>
        <button type="button" onClick={onClose}>
          {GOAL_WORDS.doneButton}
        </button>
      </div>
      {needStep && <p className="gv2-muted">{GOAL_WORDS.needStepToActivate}</p>}
      <div className="btn-group" role="group" aria-label="Kind">
        {(["habit", "project", "todo"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
            {GOAL_WORDS.kinds[k]}
          </button>
        ))}
      </div>
      <form
        className="gv2-link-new"
        onSubmit={(e) => {
          e.preventDefault();
          void addNew();
        }}
      >
        <label className="form-field">
          <span className="form-label">{`${GOAL_WORDS.newThing} ${GOAL_WORDS.kinds[kind].toLowerCase()}`}</span>
          <input type="text" value={title} maxLength={MAX_TITLE} onChange={(e) => setTitle(e.target.value)} />
        </label>
        {kind === "habit" && <RepeatFields value={repeat} onChange={setRepeat} />}
        {kind === "project" && (
          <label className="form-field">
            <span className="form-label">{GOAL_WORDS.sessionsCount}</span>
            <input type="number" min={MIN_SESSIONS} max={MAX_SESSIONS} value={sessions} onChange={(e) => setSessions(Number(e.target.value) || DEFAULT_SESSIONS)} />
          </label>
        )}
        <button type="submit" disabled={!title.trim()}>
          {GOAL_WORDS.add}
        </button>
      </form>
      <h3 className="gv2-sub">{GOAL_WORDS.orLink}</h3>
      <input type="search" aria-label={GOAL_WORDS.search} value={query} onChange={(e) => setQuery(e.target.value)} />
      {(note || saveError) && (
        <p className="gv2-muted" role="status">
          {saveError ?? note}
        </p>
      )}
      <div className="gv2-fill" ref={listRef}>
        {list.length === 0 ? (
          <p>{GOAL_WORDS.nothingToLink}</p>
        ) : (
          <Paged
            key={`${kind}|${query}`}
            items={list}
            size={fit}
            label={GOAL_WORDS.orLink}
            render={(it) => (
              <li key={it.id} className="gv2-link-row">
                <button type="button" className={it.goalId === goal.id ? "choose-card is-on" : "choose-card"} aria-pressed={it.goalId === goal.id} onClick={() => void toggle(it)}>
                  <span className="gv2-link-title">{it.title}</span>
                  <span className="gv2-muted">{it.goalId ? GOAL_WORDS.now(titleOf(it.goalId) ?? GOAL_WORDS.noGoal) : GOAL_WORDS.noGoal}</span>
                </button>
              </li>
            )}
          />
        )}
      </div>
    </Sheet>
  );
}

/** A paged list of goals as strips ("+N more" on a shelf; the phone's "Other goals (N)"). */
export function GoalListSheet({
  title, goals, months, today, actions, onClose,
}: { title: string; goals: readonly Goal[]; months: Map<string, GoalMonthView>; today: ISODate; actions: GoalActions; onClose: () => void }) {
  const [ref, fit] = useFitCount(110, 6);
  return (
    <Sheet label={title} onClose={onClose} className="gv2-list-sheet gv2-placeholder">
      <div className="choose-top">
        <h2>{title}</h2>
        <button type="button" onClick={onClose}>
          {GOAL_WORDS.close}
        </button>
      </div>
      <div className="gv2-fill" ref={ref}>
        <Paged
          items={goals}
          size={fit}
          label={title}
          render={(g) => <ShelfStrip key={g.id} goal={g} month={months.get(g.id)!} today={today} actions={actions} withTile />}
        />
      </div>
    </Sheet>
  );
}

/** Inactive goals (design 5.10): "Resting" and "Done", paged, each a strip with its "…" menu. */
export function InactiveSheet({
  goals, months, today, actions, onClose,
}: { goals: readonly Goal[]; months: Map<string, GoalMonthView>; today: ISODate; actions: GoalActions; onClose: () => void }) {
  const inactive = goals.filter((g) => !isActiveGoal(g));
  const resting = inactive.filter((g) => g.doneOn === undefined);
  const done = inactive.filter((g) => g.doneOn !== undefined).sort((a, b) => b.doneOn!.localeCompare(a.doneOn!));
  const [group, setGroup] = useState<"resting" | "done">(resting.length || !done.length ? "resting" : "done");
  const [ref, fit] = useFitCount(110, 6);
  const shown = group === "resting" ? resting : done;
  return (
    <Sheet label={GOAL_WORDS.inactiveHeading} onClose={onClose} className="gv2-inactive gv2-placeholder">
      <div className="choose-top">
        <h2>{GOAL_WORDS.inactiveHeading}</h2>
        <button type="button" onClick={onClose}>
          {GOAL_WORDS.close}
        </button>
      </div>
      <div className="btn-group" role="group" aria-label={GOAL_WORDS.inactiveHeading}>
        <button type="button" aria-pressed={group === "resting"} onClick={() => setGroup("resting")}>
          {`${GOAL_WORDS.resting} (${resting.length})`}
        </button>
        <button type="button" aria-pressed={group === "done"} onClick={() => setGroup("done")}>
          {`${GOAL_WORDS.doneGroup} (${done.length})`}
        </button>
      </div>
      <div className="gv2-fill" ref={ref}>
        {shown.length === 0 ? (
          <p>{GOAL_WORDS.noInactive}</p>
        ) : (
          <Paged
            key={group}
            items={shown}
            size={fit}
            label={group === "resting" ? GOAL_WORDS.resting : GOAL_WORDS.doneGroup}
            render={(g) => (
              <div key={g.id} className="gv2-inactive-row">
                <ShelfStrip goal={g} month={months.get(g.id)!} today={today} actions={actions} withTile />
                {g.doneOn && (
                  <button type="button" className="quiet-link" onClick={() => actions.notDoneYet(g)}>
                    {GOAL_WORDS.notDoneYet}
                  </button>
                )}
              </div>
            )}
          />
        )}
      </div>
    </Sheet>
  );
}

/**
 * Change focus (design 5.9): active goals, focus ones ticked and in order (↑ ↓). Ticking a fifth
 * asks "Swap out which one?". Saved as she goes.
 */
export function ChangeFocusSheet({
  goals, onClose, onChanged,
}: { goals: readonly Goal[]; onClose: () => void; onChanged: () => Promise<void> }) {
  const active = goals.filter(isActiveGoal);
  const [order, setOrder] = useState<string[]>(() => focusGoals(goals).map((g) => g.id));
  const [swapFor, setSwapFor] = useState<string | null>(null);
  const { attempt, saveError } = useSaveError();
  const [ref, fit] = useFitCount(48, 8);
  const title = (id: string) => goals.find((g) => g.id === id)?.title ?? "";

  async function save(next: string[]) {
    const was = order;
    setOrder(next);
    if (await attempt(() => setFocusOrder(next))) await onChanged();
    else setOrder(was);
  }
  function tick(id: string) {
    if (order.includes(id)) return void save(order.filter((x) => x !== id));
    if (order.length >= MAX_FOCUS) return setSwapFor(id);
    void save([...order, id]);
  }
  const move = (i: number, by: -1 | 1) => {
    const next = [...order];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    void save(next);
  };
  const others = active.filter((g) => !order.includes(g.id));

  return (
    <Sheet label={GOAL_WORDS.focusHeading} onClose={onClose} className="gv2-focus-sheet gv2-placeholder">
      <div className="choose-top">
        <div>
          <h2>{GOAL_WORDS.focusHeading}</h2>
          <div className="choose-muted">{GOAL_WORDS.focusHint}</div>
        </div>
        <button type="button" onClick={onClose}>
          {GOAL_WORDS.doneButton}
        </button>
      </div>
      {saveError && <p className="form-message">{saveError}</p>}
      {swapFor ? (
        <div className="gv2-swap">
          <p>{GOAL_WORDS.swapQuestion}</p>
          <div className="choose-grid">
            {order.map((id) => (
              <button
                key={id}
                type="button"
                className="choose-card"
                onClick={() => {
                  void save(order.map((x) => (x === id ? swapFor : x)));
                  setSwapFor(null);
                }}
              >
                {title(id)}
              </button>
            ))}
          </div>
          <button type="button" className="btn-secondary" onClick={() => setSwapFor(null)}>
            {GOAL_WORDS.cancel}
          </button>
        </div>
      ) : (
        <>
          <ol className="gv2-focus-list" aria-label={GOAL_WORDS.focus}>
            {order.map((id, i) => (
              <li key={id}>
                <button type="button" className="choose-card is-on" aria-pressed onClick={() => tick(id)}>
                  {title(id)}
                </button>
                <button type="button" className="btn-secondary gv2-xs" aria-label={GOAL_WORDS.moveUp(title(id))} disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button type="button" className="btn-secondary gv2-xs" aria-label={GOAL_WORDS.moveDown(title(id))} disabled={i === order.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </button>
              </li>
            ))}
          </ol>
          <div className="gv2-fill" ref={ref}>
            <Paged
              items={others}
              size={fit}
              label={GOAL_WORDS.otherGoals}
              render={(g) => (
                <li key={g.id}>
                  <button type="button" className="choose-card" aria-pressed={false} onClick={() => tick(g.id)}>
                    {`${g.title} · ${areaLabel(g.areaId)}`}
                  </button>
                </li>
              )}
            />
          </div>
        </>
      )}
    </Sheet>
  );
}

/**
 * New goal (design 5.8): title, dream, area (the dream's by default), deadline, What will you do?
 * (link things she has; new ones are added from the Link sheet once it exists), one if-then plan,
 * Put in focus. Saved with no next step, it is inactive, and its panel opens.
 */
export function NewGoalSheet({
  dreams, goals, items, today, dreamId: presetDream, onClose, onChanged, onSaved,
}: {
  dreams: readonly Dream[]; goals: readonly Goal[]; items: readonly Item[]; today: ISODate; dreamId?: string;
  onClose: () => void; onChanged: () => Promise<void>;
  /** Told whether the new goal is active (an inactive one gets "Saved under Inactive goals…"). */
  onSaved?: (active: boolean) => void;
}) {
  const [title, setTitle] = useState("");
  const [dreamId, setDreamId] = useState(presetDream ?? "");
  const dream = dreams.find((d) => d.id === dreamId);
  const [areaId, setAreaId] = useState<AreaId>(dream?.areaId ?? GOAL_AREAS_MIND_FIRST[0]!.id);
  const [deadline, setDeadline] = useState("");
  const [iff, setIf] = useState("");
  const [then, setThen] = useState("");
  const [focus, setFocus] = useState(false);
  const [link, setLink] = useState<string[]>([]);
  const [kind, setKind] = useState<LinkKind | null>(null);
  const [message, setMessage] = useState("");
  const { attempt, saveError } = useSaveError();
  const panel = usePanel();
  const shell = useContext(ShellContext);
  const room = focusGoals(goals).length < MAX_FOCUS;
  const [ref, fit] = useFitCount(44, 6);

  const saving = useRef(false);
  async function save() {
    if (!title.trim()) return setMessage(GOAL_WORDS.needTitle);
    if (saving.current) return;
    saving.current = true;
    let made: Awaited<ReturnType<typeof createGoalV2>> | null = null;
    const ok = await attempt(async () => {
      made = await createGoalV2(
        {
          title, areaId, ...(dreamId ? { dreamId } : {}), ...(deadline ? { deadline } : {}),
          ...(iff.trim() || then.trim() ? { ifThen: { if: iff, then } } : {}), focus, link,
        },
        today,
      );
    });
    saving.current = false;
    if (!ok || !made) return;
    const m = made as Awaited<ReturnType<typeof createGoalV2>>;
    await onChanged();
    await shell?.refresh();
    onSaved?.(m.active);
    onClose();
    panel?.open(m.goal.id);
  }

  const candidates = kind ? linkOrder(items.filter((it) => linkKindOf(it) === kind), { areaId } as Goal) : [];

  return (
    <Sheet label={GOAL_WORDS.newHeading} onClose={onClose} className="gv2-new gv2-placeholder">
      <form
        className="form-grid"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="choose-top form-full">
          <h2>{GOAL_WORDS.newHeading}</h2>
          <button type="submit">{GOAL_WORDS.save}</button>
        </div>
        <label className="form-field form-full">
          <span className="form-label">{GOAL_WORDS.title}</span>
          <input type="text" value={title} maxLength={MAX_TITLE} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="form-field">
          <span className="form-label">{GOAL_WORDS.dream}</span>
          <select
            value={dreamId}
            onChange={(e) => {
              setDreamId(e.target.value);
              const d = dreams.find((x) => x.id === e.target.value);
              if (d && d.areaId !== "inbox") setAreaId(d.areaId);
            }}
          >
            <option value="">{GOAL_WORDS.noDream}</option>
            {dreams.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
          </select>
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
        <label className="form-field">
          <span className="form-label">{GOAL_WORDS.deadline}</span>
          <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </label>
        <fieldset className="form-field form-full">
          <legend className="form-label">{GOAL_WORDS.whatWillYouDo}</legend>
          <div className="btn-group" role="group" aria-label={GOAL_WORDS.linkSomething}>
            {(["habit", "project", "todo"] as const).map((k) => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}>
                {GOAL_WORDS.kinds[k]}
              </button>
            ))}
          </div>
          {kind && (
            <div className="gv2-fill gv2-new-list" ref={ref}>
              <Paged
                key={kind}
                items={candidates}
                size={fit}
                label={GOAL_WORDS.linkSomething}
                render={(it) => (
                  <li key={it.id}>
                    <button
                      type="button"
                      className={link.includes(it.id) ? "choose-card is-on" : "choose-card"}
                      aria-pressed={link.includes(it.id)}
                      onClick={() => setLink(link.includes(it.id) ? link.filter((x) => x !== it.id) : [...link, it.id])}
                    >
                      {it.title}
                    </button>
                  </li>
                )}
              />
            </div>
          )}
        </fieldset>
        <fieldset className="form-field form-full">
          <legend className="form-label">{GOAL_WORDS.ifThenOptional}</legend>
          <input type="text" aria-label={GOAL_WORDS.ifLabel} placeholder={GOAL_WORDS.ifLabel} maxLength={MAX_IF_THEN_TEXT} value={iff} onChange={(e) => setIf(e.target.value)} />
          <input type="text" aria-label={GOAL_WORDS.thenLabel} placeholder={GOAL_WORDS.thenLabel} maxLength={MAX_IF_THEN_TEXT} value={then} onChange={(e) => setThen(e.target.value)} />
        </fieldset>
        {room && (
          <label className="form-check form-full">
            <input type="checkbox" checked={focus} onChange={(e) => setFocus(e.target.checked)} />
            {GOAL_WORDS.putInFocusCheck}
          </label>
        )}
        {(message || saveError) && <p className="form-message form-full">{saveError ?? message}</p>}
      </form>
    </Sheet>
  );
}

export { GoalTitleLink };
