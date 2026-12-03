import { useState, type FormEvent } from "react";
import { createCard } from "../../data/repo";
import {
  boardColumns, cardsInSeries, CONTENT_LIMITS, CONTENT_STAGES, NO_SERIES, seriesGroups, seriesOptions, type ContentCard, type ContentStage,
} from "../../domain/content";
import type { ISODate } from "../../domain/types";
import { useSaveError } from "../messages";
import { CardStrip, useColumnDrop } from "./CardStrip";
import { CONTENT_WORDS as W } from "./contentWords";
import { useReelLab } from "./useReelLab";

/** The series the Board shows: one name, NO_SERIES, or null (every card). Not remembered. */
type SeriesChoice = string | null;
/** The "All series" choice's value (a name no series has). */
const ALL = "__all-series__";

/** "Show by series": each series' cards together, episodes in order, each with its stage. */
function BySeries({ cards, imported, today, onChanged }: { cards: ContentCard[]; imported: string[]; today: ISODate; onChanged: () => Promise<void> }) {
  const groups = seriesGroups(cards, imported);
  if (!groups.length) return <p className="content-empty">{W.emptyColumn}</p>;
  return (
    <div className="content-series-groups">
      {groups.map((g) => {
        const name = g.series === NO_SERIES ? W.noSeries : g.series;
        return (
          <section key={g.series || ALL} className="content-series-group" aria-label={W.seriesGroupLabel(name, g.cards.length)}>
            <h2 className="content-col-head">
              {name} <span className="content-count">{g.cards.length}</span>
            </h2>
            <ul className="strip-list" aria-label={name}>
              {g.cards.map((c) => (
                <CardStrip key={c.id} card={c} today={today} onChanged={onChanged} showStage hideSeries />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Column({
  stage, cards, today, onChanged, hideSeries = false,
}: { stage: ContentStage; cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void>; hideSeries?: boolean }) {
  const drop = useColumnDrop(stage, today, onChanged);
  const name = W.stages[stage];
  return (
    <section
      className={drop.over ? "content-col is-over" : "content-col"}
      aria-label={W.columnLabel(name, cards.length)}
      data-stage={stage}
      {...drop.handlers}
    >
      <h2 className="content-col-head">
        {name} <span className="content-count">{cards.length}</span>
      </h2>
      {drop.saveError && <p className="form-message">{drop.saveError}</p>}
      {cards.length === 0 ? (
        <p className="content-empty">{W.emptyColumn}</p>
      ) : (
        <ul className="strip-list" aria-label={name}>
          {cards.map((c) => (
            <CardStrip key={c.id} card={c} today={today} onChanged={onChanged} draggable hideSeries={hideSeries} />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The Board: one column per stage (Idea → Posted), side by side on a computer and stacked on a
 * phone. Drag a card to another column, or use its arrow icon's Move to… (anywhere, and the only
 * way on a phone). Its calendar icon sets the post day, which puts it on the Posting schedule.
 * Series (3 Dec 2026): show one series (or none), or every card by series, so a series' episodes
 * show together.
 */
export function ContentBoard({ cards, today, onChanged }: { cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [series, setSeries] = useState<SeriesChoice>(null);
  const [bySeries, setBySeries] = useState(false);
  const { lab } = useReelLab();
  const { attempt, saveError } = useSaveError();
  const shown = cardsInSeries(cards, series);
  const columns = boardColumns(shown);
  const options = seriesOptions(cards, lab?.series ?? []);
  async function add(e: FormEvent) {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    // Added while one series is shown: the new idea is in that series.
    const inSeries = series ? { series } : {};
    if (await attempt(() => createCard({ title: t, ...inSeries }, today))) {
      setTitle("");
      await onChanged();
    }
  }
  return (
    <div className="content-board-wrap">
      <form className="form-row content-add" onSubmit={(e) => void add(e)}>
        <input
          type="text"
          aria-label={W.addLabel}
          placeholder={W.addPlaceholder}
          maxLength={CONTENT_LIMITS.title}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button type="submit" disabled={!title.trim()}>
          {W.add}
        </button>
      </form>
      <div className="form-row content-series-bar">
        <label>
          {W.seriesFilter}{" "}
          <select
            value={series === null ? ALL : series}
            onChange={(e) => setSeries(e.target.value === ALL ? null : e.target.value)}
          >
            <option value={ALL}>{W.allSeries}</option>
            {options.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
            <option value={NO_SERIES}>{W.noSeries}</option>
          </select>
        </label>
        <label>
          <input type="checkbox" checked={bySeries} onChange={(e) => setBySeries(e.target.checked)} /> {W.bySeries}
        </label>
      </div>
      {saveError && <p className="form-message">{saveError}</p>}
      {series !== null && shown.length === 0 && <p className="content-empty">{W.nothingInSeries}</p>}
      {bySeries ? (
        <BySeries cards={shown} imported={lab?.series ?? []} today={today} onChanged={onChanged} />
      ) : (
        <div className="content-board">
          {CONTENT_STAGES.map((s) => (
            <Column key={s} stage={s} cards={columns[s]} today={today} onChanged={onChanged} hideSeries={series !== null} />
          ))}
        </div>
      )}
    </div>
  );
}
