import { useEffect, useState } from "react";
import { calendarRunner, keyOfCalendar, loadCalendarSettings, pickedOf, setCalendarPicked, setCalendarPrivate, type CalendarSettings } from "../data/calendarSync";
import { askCalendarAccess, calendarAccess, hasCalendarBridge, listCalendars, type CalendarAccess, type CalendarInfo } from "../native/calendar";
import { MEETING_WORDS as W } from "./meetingWords";

/**
 * Calendars (Meetings Phase 2, 1 Dec 2026), on the Reminders page, in the Mac app only: whether
 * Esmeworld may see her calendars (asked kindly, by her own tap), which ones it reads, when it last
 * checked, Check now, and that meetings added here go into the "Esmeworld" calendar. Never red; a
 * problem is one calm line. LOOK IS A PLACEHOLDER (meetings.css).
 */
export function CalendarsCard() {
  const [access, setAccess] = useState<CalendarAccess>("unavailable");
  const [calendars, setCalendars] = useState<CalendarInfo[]>([]);
  const [settings, setSettings] = useState<CalendarSettings>(() => loadCalendarSettings());
  const [checking, setChecking] = useState(false);

  const reload = async () => {
    const a = await calendarAccess();
    setAccess(a);
    if (a === "full") setCalendars((await listCalendars()) ?? []);
    setSettings(loadCalendarSettings());
  };
  useEffect(() => {
    if (!hasCalendarBridge()) return;
    void reload();
    return calendarRunner.subscribe(() => setSettings(loadCalendarSettings()));
  }, []);

  if (!hasCalendarBridge() || access === "unavailable") return null;

  const picked = new Set(pickedOf(settings, calendars));
  const checkNow = async () => {
    setChecking(true);
    await calendarRunner.runNow();
    setChecking(false);
    setSettings(loadCalendarSettings());
  };
  const toggle = (c: CalendarInfo, on: boolean) => {
    setSettings(setCalendarPicked(c, on));
    void checkNow();
  };
  const privateKeys = new Set(settings.private ?? []);
  const togglePrivate = (c: CalendarInfo, on: boolean) => {
    setSettings(setCalendarPrivate(c, on));
    void checkNow();
  };
  const last = settings.last;
  const lastTime = last ? new Date(last.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s/g, "").toLowerCase() : "";

  return (
    <section className="calendars-card" aria-labelledby="calendars-card-title">
      <h2 id="calendars-card-title">{W.cardTitle}</h2>
      <p>{W.cardIntro}</p>
      {access === "none" && (
        <button type="button" onClick={() => void askCalendarAccess().then(async (a) => {
          setAccess(a);
          if (a === "full") {
            await reload();
            await checkNow();
          }
        })}>
          {W.cardAsk}
        </button>
      )}
      {(access === "denied" || access === "write-only") && <p>{W.cardDenied}</p>}
      {access === "full" && (
        <>
          <fieldset className="calendars-pick">
            <legend>{W.cardPick}</legend>
            {calendars.map((c) => (
              <div key={c.id} className="calendars-row">
                <label>
                  <input type="checkbox" checked={!c.esmeworld && picked.has(c.id)} disabled={c.esmeworld} onChange={(e) => toggle(c, e.target.checked)} />{" "}
                  {c.title}
                  {c.source ? ` (${c.source})` : ""}
                  {c.esmeworld ? ` ${W.cardEsmeworld}` : ""}
                </label>
                {!c.esmeworld && picked.has(c.id) && (
                  <label className="calendars-private">
                    <input
                      type="checkbox"
                      aria-label={W.cardPrivate(c.title)}
                      checked={privateKeys.has(keyOfCalendar(c))}
                      onChange={(e) => togglePrivate(c, e.target.checked)}
                    />{" "}
                    Private
                  </label>
                )}
              </div>
            ))}
          </fieldset>
          <p>{W.cardPrivateHint}</p>
          <p>{W.cardOut}</p>
          <p aria-live="polite">
            {last && !last.ok && last.problem !== "access" ? W.cardProblem : last ? W.cardLast(lastTime) : ""}{" "}
            <button type="button" disabled={checking} onClick={() => void checkNow()}>
              {W.cardCheckNow}
            </button>
          </p>
        </>
      )}
    </section>
  );
}
