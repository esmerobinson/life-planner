import { useEffect, useState, type ChangeEvent } from "react";
import Dexie from "dexie";
import { cardFrom, getReelLab, importPlannerPosts, importReelLab, makeCardFrom } from "../../data/repo";
import { cardFromBrief, cardFromPick, readReelLabExport, type ContentCard, type ReelLabBrief, type ReelLabPick, type ReelLabSnapshot } from "../../domain/content";
import { isValidISODate } from "../../domain/dates";
import { dayLabel, shortDate } from "../../domain/display";
import type { ISODate } from "../../domain/types";
import { DATA_ERROR, useSaveError } from "../messages";
import { usePanel } from "../panelContext";
import { CONTENT_WORDS as W } from "./contentWords";

/** The largest file the import reads. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** The last import, re-read whenever the database changes (an import here, or one from another device). */
function useReelLab(): { lab: ReelLabSnapshot | undefined; loaded: boolean; failed: boolean } {
  const [state, setState] = useState<{ lab: ReelLabSnapshot | undefined; loaded: boolean; failed: boolean }>({ lab: undefined, loaded: false, failed: false });
  useEffect(() => {
    let live = true;
    const read = () =>
      getReelLab().then(
        (lab) => live && setState({ lab, loaded: true, failed: false }),
        () => live && setState((s) => ({ ...s, loaded: true, failed: true })),
      );
    void read();
    const on = () => void read();
    Dexie.on.storagemutated.subscribe(on);
    return () => {
      live = false;
      Dexie.on.storagemutated.unsubscribe(on);
    };
  }, []);
  return state;
}

/** "Make it a card", or "On the Board" (opening that card) once one was made from it. */
function CardButton({
  title, made, make,
}: { title: string; made: ContentCard | undefined; make: () => Promise<ContentCard | undefined> }) {
  const panel = usePanel();
  // One tap makes one card (review M4): the button waits while it saves.
  const [busy, setBusy] = useState(false);
  if (made) {
    return (
      <button type="button" className="btn-secondary content-on-board" aria-label={W.onBoardLabel(title)} onClick={() => panel?.open(made.id)}>
        {W.onBoard}
      </button>
    );
  }
  return (
    <button
      type="button"
      className="btn-secondary content-make"
      aria-label={W.makeCardLabel(title)}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void make().finally(() => setBusy(false));
      }}
    >
      {W.makeCard}
    </button>
  );
}

function briefMeta(b: ReelLabBrief, today: ISODate): string {
  const bits = [b.status, b.pillar, b.effort && `Effort ${b.effort}`, b.targetPost && W.target(shortDate(b.targetPost, today))];
  return bits.filter(Boolean).join(" · ");
}

function pickMeta(p: ReelLabPick): string {
  const bits = [p.account, p.category, p.fit !== undefined ? W.fit(p.fit) : undefined, p.pillar];
  return bits.filter(Boolean).join(" · ");
}

/**
 * Reel Lab: her briefs and starred reels, from the file /reel-lab writes OUTSIDE the repo
 * (video-library/esmeworld-export.json). Importing it here saves it as one synced row, so the phone
 * shows it too; each import replaces the last. Make it a card turns one into a card on the Board.
 */
export function ReelLabTab({ cards, today, onChanged }: { cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void> }) {
  const { lab, loaded, failed } = useReelLab();
  const { attempt, saveError } = useSaveError();
  const panel = usePanel();
  const [message, setMessage] = useState("");

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    // A file this big isn't an export (hers is about 10 KB): never read it (review M3).
    if (file.size > MAX_FILE_BYTES) return setMessage(W.notAnExport);
    let raw: unknown;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      return setMessage(W.notAnExport);
    }
    const read = readReelLabExport(raw, today);
    if (!read.ok) return setMessage(read.reason === "tooBig" ? W.tooBig : W.notAnExport);
    // An older export (one left in Downloads, say) never replaces a newer import (review M3).
    const here = lab?.exportedAt;
    if (here && read.snapshot.exportedAt && read.snapshot.exportedAt < here) return setMessage(W.olderExport);
    let made = 0;
    try {
      await importReelLab(read.snapshot);
      if (read.posts.length) made = await importPlannerPosts(read.posts, today);
    } catch {
      return setMessage(W.importFailed);
    }
    setMessage(
      W.imported(read.snapshot.briefs.length, read.snapshot.picks.length, read.skipped) +
        (read.posts.length ? W.plannerImported(read.posts.length, made) : ""),
    );
    await onChanged();
  }

  async function make(input: Parameters<typeof makeCardFrom>[0]): Promise<ContentCard | undefined> {
    let made: ContentCard | undefined;
    if (!(await attempt(async () => (made = await makeCardFrom(input, today))))) return undefined;
    await onChanged();
    if (made) panel?.open(made.id);
    return made;
  }

  const imported = lab && isValidISODate(lab.importedAt) ? dayLabel(lab.importedAt, today) : undefined;
  return (
    <div className="content-reellab">
      <p>{W.reelLabIntro}</p>
      <div className="form-row content-import">
        <label className="btn-secondary content-import-button">
          {W.importButton}
          <input type="file" accept=".json,application/json" className="visually-hidden" onChange={(e) => void onFile(e)} />
        </label>
        {lab?.boardUrl && (
          <a className="quiet-link" href={lab.boardUrl} target="_blank" rel="noreferrer">
            {W.openBoard}
          </a>
        )}
      </div>
      <p className="strip-meta">{imported ? W.lastImported(imported) : loaded ? W.nothingImported : ""}</p>
      <p className="strip-meta">{W.importHelp}</p>
      {message && (
        <p className="form-message" role="status">
          {message}
        </p>
      )}
      {saveError && <p className="form-message">{saveError}</p>}
      {failed && <p>{DATA_ERROR}</p>}
      {lab && (
        <>
          <section aria-labelledby="reellab-briefs">
            <h2 id="reellab-briefs">{W.briefs}</h2>
            {lab.briefs.length === 0 ? (
              <p>{W.noBriefs}</p>
            ) : (
              <ul className="strip-list" aria-label={W.briefs}>
                {lab.briefs.map((b) => (
                  <li key={b.id} className="strip no-tick content-brief">
                    <div className="strip-body">
                      <div className="strip-title">{b.title}</div>
                      <div className="strip-meta">{briefMeta(b, today)}</div>
                      {b.concept && <div className="strip-meta content-concept">{b.concept}</div>}
                    </div>
                    <div className="strip-actions">
                      <CardButton title={b.title} made={cardFrom(cards, "brief", b.id)} make={() => make(cardFromBrief(b, today))} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="reellab-picks">
            <h2 id="reellab-picks">{W.picks}</h2>
            {lab.picks.length === 0 ? (
              <p>{W.noPicks}</p>
            ) : (
              <ul className="strip-list" aria-label={W.picks}>
                {lab.picks.map((p) => {
                  const title = p.premise ?? p.hook ?? p.code;
                  return (
                    <li key={p.code} className="strip no-tick content-pick">
                      <div className="strip-body">
                        <div className="strip-title">{title}</div>
                        <div className="strip-meta">
                          {pickMeta(p)}
                          {p.url && (
                            <>
                              {" · "}
                              <a className="quiet-link" href={p.url} target="_blank" rel="noreferrer">
                                {W.watch}
                              </a>
                            </>
                          )}
                        </div>
                        {p.take && <div className="strip-meta content-concept">{p.take}</div>}
                      </div>
                      <div className="strip-actions">
                        <CardButton title={title} made={cardFrom(cards, "pick", p.code)} make={() => make(cardFromPick(p))} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
