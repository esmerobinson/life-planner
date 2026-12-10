import { useEffect, useState, type FormEvent } from "react";
import {
  addCardTodo, cardTodos, deleteCard, getReelLab, reminderOn as isReminderOn, setPostReminder, tickItem, untickItem, updateCard, type CardPatch,
} from "../../data/repo";
import {
  CONTENT_LIMITS, CONTENT_STAGES, isContentLink, isContentTime, reelUrl, seriesOptions, type ContentCard, type ContentStage,
} from "../../domain/content";
import type { ISODate, Item } from "../../domain/types";
import { withHttps } from "../../data/meetingsRepo";
import { BIN_GLYPH } from "../DeleteButton";
import { SAVE_ERROR, useSaveError } from "../messages";
import { usePanel } from "../panelContext";
import { CONTENT_WORDS as W } from "./contentWords";
import { parseCount, parsePercent } from "../../domain/contentResults";
import { RESULT_COUNTS, type ResultCount } from "../../domain/content";

interface Draft {
  title: string;
  stage: ContentStage;
  postDate: string;
  postTime: string;
  notes: string;
  link: string;
  postedUrl: string;
  series: string;
  format: string;
  sound: string;
  hook: string;
  // Its results (10 Dec 2026), as she types them ("1.2K" is fine).
  views: string;
  likes: string;
  sends: string;
  saves: string;
  follows: string;
  skip: string;
  learned: string;
}

const num = (n: number | undefined) => (n === undefined ? "" : String(n));

const draftOf = (c: ContentCard): Draft => ({
  title: c.title,
  stage: c.stage,
  postDate: c.postDate ?? "",
  postTime: c.postTime ?? "",
  notes: c.notes ?? "",
  link: c.link ?? "",
  postedUrl: c.postedUrl ?? "",
  series: c.series ?? "",
  format: c.format ?? "",
  sound: c.sound ?? "",
  hook: c.hook ?? "",
  views: num(c.views),
  likes: num(c.likes),
  sends: num(c.sends),
  saves: num(c.saves),
  follows: num(c.follows),
  skip: num(c.skip),
  learned: c.learned ?? "",
});

/** The Reel Lab board's address and her series names from the last import (never kept in the repo). */
function useImported(): { boardUrl?: string; series: string[] } {
  const [got, setGot] = useState<{ boardUrl?: string; series: string[] }>({ series: [] });
  useEffect(() => {
    let live = true;
    getReelLab().then((r) => live && setGot({ boardUrl: r?.boardUrl, series: r?.series ?? [] }), () => {});
    return () => {
      live = false;
    };
  }, []);
  return got;
}

/** The card's to-dos: tick them off here, or add one (it goes to Content's To-dos too). */
function CardTodos({ card, items, today, onChanged }: { card: ContentCard; items: Item[]; today: ISODate; onChanged: () => Promise<void> }) {
  const [title, setTitle] = useState("");
  const { attempt, saveError } = useSaveError();
  const todos = cardTodos(items, card);
  async function add(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    if (await attempt(() => addCardTodo(card.id, title, today))) {
      setTitle("");
      await onChanged();
    }
  }
  async function toggle(it: Item) {
    if (await attempt(() => (it.status === "done" ? untickItem(it.id, today) : tickItem(it.id, today)))) await onChanged();
  }
  return (
    <section className="form-full content-todos" aria-labelledby={`todos-${card.id}`}>
      <h3 id={`todos-${card.id}`}>{W.todos}</h3>
      {todos.length === 0 ? (
        <p className="strip-meta">{W.noTodos}</p>
      ) : (
        <ul className="strip-list" aria-label={W.todos}>
          {todos.map((it) => (
            <li key={it.id} className={it.status === "done" ? "strip crossed" : "strip"}>
              <input
                type="checkbox"
                className="tick"
                aria-label={`${it.status === "done" ? "Done: " : ""}${it.title}`}
                checked={it.status === "done"}
                onChange={() => void toggle(it)}
              />
              <div className="strip-body">
                <div className="strip-title">{it.title}</div>
              </div>
              <span />
            </li>
          ))}
        </ul>
      )}
      <form className="form-row" onSubmit={(e) => void add(e)}>
        <input type="text" aria-label={W.addTodoLabel} placeholder={W.addTodoPlaceholder} value={title} onChange={(e) => setTitle(e.target.value)} />
        <button type="submit" disabled={!title.trim()}>
          {W.addTodo}
        </button>
      </form>
      {saveError && <p className="form-message">{saveError}</p>}
    </section>
  );
}

/**
 * A content card's side panel (a side panel on a computer, the whole screen on a phone): title,
 * stage, post day and time (which put it on the Posting schedule), "Remind me to post", notes, a
 * reference link, the post's link once posted, where it came from in Reel Lab, and its to-dos.
 * Save, and Delete (to the Bin). LOOK: the app's form fields and pills; anything new is a
 * placeholder (content.css).
 */
export function ContentCardPanel({
  card, items, today, phone, onChanged,
}: { card: ContentCard; items: Item[]; today: ISODate; phone: boolean; onChanged: () => Promise<void> }) {
  const panel = usePanel();
  const { boardUrl, series: importedSeries } = useImported();
  const [d, setD] = useState<Draft>(() => draftOf(card));
  /** The card as the draft last saw it: a field equal to it is one she hasn't touched (review I3). */
  const [base, setBase] = useState<Draft>(() => draftOf(card));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Draft>) => setD((cur) => ({ ...cur, ...p }));
  const reminderOn = isReminderOn(items, card);
  // The card changed beside the panel (the Board, the Schedule, another device): the fields she
  // hasn't touched follow it; the ones she has keep what she typed.
  const fresh = draftOf(card);
  const changed = (Object.keys(fresh) as (keyof Draft)[]).some((k) => fresh[k] !== base[k]);
  useEffect(() => {
    if (!changed) return;
    setD((cur) => {
      const next = { ...cur } as Record<keyof Draft, string>;
      for (const k of Object.keys(fresh) as (keyof Draft)[]) if (cur[k] === base[k]) next[k] = fresh[k];
      return next as Draft;
    });
    setBase(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changed]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const title = d.title.trim();
    if (!title) return setMessage(W.needsTitle);
    const link = d.link.trim() ? withHttps(d.link) : "";
    const postedUrl = d.postedUrl.trim() ? withHttps(d.postedUrl) : "";
    if ((link && !isContentLink(link)) || (postedUrl && !isContentLink(postedUrl))) return setMessage(W.badLink);
    const counts: Partial<Record<ResultCount, number | undefined>> = {};
    for (const k of RESULT_COUNTS) {
      const v = parseCount(d[k]);
      if (v === null) return setMessage(W.badCount(W.resultFields[k]));
      counts[k] = v;
    }
    const skip = parsePercent(d.skip);
    if (skip === null) return setMessage(W.badSkip);
    // Only what she changed in the panel (review I3): never a stage or day changed beside it.
    const all: CardPatch = {
      title,
      stage: d.stage,
      postDate: d.postDate || undefined,
      postTime: d.postDate && isContentTime(d.postTime) ? d.postTime : undefined,
      notes: d.notes,
      link: link || undefined,
      postedUrl: postedUrl || undefined,
      series: d.series,
      format: d.format,
      sound: d.sound,
      hook: d.hook,
      ...counts,
      skip,
      learned: d.learned,
    };
    const patch: CardPatch = {};
    for (const k of Object.keys(all) as (keyof CardPatch)[]) {
      const field = (k === "postTime" ? "postTime" : k) as keyof Draft;
      if (d[field] !== base[field] || (k === "postTime" && d.postDate !== base.postDate)) (patch as Record<string, unknown>)[k] = all[k];
    }
    setMessage("");
    setBusy(true);
    try {
      await updateCard(card.id, patch, today);
    } catch {
      setBusy(false);
      return setMessage(SAVE_ERROR);
    }
    setBusy(false);
    await onChanged();
    panel?.close();
  }

  async function remind(on: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      // The reminder follows the SAVED day: a day typed here and not saved yet is saved first.
      if (on && d.postDate && d.postDate !== card.postDate) {
        await updateCard(card.id, { postDate: d.postDate, postTime: isContentTime(d.postTime) ? d.postTime : undefined }, today);
      }
      await setPostReminder(card.id, on, today);
      setMessage("");
    } catch {
      setMessage(SAVE_ERROR);
    }
    setBusy(false);
    await onChanged();
  }

  async function remove() {
    if (busy) return;
    setBusy(true);
    try {
      await deleteCard(card.id, today);
    } catch {
      setBusy(false);
      return setMessage(SAVE_ERROR);
    }
    setBusy(false);
    await onChanged();
    panel?.close(card.id);
  }

  return (
    <div className="peek-body content-peek">
      <div className="peek-top">
        {phone && (
          <button type="button" className="phone-back" aria-label="Back" onClick={() => panel?.close()}>
            ←
          </button>
        )}
        <span className="peek-kicker">{W.kicker}</span>
        <span className="peek-top-actions">
          {!phone && (
            <button type="button" className="peek-pill" onClick={() => panel?.close()}>
              Close
            </button>
          )}
        </span>
      </div>
      <form className="form-grid content-form" noValidate onSubmit={(e) => void save(e)}>
        <h2 className="form-full">{card.title}</h2>
        {card.from && (
          <p className="form-full strip-meta content-from">
            {card.from.kind === "brief" ? W.fromBrief(card.from.ref) : card.from.kind === "pick" ? W.fromPick(card.from.ref) : W.fromPlannerPanel}
            {boardUrl && (
              <>
                {" · "}
                <a className="quiet-link" href={boardUrl} target="_blank" rel="noreferrer">
                  {W.openBoard}
                </a>
              </>
            )}
          </p>
        )}
        <label className="form-field form-full">
          <span className="form-label">{W.title}</span>
          <input type="text" maxLength={CONTENT_LIMITS.title} value={d.title} onChange={(e) => set({ title: e.target.value })} />
        </label>
        <label className="form-field">
          <span className="form-label">{W.stage}</span>
          <select value={d.stage} onChange={(e) => set({ stage: e.target.value as ContentStage })}>
            {CONTENT_STAGES.map((s) => (
              <option key={s} value={s}>
                {W.stages[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <span className="form-label">{W.postDay}</span>
          <input type="date" value={d.postDate} onChange={(e) => set({ postDate: e.target.value })} />
        </label>
        <label className="form-field">
          <span className="form-label">{W.postTime}</span>
          <input type="time" value={d.postTime} disabled={!d.postDate} onChange={(e) => set({ postTime: e.target.value })} />
        </label>
        <label className="form-field form-full content-remind">
          <span>
            <input
              type="checkbox"
              className="tick"
              checked={reminderOn}
              disabled={busy || (!reminderOn && !d.postDate)}
              onChange={(e) => void remind(e.target.checked)}
            />{" "}
            {W.remind}
          </span>
        </label>
        {!d.postDate && !reminderOn && <p className="form-full strip-meta">{W.remindNeedsDay}</p>}
        <label className="form-field form-full">
          <span className="form-label">{W.notes}</span>
          <textarea rows={4} maxLength={CONTENT_LIMITS.notes} value={d.notes} onChange={(e) => set({ notes: e.target.value })} />
        </label>
        <label className="form-field form-full">
          <span className="form-label">{W.link}</span>
          <input type="text" inputMode="url" autoComplete="off" maxLength={CONTENT_LIMITS.link} value={d.link} onChange={(e) => set({ link: e.target.value })} />
        </label>
        {(d.stage === "posted" || card.postedUrl) && (
          <label className="form-field form-full">
            <span className="form-label">{W.postedUrl}</span>
            <input
              type="text"
              inputMode="url"
              autoComplete="off"
              maxLength={CONTENT_LIMITS.link}
              value={d.postedUrl}
              onChange={(e) => set({ postedUrl: e.target.value })}
            />
          </label>
        )}
        <label className="form-field">
          <span className="form-label">{W.series}</span>
          <input type="text" list={`series-${card.id}`} maxLength={CONTENT_LIMITS.short} value={d.series} onChange={(e) => set({ series: e.target.value })} />
          <datalist id={`series-${card.id}`}>
            {seriesOptions([], importedSeries).map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </label>
        <label className="form-field">
          <span className="form-label">{W.format}</span>
          <input type="text" maxLength={CONTENT_LIMITS.short} value={d.format} onChange={(e) => set({ format: e.target.value })} />
        </label>
        <label className="form-field form-full">
          <span className="form-label">{W.hook}</span>
          <input type="text" maxLength={CONTENT_LIMITS.hook} value={d.hook} onChange={(e) => set({ hook: e.target.value })} />
        </label>
        <label className="form-field form-full">
          <span className="form-label">{W.sound}</span>
          <input type="text" maxLength={CONTENT_LIMITS.sound} value={d.sound} onChange={(e) => set({ sound: e.target.value })} />
        </label>
        {card.refs && card.refs.length > 0 && (
          <div className="form-full content-refs">
            <span className="form-label">{W.refs}</span>{" "}
            {card.refs.map((code, i) => (
              <span key={code}>
                {i > 0 && " · "}
                <a className="quiet-link" href={reelUrl(code)} target="_blank" rel="noreferrer">
                  {code}
                </a>
              </span>
            ))}
          </div>
        )}
        <details className="form-full content-results" open={card.stage === "posted" || card.views !== undefined}>
          <summary>{W.results}</summary>
          <p className="strip-meta">{W.resultsHelp}</p>
          <div className="content-results-grid">
            {[...RESULT_COUNTS, "skip" as const].map((k) => (
              <label key={k} className="form-field">
                <span className="form-label">{W.resultFields[k]}</span>
                <input type="text" inputMode={k === "skip" ? "decimal" : "numeric"} autoComplete="off" value={d[k]} onChange={(e) => set({ [k]: e.target.value })} />
              </label>
            ))}
            <label className="form-field content-results-learned">
              <span className="form-label">{W.learned}</span>
              <textarea rows={3} maxLength={CONTENT_LIMITS.learned} placeholder={W.learnedPlaceholder} value={d.learned} onChange={(e) => set({ learned: e.target.value })} />
            </label>
          </div>
        </details>
        {message && <p className="form-message form-full">{message}</p>}
        <div className="form-actions form-full">
          <button type="submit" disabled={busy}>
            {W.save}
          </button>
          <button type="button" className="icon" aria-label={`${W.delete}: ${card.title}`} title={W.delete} disabled={busy} onClick={() => void remove()}>
            {BIN_GLYPH}
          </button>
        </div>
      </form>
      <div className="form-grid">
        <CardTodos card={card} items={items} today={today} onChanged={onChanged} />
      </div>
    </div>
  );
}
