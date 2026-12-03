import Dexie from "dexie";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type UIEvent } from "react";
import { cardFrom, listStars, planReel, setStar } from "../../../data/repo";
import type { ContentCard } from "../../../domain/content";
import type { ISODate } from "../../../domain/types";
import { useSaveError } from "../../messages";
import { usePanel } from "../../panelContext";
import { CONTENT_WORDS as W } from "../contentWords";
import { chooseReelLabFolder } from "./bridge";
import { ReelPanel } from "./ReelPanel";
import { buildIndex, cardImage, filterReels, imageUrl, reelTitle, sortReels, type ReelFilters, type ReelSort, type ShownReel } from "./reels";
import { useMacReels, type MacReelsState } from "./useMacReels";

// 🟪 Esme to choose in a Design session: card size and layout. Fixed sizes keep the hand-made
// virtual grid simple (no row ever changes height, so scrolling never jumps).
const CARD_MIN_WIDTH = 220;
/** A card with its picture (on the Mac), and text only (anywhere else). */
const ROW_HEIGHT = { pictures: 300, text: 140 };
const GAP = 12;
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
 * The Reel library (Reel Lab folded into the Content area, 3 Dec 2026; from reel-lab-spec): search,
 * filters and sort over her reels, in a virtualised grid (only the rows on screen and a little
 * beyond are rendered). On the Mac: reels.json with pictures, served by the Mac app. Anywhere else:
 * the synced library's text, with "Open on your Mac for pictures". Star a reel; Plan this makes
 * one card from it (never two). A card opens the reel's panel.
 */
export function Library({
  synced, mac, reload, cards, today, onChanged,
}: {
  /** The library's text from the synced row (or the picks of an older import). */
  synced: ShownReel[];
  mac: MacReelsState;
  reload: () => void;
  cards: ContentCard[];
  today: ISODate;
  onChanged: () => Promise<void>;
}) {
  const reels = mac.phase === "ready" && mac.file.reels.length ? mac.file.reels : synced;
  const pictures = mac.phase === "ready" && reels === mac.file.reels;
  const stars = useStars();
  const panel = usePanel();
  const { attempt, saveError } = useSaveError();
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Omit<ReelFilters, "query">>({});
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
  async function plan(reel: ShownReel) {
    let made: ContentCard | undefined;
    if (!(await attempt(async () => (made = await planReel(reel, today))))) return;
    await onChanged();
    if (made) panel?.open(made.id);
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
            <input type="search" aria-label={W.searchReels} placeholder={W.searchReels} value={query} onChange={(e) => setQuery(e.target.value)} />
            <label>
              {W.category}{" "}
              <select value={filters.category ?? ""} onChange={(e) => setFilters({ ...filters, category: e.target.value || undefined })}>
                <option value="">{W.all}</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {W.formatFilter}{" "}
              <select value={filters.format ?? ""} onChange={(e) => setFilters({ ...filters, format: e.target.value || undefined })}>
                <option value="">{W.all}</option>
                {formats.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {W.collection}{" "}
              <select
                value={filters.collection ?? ""}
                onChange={(e) => setFilters({ ...filters, collection: (e.target.value || undefined) as ReelFilters["collection"] })}
              >
                <option value="">{W.all}</option>
                <option value="making">{W.making}</option>
                <option value="guidance">{W.guidance}</option>
              </select>
            </label>
            <label>
              <input type="checkbox" checked={!!filters.starred} onChange={(e) => setFilters({ ...filters, starred: e.target.checked || undefined })} /> {W.starredOnly}
            </label>
            <label>
              {W.sort}{" "}
              <select value={sort} onChange={(e) => setSort(e.target.value as ReelSort)}>
                <option value="saved">{W.sortSaved}</option>
                <option value="date">{W.sortDate}</option>
                <option value="likes">{W.sortLikes}</option>
              </select>
            </label>
          </div>
          <p className="strip-meta" role="status">
            {W.reelCount(list.length, reels.length)}
          </p>
          {saveError && <p className="form-message">{saveError}</p>}
          {list.length === 0 ? (
            <p>{W.noReelsMatch}</p>
          ) : (
            <VirtualGrid reels={list} listKey={listKey} pictures={pictures} stars={stars} onOpen={setOpen} onStar={(code, on) => void star(code, on)} />
          )}
        </>
      )}
      {openReel && (
        <ReelPanel
          reel={openReel}
          pictures={pictures}
          starred={stars.has(openReel.code)}
          planned={cardFrom(cards, "pick", openReel.code)}
          onStar={(on) => void star(openReel.code, on)}
          onPlan={() => plan(openReel)}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

function VirtualGrid({
  reels, listKey, pictures, stars, onOpen, onStar,
}: {
  reels: ShownReel[];
  /** Changes only when she searches, filters or sorts. */
  listKey: string;
  pictures: boolean;
  stars: Set<string>;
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
            className="content-reel"
            style={{
              position: "absolute",
              top: row * rowStride,
              left: `calc((100% - ${(columns - 1) * GAP}px) / ${columns} * ${col} + ${col * GAP}px)`,
              width: `calc((100% - ${(columns - 1) * GAP}px) / ${columns})`,
              height: rowHeight,
            }}
          >
            <ReelCard reel={reel} pictures={pictures} starred={stars.has(reel.code)} onOpen={onOpen} onStar={onStar} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReelCard({
  reel, pictures, starred, onOpen, onStar,
}: { reel: ShownReel; pictures: boolean; starred: boolean; onOpen: (code: string) => void; onStar: (code: string, on: boolean) => void }) {
  const image = pictures ? cardImage(reel) : null;
  const [broken, setBroken] = useState(false);
  const title = reelTitle(reel);
  return (
    <>
      <button type="button" className="content-reel-open" aria-label={W.openReel(title)} onClick={() => onOpen(reel.code)}>
        {pictures && (
          <span className="content-reel-pic">
            {image && !broken && <img src={imageUrl(reel.code, image)} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />}
          </span>
        )}
        <span className="content-reel-text">
          <span className="content-reel-title">{title}</span>
          <span className="strip-meta">{[reel.account, reel.category].filter(Boolean).join(" · ")}</span>
        </span>
      </button>
      <button type="button" className="content-reel-star" aria-pressed={starred} aria-label={W.star(title)} onClick={() => onStar(reel.code, !starred)}>
        {starred ? "★" : "☆"}
      </button>
    </>
  );
}

/** The Library with the Mac's reels.json when there is one (the Reel Lab tab loads this lazily). */
export default function LibrarySection(props: { synced: ShownReel[]; cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void> }) {
  const { state, reload } = useMacReels();
  return <Library {...props} mac={state} reload={reload} />;
}
