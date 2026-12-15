import { useState } from "react";
import { updateCard } from "../../../data/repo";
import { CONTENT_LIMITS, type ContentCard } from "../../../domain/content";
import type { ISODate } from "../../../domain/types";
import { useSaveError } from "../../messages";
import { usePanel } from "../../panelContext";
import { CONTENT_WORDS as W } from "../contentWords";
import { AutoField } from "./AutoField";

/**
 * A card's title with a visible ✎ (Esme, 15 Dec 2026: "i can rename"): the title opens the card;
 * ✎ turns it into a field in place that saves as she types (and on Enter or leaving it). A blank
 * title is never saved (the card keeps its last one). `shown`: the title as displayed (a code title
 * shows the reel's premise); renaming starts from it.
 */
export function RenameTitle({
  card, shown, today, onChanged, className = "strip-title strip-open", as = "button",
}: {
  card: ContentCard;
  shown: string;
  today: ISODate;
  onChanged?: () => Promise<void>;
  className?: string;
  /** "button" opens the card's panel; "text" is just the title; "heading" a level-2 heading. */
  as?: "button" | "text" | "heading";
}) {
  const panel = usePanel();
  const [editing, setEditing] = useState(false);
  const { attempt, saveError } = useSaveError();
  async function save(v: string) {
    const t = v.trim();
    if (!t || t === card.title) return;
    if (await attempt(() => updateCard(card.id, { title: t }, today))) await onChanged?.();
  }
  return (
    <span className="cs-rename">
      {editing ? (
        <AutoField
          value={card.title === shown ? card.title : shown}
          label={W.titleField(shown)}
          max={CONTENT_LIMITS.title}
          className="cs-renamefield"
          save={save}
          autoFocus
          onEnter={() => setEditing(false)}
          onEscape={() => setEditing(false)}
        />
      ) : as === "button" && panel ? (
        <button type="button" className={className} onClick={() => panel.open(card.id)}>
          {shown}
        </button>
      ) : as === "heading" ? (
        <h2 className={className}>{shown}</h2>
      ) : (
        <span className={className}>{shown}</span>
      )}
      <button
        type="button"
        className="cs-iconbtn cs-renamebtn"
        aria-label={editing ? W.done : W.renameLabel(shown)}
        title={editing ? W.done : W.rename}
        aria-pressed={editing}
        onMouseDown={(e) => editing && e.preventDefault()}
        onClick={() => setEditing((on) => !on)}
      >
        {editing ? "✓" : "✎"}
      </button>
      {saveError && <span className="form-message">{saveError}</span>}
    </span>
  );
}
