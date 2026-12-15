import { useEffect, useRef, useState, type FormEvent } from "react";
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
import { RESULT_COUNTS, isReelCode, type ResultCount } from "../../domain/content";
import { cardReelCode, cardTitleShown } from "../../domain/contentWorkflow";
import { ReelThumb, WatchButton } from "./reelLab/ReelPlayer";
import { ReelsOrOwn } from "./reelLab/reelsContext";
import { SAVE_AFTER_MS } from "./workflow/AutoField";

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
  // A ready card (15 Dec 2026)
  mine: string;
  why: string;
  structure: string;
  /** Its reference reels, as she types them (codes or links, separated by spaces or commas). */
  refs: string;
}

/** Reel codes from what she typed: bare codes, or Instagram links (their code). */
export function refsFromText(t: string): string[] {
  const out: string[] = [];
  for (const bit of t.split(/[\s,]+/)) {
    if (!bit) continue;
    const m = /instagram\.com\/(?:reel|p|tv)\/([A-Za-z0-9_-]+)/.exec(bit);
    const code = m ? m[1] : bit;
    if (isReelCode(code) && !out.includes(code)) out.push(code);
  }
  return out.slice(0, CONTENT_LIMITS.refs);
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
  mine: c.mine ?? "",
  why: c.why ?? "",
  structure: c.structure ?? "",
  refs: (c.refs ?? []).join(" "),
});

/**
 * Two drafts of a field store the same (review 2): counts as parsed ("1.2K" = "1200"), the skip rate
 * as a percent, links with https://, refs as codes, the rest trimmed. So saving as she types never
 * rewrites what she is typing with its stored form.
 */
export function sameStored(k: keyof Draft, a: string, b: string): boolean {
  if (k === "refs") return refsFromText(a).join(" ") === refsFromText(b).join(" ");
  if ((RESULT_COUNTS as readonly string[]).includes(k)) return parseCount(a) === parseCount(b);
  if (k === "skip") return parsePercent(a) === parsePercent(b);
  if (k === "link" || k === "postedUrl") return withHttps(a) === withHttps(b);
  return a.trim() === b.trim();
}

const pick = <T extends object>(o: T, keys: (keyof T)[]): Partial<T> => Object.fromEntries(keys.map((k) => [k, o[k]])) as Partial<T>;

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
  const [status, setStatus] = useState<"" | "saving" | "saved">("");
  const set = (p: Partial<Draft>) => setD((cur) => ({ ...cur, ...p }));
  const reminderOn = isReminderOn(items, card);
  // The card changed beside the panel (the Board, the Schedule, another device): the fields she
  // hasn't touched follow it; the ones she has keep what she typed.
  // The card changed beside the panel (the Board, the Schedule, another device, or our own save
  // coming back): only the fields that changed in the STORED card since the panel last saw it are
  // looked at, and each follows it unless she has typed something else there. Our own save comes back
  // as what she typed (stored form), so it never rewrites the field she is in (review 1–2).
  const seen = useRef<Draft>(draftOf(card));
  useEffect(() => {
    const fresh = draftOf(card);
    const prev = seen.current;
    seen.current = fresh;
    const moved = (Object.keys(fresh) as (keyof Draft)[]).filter((k) => !sameStored(k, fresh[k], prev[k]));
    if (!moved.length) return;
    const follow = (cur: Draft) => {
      const next = { ...cur } as Record<keyof Draft, string>;
      for (const k of moved) if (sameStored(k, cur[k], prev[k])) next[k] = fresh[k];
      return next as Draft;
    };
    setD(follow);
    setBase(follow);
  }, [card]);

  /**
   * The draft's changes as a patch (only what she changed: never a stage or day changed beside it,
   * review I3), or why it can't be saved yet.
   */
  function patchOf(dr: Draft, from: Draft): { patch: CardPatch; error?: string; held: (keyof Draft)[] } {
    // Field by field (review 3): one she is still typing that isn't valid yet (a blank title, "1.",
    // half a link) is held back with a message; everything else she changed still saves.
    const changed = (k: keyof Draft) => dr[k] !== from[k];
    const patch: CardPatch = {};
    const held: (keyof Draft)[] = [];
    let error: string | undefined;
    const hold = (k: keyof Draft, why: string) => {
      held.push(k);
      error ??= why;
    };
    if (changed("title")) {
      if (dr.title.trim()) patch.title = dr.title.trim();
      else hold("title", W.needsTitle);
    }
    if (changed("stage")) patch.stage = dr.stage;
    if (changed("postDate") || (changed("postTime") && dr.postDate)) {
      patch.postDate = dr.postDate || undefined;
      patch.postTime = dr.postDate && isContentTime(dr.postTime) ? dr.postTime : undefined;
    }
    for (const k of ["link", "postedUrl"] as const) {
      if (!changed(k)) continue;
      const v = dr[k].trim() ? withHttps(dr[k]) : "";
      if (v && !isContentLink(v)) hold(k, W.badLink);
      else patch[k] = v || undefined;
    }
    for (const k of RESULT_COUNTS) {
      if (!changed(k)) continue;
      const v = parseCount(dr[k]);
      if (v === null) hold(k, W.badCount(W.resultFields[k]));
      else patch[k] = v;
    }
    if (changed("skip")) {
      const v = parsePercent(dr.skip);
      if (v === null) hold("skip", W.badSkip);
      else patch.skip = v;
    }
    for (const k of ["notes", "series", "format", "sound", "hook", "learned", "mine", "why", "structure"] as const) if (changed(k)) patch[k] = dr[k];
    if (changed("refs")) patch.refs = refsFromText(dr.refs);
    return { patch, error, held };
  }

  /** Saves what changed (as she types, on leaving, and on Done). Returns false when it couldn't. */
  async function saveNow(): Promise<boolean> {
    const snapshot = latest.current.d;
    const from = latest.current.base;
    const got = patchOf(snapshot, from);
    setMessage(got.error ?? "");
    if (!Object.keys(got.patch).length) return !got.error;
    setStatus("saving");
    try {
      await updateCard(card.id, got.patch, today);
    } catch {
      setStatus("");
      setMessage(SAVE_ERROR);
      return false;
    }
    // What was saved is the new base (a field held back keeps its old one, so it saves once valid).
    const saved = (Object.keys(snapshot) as (keyof Draft)[]).filter((k) => !got.held.includes(k));
    setBase((b) => ({ ...b, ...pick(snapshot, saved) }));
    latest.current.base = { ...from, ...pick(snapshot, saved) };
    setStatus("saved");
    await onChanged();
    return !got.error;
  }

  // Saves as she types (Esme, 15 Dec 2026: "i can rename and add info"): shortly after the last key.
  const latest = useRef({ d, base });
  latest.current.d = d;
  latest.current.base = base;
  const dirty = (Object.keys(d) as (keyof Draft)[]).some((k) => d[k] !== base[k]);
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => void saveNow(), SAVE_AFTER_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, dirty]);
  // Never lose what she typed: whatever is waiting saves when the panel closes.
  const saveRef = useRef(saveNow);
  saveRef.current = saveNow;
  useEffect(() => () => void saveRef.current(), []);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const ok = await saveNow();
    setBusy(false);
    if (ok) panel?.close();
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
        <ReelsOrOwn>
          {(reels) => {
            const code = cardReelCode(card);
            const reel = code ? reels.byCode.get(code) : undefined;
            const shown = cardTitleShown(card, reels.byCode);
            return (
              <div className="form-full cs-panelhead">
                {code && <ReelThumb reel={reel} code={code} pictures={reels.pictures} />}
                <div>
                  <h2>{shown}</h2>
                  {code && <WatchButton code={code} url={reel?.url ?? card.link} title={shown} />}
                </div>
              </div>
            );
          }}
        </ReelsOrOwn>
        <p className="form-full strip-meta cs-savestate" role="status">
          {status === "saving" ? W.saving : status === "saved" ? W.saved : ""}
        </p>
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
        <label className="form-field form-full cs-mine">
          <span className="form-label">{W.myVersion}</span>
          <textarea rows={4} maxLength={CONTENT_LIMITS.mine} placeholder={W.myVersionPlaceholder} value={d.mine} onChange={(e) => set({ mine: e.target.value })} />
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
        <label className="form-field form-full">
          <span className="form-label">{W.references}</span>
          <input type="text" autoComplete="off" value={d.refs} onChange={(e) => set({ refs: e.target.value })} />
        </label>
        {card.refs && card.refs.length > 0 && (
          <div className="form-full content-refs">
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
        <label className="form-field form-full">
          <span className="form-label">{W.whyWorks}</span>
          <textarea rows={3} maxLength={CONTENT_LIMITS.why} value={d.why} onChange={(e) => set({ why: e.target.value })} />
        </label>
        <label className="form-field form-full">
          <span className="form-label">{W.structure}</span>
          <textarea rows={3} maxLength={CONTENT_LIMITS.structure} value={d.structure} onChange={(e) => set({ structure: e.target.value })} />
        </label>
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
            {W.done}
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
