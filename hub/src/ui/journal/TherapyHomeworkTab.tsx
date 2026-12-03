import { liveQuery } from "dexie";
import { createContext, useContext, useEffect, useState } from "react";
import { db } from "../../data/db";
import {
  listTherapySessions, readQuickDraft, readTherapySession, removeTherapyVersion, saveQuickDraft, saveTherapySession, type FormDay, type TherapyFields,
} from "../../data/repo";
import { AUTOSAVE_MS, useDraft } from "../useDraft";
import type { ISODate } from "../../domain/types";
import { addDays } from "../../domain/dates";
import type { JournalKey } from "../../journal/crypto";
import { dayLabel } from "../../journal/freeform";
import {
  byDay, carriedCopies, carriedIds, currentSession, doneToday, itemFilled, itemTitle, MAX_THERAPY_ITEMS, MAX_THERAPY_TEXT,
  MAX_THERAPY_TITLE, newItem, nextSession, quickSplit, sessionDays, sessionThisWeek, shortDay, THERAPY_RULES, therapyFields, toCarry,
  type SessionLike, type TherapyItem,
} from "../../journal/therapy";
import { PrivateDayTick } from "../together/PrivateDayTick";
import { TOGETHER_META } from "../../together/store";
import { LOADING_LINE } from "./bits";
import { FormBox, NoteBox, useForm, type FormSpec } from "./RoutineForms";
import { THERAPY_WORDS as W } from "./therapyWording";
import "./routine.css";
import "./therapy.css";

// Therapy homework (Esme, 1 Dec 2026): its own Journal tab. After a session she adds
// "Session · <date>" and its homework; during the week she ticks items done and notes how they
// went. This week's session on top, past weeks below (read, and editable). No red, no "overdue",
// no streaks. PLACEHOLDER look and placement (magenta, the system font, no easing): only the
// journal's own pieces are reused (the daily log's box, its note boxes, the private tick); nothing
// new here is a design choice.
//
// Airtight like the weekly review (RoutineForms' FormBox): saved sealed as she types, shown again
// after a reload, a version per device, nothing ever cleared silently. What goes to Together:
// together/journalNotes.ts (everything, unless the day is ticked private).

/** What a session's boxes need besides its items: its day, the week around it, what can be carried. */
interface SessionInfo {
  date: ISODate;
  today: ISODate;
  next: ISODate | null;
  /** The session before's items that can be carried over into this one (only offered on top). */
  carry: TherapyItem[];
  carryFrom: ISODate | null;
  /** Items carried over into a later session, and that session's day. */
  carried: Map<string, ISODate>;
  /** Every item's session day (for "Carried over from"). */
  origin: Map<string, ISODate>;
}
const SessionCtx = createContext<SessionInfo | null>(null);

const THERAPY_SPEC: FormSpec<TherapyFields> = {
  rules: THERAPY_RULES,
  normalise: therapyFields,
  save: saveTherapySession,
  remove: removeTherapyVersion,
  Fields: ItemBoxes,
  View: SessionView,
  doneTitle: W.tab,
  noDone: true,
};

type Session = { date: ISODate } & FormDay<TherapyFields>;
const filledOnly = (list: Session[]): SessionLike[] => list.map((s) => ({ date: s.date, items: s.fields.items.filter(itemFilled) }));

export function TherapyHomeworkTab({ jk, today, deviceId }: { jk: JournalKey; today: ISODate; deviceId: string }) {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  // A session she just added (or is filling in): shown on top until she leaves the tab.
  const [adding, setAdding] = useState<ISODate | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    const sub = liveQuery(() => listTherapySessions(jk)).subscribe({ next: setSessions, error: () => setSessions([]) });
    return () => sub.unsubscribe();
  }, [jk]);
  if (!sessions) {
    return (
      <section className="routine-placeholder" aria-label={W.tab}>
        <p className="journal-muted" role="status">
          {LOADING_LINE}
        </p>
      </section>
    );
  }
  const like = filledOnly(sessions);
  const top = adding ?? currentSession(like, today)?.date ?? null;
  const info = (date: ISODate, withCarry: boolean): SessionInfo => {
    const carry = withCarry ? toCarry(like, date) : [];
    const before = like.filter((s) => s.date < date).sort((a, b) => b.date.localeCompare(a.date))[0];
    return {
      date, today, next: nextSession(like, date), carry, carryFrom: carry.length ? (before?.date ?? null) : null, carried: carriedIds(like),
      origin: new Map(like.flatMap((s) => s.items.map((i) => [i.id, s.date] as const))),
    };
  };
  const past = sessions.filter((s) => s.date !== top);
  // No session this week: the quick entry opens by itself (Esme, 1 Dec 2026), above last week's.
  const quick = picking || (!adding && !sessionThisWeek(like, today));
  return (
    <>
      <section className="routine-placeholder" aria-label={W.tab}>
        <h3>{W.tab}</h3>
        <p className="journal-muted">{W.intro}</p>
        {quick && (
          <QuickEntry
            jk={jk}
            deviceId={deviceId}
            today={today}
            onSaved={(d, more) => {
              setAdding(d);
              setPicking(more); // lines left over stay open in the box
            }}
            onCancel={picking ? () => setPicking(false) : undefined}
          />
        )}
        {top && <SessionCard key={top} jk={jk} deviceId={deviceId} info={info(top, true)} top />}
        {!quick && (
          <button type="button" className="btn-secondary" onClick={() => setPicking(true)}>
            {W.addSession}
          </button>
        )}
      </section>
      <section className="routine-placeholder" aria-label={W.past}>
        <h3>{W.past}</h3>
        {past.length === 0 ? (
          <p className="journal-muted">{W.pastEmpty}</p>
        ) : (
          <ul className="routine-past">
            {past.map((s) => (
              <li key={s.date}>
                <PastSession jk={jk} deviceId={deviceId} session={s} info={info(s.date, false)} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

/**
 * The quick entry (Esme, 1 Dec 2026: homework every Monday and Tuesday): the session's day (today
 * first, or one of the 7 days before) and one box where each line is one item, so a pasted list
 * works. Nothing is saved until Save; a failed save keeps every word. Items go after any already in
 * that day's session.
 */
function QuickEntry(props: { jk: JournalKey; deviceId: string; today: ISODate; onSaved: (d: ISODate, more: boolean) => void; onCancel?: () => void }) {
  // What she typed and didn't save yet comes back first (re-review R2), so nothing is typed before it.
  const [stored, setStored] = useState<string | null>(null);
  const { jk, today } = props;
  useEffect(() => {
    let live = true;
    const start = (d: { day: ISODate; text: string } | null) =>
      live && setStored(JSON.stringify({ day: d && sessionDays(today).includes(d.day) ? d.day : today, text: d?.text ?? "" }));
    void readQuickDraft(jk).then(start, () => start(null));
    return () => {
      live = false;
    };
  }, [jk, today]);
  if (stored === null) return null;
  return <QuickEntryBox {...props} stored={stored} />;
}

/** The box itself: saved sealed on this device as she types (a pause, leaving the box, hiding the app). */
function QuickEntryBox({
  jk, deviceId, today, onSaved, onCancel, stored,
}: { jk: JournalKey; deviceId: string; today: ISODate; onSaved: (d: ISODate, more: boolean) => void; onCancel?: () => void; stored: string }) {
  const draft = useDraft(stored, (t) => saveQuickDraft(jk, JSON.parse(t) as { day: ISODate; text: string }), AUTOSAVE_MS);
  const { day, text } = JSON.parse(draft.value) as { day: ISODate; text: string };
  const put = (next: { day?: ISODate; text?: string }, now = false) => {
    draft.set(JSON.stringify({ day, text, ...next }));
    if (now) draft.flush();
  };
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const ready = quickSplit(text, MAX_THERAPY_ITEMS).items.length > 0;
  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    setProblem("");
    try {
      const shown = await readTherapySession(jk, day);
      const { items, rest } = quickSplit(text, MAX_THERAPY_ITEMS - shown.fields.items.length);
      if (items.length === 0) {
        setProblem(W.tooMany);
        return;
      }
      await saveTherapySession(jk, deviceId, { items: [...shown.fields.items, ...items] }, { date: day, seen: [...shown.seen], submittedAt: null });
      // What didn't fit stays in the box (never dropped); with nothing left, the draft is cleared.
      put({ text: rest }, true);
      if (rest) setProblem(quickSplit(rest, MAX_THERAPY_ITEMS).items.length > 0 ? W.restKept : W.restTooLong);
      onSaved(day, rest !== "");
    } catch {
      setProblem(W.saveProblem); // everything typed stays in the box
    } finally {
      setBusy(false);
    }
  }
  return (
    <div role="group" aria-label={W.quickHeading} className="therapy-session">
      <h4>{W.quickHeading}</h4>
      <label className="form-field">
        <span className="form-label">{W.sessionDay}</span>
        <select value={day} onChange={(e) => put({ day: e.target.value }, true)}>
          {sessionDays(today).map((d) => (
            <option key={d} value={d}>
              {dayLabel(d, today)}
            </option>
          ))}
        </select>
      </label>
      <label className="form-field">
        <span className="form-label">{W.quickLines}</span>
        <textarea rows={6} value={text} onChange={(e) => put({ text: e.target.value })} onBlur={draft.flush} />
      </label>
      <div className="form-actions">
        <button type="button" disabled={!ready || busy} onClick={() => void save()}>
          {W.quickSave}
        </button>
        {onCancel && (
          <button type="button" className="btn-secondary" onClick={onCancel}>
            {W.cancel}
          </button>
        )}
      </div>
      {problem && <p role={problem === W.saveProblem ? "alert" : "status"}>{problem}</p>}
    </div>
  );
}

/** One session: its heading, its box (saved as she types), and that day's private tick (and today's, on top). */
function SessionCard({ jk, deviceId, info, top = false }: { jk: JournalKey; deviceId: string; info: SessionInfo; top?: boolean }) {
  const day = useForm(() => readTherapySession(jk, info.date), [jk, info.date]);
  const together = useTogetherKnown();
  return (
    <div className="therapy-session">
      <h4>{W.session(shortDay(info.date))}</h4>
      {day && day.unreadable > 0 && <p className="journal-muted">{W.unreadable}</p>}
      {day && day.fields.deleted && day.others.length > 0 && <p>{W.deletedWithOther}</p>}
      <SessionCtx.Provider value={info}>
        {day && <FormBox key={info.date} jk={jk} deviceId={deviceId} day={day} newDate={info.date} spec={THERAPY_SPEC} />}
      </SessionCtx.Provider>
      <PrivateDayTick jk={jk} date={info.date} part="exercise" label={W.privateDay(dayLabel(info.date, info.today))} />
      {top && info.date !== info.today && <PrivateDayTick jk={jk} date={info.today} part="exercise" label={W.privateDay("Today")} />}
      {together && <p className="journal-muted">{W.togetherLine}</p>}
    </div>
  );
}

/** Together is in use here (signed in, or a private tick saved on any device), as PrivateDayTick tells. */
function useTogetherKnown(): boolean {
  const [known, setKnown] = useState(false);
  useEffect(() => {
    const sub = liveQuery(async () => !!(await db.syncMeta.get(TOGETHER_META)) || (await db.journal.where("kind").equals("share").count()) > 0).subscribe({
      next: setKnown,
      error: () => undefined,
    });
    return () => sub.unsubscribe();
  }, []);
  return known;
}

/** A past week: read, with Edit opening its box (history is never locked). */
function PastSession({ jk, deviceId, session, info }: { jk: JournalKey; deviceId: string; session: Session; info: SessionInfo }) {
  const [editing, setEditing] = useState(false);
  return (
    <details className="routine-placeholder routine-readback" open={editing || undefined}>
      <summary>{W.session(shortDay(session.date))}</summary>
      {editing ? (
        <>
          <SessionCard jk={jk} deviceId={deviceId} info={info} />
          <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>
            {W.doneEditing}
          </button>
        </>
      ) : (
        <>
          <SessionCtx.Provider value={info}>
            <SessionView fields={session.fields} />
          </SessionCtx.Provider>
          {session.unreadable > 0 && <p className="journal-muted">{W.unreadable}</p>}
          {session.others.map((o) => (
            <div key={o.id} className="routine-other">
              <SessionCtx.Provider value={info}>
                <SessionView fields={o.fields} />
              </SessionCtx.Provider>
            </div>
          ))}
          <button type="button" className="btn-secondary" onClick={() => setEditing(true)}>
            {W.edit}
          </button>
        </>
      )}
    </details>
  );
}

/** An item's status, read-only: done on its day, carried over, or not done yet (never "late"). */
function statusLine(i: TherapyItem, info: SessionInfo | null): string {
  if (i.done) return W.doneOn(shortDay(i.done));
  const moved = info?.carried.get(i.id);
  return moved ? W.carriedTo(shortDay(moved)) : W.notDoneYet;
}

/** A session's homework, read-only. */
export function SessionView({ fields }: { fields: TherapyFields }) {
  const info = useContext(SessionCtx);
  const items = fields.items.filter(itemFilled);
  return (
    <ol className="journal-answers routine-answers">
      {items.map((i) => (
        <li key={i.id} className="therapy-item">
          <p className="journal-q">{itemTitle(i)}</p>
          {i.details.trim() !== "" && <p className="journal-past-answer routine-note">{i.details}</p>}
          <p className="journal-muted">
            {info ? `${W.byLine(shortDay(byDay(i, info.date, info.next)))} · ` : ""}
            {statusLine(i, info)}
          </p>
          {i.note.trim() !== "" && (
            <>
              <p className="journal-q routine-sub">{W.note}</p>
              <p className="journal-past-answer routine-note">{i.note}</p>
            </>
          )}
        </li>
      ))}
    </ol>
  );
}

/** The session's items, each saved as she types (a tick saved at once). */
function ItemBoxes({ value, set, flush }: { value: TherapyFields; set: (f: TherapyFields, now?: boolean) => void; flush: () => void }) {
  const info = useContext(SessionCtx);
  const [asking, setAsking] = useState<string | null>(null);
  if (!info) return null;
  const put = (id: string, patch: Partial<TherapyItem>, now = false) =>
    set({ items: value.items.map((x) => (x.id === id ? { ...x, ...patch } : x)) }, now);
  const full = value.items.length >= MAX_THERAPY_ITEMS;
  // Never carried twice (a second tap before the list is read again).
  const already = new Set(value.items.map((i) => i.from).filter(Boolean));
  const carry = info.carry.filter((i) => !already.has(i.id)).slice(0, MAX_THERAPY_ITEMS - value.items.length);
  const defaultBy = shortDay(byDay(newItem(), info.date, info.next));
  const byChoices = Array.from({ length: 14 }, (_, k) => addDays(info.date, k + 1));
  return (
    <>
      {carry.length > 0 && info.carryFrom && (
        <button type="button" className="btn-secondary" onClick={() => set({ items: [...value.items, ...carriedCopies(carry)] }, true)}>
          {W.carryOver(carry.length, shortDay(info.carryFrom))}
        </button>
      )}
      {value.items.map((i) => (
        <fieldset key={i.id} className="therapy-item">
          <legend className="visually-hidden">{itemTitle(i) || W.title}</legend>
          <label className="form-check">
            <input type="checkbox" checked={i.done !== null} aria-label={W.doneTick(itemTitle(i))} onChange={(e) => put(i.id, { done: e.target.checked ? doneToday() : null }, true)} />{" "}
            {i.done ? W.doneOn(shortDay(i.done)) : W.notDoneYet}
          </label>
          {i.from && info.origin.has(i.from) && <p className="journal-muted">{W.carriedFrom(shortDay(info.origin.get(i.from)!))}</p>}
          <label className="form-field">
            <span className="form-label">{W.title}</span>
            <input type="text" maxLength={MAX_THERAPY_TITLE} value={i.title} onChange={(e) => put(i.id, { title: e.target.value })} onBlur={flush} />
          </label>
          <NoteBox label={W.details} value={i.details} max={MAX_THERAPY_TEXT} onChange={(t) => put(i.id, { details: t })} onBlur={flush} />
          <label className="form-field">
            <span className="form-label">{W.by}</span>
            <select value={i.by ?? ""} onChange={(e) => put(i.id, { by: e.target.value || null }, true)}>
              <option value="">{W.byNextSession(defaultBy)}</option>
              {[...new Set([...byChoices, ...(i.by ? [i.by] : [])])].sort().map((d) => (
                <option key={d} value={d}>
                  {shortDay(d)}
                </option>
              ))}
            </select>
          </label>
          <NoteBox label={W.note} value={i.note} max={MAX_THERAPY_TEXT} onChange={(t) => put(i.id, { note: t, noteOn: doneToday() })} onBlur={flush} />
          {asking === i.id ? (
            <div role="group" aria-label={W.removeItemAsk}>
              <p>{W.removeItemAsk}</p>
              <button
                type="button"
                onClick={() => {
                  set({ items: value.items.filter((x) => x.id !== i.id) }, true);
                  setAsking(null);
                }}
              >
                {W.removeItemYes}
              </button>
              <button type="button" className="btn-secondary" onClick={() => setAsking(null)}>
                {W.removeItemNo}
              </button>
            </div>
          ) : (
            <button type="button" className="btn-secondary" onClick={() => setAsking(i.id)}>
              {W.removeItem}
            </button>
          )}
        </fieldset>
      ))}
      <button type="button" className="btn-secondary" disabled={full} onClick={() => set({ items: [...value.items, newItem()] })}>
        {W.addItem}
      </button>
      {full && <p className="journal-muted">{W.tooMany}</p>}
      {value.items.some(itemFilled) &&
        (asking === "session" ? (
          <div role="group" aria-label={W.deleteSessionAsk}>
            <p>{W.deleteSessionAsk}</p>
            <button
              type="button"
              onClick={() => {
                // A real deletion (a tombstone): another device's older version can't bring it back by itself.
                set({ items: [], deleted: true }, true);
                setAsking(null);
              }}
            >
              {W.deleteSessionYes}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setAsking(null)}>
              {W.deleteSessionNo}
            </button>
          </div>
        ) : (
          <button type="button" className="btn-secondary" onClick={() => setAsking("session")}>
            {W.deleteSession}
          </button>
        ))}
    </>
  );
}
