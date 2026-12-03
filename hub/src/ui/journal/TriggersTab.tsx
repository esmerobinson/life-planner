import { liveQuery } from "dexie";
import { useEffect, useRef, useState } from "react";
import { Link, useInRouterContext, useLocation, useNavigate } from "react-router-dom";
import { db } from "../../data/db";
import {
  deleteTrigger, listTriggers, newTriggerId, removeTriggerVersion, saveTrigger, triggerShows, type TriggerSession, type TriggerView,
} from "../../data/repo";
import { ownDevices } from "../../data/deviceIds";
import { mondayOf, todayISO } from "../../domain/dates";
import type { ISODate } from "../../domain/types";
import type { JournalKey } from "../../journal/crypto";
import type { FormVersion } from "../../journal/routine";
import {
  BODY_SENSATIONS, byWeek, CHAIN_STEPS, countInWeek, dayOfWhen, fromLocalInput, MAX_BODY_NOTE, MAX_TRIGGER_LONG, MAX_TRIGGER_TEXT, newTrigger,
  shortDay, timeOf, toLocalInput, triggerFields, triggerFilled, triggerTitle, wasFight, type ChainStep, type TriggerFields,
} from "../../journal/triggers";
import { TOGETHER_META } from "../../together/store";
import { PrivateDayTick } from "../together/PrivateDayTick";
import { AUTOSAVE_MS, useDraft } from "../useDraft";
import { LOADING_LINE } from "./bits";
import { NoteBox, OptionButtons, OtherVersions } from "./RoutineForms";
import { tabPath } from "./tabs";
import { TRIGGER_WORDS as W } from "./triggerWording";
import "./routine.css";
import "./triggers.css";

// Triggers (Esme, 14 Nov and 1 Dec 2026): its own Journal tab. PLACEHOLDER look and placement
// (magenta, the system font, no easing): nothing here is a design choice.
//
// A quick log first: "Log a trigger" (here, at the Journal's top and on Home) opens a new entry with
// the moment set to now; only the trigger is needed. "Did it become a fight?" Yes opens what
// happened, the chain analysis and the body. Saved sealed as she types (each entry its own versions,
// journal/triggers.ts), shown again after a reload; Done only closes the box. Past entries by week,
// this week first. No red, no counts of days, no streaks.

const INTENSITIES = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"] as const;
const INTENSITY_NAMES = Object.fromEntries(INTENSITIES.map((n) => [n, n])) as Record<(typeof INTENSITIES)[number], string>;
const YES_NO = ["yes", "no"] as const;

/** Whether the fight's boxes show: Yes, or they hold words (her words are never hidden). */
const fightOpen = (f: TriggerFields) =>
  wasFight(f) || [f.happened, f.bodyNote, ...CHAIN_STEPS.map((s) => f.chain[s])].some((t) => t.trim() !== "") || f.body.length > 0;

/** Together is in use here: signed in on this device, or a private tick saved on any device. */
function useTogetherKnown(): boolean {
  const [known, setKnown] = useState(false);
  useEffect(() => {
    const sub = liveQuery(async () => !!(await db.syncMeta.get(TOGETHER_META)) || (await db.journal.where("kind").equals("share").count()) > 0).subscribe({
      next: setKnown,
      error: () => setKnown(false),
    });
    return () => sub.unsubscribe();
  }, []);
  return known;
}

/**
 * The tab: the quick log on top, then every entry by week (this week open, earlier weeks folded).
 * `?log=1` (Home's and the Journal's "Log a trigger") opens a new entry at once.
 */
export function TriggersTab({ jk, today, deviceId }: { jk: JournalKey; today: ISODate; deviceId: string }) {
  const [entries, setEntries] = useState<TriggerView[] | null>(null);
  const [fresh, setFresh] = useState<{ tid: string; when: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const known = useTogetherKnown();
  useEffect(() => {
    const sub = liveQuery(() => listTriggers(jk)).subscribe({ next: setEntries, error: () => setEntries([]) });
    return () => sub.unsubscribe();
  }, [jk]);
  const start = () => {
    const now = Date.now();
    setFresh({ tid: newTriggerId(todayISO(new Date(now))), when: now });
  };
  // Opened by a "Log a trigger" link: a new entry at once, and the address put back (a reload never opens another).
  useEffect(() => {
    if (new URLSearchParams(location.search).get("log") !== "1") return;
    if (!fresh) start();
    navigate(tabPath("triggers"), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  const listed = (entries ?? []).filter((e) => e.tid !== fresh?.tid);
  const thisWeek = mondayOf(today);
  return (
    <>
      <section className="routine-placeholder trigger-placeholder" aria-label={W.tab}>
        <h3>{W.tab}</h3>
        <p className="journal-muted">{W.intro}</p>
        {fresh ? (
          <TriggerBox
            key={fresh.tid} jk={jk} deviceId={deviceId} tid={fresh.tid} startWhen={fresh.when} today={today} heading={W.newHeading}
            view={entries?.find((e) => e.tid === fresh.tid)} onClose={() => setFresh(null)}
          />
        ) : (
          <button type="button" className="trigger-log" onClick={start}>
            {W.log}
          </button>
        )}
        {known && <p className="journal-muted">{W.togetherLine}</p>}
      </section>
      <section className="routine-placeholder trigger-placeholder" aria-label={W.past}>
        {entries === null ? (
          <p className="journal-muted" role="status">
            {LOADING_LINE}
          </p>
        ) : listed.length === 0 ? (
          <p className="journal-muted">{W.empty}</p>
        ) : (
          byWeek(listed).map(({ week, entries: list }) => {
            const body = (
              <ul className="trigger-list">
                {list.map((e) => (
                  <li key={e.tid}>
                    {open === e.tid && !e.deleted ? (
                      <TriggerBox jk={jk} deviceId={deviceId} tid={e.tid} today={today} view={e} onClose={() => setOpen(null)} />
                    ) : (
                      <TriggerEntryView jk={jk} deviceId={deviceId} view={e} onEdit={() => setOpen(e.tid)} />
                    )}
                  </li>
                ))}
              </ul>
            );
            const n = countInWeek(list.filter(triggerShows), week);
            const title = week === thisWeek ? W.thisWeek : W.weekOf(shortDay(week));
            return week === thisWeek ? (
              <div key={week} className="trigger-week">
                <h4>{title}</h4>
                {body}
              </div>
            ) : (
              <details key={week} className="trigger-week">
                <summary>{`${title} · ${n}`}</summary>
                {body}
              </details>
            );
          })
        )}
      </section>
    </>
  );
}

/** A collapsed entry: its day, time and trigger; opens to read, with Edit. */
function TriggerEntryView({ jk, deviceId, view, onEdit }: { jk: JournalKey; deviceId: string; view: TriggerView; onEdit: () => void }) {
  if (view.deleted) return <DeletedEntry jk={jk} deviceId={deviceId} view={view} />;
  if (!triggerShows(view)) return <p className="journal-muted">{W.cantOpen}</p>;
  const f = view.fields;
  return (
    <details className="trigger-entry">
      <summary>{`${W.line(shortDay(view.day), timeOf(f.when))} · ${triggerTitle(f) || W.untitled}`}</summary>
      <TriggerRead fields={f} />
      {view.unreadable > 0 && <p className="journal-muted">{W.cantOpen}</p>}
      {view.others.length > 0 && <p className="journal-muted">{W.othersLine}</p>}
      <button type="button" className="btn-secondary" onClick={onEdit}>
        {W.edit}
      </button>
    </details>
  );
}

/** Deleted on one device, with another device's version still here: she chooses. */
function DeletedEntry({ jk, deviceId, view }: { jk: JournalKey; deviceId: string; view: TriggerView }) {
  const [problem, setProblem] = useState("");
  const [ids, setIds] = useState<string[]>([deviceId]);
  useEffect(() => {
    let live = true;
    void ownDevices(deviceId).then((o) => live && setIds([deviceId, o.current, ...o.former]), () => undefined);
    return () => {
      live = false;
    };
  }, [deviceId]);
  const run = (op: Promise<unknown>) => op.then(() => setProblem(""), () => setProblem(W.saveProblem));
  return (
    <div className="trigger-entry">
      <p>{W.deletedOthers}</p>
      <OtherVersions
        versions={view.others}
        mine={(d) => ids.includes(d)}
        View={TriggerRead}
        onUse={(v) => void run(saveTrigger(jk, deviceId, { tid: view.tid, seen: [...v.seen], settled: [...view.seen] }, v.fields))}
        onRemove={(v) => run(removeTriggerVersion(jk, deviceId, view.tid, v))}
      />
      {problem && <p role="alert">{problem}</p>}
    </div>
  );
}

/** An entry, read-only: each part she filled in. */
export function TriggerRead({ fields }: { fields: TriggerFields }) {
  const f = fields;
  const facts = [f.intensity !== null ? W.intensityLine(f.intensity) : "", f.fight ? W.fightLine[f.fight] : ""].filter((x) => x !== "");
  const row = (label: string, text: string) =>
    text.trim() !== "" && (
      <div key={label}>
        <p className="journal-q routine-sub">{label}</p>
        <p className="journal-past-answer routine-note">{text}</p>
      </div>
    );
  const body = [...f.body.map((b) => (W.body as Record<string, string>)[b] ?? b)];
  return (
    <div className="trigger-read">
      <p className="journal-past-answer">{`${W.line(shortDay(dayOfWhen(f.when)), timeOf(f.when))} · ${triggerTitle(f) || W.untitled}`}</p>
      {facts.length > 0 && <p className="journal-muted">{facts.join(" · ")}</p>}
      {fightOpen(f) && (
        <>
          {row(W.happened, f.happened)}
          {CHAIN_STEPS.map((s) => row(W.chain[s], f.chain[s]))}
          {body.length > 0 && row(W.bodyHeading, body.join(", "))}
          {row(W.bodyNote, f.bodyNote)}
        </>
      )}
      {row(W.skills, f.skills)}
      {row(W.differently, f.differently)}
    </div>
  );
}

/**
 * One entry's box (a new one, or one opened with Edit). A session starts at the first change with
 * nothing unsaved: it writes one new version (its own row, rewritten as she goes on) that replaces
 * only the version the box held when she started. Nothing is written until something is in it.
 * Saves go one at a time; Done saves anything still waiting and closes the box.
 */
function TriggerBox({
  jk, deviceId, tid, view, startWhen, today, heading, onClose,
}: {
  jk: JournalKey; deviceId: string; tid: string; view: TriggerView | undefined; startWhen?: number; today: ISODate; heading?: string; onClose: () => void;
}) {
  const [ids, setIds] = useState<string[]>([deviceId]);
  useEffect(() => {
    let live = true;
    void ownDevices(deviceId).then((o) => live && setIds([deviceId, o.current, ...o.former]), () => undefined);
    return () => {
      live = false;
    };
  }, [deviceId]);
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false);
  const [badWhen, setBadWhen] = useState(false);
  const session = useRef<TriggerSession | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const queued = useRef<{ session: TriggerSession; text: string } | null>(null);
  /** Deleted from this box: nothing more is ever written from it. */
  const gone = useRef(false);
  const has = !!view && view.id !== "" && !view.deleted;
  const base: TriggerFields = has ? view!.fields : newTrigger(startWhen ?? Date.now());
  const cur = session.current;
  const own = !!queued.current && queued.current.session === cur && (cur.version === undefined || view?.id === cur.version);
  const stored = own ? queued.current!.text : JSON.stringify(triggerFields(base));
  const fresh = (): TriggerSession => ({ tid, seen: has ? [...view!.seen] : [], settled: has ? [...view!.settledTokens] : [] });

  const enqueue = (fields: TriggerFields) => {
    if (gone.current) return Promise.resolve();
    const s = session.current ?? (session.current = fresh());
    // Nothing in it and nothing saved yet: never kept (the moment alone isn't an entry).
    if (!s.version && !triggerFilled(fields)) return Promise.resolve();
    queued.current = { session: s, text: JSON.stringify(triggerFields(fields)) };
    const run = queue.current.then(async () => {
      if (gone.current) return;
      try {
        await saveTrigger(jk, deviceId, s, fields);
        setProblem("");
      } catch (e) {
        if (queued.current?.session === s) queued.current = null; // what is stored shows again
        setProblem(e instanceof Error && e.message ? e.message : W.saveProblem);
        throw e;
      }
    });
    queue.current = run.catch(() => undefined);
    return run;
  };
  const draft = useDraft(stored, (text) => enqueue(JSON.parse(text) as TriggerFields), AUTOSAVE_MS);
  const value = JSON.parse(draft.value) as TriggerFields;

  function begin() {
    if (draft.value === stored && (!session.current || session.current.version !== view?.id)) session.current = fresh();
  }
  function set(f: TriggerFields, now = false) {
    begin();
    draft.set(JSON.stringify(triggerFields(f)));
    if (now) draft.flush();
  }
  async function done() {
    draft.flush();
    await queue.current;
    onClose();
  }
  async function remove() {
    draft.flush();
    await queue.current;
    gone.current = true;
    try {
      // Every version she can see, and this box's own row as it is now (its bare id).
      const seen = [...(view?.seen ?? []), ...(view?.others ?? []).flatMap((o) => o.seen), ...(session.current?.version ? [session.current.version] : [])];
      if (seen.length > 0) await deleteTrigger(jk, deviceId, tid, seen);
      onClose();
    } catch {
      gone.current = false;
      setProblem(W.saveProblem);
    }
  }
  async function use(v: FormVersion<TriggerFields>) {
    draft.flush();
    await queue.current;
    const prev = session.current;
    const settled = [...new Set([...(view?.settledTokens ?? []), ...(view?.seen ?? []), ...(prev?.version ? [prev.version] : [])])];
    session.current = { tid, seen: [...v.seen], settled };
    const before = draft.value;
    const text = JSON.stringify(triggerFields(v.fields));
    draft.set(text);
    draft.flush();
    if (text === before) await enqueue(v.fields);
  }

  const day = dayOfWhen(value.when);
  const calendarDay = toLocalInput(value.when).slice(0, 10);
  const text = (k: "happened" | "skills" | "differently" | "bodyNote", label: string, max: number) => (
    <NoteBox label={label} value={value[k]} max={max} onChange={(t) => set({ ...value, [k]: t })} onBlur={draft.flush} />
  );
  const chain = (s: ChainStep) => (
    <NoteBox key={s} label={W.chain[s]} value={value.chain[s]} max={MAX_TRIGGER_LONG} onChange={(t) => set({ ...value, chain: { ...value.chain, [s]: t } })} onBlur={draft.flush} />
  );
  const toggleBody = (b: string) => set({ ...value, body: value.body.includes(b) ? value.body.filter((x) => x !== b) : [...value.body, b] }, true);

  return (
    <div className="routine-box trigger-box" role="group" aria-label={heading ?? W.editHeading}>
      {heading && <h4>{heading}</h4>}
      <label className="form-field">
        <span className="form-label">{W.when}</span>
        <input
          type="datetime-local" value={toLocalInput(value.when)} max={toLocalInput(Date.now())}
          onChange={(e) => {
            const t = fromLocalInput(e.target.value, Date.now());
            setBadWhen(t === null);
            if (t !== null) set({ ...value, when: t }, true);
          }}
        />
      </label>
      {badWhen && <p className="journal-muted">{W.whenInvalid}</p>}
      {day !== calendarDay && <p className="journal-muted">{W.countsFor(shortDay(day))}</p>}
      <label className="form-field">
        <span className="form-label">{W.trigger}</span>
        <input type="text" maxLength={MAX_TRIGGER_TEXT} value={value.trigger} placeholder={W.triggerHint} onChange={(e) => set({ ...value, trigger: e.target.value })} onBlur={draft.flush} />
      </label>
      <OptionButtons
        label={W.intensity} options={INTENSITIES} names={INTENSITY_NAMES} value={value.intensity === null ? null : (String(value.intensity) as (typeof INTENSITIES)[number])}
        onPick={(c) => set({ ...value, intensity: c === null ? null : Number(c) }, true)}
      />
      <OptionButtons label={W.fight} options={YES_NO} names={W.yesNo} value={value.fight} onPick={(c) => set({ ...value, fight: c }, true)} />
      {fightOpen(value) && (
        <div className="trigger-fight">
          {text("happened", W.happened, MAX_TRIGGER_LONG)}
          <p className="journal-q">{W.chainHeading}</p>
          {CHAIN_STEPS.map(chain)}
          <div role="group" aria-label={W.bodyHeading} className="routine-choices">
            <p className="journal-q">{W.bodyHeading}</p>
            {[...BODY_SENSATIONS, ...value.body.filter((b) => !(BODY_SENSATIONS as readonly string[]).includes(b))].map((b) => (
              <button key={b} type="button" aria-pressed={value.body.includes(b)} onClick={() => toggleBody(b)}>
                {(W.body as Record<string, string>)[b] ?? b}
              </button>
            ))}
          </div>
          {text("bodyNote", W.bodyNote, MAX_BODY_NOTE)}
        </div>
      )}
      {text("skills", W.skills, MAX_TRIGGER_LONG)}
      {text("differently", W.differently, MAX_TRIGGER_LONG)}
      <p className="journal-muted">{W.savedLine}</p>
      {view && view.unreadable > 0 && <p className="journal-muted">{W.cantOpen}</p>}
      {problem && <p role="alert">{problem}</p>}
      {asking ? (
        <div role="group" aria-label={W.deleteAsk}>
          <p>{W.deleteAsk}</p>
          <button type="button" onClick={() => void remove()}>
            {W.deleteYes}
          </button>
          <button type="button" className="btn-secondary" onClick={() => setAsking(false)}>
            {W.deleteNo}
          </button>
        </div>
      ) : (
        <div className="form-actions">
          <button type="button" onClick={() => void done()}>
            {W.done}
          </button>
          {(has || triggerFilled(value)) && (
            <button type="button" className="btn-secondary" onClick={() => setAsking(true)}>
              {W.delete}
            </button>
          )}
        </div>
      )}
      {triggerFilled(value) && (
        <PrivateDayTick jk={jk} date={day} part="exercise" label={day === today ? W.privateTickToday : W.privateTick(shortDay(day))} />
      )}
      <OtherVersions versions={view?.others ?? []} mine={(d) => ids.includes(d)} View={TriggerRead} onUse={(v) => void use(v)} onRemove={(v) => removeTriggerVersion(jk, deviceId, tid, v).then(() => undefined)} />
    </div>
  );
}

/**
 * The weekly review's read-only line (Esme's brief: "a 'Triggers this week' count there is a nice
 * touch"): how many triggers she logged in the week shown, with a link to the tab. DISPLAY ONLY:
 * never part of the review's answers, so never in Together through the review.
 */
export function TriggersThisWeek({ jk, week }: { jk: JournalKey; week: ISODate }) {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    const sub = liveQuery(async () => countInWeek((await listTriggers(jk)).filter(triggerShows), mondayOf(week))).subscribe({
      next: setN,
      error: () => setN(null),
    });
    return () => sub.unsubscribe();
  }, [jk, week]);
  const routed = useInRouterContext();
  if (n === null) return null;
  return (
    <p className="trigger-placeholder trigger-week-count">
      {W.weekCount(n)} {routed && <Link to={tabPath("triggers")}>{W.weekLink}</Link>}
    </p>
  );
}

/** "Log a trigger" (Home and the Journal's top): one tap opens a new entry in the tab. */
export function LogTriggerLink({ className = "" }: { className?: string }) {
  return (
    <Link to={`${tabPath("triggers")}?log=1`} className={`trigger-placeholder trigger-log-link ${className}`.trim()}>
      {W.log}
    </Link>
  );
}
