import { lazy, Suspense, useMemo } from "react";
import { CONTENT_WORDS as W } from "../contentWords";
import { readStyle, type StyleBoard as Board } from "./style";

/** The moodboard (and the Mac bridge it reads pictures through) loads after the style board. */
const MoodboardSection = lazy(() => import("./Moodboard"));

/** An element id from a heading's words. */
const idOf = (words: string) => `content-style-${words.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

function List({ label, items }: { label: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <section aria-labelledby={idOf(label)} className="content-style-part">
      <h3 id={idOf(label)}>{label}</h3>
      <ul aria-label={label}>
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </section>
  );
}

function Palette({ palette }: { palette: Board["palette"] }) {
  if (!palette.length) return null;
  return (
    <section aria-labelledby="content-style-palette" className="content-style-part">
      <h3 id="content-style-palette">{W.palette}</h3>
      <ul aria-label={W.palette} className="content-swatches">
        {palette.map((p, i) => (
          <li key={i} className="content-swatch">
            {/* The colour is hers (her data), checked to be a hex colour; never anything else. */}
            <span className="content-swatch-chip" aria-hidden="true" style={p.hex ? { backgroundColor: p.hex } : undefined} />
            <span className="content-swatch-text">
              <b>{p.name}</b> <span className="strip-meta">{p.hex ?? W.noColour}</span>
              {p.role && <span className="strip-meta content-swatch-role">{p.role}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Her fonts, named and never loaded: the app loads nothing from other origins (no Google Fonts, the
 * service worker caches none) and the type is the system font until Esme chooses (VISUAL-LANGUAGE.md).
 */
function Type({ type }: { type: Board["type"] }) {
  if (!type.length) return null;
  return (
    <section aria-labelledby="content-style-type" className="content-style-part">
      <h3 id="content-style-type">{W.type}</h3>
      <p className="strip-meta">{W.fontsNotLoaded}</p>
      <ul className="content-style-type">
        {type.map((t, i) => (
          <li key={i}>
            <b>{t.font}</b>
            {t.use && <span>: {t.use}</span>}
            {t.why && <span className="strip-meta"> ({t.why})</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Table({ label, head, rows }: { label: string; head: string[]; rows: string[][] }) {
  if (!rows.length) return null;
  return (
    <section aria-labelledby={idOf(label)} className="content-style-part">
      <h3 id={idOf(label)}>{label}</h3>
      <div className="content-advice-table">
        <table aria-label={label}>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** The style board: read-only, from the last Reel Lab import (it syncs). */
function StyleBoardView({ board }: { board: Board }) {
  const title = board.name ?? W.styleBoard;
  return (
    <section aria-labelledby="content-style-h" className="content-style-board">
      <h2 id="content-style-h">{title}</h2>
      {board.line && <p className="content-style-line">{board.line}</p>}
      {board.updated && <p className="strip-meta">{W.updated(board.updated)}</p>}
      {board.why && (
        <div className="content-style-part">
          <h3>{W.why}</h3>
          <p>{board.why}</p>
        </div>
      )}
      <Palette palette={board.palette} />
      <Type type={board.type} />
      <List label={W.motifs} items={board.motifs} />
      <List label={W.materials} items={board.materials} />
      <List label={W.light} items={board.light} />
      <Table label={W.whereItGoes} head={[W.where, W.how]} rows={board.apply.map((a) => [a.where, a.how])} />
      <Table label={W.creators} head={[W.creator, W.takeCol, W.leaveCol]} rows={board.creators.map((c) => [c.handle, c.take ?? "", c.leave ?? ""])} />
      <List label={W.donts} items={board.dont} />
      <List label={W.next} items={board.next} />
    </section>
  );
}

/**
 * The Content area's Style tab (Esme, 10 Dec 2026: "signature style board and moodboard"): her
 * style board from the Reel Lab import, then the moodboard (pictures on the Mac only). 🟪 Its look
 * is a placeholder (content.css): Esme picks it in a Design session.
 */
export function StyleTab({ style: raw }: { style: unknown }) {
  const board = useMemo(() => readStyle(raw), [raw]);
  return (
    <div className="content-style">
      {board ? <StyleBoardView board={board} /> : <p>{W.noStyle}</p>}
      <Suspense fallback={null}>
        <MoodboardSection />
      </Suspense>
    </div>
  );
}
