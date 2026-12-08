import { useState } from "react";
import type { Bullet, GrammarPoint } from "../../portuguese/content";

type Here = [old: string, now: string, note: string][];

function Bullets({ items }: { items: Bullet[] }) {
  return (
    <ul className="pt-bullets">
      {items.map(([b, t], i) => (
        <li key={i}>
          <b>{b}</b>
          {t}
        </li>
      ))}
    </ul>
  );
}

export interface GrammarCardProps {
  point: GrammarPoint;
  here: Here;
  saved: boolean;
  onSave: () => void | Promise<unknown>;
}

export function GrammarCard({ point, here, saved, onSave }: GrammarCardProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="pt-gcard">
      <b>{point.title}</b>
      <div className="pt-label">IN ONE LINE</div>
      <Bullets items={point.short} />
      <button className="pt-link" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Show less ▴" : "Learn more ▾"}
      </button>
      {open && (
        <>
          <div className="pt-label">WHAT IT IS</div>
          <Bullets items={point.what} />
          <div className="pt-label">HOW TO BUILD IT</div>
          <div>{point.build.intro}</div>
          <div className="pt-table">
            {point.build.rows.map(([a, b], i) => (
              <div key={i} className="pt-row">
                <div className="pt-cell pt-cell-b">{a}</div>
                <div className="pt-cell">{b}</div>
              </div>
            ))}
          </div>
          <div className="pt-label">IN THIS CHAPTER</div>
          {here.map(([old, now, note], i) => (
            <div key={i} className="pt-here">
              <b>{old}</b> → <b>{now}</b>
              <div className="pt-muted pt-small">{note}</div>
            </div>
          ))}
          <div className="pt-label">HOW BRAZILIANS SAY IT TODAY</div>
          <Bullets items={point.today} />
          <div className="pt-label">EXAMPLES</div>
          {point.ex.map(([pt, en], i) => (
            <div key={i} className="pt-ex pt-ex-sm">
              <i>{pt}</i>
              <div className="pt-muted">{en}</div>
            </div>
          ))}
          <div className="pt-label">WATCH OUT</div>
          <Bullets items={point.watch} />
        </>
      )}
      <button className="pt-pill pt-pill-save" onClick={onSave}>
        {saved ? "Saved to Grammar ✓" : "Save to Grammar"}
      </button>
    </div>
  );
}
