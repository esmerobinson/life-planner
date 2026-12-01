import { useState, type FormEvent } from "react";
import { createCard } from "../../data/repo";
import { boardColumns, CONTENT_LIMITS, CONTENT_STAGES, type ContentCard, type ContentStage } from "../../domain/content";
import type { ISODate } from "../../domain/types";
import { useSaveError } from "../messages";
import { CardStrip, useColumnDrop } from "./CardStrip";
import { CONTENT_WORDS as W } from "./contentWords";

function Column({
  stage, cards, today, onChanged,
}: { stage: ContentStage; cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void> }) {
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
            <CardStrip key={c.id} card={c} today={today} onChanged={onChanged} draggable />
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
 */
export function ContentBoard({ cards, today, onChanged }: { cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void> }) {
  const [title, setTitle] = useState("");
  const { attempt, saveError } = useSaveError();
  const columns = boardColumns(cards);
  async function add(e: FormEvent) {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    if (await attempt(() => createCard({ title: t }, today))) {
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
      {saveError && <p className="form-message">{saveError}</p>}
      <div className="content-board">
        {CONTENT_STAGES.map((s) => (
          <Column key={s} stage={s} cards={columns[s]} today={today} onChanged={onChanged} />
        ))}
      </div>
    </div>
  );
}
