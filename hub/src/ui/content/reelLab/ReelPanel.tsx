import { useEffect, useState } from "react";
import type { ContentCard } from "../../../domain/content";
import { usePanel } from "../../panelContext";
import { CONTENT_WORDS as W } from "../contentWords";
import { imageUrl, reelTitle, type ImageName, type ShownReel } from "./reels";

/** The deep dive's lines may be text, numbers or small objects (the exporter's shape). */
const text = (v: unknown): string =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : v && typeof v === "object" ? Object.values(v).map(text).filter(Boolean).join(" · ") : "";
const lines = (v: unknown): string[] => (Array.isArray(v) ? v.map(text).filter(Boolean) : []);

/**
 * One reel, open beside the Library (from reel-lab-spec): on the Mac its frames and contact sheet
 * (loaded only here), premise, take, hook, formats, advice, deep dive, caption and transcript; Star,
 * Plan this (or On the Board once planned) and a link to Instagram. 🟪 Its look is a placeholder
 * (content.css).
 */
export function ReelPanel({
  reel, pictures, starred, planned, onStar, onPlan, onClose,
}: {
  reel: ShownReel;
  pictures: boolean;
  starred: boolean;
  planned: ContentCard | undefined;
  onStar: (on: boolean) => void;
  onPlan: () => Promise<void>;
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

  const frames = pictures ? (["f1", "f2", "f3"] as ImageName[]).filter((n) => reel.images.includes(n)) : [];
  const t2 = reel.t2;
  return (
    <aside className="content-reel-panel" role="dialog" aria-label={title}>
      <div className="content-reel-panel-head">
        <h2>{title}</h2>
        <button type="button" className="btn-secondary" onClick={onClose}>
          {W.close}
        </button>
      </div>
      {frames.length > 0 && (
        <div className="content-reel-frames">
          {frames.map((n) => (
            <img key={n} src={imageUrl(reel.code, n)} alt="" loading="lazy" decoding="async" />
          ))}
        </div>
      )}
      <p className="strip-meta">
        {[reel.account, reel.category, reel.date, reel.likes !== undefined && W.likes(reel.likes)].filter(Boolean).join(" · ")}
      </p>
      <div className="content-reel-actions">
        {planned ? (
          <button type="button" className="btn-secondary content-on-board" aria-label={W.onBoardLabel(title)} onClick={() => panel?.open(planned.id)}>
            {W.onBoard}
          </button>
        ) : (
          <button
            type="button"
            className="content-make content-plan"
            aria-label={W.planThisLabel(title)}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onPlan().finally(() => setBusy(false));
            }}
          >
            {W.planThis}
          </button>
        )}
        <button type="button" className="btn-secondary" aria-pressed={starred} onClick={() => onStar(!starred)}>
          {starred ? W.starOn : W.starOff}
        </button>
        <a className="quiet-link" href={reel.url} target="_blank" rel="noopener noreferrer">
          {W.openInstagram}
        </a>
      </div>
      {reel.take && (
        <p>
          <b>{W.take}:</b> {reel.take}
        </p>
      )}
      {reel.hook && (
        <p>
          <b>{W.hook}:</b> {reel.hook}
          {reel.hookType ? ` (${reel.hookType})` : ""}
        </p>
      )}
      {(reel.formats ?? []).length > 0 && (
        <p>
          <b>{W.formats}:</b> {reel.formats!.join(", ")}
        </p>
      )}
      {reel.advice && (
        <section aria-label={W.advice}>
          <h3>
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
        <details>
          <summary>{W.deepDive}</summary>
          {t2.description && <p>{text(t2.description)}</p>}
          {[
            [W.whyItWorks, lines(t2.why_it_works), "ul"],
            [W.script, lines(t2.script), "ol"],
            [W.shotList, lines(t2.shotlist), "ol"],
            [W.yourVersion, lines(t2.adaptations), "ul"],
          ].map(([h, l, tag]) =>
            (l as string[]).length ? (
              <div key={h as string}>
                <h4>{h as string}</h4>
                {tag === "ol" ? (
                  <ol>{(l as string[]).map((t, i) => <li key={i}>{t}</li>)}</ol>
                ) : (
                  <ul>{(l as string[]).map((t, i) => <li key={i}>{t}</li>)}</ul>
                )}
              </div>
            ) : null,
          )}
          {text(t2.audio) && (
            <p>
              <b>{W.audio}:</b> {text(t2.audio)}
            </p>
          )}
        </details>
      )}
      {reel.caption && (
        <details>
          <summary>{W.caption}</summary>
          <p className="content-pre">{reel.caption}</p>
        </details>
      )}
      {reel.transcript && (
        <details>
          <summary>{W.transcript}</summary>
          <p className="content-pre">{reel.transcript}</p>
        </details>
      )}
      {pictures && reel.images.includes("sheet") && (
        <details>
          <summary>{W.contactSheet}</summary>
          <img className="content-reel-sheet" src={imageUrl(reel.code, "sheet")} alt="" loading="lazy" decoding="async" />
        </details>
      )}
    </aside>
  );
}
