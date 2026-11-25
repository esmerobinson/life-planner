import { useEffect, useState } from "react";
import { timeLabel } from "../domain/display";
import { isPast, leaveByTime, meetingWhere, upcomingMeetings } from "../domain/meetings";
import type { ISODate, Meeting } from "../domain/types";
import { NEW_MEETING } from "./MeetingPanel";
import { meetingDayLabel, MEETING_WORDS as W } from "./meetingWords";
import { usePanel } from "./panelContext";
import { useHubData } from "./useHubData";

/** Her wall clock now: the calendar date and "HH:MM", moving on each minute. */
function useClock(): { date: ISODate; time: string } {
  const read = () => {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` };
  };
  const [now, setNow] = useState(read);
  useEffect(() => {
    const id = window.setInterval(() => setNow(read), 30_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/**
 * Home's "Appointments/meetings" (Meetings Phase 1; Esme, 25 Nov 2026: her own words for it), on
 * the Today tab: today's meetings and the next 3 days', in time order, each with its time, title
 * (opens its panel) and where (a call's link opens it), and for one in person today when to leave.
 * A meeting that has ended fades; nothing is ever red or "missed". + Meeting is always there. With
 * nothing in the next 3 days it is one line, so Home is no taller than it must be.
 * PLACEMENT AND LOOK ARE PLACEHOLDERS for Esme and Design (meetings.css): at the top of Today's
 * list, before the Journal rows.
 */
export function AppointmentsSection({ today }: { today: ISODate }) {
  const { meetings, loaded } = useHubData(today);
  const panel = usePanel();
  const clock = useClock();
  const days = upcomingMeetings(meetings, today);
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
        {add}
      </div>
      {days.map((d) => (
        <div key={d.date} className="meetings-day">
          <h3>{meetingDayLabel(d.date, today)}</h3>
          <ul className="meetings-list">
            {d.meetings.map((m) => (
              <MeetingLine key={m.id} meeting={m} today={today} clock={clock} />
            ))}
          </ul>
        </div>
      ))}
      {/* Phases 2 and 3: "Suggestions waiting" (from calendars, chats and email) go here. */}
      <MeetingSuggestionsSlot />
    </section>
  );
}

/** Kept empty in Phase 1: where suggestions to accept will show (meetings-design.md 7.1). */
function MeetingSuggestionsSlot() {
  return null;
}

function MeetingLine({ meeting: m, today, clock }: { meeting: Meeting; today: ISODate; clock: { date: ISODate; time: string } }) {
  const panel = usePanel();
  const past = isPast(m, clock.date, clock.time);
  const where = meetingWhere(m);
  const leave = m.date === today && !past ? leaveByTime(m) : undefined;
  const when = `${timeLabel(m.start)}${m.end ? `–${timeLabel(m.end)}` : ""}`;
  return (
    <li className={past ? "meeting-line is-past" : "meeting-line"}>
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
        {where.place && <span className="meeting-where">{where.place}</span>}
        {where.link && (
          <a className="meeting-join" href={where.link} target="_blank" rel="noopener noreferrer">
            {W.join}
            <span className="visually-hidden">{`: ${m.title}`}</span>
          </a>
        )}
        {leave && <span className="meeting-leave">{W.leaveBy(timeLabel(leave))}</span>}
      </span>
    </li>
  );
}
