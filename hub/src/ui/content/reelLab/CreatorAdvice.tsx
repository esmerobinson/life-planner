import { useMemo } from "react";
import { CONTENT_WORDS as W } from "../contentWords";
import { CoachLink } from "./CoachLink";
import { readPlaybook } from "./playbook";

/** A section's anchor id (the nav jumps to it). */
const anchor = (id: string) => `advice-${id.replace(/[^A-Za-z0-9_-]/g, "-")}`;

/**
 * Creator advice (3 Dec 2026): her playbook, read-only, from the last Reel Lab import (it arrives at
 * run time, never in the repo): its sections with their leads, rules, the week grid, hook cards and
 * tables, and the Guidance tips list (the exporter's last section). 🟪 Its look is a placeholder
 * (content.css).
 */
export function CreatorAdvice({ playbook: raw, boardUrl }: { playbook: unknown; boardUrl?: string }) {
  const playbook = useMemo(() => readPlaybook(raw), [raw]);
  return (
    <div className="content-advice">
      <CoachLink url={boardUrl} />
      {!playbook ? (
        <p>{W.noPlaybook}</p>
      ) : (
        <>
          {playbook.north && (
            <div className="content-advice-north">
              <p>
                <b>{playbook.north.title}</b>
              </p>
              <p>{playbook.north.text}</p>
            </div>
          )}
          {(playbook.updated || playbook.basis) && (
            <p className="strip-meta">{[playbook.updated && W.updated(playbook.updated), playbook.basis].filter(Boolean).join(" ")}</p>
          )}
          <nav aria-label={W.adviceSections} className="content-advice-nav">
            {playbook.sections.map((s) => (
              <a key={s.id} href={`#${anchor(s.id)}`}>
                {s.title}
              </a>
            ))}
          </nav>
          {playbook.sections.map((s) => (
            <section key={s.id} id={anchor(s.id)} aria-labelledby={`${anchor(s.id)}-h`} className="content-advice-section">
              <h2 id={`${anchor(s.id)}-h`}>{s.title}</h2>
              {s.lead && <p>{s.lead}</p>}
              {s.week.length > 0 && (
                <ul className="content-advice-week">
                  {s.week.map((d, i) => (
                    <li key={i}>
                      <b>{d.day}</b> {d.type}
                      {d.what ? `: ${d.what}` : ""}
                    </li>
                  ))}
                </ul>
              )}
              {s.cards.length > 0 && (
                <ul className="content-advice-cards">
                  {s.cards.map((c, i) => (
                    <li key={i}>
                      <b>{c.name}</b> {c.text}
                      {c.example && <span className="strip-meta">{W.eg(c.example)}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {s.table && (
                <div className="content-advice-table">
                  <table>
                    <thead>
                      <tr>
                        {s.table.head.map((h, i) => (
                          <th key={i}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {s.table.rows.map((r, i) => (
                        <tr key={i}>
                          {r.map((c, j) => (
                            <td key={j}>{c}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {s.rules.length > 0 && (
                <ul className="content-advice-rules">
                  {s.rules.map((r, i) => (
                    <li key={i}>
                      {r.kind === "dont" ? W.dont : ""}
                      {r.rule}
                      {r.why && <span className="strip-meta"> ({r.why})</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </>
      )}
    </div>
  );
}
