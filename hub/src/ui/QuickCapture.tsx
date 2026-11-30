import { useEffect, useRef, useState } from "react";
import { createItem } from "../data/repo";
import { TIME_OF_DAY } from "../data/validate";
import { addDays } from "../domain/dates";
import type { ISODate } from "../domain/types";
import { SAVE_ERROR } from "./messages";

/*
 * One-tap quick add (Esme, 2026-11-17: "Adding a to do should be very easy on the phone app"; her
 * yes to the proposal). One box, the keyboard already up; Return saves it as a to-do in the Inbox
 * and the box is ready for the next one. Small optional chips, one choice like radio buttons: No
 * day, Today and Tomorrow ("Do it on"; a tap always chooses, never un-chooses); the day stays chosen for the next one until the box closes or the day ends, Time
 * gives it the to-do's time on that day (one to-do only). "More options" opens the full
 * Add form. WORDING PROVISIONAL (for Esme / Design): "What's on your mind?", "No day", "Today", "Tomorrow",
 * "Time", "Added", "More options", the Add button (named "Add to Inbox" for screen readers, as
 * the round + is already "Add"). The "Added" line's look is a placeholder; the Add button's
 * place (just after the box, on its row) is provisional for Design.
 */

/** Where the half-typed entry is kept on this device (localStorage: written as she types, so a
 *  reload, the Mac's auto-update or the phone ending the app in the background loses nothing). */
export const QUICK_DRAFT_KEY = "esmeworld-quick-add";

export type QuickDay = "today" | "tomorrow" | null;

/** What is typed or chosen in the quick box. */
export interface QuickDraft {
  text: string;
  day: QuickDay;
  /** "HH:MM", or "" while the Time field is open and empty. */
  time: string;
  /** The Time field is open. */
  timeOn: boolean;
}

const EMPTY: QuickDraft = { text: "", day: null, time: "", timeOn: false };

/** Letters only an IME picks for (Japanese kana, CJK ideographs, Hangul, Bopomofo). */
const IME_SCRIPT = /[\u3040-\u30ff\u3100-\u312f\u31a0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\u1100-\u11ff\u3130-\u318f\uff66-\uff9f]/;

/** A Return that a real IME (Japanese, Chinese, Korean) uses to pick its characters: keyCode 229
 *  with those letters in the composition. Chrome sends it while composing; Safari and the Mac's
 *  WebKit just after the composition ends, so isComposing alone misses it there. iOS predictive
 *  text and autocorrect can mark a plain Return as composing too (Esme, 2026-11-23: "pressing
 *  enter on keyboard doesnt submit really"): that one adds. */
export function isImePick(e: { keyCode: number }, composition: string): boolean {
  return e.keyCode === 229 && IME_SCRIPT.test(composition);
}

/**
 * The kept draft (an empty one if there is none, it can't be read, or storage is blocked). Given
 * `today`, chips kept from another day are dropped (Today then would mean a different day); the
 * words stay.
 */
export function readQuickDraft(today?: ISODate): QuickDraft {
  try {
    const raw = localStorage.getItem(QUICK_DRAFT_KEY);
    if (!raw) return { ...EMPTY };
    const d = JSON.parse(raw) as Partial<QuickDraft> & { on?: unknown };
    const text = typeof d.text === "string" ? d.text : "";
    if (today && typeof d.on === "string" && d.on !== today) return { ...EMPTY, text };
    return {
      text,
      day: d.day === "today" || d.day === "tomorrow" ? d.day : null,
      time: typeof d.time === "string" ? d.time : "",
      timeOn: d.timeOn === true,
    };
  } catch {
    return { ...EMPTY };
  }
}

/**
 * Keeps the draft (or forgets it when nothing is in it), with `on`, the day its chips were chosen
 * on. Storage blocked: kept in memory only.
 */
export function writeQuickDraft(d: QuickDraft, on?: ISODate): void {
  try {
    if (!d.text && !d.day && !d.time && !d.timeOn) localStorage.removeItem(QUICK_DRAFT_KEY);
    else localStorage.setItem(QUICK_DRAFT_KEY, JSON.stringify({ ...d, ...(on && (d.day || d.timeOn) ? { on } : {}) }));
  } catch {
    // A private window or blocked storage: the draft lives as long as the page.
  }
}

/** The day a Today or Tomorrow chip means (undefined for none). */
export function quickDayDate(day: QuickDay, today: ISODate): ISODate | undefined {
  return day === "today" ? today : day === "tomorrow" ? addDays(today, 1) : undefined;
}

/** The chosen day and time as saved: a time only with a day, and only a whole "HH:MM". */
export function quickDayAndTime(d: QuickDraft, today: ISODate): { pinnedDate?: ISODate; time?: string } {
  const day = quickDayDate(d.day, today);
  const time = d.timeOn && day && TIME_OF_DAY.test(d.time) ? d.time : undefined;
  return { ...(day ? { pinnedDate: day } : {}), ...(time ? { time } : {}) };
}

/**
 * Keeps the kept draft in step with the full Add form opened by More options (URGENT fix,
 * 29 Nov 2026): its title, and its Do it on day and time where the chips can show them (Today
 * or Tomorrow), so closing the form and adding from the quick box keeps the day. Another day,
 * or none, leaves no chip.
 */
export function setQuickDraftFromForm(f: { title: string; pinnedDate?: string; time?: string }, today: ISODate): void {
  const day: QuickDay = f.pinnedDate === today ? "today" : f.pinnedDate === addDays(today, 1) ? "tomorrow" : null;
  const time = day && f.time ? f.time.slice(0, 5) : "";
  writeQuickDraft({ text: f.title, day, time, timeOn: time !== "" }, today);
}

/** Forgets the kept draft. */
export function clearQuickDraft(): void {
  writeQuickDraft(EMPTY);
}

export function QuickCapture({
  today,
  onAdded,
  onMore,
  autoFocus = false,
}: {
  today: ISODate;
  /** After each save (the shell re-reads its lists). */
  onAdded: () => void;
  /** "More options": the full Add form, with what was typed. */
  onMore: (draft: QuickDraft) => void;
  /** Focus the box when it appears (the + also focuses it within the tap, for iOS). */
  autoFocus?: boolean;
}) {
  const [draft, setDraftState] = useState<QuickDraft>(() => readQuickDraft(today));
  /**
   * The draft as it is NOW, set the moment anything changes (before React draws it again). Every
   * change and every save reads this, never a copy held by an older drawing, so nothing she
   * chooses can be lost to one (bug, 30 Nov 2026: a Today chip tapped while the previous to-do
   * was still saving was wiped when that save landed, and the next to-do saved with no day).
   */
  const current = useRef<QuickDraft>(draft);
  const [added, setAdded] = useState(false);
  const [failed, setFailed] = useState(false);
  /** The saves, one after another, in the order she added them. */
  const writes = useRef<Promise<void>>(Promise.resolve());
  const timeRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLInputElement>(null);
  const focusTime = useRef(false);
  /** The IME's text in the box: being composed, or just picked (cleared by the next ordinary key). */
  const composition = useRef("");

  function setDraft(next: QuickDraft) {
    current.current = next;
    writeQuickDraft(next, today);
    setDraftState(next);
  }
  /** Changes the draft as it is now. */
  function change(fn: (d: QuickDraft) => QuickDraft) {
    setDraft(fn(current.current));
  }

  // The next day starts with the box open: its chips go (Today would now mean another day).
  const shownOn = useRef(today);
  useEffect(() => {
    if (shownOn.current === today) return;
    shownOn.current = today;
    const d = current.current;
    if (d.day || d.timeOn) setDraft({ ...EMPTY, text: d.text });
  }, [today]);

  // Closed (the sheet, Escape, a click outside, More options): a chip kept from the last add,
  // with nothing typed, goes. A half-typed entry keeps its chips for next time.
  useEffect(
    () => () => {
      if (current.current.text.trim() === "") writeQuickDraft(EMPTY);
    },
    [],
  );

  // Time opened by a tap: its field takes the focus (on a phone, the time wheel opens).
  useEffect(() => {
    if (draft.timeOn && focusTime.current) timeRef.current?.focus();
    focusTime.current = false;
  }, [draft.timeOn]);

  /**
   * Adds what is in the box with the chips chosen now. The words are emptied at once, ready for
   * the next one (the keyboard stays up); the Today or Tomorrow chip STAYS chosen for it (Esme adds
   * several in a row: bug, 30 Nov 2026), and Time goes. The save runs after any still going, so a
   * chip tapped or words typed while it saves are never undone when it lands. A save that fails
   * puts its words and chips back (unless she has started the next one) and says so.
   */
  function save(e: React.SyntheticEvent) {
    e.preventDefault();
    const sent = current.current;
    const title = sent.text.trim();
    if (!title) return;
    const { pinnedDate: day, time } = quickDayAndTime(sent, today);
    const cleared: QuickDraft = { ...EMPTY, day: sent.day };
    setDraft(cleared);
    setAdded(false);
    setFailed(false);
    writes.current = writes.current.then(async () => {
      try {
        await createItem(
          {
            kind: "task",
            title,
            areaId: "inbox",
            priority: 2,
            links: [],
            ...(day ? { pinnedDate: day } : {}),
            ...(time ? { time } : {}),
          },
          today,
        );
      } catch {
        if (current.current === cleared) setDraft(sent);
        setFailed(true);
        return;
      }
      setAdded(true);
      onAdded();
    });
  }

  /**
   * The day chips are one choice, like radio buttons (30 Nov 2026): a tap on Today or Tomorrow
   * always chooses it, never takes it off (so a habit of tapping Today for each to-do can't undo
   * the day kept from the last add); No day clears it. No day also takes the time off (a time
   * needs a day).
   */
  function chooseDay(day: QuickDay) {
    change((d) => (day === null ? { ...d, day: null, timeOn: false, time: "" } : { ...d, day }));
  }

  function toggleTime() {
    if (current.current.timeOn) return change((d) => ({ ...d, timeOn: false, time: "" }));
    focusTime.current = true;
    change((d) => ({ ...d, timeOn: true }));
  }

  return (
    <form className="quick-capture" data-reload-safe="" noValidate onSubmit={save}>
      <div className="quick-capture-row">
        <label className="form-field quick-capture-field">
          <span className="form-label">What's on your mind?</span>
          <input
            ref={boxRef}
            type="text"
            data-focus-first=""
            autoFocus={autoFocus}
            autoComplete="off"
            enterKeyHint="done"
            value={draft.text}
            onCompositionStart={(e) => (composition.current = e.data ?? "")}
            onCompositionUpdate={(e) => (composition.current = e.data ?? "")}
            onCompositionEnd={(e) => (composition.current = e.data ?? "")}
            // Return submits the form (the one way to save: the form's Add button is its submit
            // button, so the browser's own Return works from the Time field too). Done here as
            // well so a Return iOS marks as composing still submits; a real IME's pick doesn't.
            onKeyDown={(e) => {
              if (e.key !== "Enter") {
                if (e.keyCode !== 229) composition.current = "";
                return;
              }
              if (isImePick(e, composition.current)) return;
              composition.current = "";
              e.preventDefault();
              const form = e.currentTarget.form;
              // requestSubmit: Safari 16 and later; an older WebKit saves straight away.
              if (form && typeof form.requestSubmit === "function") form.requestSubmit();
              else save(e);
            }}
            onChange={(e) => {
              setAdded(false);
              const text = e.target.value;
              change((d) => ({ ...d, text }));
            }}
          />
        </label>
        {/* Esme, 2026-11-17: "needs to be add button"; 2026-11-23: "the submit button needs to be
            there": always the plain primary pill, never greyed out. The form's submit button, so
            it does what Return does; with the box empty it only puts the focus in the box.
            Pressing it never takes the focus from the box (so the phone's keyboard stays up);
            the tap puts it back too, within the tap. */}
        <button
          type="submit"
          className="quick-capture-add"
          aria-label="Add to Inbox"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => boxRef.current?.focus()}
        >
          Add
        </button>
      </div>
      <div className="quick-capture-chips" role="group" aria-label="When">
        <button type="button" aria-pressed={draft.day === null} onClick={() => chooseDay(null)}>
          No day
        </button>
        <button type="button" aria-pressed={draft.day === "today"} onClick={() => chooseDay("today")}>
          Today
        </button>
        <button type="button" aria-pressed={draft.day === "tomorrow"} onClick={() => chooseDay("tomorrow")}>
          Tomorrow
        </button>
        <button type="button" aria-pressed={draft.timeOn} onClick={toggleTime}>
          Time
        </button>
        {draft.timeOn && (
          <input
            ref={timeRef}
            type="time"
            aria-label="Time"
            className="quick-capture-time"
            value={draft.time}
            // A time needs a day: with none chosen it is today.
            onChange={(e) => {
              const time = e.target.value;
              change((d) => ({ ...d, time, day: d.day ?? (time ? "today" : null) }));
            }}
          />
        )}
      </div>
      {added && (
        <p role="status" className="quick-capture-added">
          Added
        </p>
      )}
      {failed && <p className="form-message">{SAVE_ERROR}</p>}
      <p className="quick-capture-more">
        <button type="button" className="quiet-link" onClick={() => onMore(current.current)}>
          More options
        </button>
      </p>
    </form>
  );
}
