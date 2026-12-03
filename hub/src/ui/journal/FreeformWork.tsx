import { Fragment, useState, useSyncExternalStore } from "react";
import { isClaudeFreeformId } from "../../inbox/drop";
import { inboxRunner } from "../../inbox/runner";
import { addFreeform, deleteFreeform, editFreeform, type ExerciseResponse } from "../../data/repo";
import type { ISODate } from "../../domain/types";
import type { JournalKey } from "../../journal/crypto";
import {
  cleanTitle, dayLabel, freeformDays, freeformLines, freeformReady, MAX_FREEFORM_TEXT, MAX_FREEFORM_TITLE,
} from "../../journal/freeform";
import { PrivateDayTick } from "../together/PrivateDayTick";
import { AutoGrowTextarea } from "../useAutoGrow";
import { FREEFORM_WORDS as W } from "./freeformWording";
import { ALSO_SUBMITTED, EARLIER_VERSION, UNSENT_DRAFT, whenWritten } from "./ResponseView";

// Freeform work on the Mental health exercise tab (journal/freeform.ts): her own work for today
// or one of the 7 days before it, with a title and her words. Nothing is saved until Save; a save
// that fails says so and keeps everything she typed. LOOK: no new styling: the tab's own boxed
// card, the forms' labelled fields, the answer box, buttons and quiet links. Placement and wording
// are provisional (freeformWording.ts).

interface Fields {
  date: ISODate;
  title: string;
  text: string;
}

/**
 * What she is typing in the add form, kept in memory only (never stored) while the form is open,
 * so leaving the tab and coming back doesn't lose it. Gone on Save, on Cancel, or on reload.
 */
let addDraft: Fields | null = null;
/** Tests only: start with no add form open. */
export const forgetFreeformDraft = (): void => void (addDraft = null);

/**
 * The form: the day (adding only), the title and her words. `original`: what was there when it
 * opened (Cancel asks first when anything differs from it).
 */
function FreeformForm({
  jk, today, initial, original, chooseDay, onChange, onSave, onCancel,
}: {
  /** For an earlier day's private tick (privacy review, 1 Dec 2026). */
  jk: JournalKey;
  today: ISODate;
  initial: Fields;
  original: Pick<Fields, "title" | "text">;
  chooseDay: boolean;
  onChange?: (f: Fields) => void;
  onSave: (f: Fields) => Promise<void>;
  onCancel: () => void;
}) {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false);
  const set = (p: Partial<Fields>) => {
    const next = { ...f, ...p };
    setF(next);
    onChange?.(next);
  };
  const ready = freeformReady(f.title, f.text);
  const changed = f.title !== original.title || f.text !== original.text;

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    setProblem("");
    try {
      await onSave(f);
    } catch {
      setProblem(W.saveProblem); // everything she typed stays in the form
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="exercise-response-wrap"
      aria-label={W.form}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {chooseDay && (
        <label className="form-field">
          <span className="form-label">{W.day}</span>
          <select value={f.date} disabled={busy} onChange={(e) => set({ date: e.target.value as ISODate })}>
            {freeformDays(today).map((d) => (
              <option key={d} value={d}>
                {dayLabel(d, today)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="form-field">
        <span className="form-label">{W.title}</span>
        <input type="text" value={f.title} onChange={(e) => set({ title: e.target.value })} />
      </label>
      {cleanTitle(f.title).length > MAX_FREEFORM_TITLE && <p className="journal-muted">{W.titleTooLong}</p>}
      <label className="form-field">
        <span className="form-label">{W.text}</span>
        <AutoGrowTextarea className="journal-answer exercise-response" rows={6} value={f.text} onChange={(e) => set({ text: e.target.value })} />
      </label>
      {f.text.length > MAX_FREEFORM_TEXT && <p className="journal-muted">{W.textTooLong}</p>}
      {/* An earlier day has no tick on the tab (its tick is today's): that day's own private tick
          here, so back-dated work can be kept from Together where it is written (privacy review,
          1 Dec 2026). Saved at once, like every private tick. Placement provisional. */}
      {f.date !== today && (
        <PrivateDayTick key={f.date} jk={jk} date={f.date} part="exercise" label={W.privateTick(dayLabel(f.date, today))} />
      )}
      {asking ? (
        <div className="btn-group">
          <p>{W.discardQuestion}</p>
          <button type="button" onClick={onCancel}>
            {W.discard}
          </button>
          <button type="button" className="btn-secondary" onClick={() => setAsking(false)}>
            {W.keepWriting}
          </button>
        </div>
      ) : (
        <div className="btn-group">
          <button type="submit" disabled={busy || !ready}>
            {W.save}
          </button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => (changed ? setAsking(true) : onCancel())}>
            {W.cancel}
          </button>
        </div>
      )}
      {problem && <p role="alert">{problem}</p>}
    </form>
  );
}

/**
 * "+ Freeform work" and, once pressed, the form in the tab's boxed card. `todayId`: today's card
 * (so a first mark for today keeps it as today's card), when there is one.
 */
export function FreeformAdd({ jk, today, deviceId, todayId }: { jk: JournalKey; today: ISODate; deviceId: string; todayId?: string }) {
  const [open, setOpen] = useState(addDraft !== null);
  const [saved, setSaved] = useState("");
  if (!open) {
    return (
      <>
        {saved && (
          <p className="journal-muted" role="status">
            {saved}
          </p>
        )}
        <div className="btn-group">
          <button
            type="button"
            className="quiet-link"
            onClick={() => {
              setSaved("");
              setOpen(true);
            }}
          >
            {W.add}
          </button>
        </div>
      </>
    );
  }
  const kept = addDraft;
  const start: Fields = kept && freeformDays(today).includes(kept.date) ? kept : { date: today, title: kept?.title ?? "", text: kept?.text ?? "" };
  return (
    <div className="exercise-card exercise-boxed">
      <FreeformForm
        jk={jk}
        today={today}
        initial={start}
        original={{ title: "", text: "" }}
        chooseDay
        onChange={(f) => void (addDraft = f)}
        onCancel={() => {
          addDraft = null;
          setOpen(false);
        }}
        onSave={async (f) => {
          await addFreeform(jk, f.date, deviceId, f.title, f.text, f.date === today ? todayId : undefined);
          addDraft = null;
          setSaved(W.saved(dayLabel(f.date, today)));
          setOpen(false);
        }}
      />
    </div>
  );
}

/**
 * Entries Claude sent through the inbox that couldn't be added (inbox/filer.ts): they are kept on
 * the server, never lost; this says so, and why, under the add control. Nothing when there are none.
 * Placement, wording and look provisional (placeholder).
 */
export function InboxProblems({ today }: { today: ISODate }) {
  const state = useSyncExternalStore(inboxRunner.subscribe, inboxRunner.getState);
  if (state?.kind !== "ok" || state.invalid.length === 0) return null;
  const sent = (at: number) => {
    const d = new Date(at);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` as ISODate;
    return dayLabel(iso, today);
  };
  return (
    <div className="inbox-problems" role="status">
      <p>{W.inboxProblems(state.invalid.length)}</p>
      {state.invalid.map((d) => (
        <p key={d.id} className="journal-muted">
          {W.inboxProblem(d.reason, sent(d.sentAt))}
        </p>
      ))}
    </div>
  );
}

/** Her words read back: every line break kept, `**bold**` shown bold (never the stars). */
export function FreeformText({ text }: { text: string }) {
  return (
    <p className="journal-past-answer">
      {freeformLines(text).map((l, i) => (
        <Fragment key={i}>
          {i > 0 && "\n"}
          {l.bullet && "• "}
          {l.runs.map((r, j) => (r.bold ? <b key={j}>{r.text}</b> : <Fragment key={j}>{r.text}</Fragment>))}
        </Fragment>
      ))}
    </p>
  );
}

/**
 * One freeform entry opened (Past exercises, Read back): her words, Edit and Delete (Delete asks
 * first), then any other version, under the same lines as an answer's (ResponseView.OtherVersions).
 * Without `jk` and `deviceId` it is read-only.
 */
export function FreeformEntry({
  entry, today, jk, deviceId, todayId,
}: {
  entry: ExerciseResponse;
  today: ISODate;
  jk?: JournalKey;
  deviceId?: string;
  todayId?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  if (editing && jk && deviceId) {
    const was = { title: entry.theme, text: entry.text };
    return (
      <FreeformForm
        jk={jk}
        today={today}
        initial={{ date: entry.date, ...was }}
        original={was}
        chooseDay={false}
        onCancel={() => setEditing(false)}
        onSave={async (f) => {
          await editFreeform(jk, entry.date, deviceId, entry.id, f.title, f.text, entry.date === today ? todayId : undefined);
          setEditing(false);
        }}
      />
    );
  }
  async function remove() {
    if (!jk || !deviceId) return;
    setBusy(true);
    setProblem("");
    try {
      await deleteFreeform(jk, entry.date, deviceId, entry.id, entry.theme);
    } catch {
      setProblem(W.deleteProblem);
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }
  return (
    <>
      {/* Claude added it (the inbox): provisional wording and look (placeholder). */}
      {isClaudeFreeformId(entry.id) && <p className="inbox-added-by">{W.addedByClaude}</p>}
      <FreeformText text={entry.text} />
      {jk && deviceId && (asking ? (
        <div className="btn-group">
          <p>{W.deleteQuestion}</p>
          <button type="button" disabled={busy} onClick={() => void remove()}>
            {W.deleteYes}
          </button>
          <button type="button" className="btn-secondary" onClick={() => setAsking(false)}>
            {W.deleteNo}
          </button>
        </div>
      ) : (
        <div className="btn-group">
          <button type="button" className="quiet-link" onClick={() => setEditing(true)}>
            {W.edit}
          </button>
          <button type="button" className="quiet-link" onClick={() => setAsking(true)}>
            {W.delete}
          </button>
        </div>
      ))}
      {problem && <p role="alert">{problem}</p>}
      {entry.others.map((o, i) => (
        <div key={i}>
          <p className="journal-muted">{`${o.earlier ? EARLIER_VERSION : o.submitted ? ALSO_SUBMITTED : UNSENT_DRAFT} · ${whenWritten(o.at)}`}</p>
          <FreeformText text={o.text} />
        </div>
      ))}
    </>
  );
}
