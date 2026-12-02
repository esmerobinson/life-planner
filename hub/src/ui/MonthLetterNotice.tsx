import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { ISODate } from "../domain/types";
import { lastMonthOf } from "../review/monthLetter";
import { MONTH_WORDS as W } from "../review/monthWords";
import { loadMonthLetterMarks, markNoticeHidden, MONTH_LETTER_EVENT, NOTICE_DAYS } from "../review/seen";
import "../review/monthly.css";

/**
 * Home, at the start of each month (the first NOTICE_DAYS days): last month's letter is ready, with
 * a link to it (the Journal's Monthly review tab) and "Not now". Gone once she opens the letter or
 * puts it away, on this device. PLACEHOLDER look and placement (magenta, the system font); wording
 * PROVISIONAL. Nothing here reads the journal.
 */
export function MonthLetterNotice({ today }: { today: ISODate }) {
  const month = lastMonthOf(today);
  const early = Number(today.slice(8, 10)) <= NOTICE_DAYS;
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!early) return;
    let live = true;
    const load = () =>
      void loadMonthLetterMarks().then(
        (m) => live && setShow(!m.opened.includes(month) && !m.hidden.includes(month)),
        () => live && setShow(false),
      );
    load();
    window.addEventListener(MONTH_LETTER_EVENT, load);
    return () => {
      live = false;
      window.removeEventListener(MONTH_LETTER_EVENT, load);
    };
  }, [early, month]);
  if (!early || !show) return null;
  return (
    <section className="month-notice" aria-label={W.noticeTitle(month)}>
      <p>
        <strong>{W.noticeTitle(month)}</strong>
      </p>
      <p>{W.noticeLine(month)}</p>
      <div className="form-actions">
        <Link to="/journal/monthly-review">{W.noticeOpen}</Link>
        <button type="button" className="btn-secondary" onClick={() => void markNoticeHidden(month).catch(() => undefined)}>
          {W.noticeLater}
        </button>
      </div>
    </section>
  );
}
