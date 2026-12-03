import { useEffect, useState } from "react";
import { createMeeting } from "../data/meetingsRepo";
import { calendarRunner } from "../data/calendarSync";
import { acceptSuggestion, dismissSuggestion, undoDismissSuggestion, type WaitingSuggestion } from "../data/suggestionsRepo";
import { timeLabel } from "../domain/display";
import { deviceZone, isPast, leaveByTime, meetingWhere, upcomingMeetings, type MeetingView } from "../domain/meetings";
import { clockOf, looksLikeCall, parseMeetingLine } from "../domain/meetingParse";
import type { ISODate } from "../domain/types";
import {
  askCalendarAccess, calendarAccess, calshowLink, hasCalendarBridge, isIOS, openCalendarOn, type CalendarAccess,
} from "../native/calendar";
import { deleteMeeting, keepMeeting, stillOnMeeting } from "../data/repo";
import { NEW_MEETING, setNewMeetingDraft } from "./MeetingPanel";
import { meetingDayLabel, MEETING_WORDS as W, sourceName } from "./meetingWords";
import { SAVE_ERROR } from "./messages";
import { usePanel } from "./panelContext";
import { useHubData } from "./useHubData";
import { useWaitingSuggestions } from "./useSuggestions";

/** Her wall clock now: the calendar date and "HH:MM", moving on each minute. */
function useClock(): { date: ISODate; time: string } {
  const [now, setNow] = useState(() => clockOf(new Date()));
  useEffect(() => {
    const id = window.setInterval(() => setNow(clockOf(new Date())), 30_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/** How many invites show before "N more". */
const INVITES_SHOWN = 3;

/**
 * Home's "Appointments/meetings" (Meetings Phase 1; Esme, 25 Nov 2026: her own words for it), on
 * the Today tab: today's meetings and the next 3 days', in time order, each with its time, title
 * (opens its panel) and where (a call's link opens it), and for one in person today when to leave.
 * A meeting that has ended fades; nothing is ever red or "missed". + Meeting is always there. With
 * nothing in the next 3 days it is one line, so Home is no taller than it must be.
 * Meetings Phase 2 (1 Dec 2026): meetings from her calendars too (one the calendar cancelled struck
 * through with Keep it; one gone from it asks Still on?), invites she hasn't answered (Accept /
 * Edit / Dismiss), Open Calendar on today, and the easy add ("Dentist Thu 3pm").
 * PLACEMENT AND LOOK ARE PLACEHOLDERS for Esme and Design (meetings.css): at the top of Today's
 * list, before the Journal rows.
 */
export function AppointmentsSection({ today }: { today: ISODate }) {
  const { meetings, loaded, refresh } = useHubData(today);
  const { suggestions, refresh: refreshSuggestions } = useWaitingSuggestions(today);
  const panel = usePanel();
  const clock = useClock();
  const days = upcomingMeetings(meetings, today);
  const changed = async () => {
    await Promise.all([refresh(), refreshSuggestions()]);
  };
  const add = (
    <button type="button" className="meetings-add" onClick={() => panel?.open(NEW_MEETING)}>
      {W.add}
    </button>
  );
  return (
    <section className="meetings-home" aria-labelledby="meetings-home-title">
      <div className="meetings-home-head">
        <h2 id="meetings-home-title">{W.section}</h2>
        {loaded && days.length === 0 && <p className="meetings-empty">{W.empty}</p>}
        <CalendarLink date={today} />
        {add}
      </div>
      <EasyAdd today={today} clock={clock} onAdded={changed} />
      {days.map((d) => (
        <div key={d.date} className="meetings-day">
          <h3>{meetingDayLabel(d.date, today)}</h3>
          <ul className="meetings-list">
            {d.meetings.map((m) => (
              <MeetingLine key={m.id} meeting={m} today={today} clock={clock} onChanged={changed} />
            ))}
          </ul>
        </div>
      ))}
      <Invites suggestions={suggestions} today={today} onChanged={changed} />
      <AskCalendars />
    </section>
  );
}

/** Open Calendar on today: the Mac app opens Calendar.app; the iPhone's Calendar app on the phone; nothing elsewhere. */
function CalendarLink({ date }: { date: ISODate }) {
  if (hasCalendarBridge()) {
    return (
      <button type="button" className="meetings-calendar" onClick={() => void openCalendarOn(date)}>
        {W.openCalendar}
      </button>
    );
  }
  if (isIOS()) {
    return (
      <a className="meetings-calendar" href={calshowLink(date)}>
        {W.openCalendar}
      </a>
    );
  }
  return null;
}

/**
 * The easy add: one line ("Dentist Thu 3pm", "Consulta amanhã 15h"); what it understood shows
 * under it. With a title, a day and a time, Add adds it (a call when its words say so, else in
 * person like the quick add; on the Mac
 * it goes into the Esmeworld calendar too). Anything missing: Add opens the full form with what
 * there is.
 */
function EasyAdd({ today, clock, onAdded }: { today: ISODate; clock: { date: ISODate; time: string }; onAdded: () => Promise<void> }) {
  const panel = usePanel();
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const parsed = text.trim() ? parseMeetingLine(text, today, clock.date === today ? clock.time : "00:00") : null;
  const complete = parsed && parsed.title && parsed.date && parsed.start;
  const understood = complete ? `${parsed.title} · ${meetingDayLabel(parsed.date!, today)} · ${timeLabel(parsed.start!)}` : "";

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !parsed) return;
    if (!complete) {
      setNewMeetingDraft({ title: parsed.title || text.trim(), ...(parsed.date ? { date: parsed.date } : {}), ...(parsed.start ? { start: parsed.start } : {}) });
      setText("");
      panel?.open(NEW_MEETING);
      return;
    }
    setBusy(true);
    try {
      // A call or video by its words ("Call Ana 9am"): one alert; else in person, like the quick add.
      await createMeeting({ title: parsed.title.slice(0, 120), date: parsed.date!, start: parsed.start!, how: looksLikeCall(parsed.title) ? "call" : "in-person", tz: deviceZone() }, today);
      setText("");
      setNote(W.easyAdded(understood));
    } catch {
      setNote(SAVE_ERROR);
    }
    setBusy(false);
    await onAdded();
  }

  return (
    <form className="meetings-easy" onSubmit={(e) => void add(e)}>
      <input
        type="text"
        aria-label={W.easyLabel}
        placeholder={W.easyPlaceholder}
        maxLength={200}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setNote("");
        }}
      />
      <button type="submit" disabled={busy || !text.trim()}>
        {W.easyAdd}
      </button>
      <span className="meetings-easy-note" aria-live="polite">
        {parsed ? (complete ? understood : W.easyNeeds) : note}
      </span>
    </form>
  );
}

function MeetingLine({
  meeting: m, today, clock, onChanged,
}: { meeting: MeetingView; today: ISODate; clock: { date: ISODate; time: string }; onChanged: () => Promise<void> }) {
  const panel = usePanel();
  const [problem, setProblem] = useState("");
  const past = isPast(m, clock.date, clock.time);
  const cancelled = m.status === "cancelled" && (m.upstream === "cancelled" || m.upstream === "replaced");
  const where = meetingWhere(m);
  const leave = m.date === today && !past && !cancelled && !m.allDay ? leaveByTime(m) : undefined;
  const when = m.allDay ? W.allDay : `${timeLabel(m.start)}${m.end ? `–${timeLabel(m.end)}` : ""}`;
  const source = sourceName(m.from?.kind);
  const act = async (fn: () => Promise<void>) => {
    try {
      await fn();
      setProblem("");
    } catch {
      setProblem(SAVE_ERROR);
    }
    await onChanged();
  };
  return (
    <li className={["meeting-line", past ? "is-past" : "", cancelled ? "is-cancelled" : "", m.upstream === "gone" ? "is-gone" : ""].filter(Boolean).join(" ")}>
      <span className="meeting-time">{when}</span>
      <span className="meeting-main">
        {past && <span className="visually-hidden">{W.pastLead}</span>}
        {panel ? (
          <button type="button" className="meeting-open" onClick={() => panel.open(m.id)}>
            {m.title}
          </button>
        ) : (
          <span>{m.title}</span>
        )}
        {!cancelled && where.place && <span className="meeting-where">{where.place}</span>}
        {!cancelled && where.link && (
          <a className="meeting-join" href={where.link} target="_blank" rel="noopener noreferrer" aria-label={`${W.join}: ${m.title}`}>
            {W.join}
          </a>
        )}
        {leave && <span className="meeting-leave">{W.leaveBy(timeLabel(leave))}</span>}
        {cancelled && (
          <span className="meeting-upstream">
            {m.upstream === "replaced" ? W.movedIn(source) : W.cancelledIn(source)}{" "}
            <button type="button" onClick={() => void act(() => keepMeeting(m.id))} aria-label={`${W.keepIt}: ${m.title}`}>
              {W.keepIt}
            </button>
          </span>
        )}
        {m.upstream === "gone" && (
          <span className="meeting-upstream">
            {W.goneFrom(source)}{" "}
            <button type="button" onClick={() => void act(() => stillOnMeeting(m.id))} aria-label={`${W.stillOn}: ${m.title}`}>
              {W.stillOn}
            </button>{" "}
            <button type="button" onClick={() => void act(() => deleteMeeting(m.id, today))} aria-label={`${W.remove}: ${m.title}`}>
              {W.remove}
            </button>
          </span>
        )}
        {problem && <span className="form-message">{problem}</span>}
      </span>
    </li>
  );
}

/** Invites she hasn't answered: up to 3, then "N more". Accept / Edit / Dismiss (Undo for a moment). */
function Invites({ suggestions, today, onChanged }: { suggestions: WaitingSuggestion[]; today: ISODate; onChanged: () => Promise<void> }) {
  const panel = usePanel();
  const [all, setAll] = useState(false);
  const [undo, setUndo] = useState<{ id: string; title: string } | null>(null);
  const [problem, setProblem] = useState("");
  if (!suggestions.length && !undo) return null;
  const shown = all ? suggestions : suggestions.slice(0, INVITES_SHOWN);
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setProblem("");
    } catch {
      setProblem(SAVE_ERROR);
    }
    await onChanged();
  };
  return (
    <div className="meetings-invites">
      {suggestions.length > 0 && <h3>{W.suggestions(suggestions.length)}</h3>}
      <ul className="meetings-list">
        {shown.map(({ suggestion: s, view: v }) => {
          const where = v.how === "call" ? (v.link ? W.video : "") : (v.place ?? "");
          const when = `${meetingDayLabel(v.date, today)} · ${v.allDay ? W.allDay : timeLabel(v.start)}`;
          return (
            <li key={s.id} className="meeting-invite">
              <span className="meeting-main">
                <strong>{v.title}</strong>
                <span>{when}</span>
                {where && <span className="meeting-where">{where}</span>}
              </span>
              <span className="meeting-invite-note">
                {s.label ? `${s.label}. ` : ""}
                {W.noReply}
              </span>
              <span className="meeting-invite-actions">
                <button type="button" onClick={() => void act(() => acceptSuggestion(s.id, today))} aria-label={`${W.accept}: ${v.title}`}>
                  {W.accept}
                </button>
                {panel && (
                  <button type="button" onClick={() => panel.open(s.id)} aria-label={`${W.edit}: ${v.title}`}>
                    {W.edit}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void act(async () => {
                    await dismissSuggestion(s.id, today);
                    setUndo({ id: s.id, title: v.title });
                  })}
                  aria-label={`${W.dismiss}: ${v.title}`}
                >
                  {W.dismiss}
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      {suggestions.length > INVITES_SHOWN && (
        <button type="button" className="meetings-more" onClick={() => setAll(!all)}>
          {all ? W.fewer : W.more(suggestions.length - INVITES_SHOWN)}
        </button>
      )}
      {undo && (
        <p className="meetings-undo" aria-live="polite">
          {W.dismissed(undo.title)}{" "}
          <button
            type="button"
            onClick={() => void act(async () => {
              await undoDismissSuggestion(undo.id);
              setUndo(null);
            })}
          >
            {W.undo}
          </button>
        </p>
      )}
      {problem && <p className="form-message">{problem}</p>}
    </div>
  );
}

/**
 * On the Mac, before she has said whether Esmeworld may see her calendars: one calm line asking,
 * kindly. Her yes shows macOS's own question; then her calendars are read. Said no: nothing here
 * (the Calendars card on the Reminders page says how to allow it).
 */
function AskCalendars() {
  const [access, setAccess] = useState<CalendarAccess>("unavailable");
  useEffect(() => {
    let live = true;
    if (hasCalendarBridge()) void calendarAccess().then((a) => live && setAccess(a));
    return () => {
      live = false;
    };
  }, []);
  if (access !== "none") return null;
  return (
    <p className="meetings-ask">
      {W.askCalendars}{" "}
      <button
        type="button"
        onClick={() => void askCalendarAccess().then((a) => {
          setAccess(a);
          if (a === "full") void calendarRunner.runNow();
        })}
      >
        {W.askCalendarsYes}
      </button>
    </p>
  );
}
