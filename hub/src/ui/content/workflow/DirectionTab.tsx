import { useMemo } from "react";
import { setFocus } from "../../../data/repo";
import { CONTENT_LIMITS, type ContentCard } from "../../../domain/content";
import { formatK } from "../../../domain/contentResults";
import { monthMix, postingRhythm, resultsSoFar, seriesProgress, type MixRow } from "../../../domain/contentWorkflow";
import { monthOf } from "../../../domain/dates";
import { monthName, shortDate } from "../../../domain/display";
import type { ISODate } from "../../../domain/types";
import { useSaveError } from "../../messages";
import type { ContentTab } from "../contentNav";
import { CONTENT_WORDS as W } from "../contentWords";
import { readStyle } from "../style/style";
import { useReelLab } from "../useReelLab";
import { AutoField } from "./AutoField";
import { useFocus } from "./useContentRows";

type Go = (t: ContentTab, extra?: Record<string, string>) => void;

function Card({ id, title, children, className = "" }: { id: string; title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`cs-card cs-dircard ${className}`} aria-labelledby={id}>
      <h2 id={id} className="cs-mark">
        {title}
      </h2>
      {children}
    </section>
  );
}

function MixTable({ label, rows }: { label: string; rows: MixRow[] }) {
  if (!rows.length) return null;
  return (
    <div className="cs-tablewrap">
      <table className="cs-table" aria-label={label}>
        <thead>
          <tr>
            <th scope="col">{label}</th>
            <th scope="col">{W.postedCol}</th>
            <th scope="col">{W.plannedCol}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <td>{r.name}</td>
              <td>{r.posted}</td>
              <td>{r.planned}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Content › Guide › Direction (Esme, 15 Dec 2026: "easy to plan overall direction of the page"),
 * one calm page: her style in a line, the series she's running with their progress, this month's mix
 * by format and series (posted and still planned), her posting rhythm against Tue + Thu, results so
 * far (to Results), and this month's focus, a note she writes (synced, one a month).
 */
export function DirectionTab({ cards, today, go }: { cards: ContentCard[]; today: ISODate; go: Go }) {
  const { lab } = useReelLab();
  const style = useMemo(() => readStyle(lab?.style), [lab?.style]);
  const month = monthOf(today);
  const focus = useFocus(month);
  const { attempt, saveError } = useSaveError();
  const series = seriesProgress(cards, lab?.series ?? []);
  const mix = monthMix(cards, month, today);
  const rhythm = postingRhythm(cards, today, 6);
  const results = resultsSoFar(cards);
  const best = results.best ? cards.find((c) => c.id === results.best!.id) : undefined;
  const monthLabel = monthName(`${month}-01`);

  return (
    <div className="cs-direction">
      <p className="cs-quiet">{W.directionIntro}</p>
      <div className="cs-dirgrid">
        <Card id="cs-dir-focus" title={W.focus} className="cs-dirfocus">
          {focus.loaded && (
            <AutoField
              multiline
              rows={3}
              value={focus.value?.text ?? ""}
              label={W.focus}
              placeholder={W.focusPlaceholder}
              max={CONTENT_LIMITS.focus}
              save={(v) => void attempt(() => setFocus(month, v, today))}
            />
          )}
          {saveError && <p className="form-message">{saveError}</p>}
        </Card>
        <Card id="cs-dir-style" title={W.yourStyle}>
          {style ? (
            <>
              {style.name && <p className="cs-tdname">{style.name}</p>}
              {style.line && <p className="cs-tdmotto">{style.line}</p>}
              {style.palette.length > 0 && (
                <div className="cs-palette" aria-hidden="true">
                  {style.palette.map((c, i) => (
                    <i key={i} style={c.hex ? { background: c.hex } : undefined} title={c.name} />
                  ))}
                </div>
              )}
              <div className="cs-btnrow">
                <button type="button" className="cs-btn" onClick={() => go("style")}>
                  {W.tabs.style}
                </button>
              </div>
            </>
          ) : (
            <p className="cs-quiet">{W.noStyleYet}</p>
          )}
        </Card>
        <Card id="cs-dir-series" title={W.yourSeries}>
          {series.length ? (
            <ul className="cs-dirseries">
              {series.map((s) => (
                <li key={s.series}>
                  <b>{s.series}</b>
                  <span className="cs-quiet">{W.seriesLine(s.episodes, s.posted, s.inProgress)}</span>
                  <span className="cs-bar" aria-hidden="true">
                    <i style={{ width: `${s.episodes ? Math.round((s.posted / s.episodes) * 100) : 0}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="cs-quiet">{W.noSeriesYet}</p>
          )}
          <div className="cs-btnrow">
            <button type="button" className="cs-btn" onClick={() => go("projects")}>
              {W.tabs.projects}
            </button>
          </div>
        </Card>
        <Card id="cs-dir-month" title={W.thisMonth(monthLabel)}>
          {mix.formats.length || mix.series.length ? (
            <>
              <MixTable label={W.byFormat} rows={mix.formats} />
              <MixTable label={W.bySeriesCol} rows={mix.series} />
            </>
          ) : (
            <p className="cs-quiet">{W.nothingThisMonth}</p>
          )}
        </Card>
        <Card id="cs-dir-rhythm" title={W.rhythm}>
          <p className="cs-quiet">{W.rhythmHelp}</p>
          <ul className="cs-rhythm">
            {rhythm.map((w) => (
              <li key={w.monday} aria-label={`${W.weekOf(shortDate(w.monday, today))}: ${W.rhythmLine(w.posted, w.target)}`}>
                <span className="cs-quiet">{shortDate(w.monday, today)}</span>
                <span className="cs-slots" aria-hidden="true">
                  {Array.from({ length: Math.max(w.target, w.posted) }, (_, i) => (
                    <i key={i} className={i < w.posted ? "is-on" : undefined} />
                  ))}
                </span>
                <span>{W.rhythmLine(w.posted, w.target)}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card id="cs-dir-results" title={W.resultsSoFar}>
          <p>{W.resultsLine(results.posted, results.withResults, formatK(results.views))}</p>
          {best && results.best && <p className="cs-quiet">{W.bestPost(best.title, formatK(results.best.views))}</p>}
          <div className="cs-btnrow">
            <button type="button" className="cs-btn" onClick={() => go("board", { view: "results" })}>
              {W.allResults}
            </button>
          </div>
        </Card>
      </div>
    </div>
  );
}
