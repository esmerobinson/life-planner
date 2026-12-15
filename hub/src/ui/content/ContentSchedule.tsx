import { useState } from "react";
import { setPostDate } from "../../data/repo";
import {
  CONTENT_STAGES, defaultPostTime, lateCards, monthReview, postedDay, postedLog, scheduleWeeks, shiftMonth, undatedScheduled, unplannedCards,
  type ContentCard, type ScheduleWeek,
} from "../../domain/content";
import { addDays, mondayOf, monthOf } from "../../domain/dates";
import { dayLabel, monthName, shortDate } from "../../domain/display";
import type { ISODate } from "../../domain/types";
import { CALENDAR_GLYPH, IconPopover } from "../IconPopover";
import { useSaveError } from "../messages";
import { CardStrip } from "./CardStrip";
import { CONTENT_WORDS as W } from "./contentWords";
import { instagramCode, WatchButton } from "./reelLab/ReelPlayer";

/** An open posting day's "Plan a card": the cards with no day yet; choosing one gives it this day. */
function PlanCard({ date, cards, today, onChanged }: { date: ISODate; cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void> }) {
  const { attempt, saveError } = useSaveError();
  const day = dayLabel(date, today);
  const choices = unplannedCards(cards);
  return (
    <IconPopover icon={CALENDAR_GLYPH} label={W.planLabel(day)} tooltip={W.planCard} groupLabel={W.planLabel(day)} message={saveError}>
      {(close) =>
        choices.length === 0 ? (
          <p className="pop-menu-label">{W.nothingToPlan}</p>
        ) : (
          choices.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={async () => {
                const ok = await attempt(() => setPostDate(c.id, date, c.postTime ?? defaultPostTime(date), today));
                close(!ok);
                if (ok) await onChanged();
              }}
            >
              {`${c.title} · ${W.stages[c.stage]}`}
            </button>
          ))
        )
      }
    </IconPopover>
  );
}

function weekTitle(w: ScheduleWeek, today: ISODate): string {
  const mon = mondayOf(today);
  if (w.monday === mon) return W.thisWeek;
  if (w.monday === addDays(mon, 7)) return W.nextWeek;
  return W.weekOf(shortDate(w.monday, today));
}

/** The monthly review: what went out, how many posting days were used, what's planned and what's in the pipe. */
function MonthReviewBox({ cards, today }: { cards: ContentCard[]; today: ISODate }) {
  const [month, setMonth] = useState(monthOf(today));
  const r = monthReview(cards, month, today);
  const stages = CONTENT_STAGES.filter((s) => s !== "posted") as (keyof typeof r.pipeline)[];
  return (
    <section className="month-progress content-review" aria-label={W.review(month)}>
      <div className="bar-label">
        <span>
          <b>{W.review(month)}</b>
        </span>
        <span className="btn-group">
          <button type="button" className="btn-secondary" aria-label={W.prevMonth} onClick={() => setMonth((m) => shiftMonth(m, -1))}>
            ‹
          </button>
          <button
            type="button"
            className="btn-secondary"
            aria-label={W.nextMonth}
            disabled={month >= monthOf(today)}
            onClick={() => setMonth((m) => shiftMonth(m, 1))}
          >
            ›
          </button>
        </span>
      </div>
      <p className="content-review-line">{W.wentOut(r.posted.length, r.slots, r.slotsUsed)}</p>
      {r.posted.length === 0 ? (
        <p className="content-empty">{W.nothingWentOut}</p>
      ) : (
        <ul className="plain-list content-review-list" aria-label={`${monthName(`${month}-01`)}: ${W.postedLog}`}>
          {r.posted.map((c) => (
            <li key={c.id}>{`${dayLabel(postedDay(c)!, today)} · ${c.title}`}</li>
          ))}
        </ul>
      )}
      {month === monthOf(today) && (
        <>
          {r.planned.length > 0 && <p className="content-review-line">{W.plannedRest(r.planned.length)}</p>}
          <p className="content-review-line">
            <b>{W.inThePipe}</b>
            {": "}
            {stages.map((s) => `${W.stages[s]} ${r.pipeline[s]}`).join(" · ")}
          </p>
        </>
      )}
    </section>
  );
}

/**
 * The Posting schedule: the same cards as the Board, by post day. The monthly review first, then
 * the cards not posted on their day, the coming weeks (her posting days always shown and marked;
 * an open one offers "Plan a card"), the scheduled cards with no day yet, and the Posted log.
 */
export function ContentSchedule({ cards, today, onChanged }: { cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void> }) {
  const weeks = scheduleWeeks(cards, today);
  const late = lateCards(cards, today);
  const undated = undatedScheduled(cards);
  const log = postedLog(cards);
  return (
    <div className="content-schedule">
      <MonthReviewBox cards={cards} today={today} />
      {late.length > 0 && (
        <section aria-labelledby="content-late">
          <h2 id="content-late">{W.notPostedYet}</h2>
          <ul className="strip-list" aria-label={W.notPostedYet}>
            {late.map((c) => (
              <CardStrip key={c.id} card={c} today={today} onChanged={onChanged} showStage />
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="content-coming">
        <h2 id="content-coming">{W.comingUp}</h2>
        {weeks.map((w) => (
          <section key={w.monday} className="content-week" aria-label={weekTitle(w, today)}>
            <h3>{weekTitle(w, today)}</h3>
            <ul className="plain-list content-days">
              {w.days.map((d) => {
                const label = dayLabel(d.date, today);
                return (
                  <li key={d.date} className={d.slot ? "content-day is-slot" : "content-day"} data-date={d.date}>
                    <div className="content-day-head">
                      <span className="content-day-name">{label}</span>
                      {d.slot && <span className="chip content-slot-chip">{W.slot}</span>}
                      {d.slot && d.cards.length === 0 && (
                        <>
                          <span className="content-open-slot">{W.openSlot}</span>
                          <PlanCard date={d.date} cards={cards} today={today} onChanged={onChanged} />
                        </>
                      )}
                    </div>
                    {d.cards.length > 0 && (
                      <ul className="strip-list" aria-label={label}>
                        {d.cards.map((c) => (
                          <CardStrip key={c.id} card={c} today={today} onChanged={onChanged} showStage />
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </section>
      {undated.length > 0 && (
        <section aria-labelledby="content-undated">
          <h2 id="content-undated">{W.noDayYet}</h2>
          <ul className="strip-list" aria-label={W.noDayYet}>
            {undated.map((c) => (
              <CardStrip key={c.id} card={c} today={today} onChanged={onChanged} showStage />
            ))}
          </ul>
        </section>
      )}
      <details className="done-fold content-posted">
        <summary>{`${W.postedLog} (${log.length})`}</summary>
        {log.length === 0 ? (
          <p>{W.nothingPosted}</p>
        ) : (
          <ul className="strip-list" aria-label={W.postedLog}>
            {log.map((c) => (
              <CardStrip
                key={c.id}
                card={c}
                today={today}
                onChanged={onChanged}
                extra={
                  // Her own post on Instagram plays in the app (15 Dec 2026); any other link opens outside.
                  c.postedUrl && instagramCode(c.postedUrl) ? (
                    <WatchButton code={instagramCode(c.postedUrl)!} url={c.postedUrl} title={c.title} label={W.openPost} className="quiet-link" />
                  ) : c.postedUrl ? (
                    <a className="quiet-link" href={c.postedUrl} target="_blank" rel="noreferrer">
                      {W.openPost}
                    </a>
                  ) : undefined
                }
              />
            ))}
          </ul>
        )}
      </details>
    </div>
  );
}
