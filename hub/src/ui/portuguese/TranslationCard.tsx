import { useEffect, useState } from "react";
import { loadEntry } from "../../portuguese/content";
import { cardId, MAX_QUOTE, type PtCardRow } from "../../portuguese/rows";
import { saveCard, unsaveCard } from "../../data/portugueseRepo";
import { useSaveError } from "../messages";
import type { TranslateResult } from "./SelectionTranslate";

export interface TranslationCardProps {
  result: TranslateResult;
  chapter: number;
  cards: PtCardRow[];
  onClear: () => void;
}

/** One highlight-to-translate result, shown in the details-panel slot. */
export function TranslationCard({ result, chapter, cards, onClear }: TranslationCardProps) {
  const [phraseGloss, setPhraseGloss] = useState<string | null>(null);
  const { attempt, saveError } = useSaveError();

  useEffect(() => {
    let live = true;
    setPhraseGloss(null);
    if (result.phraseKey)
      loadEntry(result.phraseKey)
        .then((e) => live && setPhraseGloss(e?.gloss ?? null))
        .catch((e) => console.warn("[portuguese] could not load phrase", result.phraseKey, e));
    return () => {
      live = false;
    };
  }, [result.phraseKey]);

  const id = cardId("phrase", result.quote);
  const tooLong = result.quote.length > MAX_QUOTE;
  const saved = cards.some((c) => c.id === id && !c.removed);

  return (
    <aside className="pt-details" aria-label="Translation">
      <div className="pt-label">TRANSLATION</div>
      <div className="pt-d-word">{result.quote}</div>
      {result.phraseKey && phraseGloss && <div className="pt-d-gloss">{phraseGloss}</div>}
      {result.words.length > 0 && (
        <ul className="pt-bullets">
          {result.words.map((w, i) => (
            <li key={i}>
              <b>{w.text}</b> · {w.gloss}
            </li>
          ))}
        </ul>
      )}
      <div className="pt-d-sub">This sentence in English</div>
      <div className="pt-ex">{result.en}</div>
      <div className="pt-actions">
        <button
          className="pt-pill pt-pill-save"
          disabled={tooLong}
          onClick={() =>
            attempt(() =>
              saved ? unsaveCard("phrase", result.quote) : saveCard("phrase", result.quote, chapter, result.para, result.quote),
            )
          }
        >
          {saved ? "Saved ✓" : "Save to Turns of phrase"}
        </button>
      </div>
      {tooLong && <div className="pt-muted">Too long to save. Select a shorter phrase to keep it.</div>}
      {saveError && <p className="form-message">{saveError}</p>}
      <button className="pt-link pt-muted" onClick={onClear}>
        ← Grammar in this chapter
      </button>
    </aside>
  );
}
