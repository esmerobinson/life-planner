import { useState, type DragEvent, type ReactNode } from "react";
import { setCardStage, setPostDate } from "../../data/repo";
import { CONTENT_STAGES, defaultPostTime, isContentTime, isLate, POST_DAYS, postedDay, type ContentCard, type ContentStage } from "../../domain/content";
import { addDays, daysBetween, weekdayOf } from "../../domain/dates";
import { dayLabel } from "../../domain/display";
import type { ISODate } from "../../domain/types";
import { ARROW_GLYPH, CALENDAR_GLYPH, IconPopover } from "../IconPopover";
import { useSaveError } from "../messages";
import { useOpenOnBodyClick } from "../TaskRow";
import { usePanel } from "../panelContext";
import { CONTENT_WORDS as W } from "./contentWords";
import { cardReelCode, cardTitleShown } from "../../domain/contentWorkflow";
import { ReelThumb, WatchButton } from "./reelLab/ReelPlayer";
import { useReels } from "./reelLab/reelsContext";
import { RenameTitle } from "./workflow/RenameTitle";

/** The drag's data type on the Board (a card id). */
export const CARD_DRAG_TYPE = "application/x-esmeworld-card";

/** Her next `n` posting days from today (today counts when it is one). */
export function nextSlots(today: ISODate, n = 3): ISODate[] {
  const out: ISODate[] = [];
  for (let d = today; out.length < n; d = addDays(d, 1)) if (POST_DAYS.includes(weekdayOf(d))) out.push(d);
  return out;
}

/** The small line under a card's title: its post day (late in the overdue red), or when it went out. */
export function CardLine({
  card, today, showStage = false, hideSeries = false,
}: { card: ContentCard; today: ISODate; showStage?: boolean; hideSeries?: boolean }) {
  const parts: ReactNode[] = [];
  if (showStage) parts.push(<span key="stage" className="chip content-stage-chip">{W.stages[card.stage]}</span>);
  // Its format (15 Dec 2026: key info on the card), then its series, unless the view is of one already.
  if (card.format) parts.push(<span key="format">{card.format}</span>);
  if (card.series && !hideSeries) parts.push(<span key="series" className="content-series">{card.series}</span>);
  const went = card.stage === "posted" ? postedDay(card) : undefined;
  if (went) parts.push(<span key="posted">{W.postedLine(went, today)}</span>);
  else if (card.postDate) {
    parts.push(
      <span key="post" className={isLate(card, today) ? "strip-late" : undefined}>
        {W.postLine(card.postDate, today, card.postTime)}
        {isLate(card, today) && ` · ${W.late(daysBetween(card.postDate, today))}`}
      </span>,
    );
  }
  if (card.from?.kind === "planner") parts.push(<span key="from" className="content-from">{W.fromPlanner}</span>);
  if (!parts.length) return null;
  return (
    <div className="strip-meta content-line">
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && " · "}
          {p}
        </span>
      ))}
    </div>
  );
}

/** The arrow icon on a card: Move to… one of the other columns (the phone's way to move a card). */
export function MoveStageMenu({ card, today, onChanged }: { card: ContentCard; today: ISODate; onChanged: () => Promise<void> }) {
  const { attempt, saveError } = useSaveError();
  return (
    <IconPopover icon={ARROW_GLYPH} label={W.moveLabel(card.title)} tooltip={W.moveTo} groupLabel={W.moveGroup(card.title)} message={saveError}>
      {(close) =>
        CONTENT_STAGES.filter((s) => s !== card.stage).map((s) => (
          <button
            key={s}
            type="button"
            onClick={async () => {
              const ok = await attempt(() => setCardStage(card.id, s, today));
              close(!ok);
              if (ok) await onChanged();
            }}
          >
            {W.stages[s]}
          </button>
        ))
      }
    </IconPopover>
  );
}

/** The calendar icon on a card: Post on one of the next posting days, or a day (and time) of her own, or No day. */
export function PostOnMenu({ card, today, onChanged }: { card: ContentCard; today: ISODate; onChanged: () => Promise<void> }) {
  const { attempt, saveError } = useSaveError();
  const [day, setDay] = useState(card.postDate ?? "");
  const [time, setTime] = useState(card.postTime ?? "");
  async function save(date: ISODate | undefined, t: string | undefined, close: (refocus?: boolean) => void) {
    const ok = await attempt(() => setPostDate(card.id, date, t && isContentTime(t) ? t : undefined, today));
    close(!ok);
    if (ok) await onChanged();
  }
  return (
    <IconPopover icon={CALENDAR_GLYPH} label={W.postOnLabel(card.title)} tooltip={W.postOn} groupLabel={W.postOnGroup(card.title)} message={saveError}>
      {(close) => (
        <>
          <div className="pop-menu-label">{W.nextSlots}</div>
          {nextSlots(today).map((d) => (
            // A posting day keeps the card's time, else the default (12:30 in New York, in her time).
            <button key={d} type="button" onClick={() => void save(d, card.postTime ?? defaultPostTime(d), close)}>
              {dayLabel(d, today)}
            </button>
          ))}
          <hr />
          <label className="pop-menu-label content-pop-field">
            {W.dayField}
            <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          <label className="pop-menu-label content-pop-field">
            {W.timeField}
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
          <button type="button" disabled={!day} onClick={() => void save(day, time, close)}>
            {W.set}
          </button>
          {card.postDate && (
            <>
              <hr />
              <button type="button" onClick={() => void save(undefined, undefined, close)}>
                {W.clear}
              </button>
            </>
          )}
        </>
      )}
    </IconPopover>
  );
}

/**
 * One card as a strip (the task strip's look, no tick box): title (opens its side panel), the
 * post line, and the two icons (Post on, Move to…). On the Board it can be dragged to a column.
 */
export function CardStrip({
  card, today, onChanged, draggable = false, showStage = false, hideSeries = false, extra,
}: {
  card: ContentCard;
  today: ISODate;
  onChanged: () => Promise<void>;
  draggable?: boolean;
  /** The Schedule shows each card's stage (the Board's columns already say it). */
  showStage?: boolean;
  /** The view is of one series: its name isn't repeated on each card. */
  hideSeries?: boolean;
  extra?: ReactNode;
}) {
  const openOnClick = useOpenOnBodyClick(card.id);
  const reels = useReels();
  // A card made from a reel reads like a plan (Esme, 15 Dec 2026): its thumbnail, a human title (a
  // bare code title shows the reel's premise), its key line, its hook and Watch.
  const code = cardReelCode(card);
  const reel = code ? reels?.byCode.get(code) : undefined;
  const shown = reels ? cardTitleShown(card, reels.byCode) : card.title;
  function onDragStart(e: DragEvent<HTMLLIElement>) {
    e.dataTransfer.setData(CARD_DRAG_TYPE, card.id);
    e.dataTransfer.setData("text/plain", card.title);
    e.dataTransfer.effectAllowed = "move";
  }
  return (
    <li
      className={code ? "strip no-tick content-card has-reel" : "strip no-tick content-card"}
      draggable={draggable || undefined}
      onDragStart={draggable ? onDragStart : undefined}
      data-card={card.id}
    >
      {code && <ReelThumb reel={reel} code={code} pictures={!!reels?.pictures} />}
      <div className={openOnClick ? "strip-body openable" : "strip-body"} onClick={openOnClick}>
        <RenameTitle card={card} shown={shown} today={today} onChanged={onChanged} />
        <CardLine card={card} today={today} showStage={showStage} hideSeries={hideSeries} />
        {card.hook && <div className="strip-meta cs-cardhook">“{card.hook}”</div>}
        {code && <WatchButton code={code} url={reel?.url ?? card.link} title={shown} className="cs-watchlink" />}
      </div>
      <div className="strip-actions">
        {extra}
        <PostOnMenu card={card} today={today} onChanged={onChanged} />
        <MoveStageMenu card={card} today={today} onChanged={onChanged} />
      </div>
    </li>
  );
}

/** A column's drop target handlers (the Board on a computer). */
export function useColumnDrop(stage: ContentStage, today: ISODate, onChanged: () => Promise<void>) {
  const { attempt, saveError } = useSaveError();
  const [over, setOver] = useState(false);
  return {
    over,
    saveError,
    handlers: {
      onDragOver(e: DragEvent<HTMLElement>) {
        if (!e.dataTransfer.types.includes(CARD_DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (!over) setOver(true);
      },
      onDragLeave(e: DragEvent<HTMLElement>) {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      async onDrop(e: DragEvent<HTMLElement>) {
        const id = e.dataTransfer.getData(CARD_DRAG_TYPE);
        setOver(false);
        if (!id) return;
        e.preventDefault();
        if (await attempt(() => setCardStage(id, stage, today))) await onChanged();
      },
    },
  };
}
