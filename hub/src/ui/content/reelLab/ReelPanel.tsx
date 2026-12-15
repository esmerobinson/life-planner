import { useEffect, useState } from "react";
import { TRIAGE_CHOICES, type ContentCard, type TriageChoice } from "../../../domain/content";
import { usePanel } from "../../panelContext";
import { CONTENT_WORDS as W } from "../contentWords";
import { accountUrl, FitDots, reelMeta } from "./Library";
import { ReelEmbed } from "./ReelPlayer";
import { imageUrl, reelTitle, type ShownReel } from "./reels";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** The deep dive's lines may be text, numbers or small objects (the exporter's shape). */
const text = (v: unknown): string =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : v && typeof v === "object" ? Object.values(v).map(text).filter(Boolean).join(" · ") : "";
const lines = (v: unknown): string[] => (Array.isArray(v) ? v.map(text).filter(Boolean) : []);
const cell = (v: unknown) => (typeof v === "string" && v.trim() ? v : typeof v === "number" ? String(v) : "—");

/** A breakdown table (the script's beats, or the shot list), with only the rows it can read. */
function BreakdownTable({ label, head, rows }: { label: string; head: string[]; rows: string[][] }) {
  if (!rows.length) return null;
  return (
    <div className="cs-tablewrap">
      <table className="cs-table" aria-label={label}>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * One reel, open beside the Library (15 Dec 2026: watch it in the app): Instagram's player with
 * "Open on Instagram", then its details, the triage (Make this week, Make someday, Just inspo, Skip),
 * Plan this (or On the Board once planned), and its breakdown (why it works, the script, the shot
 * list, your version) under the player, then the caption, transcript and contact sheet.
 */
export function ReelPanel({
  reel, pictures, starred, triaged, planned, onStar, onPlan, onTriage, onClose,
}: {
  reel: ShownReel;
  pictures: boolean;
  starred: boolean;
  triaged: TriageChoice | undefined;
  planned: ContentCard | undefined;
  onStar: (on: boolean) => void;
  onPlan: () => Promise<void>;
  onTriage: (c: TriageChoice) => Promise<void> | void;
  onClose: () => void;
}) {
  const title = reelTitle(reel);
  const panel = usePanel();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const t2 = reel.t2;
  const script = (Array.isArray(t2?.script) ? t2!.script : []).filter(isObj);
  const shots = (Array.isArray(t2?.shotlist) ? t2!.shotlist : []).filter(isObj);
  const why = lines(t2?.why_it_works);
  const yours = lines(t2?.adaptations);
  const meta = reelMeta(reel);
  const run = (f: () => Promise<void> | void) => {
    setBusy(true);
    void Promise.resolve(f()).finally(() => setBusy(false));
  };
  return (
    <aside className="content-reel-panel cs-reelpanel" role="dialog" aria-label={title}>
      <div className="content-reel-panel-head">
        <h2 className="cs-reelpanel-title">{title}</h2>
        <button type="button" className="cs-btn" onClick={onClose}>
          {W.close}
        </button>
      </div>
      <ReelEmbed code={reel.code} url={reel.url} title={title} />
      <p className="cs-reeltop">
        {reel.account && (
          <a className="cs-acct" href={accountUrl(reel.account)} target="_blank" rel="noopener noreferrer">
            {reel.account}
          </a>
        )}
        {reel.fit !== undefined && reel.fit > 0 && <FitDots fit={reel.fit} />}
      </p>
      {meta && <p className="cs-reelmeta">{[meta, reel.date].filter(Boolean).join(" · ")}</p>}
      <div className="cs-btnrow">
        {planned ? (
          <button type="button" className="cs-btn content-on-board" aria-label={W.onBoardLabel(title)} onClick={() => panel?.open(planned.id)}>
            {W.onBoard}
          </button>
        ) : (
          <button type="button" className="cs-btn cs-pri content-plan" aria-label={W.planThisLabel(title)} disabled={busy} onClick={() => run(onPlan)}>
            {W.planThis}
          </button>
        )}
        <button type="button" className="cs-btn" aria-pressed={starred} onClick={() => onStar(!starred)}>
          {starred ? W.starOn : W.starOff}
        </button>
      </div>
      <div className="cs-btnrow cs-triage" role="group" aria-label={W.newSaves}>
        {TRIAGE_CHOICES.map((c) => (
          <button key={c} type="button" className="cs-pill" aria-pressed={triaged === c} disabled={busy} onClick={() => run(() => onTriage(c))}>
            {W.triage[c]}
          </button>
        ))}
      </div>
      {(reel.formats ?? []).length > 0 || reel.hookType ? (
        <p className="cs-tags">
          {(reel.formats ?? []).map((f) => (
            <span key={f} className="cs-tag is-format">
              {f}
            </span>
          ))}
          {reel.hookType && <span className="cs-tag">{W.hookType(reel.hookType)}</span>}
        </p>
      ) : null}
      {reel.hook && (
        <p className="cs-hook">
          <b>{W.hookLabel}</b> {reel.hook}
        </p>
      )}
      {reel.take && (
        <div className="cs-take">
          <p>
            <b>{W.take}:</b> {reel.take}
          </p>
        </div>
      )}
      {reel.premise && <p>{reel.premise}</p>}
      {reel.advice && (
        <section aria-label={W.advice}>
          <h3 className="cs-h3">
            {W.advice}
            {reel.advice.topic ? `: ${reel.advice.topic}` : ""}
          </h3>
          {reel.advice.summary && <p>{reel.advice.summary}</p>}
          {(reel.advice.tips ?? []).length > 0 && (
            <ul>
              {reel.advice.tips!.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          )}
        </section>
      )}
      {t2 && (
        <section aria-label={W.breakdown} className="cs-breakdown">
          <h3 className="cs-h3">{W.breakdown}</h3>
          {t2.description && <p className="cs-quiet">{text(t2.description)}</p>}
          {why.length > 0 && (
            <>
              <h4 className="cs-h4">{W.whyItWorks}</h4>
              <ul>
                {why.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </>
          )}
          {script.length > 0 && (
            <>
              <h4 className="cs-h4">{W.script}</h4>
              <BreakdownTable label={W.script} head={["Time", "Beat", "Said", "On screen"]} rows={script.map((b) => [cell(b.t), cell(b.beat), cell(b.said), cell(b.on_screen)])} />
            </>
          )}
          {shots.length > 0 && (
            <>
              <h4 className="cs-h4">{W.shotList}</h4>
              <BreakdownTable label={W.shotList} head={["Time", "Shot", "Framing", "Action"]} rows={shots.map((b) => [cell(b.t), cell(b.shot), cell(b.framing), cell(b.action)])} />
            </>
          )}
          {text(t2.audio) && (
            <p>
              <b>{W.audio}:</b> {text(t2.audio)}
            </p>
          )}
          {yours.length > 0 && (
            <>
              <h4 className="cs-h4">{W.yourVersion}</h4>
              <ul>
                {yours.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
      {reel.caption && (
        <details className="cs-details">
          <summary>{W.caption}</summary>
          <p className="content-pre">{reel.caption}</p>
        </details>
      )}
      {reel.transcript && (
        <details className="cs-details">
          <summary>{W.transcript}</summary>
          <p className="content-pre">{reel.transcript}</p>
        </details>
      )}
      {pictures && reel.images.includes("sheet") && (
        <details className="cs-details">
          <summary>{W.contactSheet}</summary>
          <img className="content-reel-sheet" src={imageUrl(reel.code, "sheet")} alt="" loading="lazy" decoding="async" />
        </details>
      )}
    </aside>
  );
}
