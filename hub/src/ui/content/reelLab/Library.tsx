import Dexie from "dexie";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type UIEvent } from "react";
import { cardFrom, listStars, listTriage, planReady, setStar, setTriage, type ReadyWhen } from "../../../data/repo";
import type { ContentCard, TriageChoice } from "../../../domain/content";
import type { ISODate } from "../../../domain/types";
import { useSaveError } from "../../messages";
import { usePanel } from "../../panelContext";
import { CONTENT_WORDS as W } from "../contentWords";
import { chooseReelLabFolder } from "./bridge";
import { ReelPanel } from "./ReelPanel";
import { useReelLab } from "../useReelLab";
import { buildIndex, cardFrames, filterReels, imageUrl, reelTitle, shortCount, sortReels, type ReelFilters, type ReelSort, type ShownReel } from "./reels";
import { ReelsOrOwn, type Reels } from "./reelsContext";
import type { MacReelsState } from "./useMacReels";

// The board's card (15 Dec 2026, Esme: "looks so bad"): a dark film strip of three 9:16 frames, then
// the reel's details. Fixed sizes keep the hand-made virtual grid simple (no row ever changes
// height, so scrolling never jumps): every line of a card is clamped to its place.
const CARD_MIN_WIDTH = 300;
/** A card with its film strip (on the Mac), and text only (anywhere else). */
const ROW_HEIGHT = { pictures: 436, text: 250 };
const GAP = 18;
/** Rows rendered beyond the visible ones, above and below. */
const OVERSCAN = 2;
const NO_STARS: ReadonlySet<string> = new Set();

/** Her starred reels (codes), re-read after every write (here, another tab, a sync). */
export function useStars(): Set<string> {
  const [stars, setStars] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let live = true;
    let seq = 0;
    const read = () => {
      const mine = ++seq;
      listStars().then((s) => live && mine === seq && setStars(s), () => {});
    };
    read();
    Dexie.on.storagemutated.subscribe(read);
    return () => {
      live = false;
      Dexie.on.storagemutated.unsubscribe(read);
    };
  }, []);
  return stars;
}

/** Her triage of each reel, re-read after every write. */
export function useTriage(): Map<string, TriageChoice> {
  const [triage, setTriageState] = useState<Map<string, TriageChoice>>(() => new Map());
  useEffect(() => {
    let live = true;
    let seq = 0;
    const read = () => {
      const mine = ++seq;
      listTriage().then((t) => live && mine === seq && setTriageState(t), () => {});
    };
    read();
    Dexie.on.storagemutated.subscribe(read);
    return () => {
      live = false;
      Dexie.on.storagemutated.unsubscribe(read);
    };
  }, []);
  return triage;
}

/** Why there are no pictures here (and, on the Mac, a way to fix it). */
function PictureNote({ mac, reload }: { mac: MacReelsState; reload: () => void }) {
  if (mac.phase === "ready" || mac.phase === "loading") return null;
  if (mac.phase === "missing") {
    return (
      <div className="content-note">
        <p>{W.macMissing(mac.root)}</p>
        <button type="button" className="btn-secondary" onClick={() => void chooseReelLabFolder().then(reload)}>
          {W.chooseFolder}
        </button>
      </div>
    );
  }
  return <p className="content-note">{mac.phase === "old-mac" ? W.olderMac : W.openOnMac}</p>;
}

/**
 * The Reel library (Reel Lab folded into the Content area, 3 Dec 2026; the board's card look, 15 Dec
 * 2026): search, filters and sort over her reels, in a virtualised grid (only the rows on screen and
 * a little beyond are rendered). It opens on her Reels making saves; Guidance and creator catalogue
 * reels are their own collections. On the Mac: reels.json with pictures, served by the Mac app.
 * Anywhere else: the synced library's text. Star a reel; open it to watch it, read its breakdown,
 * triage it or Plan this (one card per reel, ever).
 */
export function Library({ reels: all, cards, today, onChanged }: { reels: Reels; cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void> }) {
  const { reels, pictures, mac, reload } = all;
  const stars = useStars();
  const triage = useTriage();
  const { lab } = useReelLab();
  const panel = usePanel();
  const { attempt, saveError } = useSaveError();
  const [query, setQuery] = useState("");
  // Her Reels making saves by default (Esme, 15 Dec 2026): Guidance and creators are a choice away.
  const [filters, setFilters] = useState<Omit<ReelFilters, "query">>({ collection: "making" });
  const [sort, setSort] = useState<ReelSort>("saved");
  const [open, setOpen] = useState<string | null>(null);
  const deferred = useDeferredValue(query);

  const index = useMemo(() => buildIndex(reels), [reels]);
  const categories = useMemo(() => [...new Set(reels.map((r) => r.category).filter((c): c is string => !!c))].sort(), [reels]);
  const formats = useMemo(() => [...new Set(reels.flatMap((r) => r.formats ?? []))].sort(), [reels]);
  // Stars matter to the list only with the Starred filter on (review I2: a star, or any write that
  // re-reads them, must not make a new list).
  const starsForList = filters.starred ? stars : NO_STARS;
  const list = useMemo(() => sortReels(filterReels(index, { ...filters, query: deferred }, starsForList), sort), [index, filters, deferred, starsForList, sort]);
  /** What makes a new list (back to the top): her search, filters and sort, never a data write. */
  const listKey = JSON.stringify([deferred.trim(), filters, sort]);
  const openReel = open ? reels.find((r) => r.code === open) : undefined;

  async function star(code: string, on: boolean) {
    await attempt(() => setStar(code, on, today));
  }
  async function plan(reel: ShownReel, when: ReadyWhen) {
    let made: ContentCard | undefined;
    if (!(await attempt(async () => (made = await planReady(reel, { when, shotbank: lab?.shotbank }, today))))) return;
    await onChanged();
    if (made) panel?.open(made.id);
  }
  async function choose(reel: ShownReel, choice: TriageChoice) {
    if (choice === "week" || choice === "someday") return plan(reel, choice);
    await attempt(() => setTriage(reel.code, choice, today));
  }

  return (
    <section className="content-library" aria-labelledby="content-library-h">
      <h2 id="content-library-h">{W.library}</h2>
      <PictureNote mac={mac} reload={reload} />
      {reels.length === 0 ? (
        <p>{W.noLibrary}</p>
      ) : (
        <>
          <div className="content-library-controls">
            <input type="search" className="cs-search" aria-label={W.searchReels} placeholder={W.searchReels} value={query} onChange={(e) => setQuery(e.target.value)} />
            <label className="cs-field cs-inline">
              <span className="cs-label">{W.collection}</span>
              <select
                value={filters.collection ?? ""}
                onChange={(e) => setFilters({ ...filters, collection: (e.target.value || undefined) as ReelFilters["collection"] })}
              >
                <option value="making">{W.making}</option>
                <option value="guidance">{W.guidance}</option>
                <option value="creators">{W.creatorsCollection}</option>
                <option value="">{W.allCollections}</option>
              </select>
            </label>
            <label className="cs-field cs-inline">
              <span className="cs-label">{W.category}</span>
              <select value={filters.category ?? ""} onChange={(e) => setFilters({ ...filters, category: e.target.value || undefined })}>
                <option value="">{W.all}</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="cs-field cs-inline">
              <span className="cs-label">{W.formatFilter}</span>
              <select value={filters.format ?? ""} onChange={(e) => setFilters({ ...filters, format: e.target.value || undefined })}>
                <option value="">{W.all}</option>
                {formats.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>
            <label className="cs-field cs-inline">
              <span className="cs-label">{W.sort}</span>
              <select value={sort} onChange={(e) => setSort(e.target.value as ReelSort)}>
                <option value="saved">{W.sortSaved}</option>
                <option value="date">{W.sortDate}</option>
                <option value="likes">{W.sortLikes}</option>
              </select>
            </label>
            <button
              type="button"
              className="cs-pill"
              aria-pressed={!!filters.starred}
              onClick={() => setFilters({ ...filters, starred: filters.starred ? undefined : true })}
            >
              ★ {W.starredOnly}
            </button>
          </div>
          <p className="strip-meta" role="status">
            {W.reelsShown(list.length)}
          </p>
          {saveError && <p className="form-message">{saveError}</p>}
          {list.length === 0 ? (
            <p>{W.noReelsMatch}</p>
          ) : (
            <VirtualGrid reels={list} listKey={listKey} pictures={pictures} stars={stars} triage={triage} onOpen={setOpen} onStar={(code, on) => void star(code, on)} />
          )}
        </>
      )}
      {openReel && (
        <ReelPanel
          reel={openReel}
          pictures={pictures}
          starred={stars.has(openReel.code)}
          triaged={triage.get(openReel.code)}
          planned={cardFrom(cards, "pick", openReel.code)}
          onStar={(on) => void star(openReel.code, on)}
          onPlan={() => plan(openReel, "plan")}
          onTriage={(c) => choose(openReel, c)}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

function VirtualGrid({
  reels, listKey, pictures, stars, triage, onOpen, onStar,
}: {
  reels: ShownReel[];
  /** Changes only when she searches, filters or sorts. */
  listKey: string;
  pictures: boolean;
  stars: Set<string>;
  triage: Map<string, TriageChoice>;
  onOpen: (code: string) => void;
  onStar: (code: string, on: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // jsdom measures nothing: these defaults render a first screen there (and before layout).
  const [size, setSize] = useState({ width: 1024, height: 800 });
  const [top, setTop] = useState(0);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setSize({ width: el.clientWidth, height: el.clientHeight || 800 });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // A new search, filter or sort starts at the top; a star or a background write keeps her place (review I2).
  const firstKey = useRef(listKey);
  useEffect(() => {
    if (firstKey.current === listKey) return;
    firstKey.current = listKey;
    if (box.current) box.current.scrollTop = 0;
    setTop(0);
  }, [listKey]);

  const rowHeight = pictures ? ROW_HEIGHT.pictures : ROW_HEIGHT.text;
  const columns = Math.max(1, Math.floor((size.width + GAP) / (CARD_MIN_WIDTH + GAP)));
  const rowCount = Math.ceil(reels.length / columns);
  const rowStride = rowHeight + GAP;
  const first = Math.max(0, Math.floor(top / rowStride) - OVERSCAN);
  const last = Math.min(rowCount - 1, Math.ceil((top + size.height) / rowStride) + OVERSCAN);
  const shown: { reel: ShownReel; row: number; col: number }[] = [];
  for (let row = first; row <= last; row++) {
    for (let col = 0; col < columns; col++) {
      const reel = reels[row * columns + col];
      if (reel) shown.push({ reel, row, col });
    }
  }

  return (
    <div ref={box} className="content-library-grid" onScroll={(e: UIEvent<HTMLDivElement>) => setTop(e.currentTarget.scrollTop)}>
      <ul style={{ height: rowCount * rowStride - GAP, position: "relative", margin: 0, padding: 0 }} aria-label={W.library}>
        {shown.map(({ reel, row, col }) => (
          <li
            key={reel.code}
            className="content-reel cs-reel"
            style={{
              position: "absolute",
              top: row * rowStride,
              left: `calc((100% - ${(columns - 1) * GAP}px) / ${columns} * ${col} + ${col * GAP}px)`,
              width: `calc((100% - ${(columns - 1) * GAP}px) / ${columns})`,
              height: rowHeight,
            }}
          >
            <ReelCard reel={reel} pictures={pictures} starred={stars.has(reel.code)} triaged={triage.get(reel.code)} onOpen={onOpen} onStar={onStar} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Adaptability 1–5 as five dots (filled in the board's green). */
export function FitDots({ fit }: { fit: number }) {
  return (
    <span className="cs-dots" role="img" aria-label={W.fitLabel(fit)}>
      {"●".repeat(fit)}
      <i>{"●".repeat(5 - fit)}</i>
    </span>
  );
}

/** "3.2K likes · 20s · a cut every 1.9s". */
export function reelMeta(reel: ShownReel): string {
  return [
    reel.likes !== undefined && W.likesShort(shortCount(reel.likes)),
    reel.duration !== undefined && W.seconds(reel.duration),
    reel.avgShot !== undefined && W.cutEvery(reel.avgShot),
    reel.category,
  ].filter(Boolean).join(" · ");
}

/** The account's Instagram page ("@handle" → its address). */
export const accountUrl = (account: string) => `https://www.instagram.com/${encodeURIComponent(account.replace(/^@/, ""))}/`;

/** The board's film strip: three 9:16 frames on dark film, or the wide strip. */
export function FilmStrip({ reel, className = "" }: { reel: ShownReel; className?: string }) {
  const { frames, wide } = cardFrames(reel);
  const [broken, setBroken] = useState<string[]>([]);
  return (
    <span className={`cs-film ${wide ? "is-wide" : ""} ${className}`}>
      {frames.map((n) =>
        broken.includes(n) ? (
          <span key={n} className="cs-frame" />
        ) : (
          <span key={n} className="cs-frame">
            <img src={imageUrl(reel.code, n)} alt="" loading="lazy" decoding="async" onError={() => setBroken((b) => [...b, n])} />
          </span>
        ),
      )}
    </span>
  );
}

function ReelCard({
  reel, pictures, starred, triaged, onOpen, onStar,
}: {
  reel: ShownReel; pictures: boolean; starred: boolean; triaged: TriageChoice | undefined;
  onOpen: (code: string) => void; onStar: (code: string, on: boolean) => void;
}) {
  const title = reelTitle(reel);
  const meta = reelMeta(reel);
  const chips = [...(reel.formats ?? []).slice(0, 3)];
  return (
    <>
      {pictures && (
        <button type="button" className="cs-filmbtn" aria-label={W.openReel(title)} onClick={() => onOpen(reel.code)}>
          <FilmStrip reel={reel} />
        </button>
      )}
      <div className="cs-reelbody">
        <div className="cs-reeltop">
          {reel.account ? (
            <a className="cs-acct" href={accountUrl(reel.account)} target="_blank" rel="noopener noreferrer" aria-label={W.accountLink(reel.account)}>
              {reel.account}
            </a>
          ) : (
            <span />
          )}
          <button type="button" className="content-reel-star cs-star" aria-pressed={starred} aria-label={W.star(title)} onClick={() => onStar(reel.code, !starred)}>
            {starred ? "★" : "☆"}
          </button>
        </div>
        {meta && <p className="cs-reelmeta">{meta}</p>}
        <button type="button" className="cs-premise" aria-label={pictures ? undefined : W.openReel(title)} onClick={() => onOpen(reel.code)}>
          {title}
        </button>
        {(chips.length > 0 || reel.hookType || triaged) && (
          <p className="cs-tags">
            {triaged && <span className="cs-tag is-triage">{W.triaged[triaged]}</span>}
            {chips.map((f) => (
              <span key={f} className="cs-tag is-format">
                {f}
              </span>
            ))}
            {reel.hookType && <span className="cs-tag">{W.hookType(reel.hookType)}</span>}
          </p>
        )}
        {(reel.take || reel.fit !== undefined) && (
          <div className="cs-take">
            {reel.take && (
              <p className="cs-taketext">
                <b>{W.take}:</b> {reel.take}
              </p>
            )}
            {reel.fit !== undefined && reel.fit > 0 && <FitDots fit={reel.fit} />}
          </div>
        )}
      </div>
    </>
  );
}

/** The Library with the page's reels (the Mac's reels.json when there is one; the Reel Lab tab loads this lazily). */
export default function LibrarySection(props: { cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void> }) {
  return <ReelsOrOwn>{(reels) => <Library {...props} reels={reels} />}</ReelsOrOwn>;
}
