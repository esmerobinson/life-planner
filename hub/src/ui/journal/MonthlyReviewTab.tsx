import { liveQuery } from "dexie";
import { Fragment, useEffect, useMemo, useState } from "react";
import {
  listMonthReflections, readMonthReflection, removeMonthReflectionVersion, saveMonthReflection, type FormDay, type MonthReflectionFields,
} from "../../data/repo";
import type { ISODate } from "../../domain/types";
import type { JournalKey } from "../../journal/crypto";
import {
  MAX_MONTH_REFLECTION, MONTH_REFLECTION_RULES, monthReflectionFields, reflectionDate,
} from "../../journal/monthReflection";
import { BadgeSticker } from "../../farm/BadgeSticker";
import { STICKERS, hintFor } from "../../farm/catalogue";
import "../../farm/stickers.css";
import { lastMonthOf, nextMonthOf, prevMonthOf, type MonthLetterFacts } from "../../review/monthLetter";
import { letterParagraphs, MONTH_WORDS as W, areaName, type Para, type Piece } from "../../review/monthWords";
import { readMonthLetter } from "../../review/readMonth";
import { markLetterOpened } from "../../review/seen";
import { ProgressBar } from "../ProgressBar";
import { FormBox, FormReadOnly, NoteBox, useForm, type FormSpec } from "./RoutineForms";
import "../../review/monthly.css";
import "./routine.css";

// Monthly review (Esme, 3 Nov 2026: "2B month letter, PLUS a reflections box that saves into the
// journal (encrypted)"; "Monthly review pop-in: every sticker one by one"). Its own Journal tab,
// opened on demand, or from Home's notice at the start of a month. PLACEHOLDER look and placement
// (magenta, the system font, no easing); all wording PROVISIONAL (review/monthWords.ts).
//
// The letter is worked out on this device from her data (review/monthLetter.ts); nothing of it is
// stored or sent. Her reflections are sealed journal rows ("month-reflection"), saved as she goes
// like the weekly review's boxes, and never go to Together (together/journalNotes.ts reads only the
// kinds it names).

/** How far back the letter goes (months before last month). */
const MONTHS_BACK = 24;

export function MonthlyReviewTab({ jk, today, deviceId }: { jk: JournalKey; today: ISODate; deviceId: string }) {
  const latest = lastMonthOf(today);
  const [picked, setPicked] = useState<{ latest: string; month: string } | null>(null);
  // Back to last month when the month turns while the tab is open.
  const month = picked && picked.latest === latest ? picked.month : latest;
  let oldest = latest;
  for (let i = 0; i < MONTHS_BACK; i++) oldest = prevMonthOf(oldest);

  useEffect(() => {
    void markLetterOpened(month).catch(() => undefined);
  }, [month]);

  return (
    <>
      <section className="month-placeholder" aria-label={W.tab}>
        <h3>{W.title(month)}</h3>
        <div className="month-switch">
          {month > oldest && (
            <button type="button" className="btn-secondary" onClick={() => setPicked({ latest, month: prevMonthOf(month) })}>
              {W.earlier(prevMonthOf(month))}
            </button>
          )}
          {month < latest && (
            <button type="button" className="btn-secondary" onClick={() => setPicked({ latest, month: nextMonthOf(month) })}>
              {W.later(nextMonthOf(month))}
            </button>
          )}
        </div>
        <Letter key={month} jk={jk} month={month} />
      </section>
      <section className="month-placeholder" aria-label={W.reflectionsHeading}>
        <h3>{W.reflectionsHeading}</h3>
        <p className="journal-muted">{W.reflectionsPrivate}</p>
        <ReflectionBox key={month} jk={jk} deviceId={deviceId} month={month} />
      </section>
      <PastReflections jk={jk} shown={month} />
    </>
  );
}

type LetterView = { state: "loading" } | { state: "error" } | { state: "ok"; facts: MonthLetterFacts };

function Letter({ jk, month }: { jk: JournalKey; month: string }) {
  const [view, setView] = useState<LetterView>({ state: "loading" });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    setView({ state: "loading" });
    readMonthLetter(month, jk).then(
      (facts) => live && setView({ state: "ok", facts }),
      () => live && setView({ state: "error" }),
    );
    return () => {
      live = false;
    };
  }, [jk, month, tries]);

  if (view.state === "loading") return <p className="journal-muted" role="status">{W.loading}</p>;
  if (view.state === "error") {
    return (
      <div role="alert">
        <p>{W.problem}</p>
        <button type="button" className="btn-secondary" onClick={() => setTries((n) => n + 1)}>
          {W.tryAgain}
        </button>
      </div>
    );
  }
  const f = view.facts;
  const paras = letterParagraphs(f);
  return (
    <>
      <p className="journal-muted">{W.span(f.month, f.days)}</p>
      <div className="month-letter">
        <p>{paras.length ? W.opening(month) : W.quiet(month)}</p>
        {f.journal === null && <p className="journal-muted">{W.locked}</p>}
        {paras.map((p) => (
          <LetterPara key={p.id} para={p} facts={f} />
        ))}
        {paras.length > 0 && <p>{W.closing}</p>}
      </div>
      {f.stickers.length > 0 && <Stickers month={month} stickers={f.stickers} />}
    </>
  );
}

const words = (pieces: Piece[]) =>
  pieces.map((x, i) => (typeof x === "string" ? <Fragment key={i}>{x}</Fragment> : <strong key={i}>{x.b}</strong>));

/** A paragraph and its small chart (beside it; below it on the phone): mockup 2B. */
function LetterPara({ para, facts }: { para: Para; facts: MonthLetterFacts }) {
  const chart = chartFor(para, facts);
  return (
    <div className={chart ? "month-para" : "month-para no-chart"} data-part={para.id}>
      <p>{words(para.pieces)}</p>
      {chart && <div className="month-chart">{chart}</div>}
    </div>
  );
}

function chartFor(para: Para, f: MonthLetterFacts) {
  switch (para.id) {
    case "journal":
      return f.journal && f.journal.mentalHealthDays.length > 0 ? <MiniCalendar facts={f} on={f.journal.mentalHealthDays} /> : null;
    case "todos": {
      const top = f.todos.byArea.slice(0, 4);
      const most = Math.max(1, ...top.map((t) => t.n));
      return top.map((t) => <Bar key={t.area} label={areaName(t.area)} n={t.n} ratio={t.n / most} />);
    }
    case "habits":
      return [...f.habits.mostDays, ...f.habits.someDays]
        .slice(0, 4)
        .map((h) => <Bar key={h.id} label={h.title} n={h.of > 0 ? `${h.did} of ${h.of}` : `${h.did}`} ratio={h.of > 0 ? h.did / h.of : 1} />);
    case "goals":
      return f.goals.going.length > 0
        ? f.goals.going.slice(0, 4).map((g) => <Bar key={g.id} label={g.title} n={`${g.n} of ${g.of}`} ratio={g.n / g.of} />)
        : null;
    default:
      return null;
  }
}

function Bar({ label, n, ratio }: { label: string; n: number | string; ratio: number }) {
  return (
    <div>
      <div className="bar-label">
        <span>{label}</span>
        <span>{n}</span>
      </div>
      <ProgressBar ratio={ratio} label={label} />
    </div>
  );
}

/** The month's days, Monday first, with the days in `on` marked. */
function MiniCalendar({ facts, on }: { facts: MonthLetterFacts; on: readonly ISODate[] }) {
  const marked = new Set(on);
  const lead = (new Date(`${facts.first}T12:00:00`).getDay() + 6) % 7; // Monday 0 … Sunday 6
  return (
    <div className="month-cal" aria-hidden="true">
      {Array.from({ length: lead }, (_, i) => (
        <span key={`b${i}`} className="blank" />
      ))}
      {Array.from({ length: facts.days }, (_, i) => {
        const day = `${facts.month}-${String(i + 1).padStart(2, "0")}`;
        return (
          <span key={day} className={marked.has(day) ? "on" : undefined}>
            {i + 1}
          </span>
        );
      })}
    </div>
  );
}

/**
 * The month's stickers (Esme, 9 Dec 2026: "Die-cut badges, no animation"). Rio and its pop-in were
 * shelved on 3 Dec, so these are the Stickers page's own die-cut badges and grid, all at once.
 * Whether they should animate in is still to be decided.
 */
function Stickers({ month, stickers }: { month: string; stickers: string[] }) {
  const list = stickers.flatMap((k) => STICKERS.filter((s) => s.key === k));
  if (list.length === 0) return null;
  return (
    <div className="month-stickers">
      <h3>{W.stickersHeading(month)}</h3>
      {/* The Stickers page's own black sheet (stickers-group), so the badges and captions look as they do there. */}
      <div className="stickers-group">
        <ul className="stickers-grid">
          {list.map((s) => (
            <li key={s.key} className="sticker-cell is-earned" data-sticker={s.key}>
              <div className="sticker-art">
                <BadgeSticker sticker={s} earned />
              </div>
              <p className="sticker-caption">{hintFor(s)}</p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function ReflectionView({ fields }: { fields: MonthReflectionFields }) {
  return <p className="journal-past-answer routine-note">{fields.text}</p>;
}

function ReflectionBox({ jk, deviceId, month }: { jk: JournalKey; deviceId: string; month: string }) {
  const day = useForm(() => readMonthReflection(jk, month), [jk, month]);
  const spec = useMemo<FormSpec<MonthReflectionFields>>(
    () => ({
      rules: MONTH_REFLECTION_RULES,
      normalise: monthReflectionFields,
      save: saveMonthReflection,
      remove: removeMonthReflectionVersion,
      Fields: ({ value, set, flush }) => (
        <NoteBox
          label={W.reflectionsLabel(month)}
          hint={W.reflectionsHint}
          value={value.text}
          max={MAX_MONTH_REFLECTION}
          rows={6}
          onChange={(t) => set({ text: t })}
          onBlur={flush}
        />
      ),
      View: ReflectionView,
      doneTitle: W.reflectionsDone,
    }),
    [month],
  );
  // Every new version is filed under the month's first day (journal/monthReflection.ts).
  return day ? <FormBox jk={jk} deviceId={deviceId} day={day} newDate={reflectionDate(month)} spec={spec} /> : null;
}

function PastReflections({ jk, shown }: { jk: JournalKey; shown: string }) {
  const [months, setMonths] = useState<({ month: string } & FormDay<MonthReflectionFields>)[] | null>(null);
  useEffect(() => {
    const sub = liveQuery(() => listMonthReflections(jk)).subscribe({ next: setMonths, error: () => undefined });
    return () => sub.unsubscribe();
  }, [jk]);
  if (!months) return null;
  const past = months.filter((m) => m.month !== shown);
  return (
    <section className="month-placeholder" aria-label={W.pastHeading}>
      <h3>{W.pastHeading}</h3>
      {past.length === 0 ? (
        <p className="journal-muted">{W.pastEmpty}</p>
      ) : (
        <ul className="routine-past">
          {past.map((m) => (
            <li key={m.month}>
              <FormReadOnly summary={W.title(m.month)} day={m} View={ReflectionView} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
