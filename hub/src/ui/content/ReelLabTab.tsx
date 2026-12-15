import { lazy, Suspense, useState, type ChangeEvent } from "react";
import { cardFrom, deleteBrief, hiddenBriefs, importPlannerPosts, importReelLab, importStars, makeCardFrom } from "../../data/repo";
import { cardFromBrief, readReelLabExport, type ContentCard, type ReelLabBrief } from "../../domain/content";
import { isValidISODate } from "../../domain/dates";
import { dayLabel, shortDate } from "../../domain/display";
import type { ISODate } from "../../domain/types";
import { DATA_ERROR, useSaveError } from "../messages";
import { usePanel } from "../panelContext";
import { CONTENT_WORDS as W } from "./contentWords";
import { CoachButton, coachWhy } from "./reelLab/CoachLink";
import { useReelLab } from "./useReelLab";
import { useHiddenBriefs } from "./workflow/useContentRows";

/** The Library (and the Mac bridge it reads pictures through) loads only when this tab opens. */
const LibrarySection = lazy(() => import("./reelLab/Library"));

/** The largest file the import reads. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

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

/** Delete a brief: two taps (the first only asks); it goes to the Bin. A card made from it stays. */
function DeleteBrief({ brief, onDelete }: { brief: ReelLabBrief; onDelete: () => Promise<void> }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={sure ? "btn-secondary content-brief-delete is-sure" : "btn-secondary content-brief-delete"}
      aria-label={sure ? W.sureDeleteBrief(brief.title) : W.deleteBrief(brief.title)}
      disabled={busy}
      onBlur={() => setSure(false)}
      onClick={() => {
        if (!sure) return setSure(true);
        setBusy(true);
        void onDelete().finally(() => setBusy(false));
      }}
    >
      {sure ? W.sureDelete : W.delete}
    </button>
  );
}

function briefMeta(b: ReelLabBrief, today: ISODate): string {
  const bits = [b.status, b.pillar, b.effort && `Effort ${b.effort}`, b.targetPost && W.target(shortDate(b.targetPost, today))];
  return bits.filter(Boolean).join(" · ");
}

/**
 * Reel Lab (the Content area's tab; reel-lab-spec folded in, 3 Dec 2026): the Coach link, the
 * import, her briefs and the Reel library. The import is the file /reel-lab writes OUTSIDE the repo
 * (video-library/esmeworld-export.json): briefs, starred reels, Planner posts, stars, series, the
 * playbook and the library's text. Importing it saves one synced row (each import replaces the
 * last), makes each new Planner post a card and stars the board's starred reels once. The
 * library's pictures never sync: on the Mac the app serves them (and reels.json) from her folder.
 */
export function ReelLabTab({ cards, today, onChanged }: { cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void> }) {
  const { lab, loaded, failed } = useReelLab();
  // The briefs she deleted (synced rows): an import never brings them back (15 Dec 2026).
  const hidden = useHiddenBriefs().value;
  const briefs = lab ? lab.briefs.filter((b) => !hidden?.has(b.id)) : [];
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
    let starred = 0;
    let gone = new Set<string>();
    try {
      gone = await hiddenBriefs();
      await importReelLab(read.snapshot);
      if (read.posts.length) made = await importPlannerPosts(read.posts, today);
      if (read.stars.length) starred = await importStars(read.stars, today);
    } catch {
      return setMessage(W.importFailed);
    }
    setMessage(
      W.imported(read.snapshot.briefs.filter((b) => !gone.has(b.id)).length, read.snapshot.picks.length, read.skipped) +
        (read.posts.length ? W.plannerImported(read.posts.length, made) : "") +
        W.starsImported(starred) +
        (read.libraryCut ? W.libraryCut(read.libraryCut) : ""),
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
      <div className="content-reellab-head">
        <p>{W.reelLabIntro}</p>
        {/* One action row (checker, 14 Dec): the import and the Coach as the studio's pills (the board link went 15 Dec). */}
        <div className="cs-btnrow content-actions">
          <label className="cs-btn cs-pri content-import-button">
            {W.importButton}
            <input type="file" accept=".json,application/json" className="visually-hidden" onChange={(e) => void onFile(e)} />
          </label>
          <CoachButton url={lab?.boardUrl} />
        </div>
        <p className="strip-meta content-actions-help">
          {(imported || loaded) && (
            <>
              <span>{imported ? W.lastImported(imported) : W.nothingImported}</span>
              {" · "}
            </>
          )}
          <span>{W.importHelp}</span>
        </p>
        {lab?.boardUrl && <p className="strip-meta content-actions-help">{coachWhy(lab.boardUrl)}</p>}
      </div>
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
            <p className="strip-meta content-briefs-help">{W.briefsHelp}</p>
            {briefs.length === 0 ? (
              <p>{W.noBriefs}</p>
            ) : (
              <ul className="strip-list" aria-label={W.briefs}>
                {briefs.map((b) => (
                  <li key={b.id} className="strip no-tick content-brief">
                    <div className="strip-body">
                      <div className="strip-title">{b.title}</div>
                      <div className="strip-meta">{briefMeta(b, today)}</div>
                      {b.concept && <div className="strip-meta content-concept">{b.concept}</div>}
                    </div>
                    <div className="strip-actions">
                      <CardButton title={b.title} made={cardFrom(cards, "brief", b.id)} make={() => make(cardFromBrief(b, today))} />
                      <DeleteBrief
                        brief={b}
                        onDelete={async () => {
                          await attempt(() => deleteBrief(b, today));
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      {loaded && (
        <Suspense fallback={null}>
          <LibrarySection cards={cards} today={today} onChanged={onChanged} />
        </Suspense>
      )}
    </div>
  );
}
