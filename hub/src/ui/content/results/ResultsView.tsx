import { formatK, groupResults, resultDay, resultRows, type ResultGroup } from "../../../domain/contentResults";
import type { ContentCard } from "../../../domain/content";
import { shortDate } from "../../../domain/display";
import type { ISODate } from "../../../domain/types";
import { usePanel } from "../../panelContext";
import { CONTENT_WORDS as W } from "../contentWords";
import { ClaudeButton } from "../coach/claudePanel";
import { useReelLab } from "../useReelLab";

const one = (n: number | undefined) => (n === undefined ? "—" : n.toFixed(1));

function GroupTable({ by, groups }: { by: "format" | "series" | "sound"; groups: ResultGroup[] }) {
  const label = W.byGroup(W.groupNames[by]);
  return (
    <section className="cs-ressec" aria-label={label}>
      <h3 className="cs-h3">{label}</h3>
      <div className="cs-tablewrap">
        <table className="cs-table">
          <thead>
            <tr>
              <th scope="col">{W.groupNames[by].charAt(0).toUpperCase() + W.groupNames[by].slice(1)}</th>
              <th scope="col">{W.cols.posts}</th>
              <th scope="col">{W.cols.medianViews}</th>
              <th scope="col">{W.cols.sendsPer1K}</th>
              <th scope="col">{W.cols.skip}</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.name}>
                <th scope="row">{g.name}</th>
                <td>{g.posts}</td>
                <td>{formatK(g.views)}</td>
                <td>{one(g.sendsPer1K)}</td>
                <td>{g.skip ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * Content › Make › Planner › Results (10 Dec 2026, the claude.ai board's Results): every post with
 * results (views, sends, sends per 1K views, skip rate, follows, what she learned) and the medians
 * by format, series and sound. Results are logged on the card (its side panel). "What's working for
 * me?" needs Claude: it opens her claude.ai page.
 */
export function ResultsView({ cards, today }: { cards: ContentCard[]; today: ISODate }) {
  const panel = usePanel();
  const { lab } = useReelLab();
  const rows = resultRows(cards).sort((a, b) => resultDay(b.card).localeCompare(resultDay(a.card)));
  if (!rows.length) return <p className="cs-quiet cs-empty">{W.noResults}</p>;
  return (
    <div className="cs-results">
      {lab?.boardUrl && (
        <div className="cs-btnrow">
          <ClaudeButton url={lab.boardUrl} className="cs-btn cs-pri" inApp={W.askWhatsWorking} outside={W.askWhatsWorkingOutside} />
        </div>
      )}
      <section className="cs-ressec" aria-label={W.everyPost}>
        <h3 className="cs-h3">{W.everyPost}</h3>
        <div className="cs-tablewrap">
          <table className="cs-table">
            <thead>
              <tr>
                {[W.cols.date, W.cols.post, W.cols.views, W.cols.sends, W.cols.per1k, W.cols.skip, W.cols.follows, W.cols.learned].map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.card.id}>
                  <td>{shortDate(resultDay(r.card), today)}</td>
                  <th scope="row">
                    {panel ? (
                      <button type="button" className="cs-linkbtn" onClick={() => panel.open(r.card.id)}>
                        {r.card.title}
                      </button>
                    ) : (
                      r.card.title
                    )}
                  </th>
                  <td>{formatK(r.views)}</td>
                  <td>{r.card.sends ?? "—"}</td>
                  <td>{one(r.sendsPer1K)}</td>
                  <td>{r.card.skip ?? "—"}</td>
                  <td>{r.card.follows ?? "—"}</td>
                  <td>{r.card.learned ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <GroupTable by="format" groups={groupResults(rows, "format")} />
      <GroupTable by="series" groups={groupResults(rows, "series")} />
      <GroupTable by="sound" groups={groupResults(rows, "sound")} />
      <p className="cs-quiet">{W.resultsNote}</p>
    </div>
  );
}
