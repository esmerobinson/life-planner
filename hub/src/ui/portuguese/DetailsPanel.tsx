import { useEffect, useState } from "react";
import {
  loadEntry,
  loadGrammar,
  occurrencesOf,
  resolveKey,
  type Chapter,
  type Entry,
  type GrammarPoint,
} from "../../portuguese/content";
import { type PtCardKind, type PtCardRow } from "../../portuguese/rows";
import { flagEntry, saveCard, unsaveCard } from "../../data/portugueseRepo";
import { DATA_ERROR, useSaveError } from "../messages";
import { GrammarCard } from "./GrammarCard";
import type { Pick } from "./Reader";

export interface DetailsPanelProps {
  pick: Pick | null;
  chapter: Chapter;
  unlockedUpTo: number;
  cards: PtCardRow[];
  onClear: () => void;
  /** Open another pick in the panel (the turn of phrase a word belongs to). */
  onPick?: (pick: Pick) => void;
}

/** Live cards of this kind for this key, including any saved under an old key (aliases.json). */
const savedCards = (cards: PtCardRow[], kind: PtCardKind, ref: string) => {
  const live = resolveKey(ref);
  return cards.filter((c) => c.kind === kind && !c.removed && resolveKey(c.ref) === live);
};
const isSaved = (cards: PtCardRow[], kind: PtCardKind, ref: string) => savedCards(cards, kind, ref).length > 0;

function Examples({ items }: { items: [string, string][] }) {
  return (
    <>
      {items.map(([pt, en], i) => (
        <div key={i} className="pt-ex">
          <i>{pt}</i>
          <div className="pt-muted">{en}</div>
        </div>
      ))}
    </>
  );
}

type Loaded = { state: "loading" } | { state: "failed" } | { state: "ok"; entry: Entry; occ: [number, number][] };

function Word({ pick, chapter, unlockedUpTo, cards, onClear, onPick }: DetailsPanelProps & { pick: Pick }) {
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [flagging, setFlagging] = useState(false);
  const [note, setNote] = useState("");
  const { attempt, saveError } = useSaveError();

  useEffect(() => {
    let live = true;
    setLoaded({ state: "loading" });
    setFlagging(false);
    setNote("");
    (async () => {
      try {
        const entry = await loadEntry(pick.key);
        if (!entry) throw new Error(`no entry ${pick.key}`);
        const occ = await occurrencesOf(pick.key).catch(() => []);
        if (live) setLoaded({ state: "ok", entry, occ });
      } catch (e) {
        console.warn("[portuguese] could not load entry", pick.key, e);
        if (live) setLoaded({ state: "failed" });
      }
    })();
    return () => {
      live = false;
    };
  }, [pick.key]);

  const back = (
    <button className="pt-link pt-muted" onClick={onClear}>
      ← Grammar in this chapter
    </button>
  );

  if (loaded.state === "failed")
    return (
      <>
        <div>We couldn't load this word.</div>
        {back}
      </>
    );
  if (loaded.state === "loading")
    return (
      <>
        <div className="pt-muted">Loading…</div>
        {back}
      </>
    );

  const { entry, occ } = loaded;
  const why = pick.why ? chapter.why[pick.why] : undefined;
  const saveKind: PtCardKind = pick.phrase || entry.kind === "phrase" ? "phrase" : "vocab";
  const saved = isSaved(cards, saveKind, pick.key);
  const hard = isSaved(cards, "conjugation", pick.key);
  const here = occ.filter(([c]) => c <= unlockedUpTo);
  const later = occ.length - here.length;
  // unsave every card for this entry, whatever key it was saved under, so an old-key card can be removed too
  const toggle = (kind: PtCardKind, on: boolean) =>
    attempt(async () => {
      if (!on) return saveCard(kind, pick.key, chapter.n, pick.para, pick.text);
      for (const c of savedCards(cards, kind, pick.key)) await unsaveCard(kind, c.ref);
    });

  const kindLabel = { verb: "VERB", word: "WORD", common: "COMMON WORD", name: "NAME", phrase: "TURN OF PHRASE" }[entry.kind];

  return (
    <>
      <div className="pt-label">{kindLabel}</div>
      <div className="pt-d-word">{pick.text}</div>
      <div className="pt-d-lemma">{entry.lemma}</div>
      <div className="pt-d-gloss">{entry.gloss}</div>
      {entry.info && <div className="pt-box pt-box-a">{entry.info}</div>}
      {entry.verb && (
        <>
          <div className="pt-box pt-box-a">
            <b>{entry.verb.form}</b>
            {why && (
              <div className="pt-gap">
                <b>Why this form here</b> · {why}
              </div>
            )}
          </div>
          <div className="pt-box pt-box-a">
            <b>How it's used</b> · {entry.verb.use}
          </div>
          <div className="pt-d-sub">Examples</div>
          <Examples items={entry.verb.ex} />
        </>
      )}
      {entry.note && (
        <div className="pt-box pt-box-b">
          <b>Then and now</b> · {entry.note}
        </div>
      )}
      {entry.modern && (
        <div className="pt-box pt-box-b pt-col">
          <div>
            <b>This line in Brazilian Portuguese today</b>
            <div className="pt-italic">{entry.modern.line}</div>
          </div>
          <div>
            <b>How it works</b>
            <div>{entry.modern.how}</div>
          </div>
          {entry.modern.ex.map(([pt, en], i) => (
            <div key={i} className="pt-ex pt-ex-sm">
              <i>{pt}</i>
              <div className="pt-muted">{en}</div>
            </div>
          ))}
          {entry.modern.left && (
            <div>
              <b>Where the old word survives</b>
              <div>{entry.modern.left}</div>
            </div>
          )}
        </div>
      )}
      {occ.length > 0 && (
        <div className="pt-appears">
          <b>Appears in</b>
          {here.length > 0 && <> · {here.map(([c, p]) => `ch ${c} ¶${p + 1}`).join(" · ")}</>}
          {later > 0 && (
            <div className="pt-muted">
              …and {later} more {later === 1 ? "time" : "times"} later in the book
            </div>
          )}
        </div>
      )}
      <div className="pt-actions">
        <button className="pt-pill pt-pill-save" onClick={() => toggle(saveKind, saved)}>
          {saved ? "Saved ✓" : saveKind === "phrase" ? "Save to Turns of phrase" : "Save to Vocab"}
        </button>
        {entry.kind === "verb" && (
          <button className="pt-pill pt-pill-flag" onClick={() => toggle("conjugation", hard)}>
            {hard ? "Flagged ✓" : "Conjugation is hard"}
          </button>
        )}
        <button className="pt-pill pt-pill-flag" onClick={() => setFlagging(true)}>
          This looks wrong
        </button>
      </div>
      {saveError && <p className="form-message">{saveError}</p>}
      {flagging && (
        <div className="pt-col">
          <textarea aria-label="What looks wrong?" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="pt-actions">
            <button
              className="pt-pill pt-pill-save"
              onClick={async () => {
                const ok = await attempt(() => flagEntry(pick.key, chapter.n, pick.para, note.trim()));
                if (ok) {
                  setFlagging(false);
                  setNote("");
                }
              }}
            >
              Save note
            </button>
            <button className="pt-pill pt-pill-flag" onClick={() => setFlagging(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {pick.inPhrase && onPick && (
        <button
          type="button"
          className="pt-link pt-muted"
          onClick={() => onPick({ key: pick.inPhrase!.key, phrase: true, text: pick.inPhrase!.text, para: pick.para })}
        >
          Part of the phrase “{pick.inPhrase.text}” →
        </button>
      )}
      {back}
    </>
  );
}

function Grammar({ chapter, cards }: { chapter: Chapter; cards: PtCardRow[] }) {
  const [points, setPoints] = useState<Record<string, GrammarPoint> | null>(null);
  const [failed, setFailed] = useState(false);
  const { attempt, saveError } = useSaveError();
  useEffect(() => {
    let live = true;
    loadGrammar()
      .then((g) => live && setPoints(g))
      .catch((e) => {
        console.warn("[portuguese] could not load grammar", e);
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);
  return (
    <>
      <div className="pt-d-head">Grammar in this chapter</div>
      {failed && <p className="form-message">{DATA_ERROR}</p>}
      {saveError && <p className="form-message">{saveError}</p>}
      {points &&
        chapter.grammar.map((g) => {
          const point = points[g.id];
          if (!point) return null;
          const saved = isSaved(cards, "grammar", g.id);
          return (
            <GrammarCard
              key={g.id}
              point={point}
              here={g.here}
              saved={saved}
              onSave={() => attempt(() => (saved ? unsaveCard("grammar", g.id) : saveCard("grammar", g.id, chapter.n, 0, undefined)))}
            />
          );
        })}
    </>
  );
}

export function DetailsPanel(props: DetailsPanelProps) {
  return (
    <aside className="pt-details" aria-label="Details">
      {props.pick ? <Word key={props.pick.key} {...props} pick={props.pick} /> : <Grammar chapter={props.chapter} cards={props.cards} />}
    </aside>
  );
}
