// One sticker on the Stickers page, drawn in SVG as a die-cut badge (Esme, 2026-12-03: "this
// design style better", her reference a sheet of die-cut backstage-pass stickers): its group's
// shape with a thick white edge, its colour, and chunky white words with a dark outline. Still to
// earn: the shape's dashed outline only. Geometry and type sizes are the builder's calls.

import type { Sticker } from "./catalogue";
import { codeOf, labelOf, shapeOf, tiltOf, type Shape } from "./stickerLabels";

interface Geometry {
  /** The outline (one path). */
  d: string;
  /** Room for the big word, in viewBox units. */
  wide: number;
  /** Text baselines. */
  top: number;
  big: number;
  unit: number;
  /** The fine print's baseline; none where the shape has no room. */
  fine?: number;
  /** The big word's largest size. */
  maxBig?: number;
  /** The top word follows this arc instead of a straight line. */
  arc?: string;
  /** Centre of the text (the book's spine moves it right). */
  cx?: number;
}

const poly = (pts: [number, number][]) => `M ${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" L ")} Z`;
const ring = (n: number, outer: number, inner: number, cx: number, cy: number, turn = -Math.PI / 2) =>
  poly(Array.from({ length: n * 2 }, (_, i) => {
    const r = i % 2 === 0 ? outer : inner;
    const a = turn + (i * Math.PI) / n;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as [number, number];
  }));
const circle = (r: number) => `M ${60 - r} 60 A ${r} ${r} 0 1 1 ${60 + r} 60 A ${r} ${r} 0 1 1 ${60 - r} 60 Z`;
const topArc = (r: number) => `M ${60 - r} 60 A ${r} ${r} 0 0 1 ${60 + r} 60`;

const GEOMETRY: Record<Shape, Geometry> = {
  circle: { d: circle(54), wide: 74, top: 0, big: 72, unit: 87, fine: 99, arc: topArc(41) },
  double: { d: circle(54), wide: 70, top: 0, big: 72, unit: 87, fine: 98, arc: topArc(38) },
  burst: { d: ring(14, 57, 49, 60, 60), wide: 66, top: 0, big: 72, unit: 86, fine: 97, arc: topArc(36) },
  star: { d: ring(5, 62, 41, 60, 66), wide: 54, top: 55, big: 81, unit: 93, maxBig: 26 },
  ticket: {
    d: "M 14 22 H 106 A 8 8 0 0 1 114 30 V 51 A 9 9 0 0 0 114 69 V 90 A 8 8 0 0 1 106 98 H 14 A 8 8 0 0 1 6 90 V 69 A 9 9 0 0 0 6 51 V 30 A 8 8 0 0 1 14 22 Z",
    wide: 84, top: 41, big: 73, unit: 86, fine: 94,
  },
  shield: { d: "M 60 5 L 108 19 V 57 C 108 88 86 106 60 116 C 34 106 12 88 12 57 V 19 Z", wide: 72, top: 34, big: 70, unit: 84, fine: 96 },
  tag: { d: "M 30 4 H 90 A 12 12 0 0 1 102 16 V 104 A 12 12 0 0 1 90 116 H 30 A 12 12 0 0 1 18 104 V 16 A 12 12 0 0 1 30 4 Z", wide: 70, top: 42, big: 76, unit: 90, fine: 104 },
  octagon: { d: poly([[36, 6], [84, 6], [114, 36], [114, 84], [84, 114], [36, 114], [6, 84], [6, 36]]), wide: 84, top: 38, big: 72, unit: 86, fine: 99 },
  book: { d: "M 22 4 H 104 V 116 H 22 A 6 6 0 0 1 16 110 V 10 A 6 6 0 0 1 22 4 Z", wide: 66, top: 34, big: 70, unit: 84, fine: 101, cx: 66 },
  triangle: { d: poly([[60, 6], [115, 108], [5, 108]]), wide: 48, top: 62, big: 87, unit: 100, maxBig: 24 },
};

export function BadgeSticker({ sticker, earned }: { sticker: Sticker; earned: boolean }) {
  const shape = shapeOf(sticker);
  const g = GEOMETRY[shape];
  const { top, big, unit, colour } = labelOf(sticker);
  const cx = g.cx ?? 60;
  const id = `arc-${sticker.key}`;
  const bigSize = Math.min(g.maxBig ?? 36, g.wide / (big.length * 0.62));
  const squeezeUnit = unit.length * 5.6 > g.wide;
  return (
    <svg className={`badge-sticker shape-${shape}`} viewBox="0 0 120 120" aria-hidden="true" focusable="false"
      style={earned ? { transform: `rotate(${tiltOf(sticker.key)}deg)` } : undefined}>
      {g.arc && <defs><path id={id} d={g.arc} /></defs>}
      {earned ? (
        <>
          {/* The die-cut white edge, then the face with a thin dark line inside the edge. */}
          <path d={g.d} className="bs-edge" />
          <path d={g.d} className="bs-face" style={{ fill: colour }} />
          {shape === "double" && <path d={circle(46)} className="bs-ring" />}
          {shape === "book" && <path d="M 16 10 A 6 6 0 0 1 22 4 H 30 V 116 H 22 A 6 6 0 0 1 16 110 Z" className="bs-spine" />}
          {shape === "tag" && <circle cx="60" cy="18" r="5" className="bs-hole" />}
        </>
      ) : (
        <path d={g.d} className="bs-ghost" />
      )}
      {g.arc ? (
        <text className="bs-top"><textPath href={`#${id}`} startOffset="50%" textAnchor="middle">{top.toUpperCase()}</textPath></text>
      ) : (
        <text className="bs-top" x={cx} y={g.top} textAnchor="middle" textLength={top.length * 7 > g.wide ? g.wide : undefined} lengthAdjust="spacingAndGlyphs">{top.toUpperCase()}</text>
      )}
      <text className="bs-big" x={cx} y={g.big} textAnchor="middle" style={{ fontSize: bigSize }}>{big}</text>
      <text className="bs-unit" x={cx} y={g.unit} textAnchor="middle" textLength={squeezeUnit ? g.wide : undefined} lengthAdjust="spacingAndGlyphs">{unit.toUpperCase()}</text>
      {g.fine !== undefined && <text className="bs-fine" x={cx} y={g.fine} textAnchor="middle">ESMEWORLD · {codeOf(sticker)}</text>}
    </svg>
  );
}

