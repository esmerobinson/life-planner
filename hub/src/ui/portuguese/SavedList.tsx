import { useEffect, useMemo, useState } from "react";
import { saveCard, unsaveCard } from "../../data/portugueseRepo";
import { loadChapter, loadEntry, loadGrammar, type Chapter } from "../../portuguese/content";
import type { PtCardKind, PtCardRow } from "../../portuguese/rows";
import { useSaveError } from "../messages";

/** The same save words as the details panel and the translation card. */
const SAVE_LABEL: Record<PtCardKind, string> = {
  vocab: "Save to Vocab",
  phrase: "Save to Turns of phrase",
  grammar: "Save to Grammar",
  conjugation: "Conjugation is hard",
};

/** The sentence of a paragraph that holds `quote` (the whole paragraph when none does). */
export function sentenceOf(chapter: Chapter, para: number, quote?: string): string | null {
  const p = chapter.paragraphs[para];
  if (!p) return null;
  const text = p.tokens.map((t) => t[0]).join("");
  if (!quote) return text;
  const sentences = text.split(/(?<=[.!?…;])\s+/);
  return sentences.find((s) => s.includes(quote)) ?? text;
}

interface Shown {
  title: string;
  gloss?: string;
  sentence?: string;
}

async function describe(card: PtCardRow): Promise<Shown> {
  const chapter = await loadChapter(card.chapter).catch(() => null);
  if (card.kind === "grammar") {
    const g = (await loadGrammar().catch(() => ({}) as Record<string, never>))[card.ref];
    const here = chapter?.grammar.find((x) => x.id === card.ref)?.here[0];
    return { title: g?.title ?? card.ref, ...(here ? { sentence: here[0] } : {}) };
  }
  const entry = card.ref.includes("#") ? await loadEntry(card.ref).catch(() => null) : null;
  const sentence = chapter ? sentenceOf(chapter, card.para, card.quote) : null;
  return {
    title: entry?.lemma ?? card.quote ?? card.ref,
    ...(entry?.gloss ? { gloss: entry.gloss } : {}),
    ...(sentence ? { sentence } : {}),
  };
}

export interface SavedListProps {
  kind: PtCardKind;
  label: string;
  cards: PtCardRow[];
}

/**
 * One folder tab (phase 1): her saved items of one kind, newest first, each with its sentence
 * from the book and its save toggle. A card she unsaves here stays on the list until she leaves
 * the tab, so a slip is put right with one more tap (never lose her saved items).
 */
export function SavedList({ kind, label, cards }: SavedListProps) {
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState<Record<string, Shown>>({});
  const { attempt, saveError } = useSaveError();

  const list = useMemo(
    () => cards.filter((c) => c.kind === kind && (!c.removed || touched.has(c.id))).sort((a, b) => b.savedAt - a.savedAt),
    [cards, kind, touched],
  );

  const ids = list.map((c) => c.id).join("\n");
  useEffect(() => {
    let live = true;
    void Promise.all(list.map(async (c) => [c.id, await describe(c)] as const)).then((pairs) => {
      if (live) setShown(Object.fromEntries(pairs));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  function toggle(c: PtCardRow) {
    setTouched((t) => new Set(t).add(c.id));
    void attempt(() => (c.removed ? saveCard(c.kind, c.ref, c.chapter, c.para, c.quote) : unsaveCard(c.kind, c.ref)));
  }

  return (
    <section className="pt-saved" aria-label={label}>
      <h2 className="pt-title">{label}</h2>
      <p className="pt-muted">Practice comes next.</p>
      {list.length === 0 && <p className="pt-muted">Nothing saved here yet.</p>}
      {saveError && <p className="form-message">{saveError}</p>}
      <div className="pt-col">
        {list.map((c) => {
          const s = shown[c.id];
          return (
            <div key={c.id} className="pt-gcard">
              <div className="pt-d-head">{s?.title ?? c.quote ?? c.ref}</div>
              {s?.gloss && <div>{s.gloss}</div>}
              {s?.sentence && <div className="pt-ex pt-italic">{s.sentence}</div>}
              <div className="pt-muted pt-small">Chapter {c.chapter}</div>
              <button type="button" className="pt-pill pt-pill-save" onClick={() => toggle(c)}>
                {c.removed ? SAVE_LABEL[c.kind] : "Saved ✓"}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
