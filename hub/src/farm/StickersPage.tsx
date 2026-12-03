// The Stickers page (/stickers; 2026-12-03). Esme shelved Esme's Rio ("can the esmes rio project
// for a while; store it safely and remove it", archived at tag archive/esmes-rio-2026-12-03) and
// asked for "a simple page in the style of the rest of esmeworld with simple awards and
// achievements in the form of stickers just scrollable on a page … vaguely like fruit stickers
// and be labelled, but obvious what they are for".
//
// Every sticker is the same one the game used, earned the same way from her real data
// (catalogue.ts, earning.ts, FarmContext.tsx): nothing earned is lost. Builder's calls, not yet
// seen by Esme: the grouping, the labels' words, the tilt of an earned sticker, the dashed outline
// of one still to earn, and the "New" chip. The stickers' look follows her reference of
// 2026-12-03 (die-cut badges on a black sheet; BadgeSticker.tsx).

import { useEffect, useMemo, useRef, useState } from "react";
import { ProgressBar } from "../ui/ProgressBar";
import { COLLECTION, STICKERS, hintFor, type Sticker } from "./catalogue";
import { useFarm } from "./FarmContext";
import { BadgeSticker } from "./BadgeSticker";
import { STICKER_GROUPS, groupOf } from "./stickerLabels";
import { repeatCount } from "./world";
import "./stickers.css";

export function StickersPage() {
  const view = useFarm();
  // The first open starts the counting (as the game's first open did: a fresh start).
  useEffect(() => {
    if (view?.loaded && view.state.start === null) void view.ensureStart();
  }, [view]);

  // Stickers earned since she last looked get a "New" chip for this visit; they're then marked
  // seen (a failed write leaves them new for next time).
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const marking = useRef(new Set<string>());
  const queue = view?.queue;
  useEffect(() => {
    if (!view || !queue || queue.length === 0) return;
    const todo = queue.filter((k) => !marking.current.has(k));
    if (todo.length === 0) return;
    setFresh((f) => new Set([...f, ...todo]));
    for (const k of todo) {
      marking.current.add(k);
      void view.markSeen(k).catch(() => marking.current.delete(k));
    }
  }, [queue, view]);

  const groups = useMemo(() => {
    const by = new Map<string, Sticker[]>();
    for (const s of STICKERS) {
      const g = groupOf(s);
      by.set(g, [...(by.get(g) ?? []), s]);
    }
    return STICKER_GROUPS.map((g) => ({ ...g, stickers: by.get(g.key) ?? [] })).filter((g) => g.stickers.length > 0);
  }, []);

  if (!view) return null;
  const earned = view.earnedSet;
  const total = COLLECTION.length;
  return (
    <section className="stickers-page">
      <h1>Stickers</h1>
      <div className="stickers-total">
        <p>
          <strong data-earned={view.collected}>{view.collected} of {total}</strong> stickers
        </p>
        <ProgressBar ratio={view.collected / total} label={`${view.collected} of ${total} stickers`} />
      </div>
      {!view.journalOpen && (
        <p className="stickers-note">Journal stickers count once the Journal is open on this device.</p>
      )}
      {groups.map((g) => {
        const got = g.stickers.filter((s) => earned.has(s.key)).length;
        return (
          <section key={g.key} className={`stickers-group group-${g.key}`} aria-labelledby={`stickers-${g.key}`}>
            <div className="stickers-group-head">
              <h2 id={`stickers-${g.key}`}>{g.title}</h2>
              <span className="stickers-count">{got} of {g.stickers.length}</span>
            </div>
            <p className="stickers-blurb">{g.blurb}</p>
            <ul className="stickers-grid">
              {g.stickers.map((s) => (
                <StickerCell key={s.key} sticker={s} earned={earned.has(s.key)} isNew={fresh.has(s.key)} times={repeatCount(s.key, view.counters)} />
              ))}
            </ul>
          </section>
        );
      })}
    </section>
  );
}

function StickerCell({ sticker, earned, isNew, times }: { sticker: Sticker; earned: boolean; isNew: boolean; times: number }) {
  const hint = hintFor(sticker);
  return (
    <li className={earned ? "sticker-cell is-earned" : "sticker-cell"} data-sticker={sticker.key}>
      <div className="sticker-art">
        <BadgeSticker sticker={sticker} earned={earned} />
        {earned && isNew && <span className="chip sticker-new">New</span>}
        {earned && times > 1 && <span className="chip sticker-times">×{times}</span>}
      </div>
      <p className="sticker-caption">
        <span className="visually-hidden">{earned ? "Earned: " : "Not yet: "}</span>
        {hint}
      </p>
    </li>
  );
}

