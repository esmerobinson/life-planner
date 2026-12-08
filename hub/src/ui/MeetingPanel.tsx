import { useEffect, useState } from "react";
import { createMeeting, deleteMeeting, keepMeeting, stillOnMeeting, updateMeeting, withHttps, type MeetingInput } from "../data/meetingsRepo";
import { acceptSuggestion, type WaitingSuggestion } from "../data/suggestionsRepo";
import { dayLabel, timeLabel } from "../domain/display";
import {
  DEFAULT_READY_MIN, DEFAULT_TRAVEL_MIN, isMeetingLink, isMeetingTime, leaveByTime, MEETING_LIMITS, type MeetingView,
} from "../domain/meetings";
import type { ISODate, Meeting } from "../domain/types";
import { BIN_GLYPH } from "./DeleteButton";
import { MEETING_WORDS as W, sourceName } from "./meetingWords";
import { SAVE_ERROR } from "./messages";
import { usePanel } from "./panelContext";

/** The side panel's id for a new meeting (+ Meeting): `?open=new-meeting`. */
export const NEW_MEETING = "new-meeting";

/** What the easy add understood, for the next empty form (+ Meeting) to start with (taken once). */
let pendingDraft: { title?: string; date?: ISODate; start?: string } | null = null;
export function setNewMeetingDraft(d: { title?: string; date?: ISODate; start?: string } | null): void {
  pendingDraft = d;
}

/** Her device's time zone, when it is one the row accepts (the Due zone may differ; see the report). */
function deviceZone(): string | undefined {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(tz) && tz.length <= 64 ? tz : undefined;
  } catch {
    return undefined;
  }
}

interface Draft {
  title: string;
  date: string;
  start: string;
  end: string;
  how: Meeting["how"];
  place: string;
  link: string;
  travel: string;
  ready: string;
  people: string;
  notes: string;
  /** Private on Due: Due sees "Meeting", never the title. */
  priv: boolean;
}

const draftOf = (m: Partial<Meeting> | undefined, today: ISODate): Draft => ({
  title: m?.title ?? "",
  date: m?.date ?? today,
  start: m?.start ?? "",
  end: m?.end ?? "",
  how: m?.how ?? "in-person",
  place: m?.place ?? "",
  link: m?.link ?? "",
  travel: String(m?.travelMin ?? DEFAULT_TRAVEL_MIN),
  ready: String(m?.readyMin ?? DEFAULT_READY_MIN),
  people: (m?.people ?? []).join(", "),
  notes: m?.notes ?? "",
  priv: m?.privateOnDue === true,
});

const minutes = (text: string, max: number): number | null => {
  const n = Number(text);
  return text.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= max ? n : null;
};

/**
 * A meeting's side panel (Meetings Phase 1; the design's "meeting panel": a side panel on a
 * computer, the whole screen on a phone): the form, filled in to edit, or empty from + Meeting.
 * In person: where, minutes to get there (20 unless she says) and to get ready (45), and the
 * leave-by line; a call: its link. Save (or Add meeting) and Delete (to the Bin). LOOK: the app's
 * form fields and pills; anything new is a placeholder (meetings.css).
 */
export function MeetingPanel({
  meeting, suggestion, today, phone, onChanged,
}: {
  meeting?: MeetingView;
  /** Meetings Phase 2: an invite's Edit: the form filled from it; saving accepts it. */
  suggestion?: WaitingSuggestion;
  today: ISODate;
  phone: boolean;
  onChanged: () => Promise<void>;
}) {
  const panel = usePanel();
  // The easy add's words start an empty form. Read here, taken (cleared) only once the form is on
  // screen: React may render a new component twice and keep the second render (StrictMode, the dev
  // server the e2e runs against), so taking them while rendering left the form empty
  // (e2e meetings-calendars:113, publish-1204).
  const [d, setD] = useState<Draft>(() => draftOf(meeting ?? suggestion?.view ?? pendingDraft ?? undefined, today));
  useEffect(() => {
    if (!meeting && !suggestion) pendingDraft = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Draft>) => setD((cur) => ({ ...cur, ...p }));
  const inPerson = d.how === "in-person";
  const name = meeting?.title ?? suggestion?.view.title ?? W.newTitle;
  const from = meeting?.from ?? suggestion?.view.from;
  const source = sourceName(from?.kind);
  const travel = minutes(d.travel, MEETING_LIMITS.travelMin);
  const leave = inPerson && isMeetingTime(d.start) && travel !== null
    ? leaveByTime({ ...(meeting ?? ({} as Meeting)), how: "in-person", start: d.start, travelMin: travel })
    : undefined;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const title = d.title.trim();
    if (!title) return setMessage(W.needsTitle);
    if (!d.date) return setMessage(W.needsDay);
    if (!isMeetingTime(d.start)) return setMessage(W.needsTime);
    const ready = minutes(d.ready, MEETING_LIMITS.readyMin);
    if (inPerson && travel === null) return setMessage(W.badMinutes(MEETING_LIMITS.travelMin));
    if (inPerson && ready === null) return setMessage(W.badMinutes(MEETING_LIMITS.readyMin));
    const link = d.link.trim() ? withHttps(d.link) : "";
    if (!inPerson && link && !isMeetingLink(link)) return setMessage(W.badLink);
    const fields: MeetingInput = {
      title: title.slice(0, MEETING_LIMITS.title),
      date: d.date,
      start: d.start,
      end: isMeetingTime(d.end) ? d.end : undefined,
      how: d.how,
      place: inPerson ? d.place.slice(0, MEETING_LIMITS.place) : undefined,
      link: inPerson ? undefined : link,
      travelMin: inPerson ? travel! : undefined,
      readyMin: inPerson ? ready! : undefined,
      people: d.people.split(",").map((p) => p.trim().slice(0, MEETING_LIMITS.person)).filter(Boolean),
      notes: d.notes.slice(0, MEETING_LIMITS.notes),
      // Only when she changed it (an imported meeting otherwise follows its calendar's default).
      ...(d.priv !== ((meeting ?? suggestion?.view)?.privateOnDue === true) ? { privateOnDue: d.priv } : {}),
    };
    setMessage("");
    setBusy(true);
    try {
      if (meeting) await updateMeeting(meeting.id, fields, today);
      else if (suggestion) await acceptSuggestion(suggestion.suggestion.id, today, fields);
      else await createMeeting({ ...fields, ...(deviceZone() ? { tz: deviceZone() } : {}) }, today);
    } catch {
      setBusy(false);
      return setMessage(SAVE_ERROR);
    }
    setBusy(false);
    await onChanged();
    panel?.close();
  }

  /** Keep it / Still on: the calendar's news answered; nothing else changes. */
  async function answer(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch {
      setBusy(false);
      return setMessage(SAVE_ERROR);
    }
    setBusy(false);
    await onChanged();
  }

  // Fields she changed (saved) that the calendar has differently: "Apple Calendar says … · Use that"
  // puts the calendar's back in the form (Save then lets the calendar's later changes in again).
  const cal = meeting?.cal;
  const differs: { label: string; use: Partial<Draft> }[] = [];
  if (meeting?.src && cal) {
    if (cal.title !== undefined && meeting.title !== cal.title) differs.push({ label: `“${cal.title}”`, use: { title: cal.title } });
    if (cal.date !== undefined && cal.start !== undefined && !meeting.allDay && (meeting.date !== cal.date || meeting.start !== cal.start)) {
      differs.push({ label: `${dayLabel(cal.date, today)} ${timeLabel(cal.start)}`, use: { date: cal.date, start: cal.start } });
    }
    if (cal.place !== undefined && meeting.how === "in-person" && meeting.place !== cal.place) differs.push({ label: cal.place, use: { place: cal.place } });
  }

  async function remove() {
    if (!meeting || busy) return;
    setBusy(true);
    try {
      await deleteMeeting(meeting.id, today);
    } catch {
      setBusy(false);
      return setMessage(SAVE_ERROR);
    }
    setBusy(false);
    await onChanged();
    panel?.close(meeting.id);
  }

  return (
    <div className="peek-body meeting-peek">
      <div className="peek-top">
        {phone && (
          <button type="button" className="phone-back" aria-label="Back" onClick={() => panel?.close()}>
            ←
          </button>
        )}
        <span className="peek-kicker">{suggestion ? W.inviteKicker : W.kicker}</span>
        <span className="peek-top-actions">
          {!phone && (
            <button type="button" className="peek-pill" onClick={() => panel?.close()}>
              Close
            </button>
          )}
        </span>
      </div>
      <form className="form-grid meeting-form" noValidate onSubmit={(e) => void save(e)}>
        <h2 className="form-full">{name}</h2>
        {from && <p className="form-full meeting-from">{W.from(source, from.calendar)}</p>}
        {suggestion && <p className="form-full meeting-from">{W.noReply}</p>}
        {(meeting?.upstream === "cancelled" || meeting?.upstream === "replaced") && (
          <p className="form-full meeting-upstream">
            {meeting.upstream === "replaced" ? W.movedIn(source) : W.cancelledIn(source)}{" "}
            <button type="button" disabled={busy} onClick={() => void answer(() => keepMeeting(meeting.id))}>
              {W.keepIt}
            </button>
          </p>
        )}
        {meeting?.upstream === "gone" && (
          <p className="form-full meeting-upstream">
            {W.goneFrom(source)}{" "}
            <button type="button" disabled={busy} onClick={() => void answer(() => stillOnMeeting(meeting.id))}>
              {W.stillOn}
            </button>{" "}
            <button type="button" disabled={busy} onClick={() => void remove()}>
              {W.remove}
            </button>
          </p>
        )}
        {differs.map((x) => (
          <p key={x.label} className="form-full meeting-upstream">
            {W.calendarSays(source, x.label)}{" "}
            <button type="button" onClick={() => set(x.use)}>
              {W.useThat}
            </button>
          </p>
        ))}
        <label className="form-field form-full">
          <span className="form-label">{W.title}</span>
          <input type="text" maxLength={MEETING_LIMITS.title} value={d.title} onChange={(e) => set({ title: e.target.value })} autoFocus={!meeting} />
        </label>
        <label className="form-field">
          <span className="form-label">{W.day}</span>
          <input type="date" value={d.date} onChange={(e) => set({ date: e.target.value })} />
        </label>
        <label className="form-field">
          <span className="form-label">{W.start}</span>
          <input type="time" value={d.start} onChange={(e) => set({ start: e.target.value })} />
        </label>
        <label className="form-field">
          <span className="form-label">{W.end}</span>
          <input type="time" value={d.end} onChange={(e) => set({ end: e.target.value })} />
        </label>
        <label className="form-field">
          <span className="form-label">{W.how}</span>
          <select value={d.how} onChange={(e) => set({ how: e.target.value as Meeting["how"] })}>
            <option value="in-person">{W.inPerson}</option>
            <option value="call">{W.call}</option>
          </select>
        </label>
        {inPerson ? (
          <>
            <label className="form-field form-full">
              <span className="form-label">{W.place}</span>
              <input type="text" maxLength={MEETING_LIMITS.place} value={d.place} onChange={(e) => set({ place: e.target.value })} />
            </label>
            <label className="form-field">
              <span className="form-label">{W.travel}</span>
              <input type="number" min={0} max={MEETING_LIMITS.travelMin} step={1} value={d.travel} onChange={(e) => set({ travel: e.target.value })} />
            </label>
            <label className="form-field">
              <span className="form-label">{W.ready}</span>
              <input type="number" min={0} max={MEETING_LIMITS.readyMin} step={1} value={d.ready} onChange={(e) => set({ ready: e.target.value })} />
            </label>
            {leave && <p className="form-full meeting-leave">{W.leaveBy(timeLabel(leave))}</p>}
          </>
        ) : (
          <label className="form-field form-full">
            <span className="form-label">{W.link}</span>
            <input type="text" inputMode="url" autoComplete="off" maxLength={MEETING_LIMITS.link} value={d.link} onChange={(e) => set({ link: e.target.value })} />
          </label>
        )}
        <label className="form-field form-full">
          <span className="form-label">{W.people}</span>
          <input type="text" value={d.people} onChange={(e) => set({ people: e.target.value })} />
        </label>
        <label className="form-field form-full">
          <span className="form-label">{W.notes}</span>
          <textarea rows={3} maxLength={MEETING_LIMITS.notes} value={d.notes} onChange={(e) => set({ notes: e.target.value })} />
        </label>
        <label className="form-full meeting-private">
          <input type="checkbox" checked={d.priv} onChange={(e) => set({ priv: e.target.checked })} /> {W.privateOnDue}
        </label>
        {message && <p className="form-message form-full">{message}</p>}
        <div className="form-actions form-full">
          <button type="submit" disabled={busy}>
            {meeting ? W.saveEdit : suggestion ? W.acceptSave : W.save}
          </button>
          {meeting && (
            <button type="button" className="icon" aria-label={`${W.delete}: ${meeting.title}`} title={W.delete} disabled={busy} onClick={() => void remove()}>
              {BIN_GLYPH}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
