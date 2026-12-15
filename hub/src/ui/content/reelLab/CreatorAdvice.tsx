import { useMemo, useState } from "react";
import { isReelCode, reelUrl } from "../../../domain/content";
import { CONTENT_WORDS as W } from "../contentWords";
import { CoachButton } from "./CoachLink";
import { readPlaybook, type PlaybookSection } from "./playbook";
import { PlayerDialog } from "./ReelPlayer";
import { reelTitle } from "./reels";
import { useReels } from "./reelsContext";

/** A section's anchor id (the nav jumps to it). */
const anchor = (id: string) => `advice-${id.replace(/[^A-Za-z0-9_-]/g, "-")}`;
/** The exporter's Guidance tips section ("Every tip from your Guidance saves"). */
const SAVES_ID = "saves";

/**
 * "see reel": the in-app player when the reel is in her library (Esme, 15 Dec 2026), else the reel
 * on Instagram.
 */
function ReelLink({ code }: { code: string }) {
  const reels = useReels();
  const [open, setOpen] = useState(false);
  if (!isReelCode(code)) return null;
  const reel = reels?.byCode.get(code);
  if (!reel) {
    return (
      <a href={reelUrl(code)} target="_blank" rel="noopener noreferrer">
        {W.seeReel}
      </a>
    );
  }
  const title = reelTitle(reel);
  return (
    <>
      <button type="button" className="cs-linkbtn cs-reellink" aria-label={W.watchLabel(title)} onClick={() => setOpen(true)}>
        {W.watchReel}
      </button>
      {open && <PlayerDialog code={code} url={reel.url} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}

function Rule({ r }: { r: PlaybookSection["rules"][number] }) {
  const kind = r.kind === "dont" ? "is-dont" : r.kind === "do" ? "is-do" : "";
  return (
    <div className={`cs-rule ${kind}`}>
      <p>
        {r.kind === "dont" && <b className="cs-dont">{W.dont}</b>}
        {r.rule}
      </p>
      {r.why && <p className="cs-why">{r.why}</p>}
      {(r.src || r.ref) && (
        <p className="cs-src">
          {r.src &&
            (r.srcUrl ? (
              <a href={r.srcUrl} target="_blank" rel="noopener noreferrer">
                {r.src}
              </a>
            ) : (
              <span>{r.src}</span>
            ))}
          {r.src && r.ref && " · "}
          {r.ref && <ReelLink code={r.ref} />}
        </p>
      )}
    </div>
  );
}

function HookCards({ cards }: { cards: PlaybookSection["cards"] }) {
  return (
    <div className="cs-hookcards">
      {cards.map((c, i) => (
        <div key={i} className="cs-hk">
          {c.name && <b>{c.name}</b>}
          {c.text && <span>{c.text}</span>}
          {c.example && <span className="cs-ex">{c.example}</span>}
          {c.ref && (
            <span>
              <ReelLink code={c.ref} />
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/** The Guidance tips grouped by their topic (the card's name before " · @account"). */
function byTopic(cards: PlaybookSection["cards"]): { topic: string; cards: PlaybookSection["cards"] }[] {
  const groups = new Map<string, PlaybookSection["cards"]>();
  for (const c of cards) {
    const [topic, ...rest] = c.name.split(" · ");
    const name = rest.join(" · ");
    const key = topic.trim() || W.guidanceTopic;
    groups.set(key, [...(groups.get(key) ?? []), { ...c, name }]);
  }
  return [...groups].map(([topic, list]) => ({ topic, cards: list }));
}

/**
 * Creator advice (3 Dec 2026; the board's look, 15 Dec 2026): her playbook, read-only, from the last
 * Reel Lab import. A sticky list of sections on the left (a scrolling row on a phone); the north
 * star as a dark banner; each rule a card with a green "do" or oxblood "don't" edge, its why in
 * quiet text, and its source and reel (the in-app player when the reel is in her library); the week
 * as a 7-day grid; hooks as hook cards; tables that scroll; the Guidance tips grouped by topic.
 */
export function CreatorAdvice({ playbook: raw, boardUrl }: { playbook: unknown; boardUrl?: string }) {
  const playbook = useMemo(() => readPlaybook(raw), [raw]);
  return (
    <div className="content-advice cs-advice">
      {boardUrl && (
        <div className="cs-btnrow content-coach">
          <CoachButton url={boardUrl} />
          <span className="cs-quiet content-coach-why">{W.coachWhy}</span>
        </div>
      )}
      {!playbook ? (
        <p>{W.noPlaybook}</p>
      ) : (
        <div className="cs-adv">
          <nav aria-label={W.adviceSections} className="cs-advnav">
            {playbook.sections.map((s) => (
              <a key={s.id} href={`#${anchor(s.id)}`}>
                {s.title}
              </a>
            ))}
          </nav>
          <div className="cs-advbody">
            {playbook.north && (
              <div className="cs-north">
                <b>{playbook.north.title}</b>
                {playbook.north.text}
              </div>
            )}
            {(playbook.updated || playbook.basis) && (
              <p className="cs-quiet">{[playbook.updated && W.updated(playbook.updated), playbook.basis].filter(Boolean).join(" ")}</p>
            )}
            {playbook.sections.map((s) => (
              <section key={s.id} id={anchor(s.id)} aria-labelledby={`${anchor(s.id)}-h`} className="cs-advsection">
                <h2 id={`${anchor(s.id)}-h`}>{s.title}</h2>
                {s.lead && <p className="cs-lead">{s.lead}</p>}
                {s.week.length > 0 && (
                  <div className="cs-weekgrid">
                    {s.week.map((d, i) => (
                      <div key={i} className="cs-wday">
                        <b>{d.day}</b>
                        {d.type && <span className="cs-ty">{d.type}</span>}
                        {d.what && <span>{d.what}</span>}
                      </div>
                    ))}
                  </div>
                )}
                {s.cards.length > 0 &&
                  (s.id === SAVES_ID ? (
                    byTopic(s.cards).map((g) => (
                      <div key={g.topic} className="cs-topic">
                        <h3 className="cs-h3">
                          {g.topic} <span className="cs-quiet">({g.cards.length})</span>
                        </h3>
                        <HookCards cards={g.cards} />
                      </div>
                    ))
                  ) : (
                    <HookCards cards={s.cards} />
                  ))}
                {s.table && (
                  <div className="cs-tablewrap">
                    <table className="cs-table">
                      <thead>
                        <tr>
                          {s.table.head.map((h, i) => (
                            <th key={i} scope="col">
                              {h}
                            </th>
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
                {s.rules.map((r, i) => (
                  <Rule key={i} r={r} />
                ))}
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
