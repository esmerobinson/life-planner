import { useCallback, useEffect, useMemo, useState } from "react";
import {
  addCheckpoint, addIfThen, deleteItem, goalToItem, goalToProject, linkItem, logMeasure, removeCheckpoint, removeIfThen,
  restoreGoalFromBin, saveGoalNotes, setGoalDeadline, setGoalDream, setJournalLinks, setMeasure, setOverall, untickItem, updateCheckpoint,
  updateGoal, updateIfThen, inOneSave, setMeasureHidden, undoLinkMoves, type GoalPatch,
} from "../data/repo";
import { useShellUndo } from "./undoContext";
import { MAX_GOAL_NOTES, MAX_GOAL_TEXT } from "../data/validate";
import { monthName, shortDate } from "../domain/display";
import { monthOf } from "../domain/dates";
import { goalsIn, pastMonths } from "../domain/goalCounts";
import { goalRecord } from "../domain/goalRecord";
import {
  byGoal, checkpointViews, focusGoals, goalMonth, habitMonth, isActiveGoal, linkedActions, monthHistory, mostDays, overallOf,
} from "../domain/goalsV2";
import { MAX_IF_THEN_TEXT, MAX_MEASURE_UNIT } from "../domain/goalsV2Limits";
import { isHabit } from "../domain/habits";
import { goalTaskSplit } from "../domain/progress";
import { JOURNAL_LINK_SOURCES, OVERALL_KINDS, type AreaId, type Dream, type Goal, type ISODate, type Item, type JournalLink, type OverallKind } from "../domain/types";
import { tickedOffToday } from "../domain/triage";
import { GOAL_AREAS, NAV } from "./areas";
import { DoneStrip } from "./DoneSection";
import { areaLabel } from "./GoalProgress";
import { PageEditor } from "./PageEditor";
import { RestoreCopiesOf } from "./RestoreCopies";
import { useSaveError } from "./messages";
import { usePanel } from "./panelContext";
import { PanelTop } from "./PanelTop";
import { ProgressBar } from "./ProgressBar";
import type { EscapeHandler } from "./SidePanel";
import { TaskRow, useTick } from "./TaskRow";
import { AUTOSAVE_MS, useDraft } from "./useDraft";
import { useGoalSources } from "./useGoalSources";
import { useHubData } from "./useHubData";
import { deadlineChip, StatusLine, useGoalActions, type LinkKind } from "./goals/bits";
import { journalLine } from "./goals/cards";
import { LinkSheet } from "./goals/sheets";
import { GOAL_WORDS } from "./goals/words";
import { FileList } from "./whatIDid/DidBox";
import { PhotoStrip } from "./whatIDid/DidPhotos";
import { Link } from "react-router-dom";
import { useUpdateHold } from "../native/updateHolds";

/** How many completed to-dos show before "Show all". */
export const COMPLETED_CAP = 10;

/** Edit's "Type": stay a goal, or change to a project, an idea or a to-do (the goal goes to the Bin). */
type TypeChoice = "goal" | "project" | "idea" | "task";

interface Fields {
  title: string;
  areaId: AreaId;
  dreamId: string;
  deadline: string;
  kind: TypeChoice;
  why: string;
  unit: string;
  target: string;
  overall: OverallKind | "";
  /** Hide the number (its updates kept), or show a hidden one again. */
  hidden: boolean;
  links: Record<JournalLink["source"], { on: boolean; perWeek: string }>;
}

const linksOf = (g: Goal): Fields["links"] =>
  Object.fromEntries(
    JOURNAL_LINK_SOURCES.map((s) => {
      const l = g.journalLinks?.find((x) => x.source === s);
      return [s, { on: !!l, perWeek: l?.perWeek ? String(l.perWeek) : "" }];
    }),
  ) as Fields["links"];

const fieldsOf = (g: Goal): Fields => ({
  title: g.title,
  areaId: g.areaId,
  dreamId: g.dreamId ?? "",
  deadline: g.deadline ?? "",
  kind: "goal",
  why: g.why ?? "",
  unit: g.measure?.unit ?? "",
  target: g.measure ? String(g.measure.target) : "",
  overall: g.overall ?? "",
  hidden: g.measure?.hidden === true,
  links: linksOf(g),
});

/**
 * A goal in the side panel, goals v2 (design 5.5): one scroll, no tabs, Edit top right. Area tile,
 * title and chips; the pills Done · Make inactive · Make it an idea · Delete; this month's status,
 * Overall and every checkpoint (and a measure's Update); the if-then plans; What feeds it (with
 * Unlink); What I did; Why it matters; Notes; Past months (old month goals read-only).
 */
export function GoalPanel({
  goal, items, today, phone, onChanged, escape,
}: { goal: Goal; items: Item[]; today: ISODate; phone: boolean; onChanged: () => Promise<void>; escape: EscapeHandler }) {
  const panel = usePanel();
  const { dreams, goals, goalsStart } = useHubData(today);
  const { sources, journal } = useGoalSources(items);
  const { attempt, saveError } = useSaveError();
  const undoNote = useShellUndo();
  const { tick, message } = useTick(today, onChanged);
  const [editing, setEditing] = useState(false);
  // The phone's automatic update waits while Edit has unsaved fields (native/updateHolds.ts).
  useUpdateHold(editing, "editing");
  const [fields, setFields] = useState<Fields>(() => fieldsOf(goal));
  const [formMessage, setFormMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [allDone, setAllDone] = useState(false);
  const [linking, setLinking] = useState<{ kind?: LinkKind; needStep?: boolean } | null>(null);
  const [recordAll, setRecordAll] = useState(false);

  const write = useCallback(
    async (fn: () => Promise<unknown>): Promise<boolean> => {
      const ok = await attempt(fn);
      if (ok) await onChanged();
      return ok;
    },
    [attempt, onChanged],
  );
  const openLink = useCallback((_g: Goal, kind?: LinkKind, needStep?: boolean) => setLinking({ kind, needStep }), []);
  const actions = useGoalActions(today, onChanged, openLink);

  const notes = useDraft(
    goal.notes ?? "",
    async (t, shown) => {
      if (!(await write(() => saveGoalNotes(goal.id, t, shown)))) throw new Error("not saved");
    },
    AUTOSAVE_MS,
  );

  useEffect(() => {
    escape.current = editing
      ? () => {
          setEditing(false);
          return true;
        }
      : null;
    return () => {
      escape.current = null;
    };
  }, [editing, escape]);

  const ctx = useMemo(() => ({ items, journal, start: goalsStart }), [items, journal, goalsStart]);
  const linked = useMemo(() => byGoal(items).get(goal.id) ?? [], [items, goal.id]);
  const month = goalMonth(goal, ctx, today, linked);
  const overall = overallOf(goal, ctx);
  const cps = checkpointViews(goal, ctx, today);
  const history = monthHistory(goal, ctx, today, sources);
  const past = pastMonths(goal, today, sources);
  const record = useMemo(() => goalRecord(linked), [linked]);
  const shownRecord = recordAll ? record : record.filter((m) => m.month === monthOf(today));
  const dream = dreams.find((d) => d.id === goal.dreamId);
  const inFocus = focusGoals(goals).some((g) => g.id === goal.id);
  const nav = NAV.find((n) => n.id === goal.areaId);
  const habits = linkedActions(goal, linked).filter((it) => isHabit(it) && it.status === "open");
  const { toCome, completed } = goalTaskSplit(goal, items);
  const toComeNotHabits = toCome.filter((it) => !isHabit(it));
  const shownDone = allDone ? completed : completed.slice(0, COMPLETED_CAP);
  const active = isActiveGoal(goal);

  async function done() {
    if (busy) return;
    const f = fields;
    if (!f.title.trim()) return setFormMessage(GOAL_WORDS.needTitle);
    if (f.kind === "project") return void change(() => goalToProject(goal.id, today, { title: f.title.trim(), areaId: f.areaId, deadline: f.deadline || undefined }), "a project");
    if (f.kind === "idea" || f.kind === "task") {
      const kind = f.kind;
      return void change(
        () => goalToItem(goal.id, kind, today, { title: f.title.trim(), areaId: f.areaId, ...(kind === "task" ? { deadline: f.deadline || undefined } : {}) }),
        kind === "idea" ? "an idea" : "a to-do",
      );
    }
    const was = fieldsOf(goal);
    // A blank or unreadable number never removes the measure or its updates (review I5).
    const measureChanged = f.unit !== was.unit || f.target !== was.target;
    const t = Number(f.target);
    if (measureChanged && !(f.unit.trim() && Number.isFinite(t) && t > 0)) return setFormMessage(GOAL_WORDS.measureNeeds);
    setBusy(true);
    try {
      // One save: every part, or none (review M9).
      const ok = await write(() => inOneSave(async () => {
        const patch: GoalPatch = {};
        if (f.title.trim() !== was.title) patch.title = f.title.trim();
        if (f.areaId !== was.areaId) patch.areaId = f.areaId;
        if (f.why !== was.why) patch.why = f.why;
        if (Object.keys(patch).length) await updateGoal(goal.id, patch, today);
        if (f.dreamId !== was.dreamId) await setGoalDream(goal.id, f.dreamId || undefined);
        if (f.deadline !== was.deadline) await setGoalDeadline(goal.id, f.deadline || undefined);
        if (measureChanged) await setMeasure(goal.id, { unit: f.unit, target: t });
        if (f.hidden !== was.hidden) await setMeasureHidden(goal.id, f.hidden);
        if (f.overall !== was.overall) await setOverall(goal.id, f.overall || undefined);
        if (JSON.stringify(f.links) !== JSON.stringify(was.links)) {
          const list = JOURNAL_LINK_SOURCES.filter((s) => f.links[s].on).map((s) => ({
            source: s, ...(f.links[s].perWeek ? { perWeek: Number(f.links[s].perWeek) } : {}),
          }));
          await setJournalLinks(goal.id, list, today);
        }
      }));
      if (ok) setEditing(false);
    } finally {
      setBusy(false);
    }
  }

  /** Change to → Project / Idea / To-do: the goal goes to the Bin; the panel shows the new thing, with Undo. */
  async function change(fn: () => Promise<string>, what: string) {
    setBusy(true);
    let id = "";
    try {
      if (!(await attempt(async () => (id = await fn())))) return;
      setEditing(false);
      panel?.open(id);
      await onChanged();
      undoNote({
        message: `Changed to ${what}; the goal is in the Bin`,
        undo: async () => {
          try {
            await restoreGoalFromBin(goal.id, today);
            await deleteItem(id, today);
            panel?.open(goal.id);
            return true;
          } catch {
            return false;
          }
        },
      });
    } finally {
      setBusy(false);
    }
  }

  const unlink = (it: Item) =>
    void write(() => linkItem(it.id, undefined, today)).then((ok) => {
      if (ok) {
        undoNote({
          message: GOAL_WORDS.unlinked(goal.title),
          undo: async () => {
            try {
              await undoLinkMoves([{ itemId: it.id, from: goal.id, to: undefined }], today);
              return true;
            } catch {
              return false;
            }
          },
        });
      }
    });

  return (
    <div className="peek-body goal-peek gv2-panel">
      <PanelTop
        phone={phone}
        kicker={GOAL_WORDS.panelKicker}
        editing={editing}
        busy={busy}
        onEdit={() => {
          setFields(fieldsOf(goal));
          setFormMessage("");
          setEditing(true);
        }}
        onDone={() => void done()}
        onCancel={() => setEditing(false)}
      />
      <div className="peek-content">
        {editing ? (
          <EditForm goal={goal} fields={fields} setFields={setFields} dreams={dreams} message={formMessage} onSubmit={() => void done()} />
        ) : (
          <div className="goal-peek-head">
            <span className="goal-peek-tile" style={{ background: nav?.tile }}>
              {nav && <img src={nav.icon} alt="" width={26} height={26} />}
            </span>
            <div className="goal-peek-name">
              <h2 className="goal-peek-title">{goal.title}</h2>
              <div className="goal-peek-chips">
                <span className="chip">{areaLabel(goal.areaId)}</span>
                <span className="chip">{goal.doneOn ? `${GOAL_WORDS.done} ${shortDate(goal.doneOn, today)}` : deadlineChip(goal, today)}</span>
                <span className="chip">{dream ? GOAL_WORDS.partOf(dream.title) : GOAL_WORDS.noDream}</span>
                {inFocus && <span className="chip">{GOAL_WORDS.focusChip}</span>}
              </div>
              {/* Esme, 17 Nov 2026: the pills under the title, styled like Stop repeating / Delete. */}
              <div className="btn-group gv2-pills">
                {goal.doneOn === undefined ? (
                  <button type="button" className="btn-secondary" onClick={() => actions.done(goal)}>
                    {GOAL_WORDS.done}
                  </button>
                ) : (
                  <button type="button" className="btn-secondary" onClick={() => actions.notDoneYet(goal)}>
                    {GOAL_WORDS.notDoneYet}
                  </button>
                )}
                {active ? (
                  <button type="button" className="btn-secondary" onClick={() => actions.inactive(goal)}>
                    {GOAL_WORDS.makeInactive}
                  </button>
                ) : (
                  <button type="button" className="btn-secondary" onClick={() => actions.active(goal)}>
                    {GOAL_WORDS.makeActive}
                  </button>
                )}
                <button type="button" className="btn-secondary" onClick={() => actions.idea(goal)}>
                  {GOAL_WORDS.makeIdea}
                </button>
                <button type="button" className="btn-secondary" onClick={() => actions.remove(goal)}>
                  {GOAL_WORDS.delete}
                </button>
              </div>
            </div>
          </div>
        )}
        {actions.ui}
        {saveError && <p className="form-message">{saveError}</p>}
        {message}

        <section className="gv2-panel-bars" aria-label={GOAL_WORDS.thisMonth(month.done, month.planned)}>
          <StatusLine goal={goal} month={month} onAddStep={() => setLinking({})} />
          {overall && (
            <div className="gv2-overall">
              <div className="goal-lbl">
                <span>{GOAL_WORDS.overall}</span>
                <span>
                  {overall.kind === "measure" && overall.value === null
                    ? GOAL_WORDS.notUpdated
                    : GOAL_WORDS.overallValue(overall.kind, overall.value, overall.of, overall.unit)}
                </span>
              </div>
              <ProgressBar ratio={overall.value === null || overall.of === 0 ? 0 : overall.value / overall.of} label={`${goal.title}: ${GOAL_WORDS.overall}`} />
            </div>
          )}
          {goal.measure && !goal.measure.hidden && <MeasureUpdate goal={goal} today={today} write={write} />}
          <Checkpoints goal={goal} views={cps} today={today} write={write} />
        </section>

        <IfThenPlans goal={goal} write={write} />

        <section aria-labelledby="goal-feeds-heading">
          <h3 className="peek-sec" id="goal-feeds-heading">
            {GOAL_WORDS.feedsHeading}
            <button type="button" className="peek-add" onClick={() => setLinking({})}>
              {GOAL_WORDS.linkOrAdd}
            </button>
          </h3>
          {habits.length > 0 && (
            <ul aria-label="Habits" className="strip-list">
              {habits.map((it) => {
                const m = habitMonth(it, monthOf(today), today);
                return (
                  <li key={it.id} className="gv2-feed-row">
                    <ul className="strip-list">
                      <TaskRow item={it} today={today} onTick={tick} onUntick={(id) => void write(() => untickItem(id, today))} crossed={tickedOffToday(it, today)} onMoved={onChanged} />
                    </ul>
                    <div className="gv2-muted">
                      {it.after && <span>{`${GOAL_WORDS.afterI(it.after)} · `}</span>}
                      {`${GOAL_WORDS.thisMonth(m.d, m.P)}${mostDays(m) ? ` · ${GOAL_WORDS.mostDays}` : ""}`}{" "}
                      <button type="button" className="quiet-link" onClick={() => unlink(it)}>
                        {GOAL_WORDS.unlink}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <h4 className="peek-sub">To come</h4>
          {toComeNotHabits.length === 0 ? (
            <p>No open to-dos or projects for this goal.</p>
          ) : (
            <ul aria-label="To come" className="strip-list">
              {toComeNotHabits.map((it) => (
                <li key={it.id} className="gv2-feed-row">
                  <ul className="strip-list">
                    <TaskRow item={it} today={today} onTick={tick} onUntick={(id) => void write(() => untickItem(id, today))} crossed={tickedOffToday(it, today)} onMoved={onChanged} />
                  </ul>
                  <button type="button" className="quiet-link gv2-muted" onClick={() => unlink(it)}>
                    {GOAL_WORDS.unlink}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {completed.filter((it) => !isHabit(it)).length > 0 && (
            <>
              <h4 className="peek-sub">Completed</h4>
              <ul aria-label="Completed" className="strip-list">
                {shownDone.filter((it) => !isHabit(it)).map((it) => (
                  <DoneStrip key={it.id} item={it} today={today} onUndo={(id) => void write(() => untickItem(id, today))} />
                ))}
              </ul>
              {shownDone.length < completed.length && (
                <p>
                  <button type="button" className="btn-secondary" onClick={() => setAllDone(true)}>
                    Show all
                  </button>
                </p>
              )}
            </>
          )}
          {(goal.journalLinks ?? []).length > 0 && (
            <ul aria-label={GOAL_WORDS.journalLinks} className="strip-list">
              {goal.journalLinks!.map((l) => {
                const j = journalLine(goal, l, ctx, today);
                return (
                  <li key={l.id} className="strip gv2-journal-row">
                    <Link to="/journal">{j.name}</Link>
                    <span className="gv2-feed-n">{j.right}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="goal-did-heading">
          <h3 className="peek-sec" id="goal-did-heading">
            {GOAL_WORDS.whatIDid}
          </h3>
          <div className="btn-group" role="group" aria-label={GOAL_WORDS.whatIDid}>
            <button type="button" aria-pressed={!recordAll} onClick={() => setRecordAll(false)}>
              {GOAL_WORDS.thisMonthFilter}
            </button>
            <button type="button" aria-pressed={recordAll} onClick={() => setRecordAll(true)}>
              {GOAL_WORDS.allFilter}
            </button>
          </div>
          {shownRecord.length === 0 ? (
            <p>{GOAL_WORDS.whatIDidEmpty}</p>
          ) : (
            shownRecord.map((m) => (
              <div key={m.month} className="gv2-record-month">
                <h4 className="peek-sub">{`${monthName(`${m.month}-01`)} ${m.month.slice(0, 4)}`}</h4>
                <ul className="gv2-record">
                  {m.entries.map((e) => (
                    <li key={e.key}>
                      <span className="gv2-muted">{shortDate(e.on, today)}</span>{" "}
                      <button type="button" className="quiet-link" onClick={() => panel?.open(e.itemId)}>
                        {e.title}
                      </button>
                      {e.note && <p className="gv2-record-note">{e.note}</p>}
                      <PhotoStrip ids={e.photos} />
                      {e.files.length > 0 && <FileList files={e.files} />}
                    </li>
                  ))}
                  {m.habits.map((h) => (
                    <li key={h.itemId}>{GOAL_WORDS.habitTimes(h.title, h.times, monthName(`${m.month}-01`))}</li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </section>

        {!editing && goal.why && (
          <section>
            <h3 className="peek-sec">{GOAL_WORDS.whyItMatters}</h3>
            <div className="goal-peek-box">
              {goal.why.split(/\n+/).filter(Boolean).map((t, n) => (
                <p key={n}>{t}</p>
              ))}
            </div>
          </section>
        )}
        <section>
          <h3 className="peek-sec">{GOAL_WORDS.notes}</h3>
          <PageEditor value={notes.value} onChange={notes.set} onBlur={notes.flush} today={today} maxLength={MAX_GOAL_NOTES} />
          <RestoreCopiesOf table="goals" id={goal.id} today={today} onChanged={onChanged} />
        </section>

        <section aria-labelledby="goal-past-heading">
          <h3 className="peek-sec" id="goal-past-heading">
            {GOAL_WORDS.pastMonths}
          </h3>
          <span className="goal-dots" title={GOAL_WORDS.onTrackIn(history.onTrack)}>
            <span className="goal-dots-row" aria-hidden="true">
              {history.dots.map((d) => (
                <span key={d.month} className={`goal-dot${d.hit ? " on" : ""}${d.now ? " now" : ""}`} />
              ))}
            </span>
            <span className="goal-muted">{GOAL_WORDS.onTrackIn(history.onTrack)}</span>
          </span>
          {past.length > 0 && (
            <ul className="goal-past">
              {past.map((p) => (
                <li key={p.month}>
                  <span>{`${monthName(`${p.month}-01`)} ${p.month.slice(0, 4)}`}</span>
                  <span>
                    {p.hit === null ? `— / ${p.summary.of}` : `${p.summary.n} / ${p.summary.of}`}
                    {goalsIn(goal, p.month).length > 0 && ` · ${goalsIn(goal, p.month).map((m) => m.title).join(", ")}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {linking && (
        <LinkSheet
          goal={goal}
          kind={linking.kind}
          needStep={linking.needStep}
          items={items}
          goals={goals}
          today={today}
          onClose={() => setLinking(null)}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}

/** Edit (design 5.5): title, area, dream, deadline, measure, which Overall, Journal links, why; Type changes it into something else. */
function EditForm({
  goal, fields, setFields, dreams, message, onSubmit,
}: {
  goal: Goal; fields: Fields; setFields: (f: Fields) => void; dreams: readonly Dream[]; message: string; onSubmit: () => void;
}) {
  const f = fields;
  return (
    <form
      className="form-grid"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <label className="form-field form-full">
        <span className="form-label">{GOAL_WORDS.title}</span>
        <input type="text" value={f.title} onChange={(e) => setFields({ ...f, title: e.target.value })} />
      </label>
      <label className="form-field">
        <span className="form-label">{GOAL_WORDS.area}</span>
        <select value={f.areaId} onChange={(e) => setFields({ ...f, areaId: e.target.value as AreaId })}>
          {GOAL_AREAS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      <label className="form-field">
        <span className="form-label">Type</span>
        <select value={f.kind} onChange={(e) => setFields({ ...f, kind: e.target.value as TypeChoice })}>
          <option value="goal">Goal</option>
          <option value="project">Project</option>
          <option value="idea">Idea</option>
          <option value="task">To-do</option>
        </select>
      </label>
      {f.kind !== "idea" && (
        <label className="form-field">
          <span className="form-label">Deadline</span>
          <input type="date" value={f.deadline} onChange={(e) => setFields({ ...f, deadline: e.target.value })} />
        </label>
      )}
      {f.kind === "goal" && (
        <>
          <label className="form-field">
            <span className="form-label">{GOAL_WORDS.dream}</span>
            <select value={f.dreamId} onChange={(e) => setFields({ ...f, dreamId: e.target.value })}>
              <option value="">{GOAL_WORDS.noDream}</option>
              {dreams.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          </label>
          <label className="form-field">
            <span className="form-label">{GOAL_WORDS.measureUnit}</span>
            <input type="text" maxLength={MAX_MEASURE_UNIT} value={f.unit} onChange={(e) => setFields({ ...f, unit: e.target.value })} />
          </label>
          <label className="form-field">
            <span className="form-label">{GOAL_WORDS.measureTarget}</span>
            <input type="number" min={1} value={f.target} onChange={(e) => setFields({ ...f, target: e.target.value })} />
          </label>
          {goal.measure && (
            <div className="form-field form-full gv2-placeholder">
              <button type="button" className="btn-secondary" aria-pressed={goal.measure.hidden ? !f.hidden : f.hidden} onClick={() => setFields({ ...f, hidden: !f.hidden })}>
                {goal.measure.hidden ? GOAL_WORDS.showNumber : GOAL_WORDS.hideNumber}
              </button>
              {f.hidden && !goal.measure.hidden && <p className="gv2-muted">{GOAL_WORDS.hideNumberAsk}</p>}
            </div>
          )}
          <label className="form-field">
            <span className="form-label">{GOAL_WORDS.overallChoice}</span>
            <select value={f.overall} onChange={(e) => setFields({ ...f, overall: e.target.value as OverallKind | "" })}>
              <option value="">{GOAL_WORDS.overallAuto}</option>
              {OVERALL_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k === "steps" ? "Steps" : k === "measure" ? "The number" : GOAL_WORDS.journal[k]}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="form-field form-full gv2-placeholder">
            <legend className="form-label">{GOAL_WORDS.journalLinks}</legend>
            {JOURNAL_LINK_SOURCES.map((s) => (
              <span key={s} className="gv2-link-choice">
                <label className="form-check">
                  <input
                    type="checkbox"
                    checked={f.links[s].on}
                    onChange={(e) => setFields({ ...f, links: { ...f.links, [s]: { ...f.links[s], on: e.target.checked } } })}
                  />
                  {GOAL_WORDS.journal[s]}
                </label>
                {f.links[s].on && !s.startsWith("workbook") && (
                  <select
                    aria-label={`How often: ${GOAL_WORDS.journal[s]}`}
                    value={f.links[s].perWeek}
                    onChange={(e) => setFields({ ...f, links: { ...f.links, [s]: { ...f.links[s], perWeek: e.target.value } } })}
                  >
                    <option value="">{GOAL_WORDS.everyDay}</option>
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>
                        {GOAL_WORDS.perWeek(n)}
                      </option>
                    ))}
                  </select>
                )}
              </span>
            ))}
          </fieldset>
          <label className="form-field form-full">
            <span className="form-label">{GOAL_WORDS.whyItMatters}</span>
            <textarea maxLength={MAX_GOAL_TEXT} value={f.why} onChange={(e) => setFields({ ...f, why: e.target.value })} />
          </label>
        </>
      )}
      {message && <p className="form-message form-full">{message}</p>}
      <input type="hidden" value={goal.id} />
    </form>
  );
}

/** "Update": today's number for a measure. */
function MeasureUpdate({ goal, today, write }: { goal: Goal; today: ISODate; write: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  const [v, setV] = useState("");
  return (
    <form
      className="gv2-measure gv2-placeholder"
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(v);
        if (v.trim() === "" || !Number.isFinite(n) || n < 0) return;
        void write(() => logMeasure(goal.id, n, today)).then((ok) => { if (ok) setV(""); });
      }}
    >
      <input type="number" min={0} aria-label={`${GOAL_WORDS.update}: ${goal.measure!.unit}`} value={v} onChange={(e) => setV(e.target.value)} />
      <button type="submit" className="btn-secondary" disabled={v.trim() === ""}>
        {GOAL_WORDS.update}
      </button>
    </form>
  );
}

/** Every checkpoint (add / edit / remove), with where it stands. */
function Checkpoints({
  goal, views, today, write,
}: { goal: Goal; views: ReturnType<typeof checkpointViews>; today: ISODate; write: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  const [adding, setAdding] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [by, setBy] = useState("");
  const [target, setTarget] = useState("");
  const reset = () => {
    setAdding(false);
    setEditId(null);
    setBy("");
    setTarget("");
  };
  const form = (
    <form
      className="gv2-cp-form gv2-placeholder"
      onSubmit={(e) => {
        e.preventDefault();
        const t = Number(target);
        if (!by || !(t >= 0)) return;
        void write(() => (editId ? updateCheckpoint(goal.id, editId, { by, target: t }) : addCheckpoint(goal.id, { by, target: t }))).then((ok) => { if (ok) reset(); });
      }}
    >
      <input type="number" min={0} aria-label={GOAL_WORDS.measureTarget} value={target} onChange={(e) => setTarget(e.target.value)} />
      <input type="date" aria-label="By" value={by} onChange={(e) => setBy(e.target.value)} />
      <button type="submit">{GOAL_WORDS.save}</button>
      <button type="button" className="btn-secondary" onClick={reset}>
        {GOAL_WORDS.cancel}
      </button>
    </form>
  );
  return (
    <div className="gv2-cps">
      {views.length > 0 && (
        <ul className="gv2-cp-list" aria-label="Checkpoints">
          {views.map((v) => (
            <li key={v.cp.id}>
              {editId === v.cp.id ? (
                form
              ) : (
                <>
                  <span>
                    {v.state === "reached"
                      ? GOAL_WORDS.checkpointReached(v.cp.target, v.on ? shortDate(v.on, today) : null)
                      : v.state === "passed"
                        ? GOAL_WORDS.checkpointPassed(shortDate(v.cp.by, today), v.at, v.cp.target)
                        : GOAL_WORDS.checkpoint(v.cp.target, shortDate(v.cp.by, today), v.toGo)}
                  </span>{" "}
                  <button
                    type="button"
                    className="quiet-link"
                    onClick={() => {
                      setEditId(v.cp.id);
                      setBy(v.cp.by);
                      setTarget(String(v.cp.target));
                    }}
                  >
                    {GOAL_WORDS.edit}
                  </button>{" "}
                  <button type="button" className="quiet-link" onClick={() => void write(() => removeCheckpoint(goal.id, v.cp.id))}>
                    {GOAL_WORDS.remove}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding ? form : (
        <button type="button" className="quiet-link" onClick={() => setAdding(true)}>
          {GOAL_WORDS.addCheckpoint}
        </button>
      )}
    </div>
  );
}

/** If-then plans (design 5.5): every plan as "If … → then I'll …", edited in place, + Add. Unlocked (Esme, 25 Nov). */
function IfThenPlans({ goal, write }: { goal: Goal; write: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  const [editId, setEditId] = useState<string | "new" | null>(null);
  const [iff, setIf] = useState("");
  const [then, setThen] = useState("");
  const plans = goal.ifThen ?? [];
  const start = (id: string | "new", a = "", b = "") => {
    setEditId(id);
    setIf(a);
    setThen(b);
  };
  const form = (
    <form
      className="gv2-ifthen-form"
      onSubmit={(e) => {
        e.preventDefault();
        const id = editId;
        void write(() => (id === "new" ? addIfThen(goal.id, { if: iff, then }) : updateIfThen(goal.id, id!, { if: iff, then }))).then((ok) => { if (ok) setEditId(null); });
      }}
    >
      <input type="text" aria-label={GOAL_WORDS.ifLabel} placeholder={GOAL_WORDS.ifLabel} maxLength={MAX_IF_THEN_TEXT} value={iff} onChange={(e) => setIf(e.target.value)} />
      <input type="text" aria-label={GOAL_WORDS.thenLabel} placeholder={GOAL_WORDS.thenLabel} maxLength={MAX_IF_THEN_TEXT} value={then} onChange={(e) => setThen(e.target.value)} />
      <button type="submit" disabled={!iff.trim() || !then.trim()}>
        {GOAL_WORDS.save}
      </button>
      <button type="button" className="btn-secondary" onClick={() => setEditId(null)}>
        {GOAL_WORDS.cancel}
      </button>
    </form>
  );
  return (
    <section aria-labelledby="goal-ifthen-heading" className="gv2-placeholder">
      <h3 className="peek-sec" id="goal-ifthen-heading">
        {GOAL_WORDS.ifThenHeading}
      </h3>
      <ul className="gv2-ifthen-list">
        {plans.map((p) => (
          <li key={p.id}>
            {editId === p.id ? (
              form
            ) : (
              <>
                <span>{GOAL_WORDS.ifThen(p.if, p.then)}</span>{" "}
                <button type="button" className="quiet-link" onClick={() => start(p.id, p.if, p.then)}>
                  {GOAL_WORDS.edit}
                </button>{" "}
                <button type="button" className="quiet-link" onClick={() => void write(() => removeIfThen(goal.id, p.id))}>
                  {GOAL_WORDS.remove}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {editId === "new" ? form : plans.length < 8 && (
        <button type="button" className="quiet-link" onClick={() => start("new")}>
          {GOAL_WORDS.addIfThen}
        </button>
      )}
    </section>
  );
}
