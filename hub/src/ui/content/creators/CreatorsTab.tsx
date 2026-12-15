import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { formatK } from "../../../domain/contentResults";
import { PlayerDialog, WatchButton } from "../reelLab/ReelPlayer";
import { CONTENT_WORDS as W } from "../contentWords";
import { chooseReelLabFolder, reelLabStatus } from "../reelLab/bridge";
import {
  creatorReels, creatorStats, fetchCatalogues, spriteStyle, yearsOf, type Catalogues, type CatReel, type CreatorSort,
} from "./catalogues";

type State =
  | { phase: "loading" }
  | { phase: "not-mac" }
  | { phase: "old-mac" }
  | { phase: "error" }
  | { phase: "missing"; root: string | null }
  | { phase: "ready"; file: Catalogues };

/** catalogues.json, read once per session (about 1 MB; kept in memory, never stored or synced). */
let cache: { exportedAt: string | null; file: Catalogues } | null = null;
export const forgetCatalogues = () => {
  cache = null;
};

function useCatalogues(): { state: State; reload: () => void } {
  const [state, setState] = useState<State>(cache ? { phase: "ready", file: cache.file } : { phase: "loading" });
  const latest = useRef(0);
  const load = useCallback(async () => {
    const id = ++latest.current;
    const place = await reelLabStatus();
    if (id !== latest.current) return;
    if (place.kind !== "mac") return setState({ phase: place.kind });
    if (cache && place.exportedAt && cache.exportedAt === place.exportedAt) return setState({ phase: "ready", file: cache.file });
    const parsed = await fetchCatalogues();
    if (id !== latest.current) return;
    if (!parsed.ok) return setState({ phase: "missing", root: place.root });
    cache = { exportedAt: place.exportedAt, file: parsed.file };
    setState({ phase: "ready", file: parsed.file });
  }, []);
  useEffect(() => {
    void load();
    return () => {
      latest.current++;
    };
  }, [load]);
  return { state, reload: () => void load() };
}

/** How many tiles show before "Show more" (a creator has up to ~500 reels). */
const PAGE = 120;

function Breakdown({ handle, reel, onClose }: { handle: string; reel: CatReel; onClose: () => void }) {
  const t = reel.t2!;
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const title = W.breakdownTitle(handle, reel.date, reel.views !== undefined ? formatK(reel.views) : undefined);
  return (
    <div className="cs-dialog-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cs-dialog" role="dialog" aria-modal="true" aria-labelledby="cs-crdlg-h">
        <button ref={close} type="button" className="cs-btn cs-dialog-close" onClick={onClose}>
          {W.close}
        </button>
        <h2 id="cs-crdlg-h" className="cs-h3">
          {title}
        </h2>
        <p>{t.description ?? reel.caption}</p>
        {t.whyItWorks.length > 0 && (
          <>
            <h3 className="cs-h4">{W.whyItWorks}</h3>
            <ul>
              {t.whyItWorks.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </>
        )}
        {t.shotlist.length > 0 && (
          <>
            <h3 className="cs-h4">{W.shotList}</h3>
            <div className="cs-tablewrap">
              <table className="cs-table">
                <thead>
                  <tr>
                    {(["t", "shot", "framing", "action"] as const).map((k) => (
                      <th key={k} scope="col">
                        {W.shotCols2[k]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.shotlist.map((r, i) => (
                    <tr key={i}>
                      <td>{r.t}</td>
                      <td>{r.shot}</td>
                      <td>{r.framing}</td>
                      <td>{r.action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {t.script.length > 0 && (
          <>
            <h3 className="cs-h4">{W.script}</h3>
            <div className="cs-tablewrap">
              <table className="cs-table">
                <thead>
                  <tr>
                    {(["t", "beat", "said", "onScreen"] as const).map((k) => (
                      <th key={k} scope="col">
                        {W.scriptCols[k]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.script.map((r, i) => (
                    <tr key={i}>
                      <td>{r.t}</td>
                      <td>{r.beat}</td>
                      <td>{r.said}</td>
                      <td>{r.onScreen}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {t.audio && (
          <p className="cs-quiet">
            {W.audio}: {t.audio}
          </p>
        )}
        {t.editNotes.length > 0 && (
          <>
            <h3 className="cs-h4">{W.editNotes}</h3>
            <ul>
              {t.editNotes.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </>
        )}
        <p>
          <WatchButton code={reel.code} title={W.watchReelOn(handle, reel.date)} className="cs-btn cs-pri" />
        </p>
      </div>
    </div>
  );
}

function Tile({ handle, reel, tile, onOpen }: { handle: string; reel: CatReel; tile: Catalogues["tile"]; onOpen: (r: CatReel) => void }) {
  const [watching, setWatching] = useState(false);
  const cover = (
    <>
      <span className="cs-cover" style={spriteStyle(handle, reel, tile)}>
        {reel.views !== undefined && <b>▶ {formatK(reel.views)}</b>}
        {reel.t2 && <i>{W.analysedBadge}</i>}
      </span>
      <span className="cs-quiet">
        {reel.date}
        {reel.likes !== undefined && ` · ♥ ${formatK(reel.likes)}`}
      </span>
      <span className="cs-cap">{reel.caption}</span>
    </>
  );
  return (
    <li className="cs-crt">
      {reel.t2 ? (
        <button type="button" aria-label={W.openBreakdown(handle, reel.date)} onClick={() => onOpen(reel)}>
          {cover}
        </button>
      ) : (
        <>
          <button type="button" aria-label={W.watchReelOn(handle, reel.date)} onClick={() => setWatching(true)}>
            {cover}
          </button>
          {watching && <PlayerDialog code={reel.code} title={W.watchReelOn(handle, reel.date)} onClose={() => setWatching(false)} />}
        </>
      )}
    </li>
  );
}

function Catalogue({ file }: { file: Catalogues }) {
  const [handle, setHandle] = useState(() => file.creators[0]?.handle ?? "");
  const [sort, setSort] = useState<CreatorSort>("views");
  const [year, setYear] = useState("");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<CatReel | null>(null);
  const deferred = useDeferredValue(query);
  const creator = file.creators.find((c) => c.handle === handle) ?? file.creators[0];
  const reels = useMemo(() => (creator ? creatorReels(creator.reels, { sort, year, query: deferred }) : []), [creator, sort, year, deferred]);
  const stats = useMemo(() => (creator ? creatorStats(creator.reels, Date.now()) : undefined), [creator]);
  if (!creator || !stats) return <p className="cs-quiet">{W.noCreators}</p>;
  const pick = (h: string) => {
    setHandle(h);
    setYear("");
    setShown(PAGE);
  };
  return (
    <>
      <div className="cs-chips" role="group" aria-label={W.creatorsLabel}>
        {file.creators.map((c) => (
          <button key={c.handle} type="button" className="cs-chip" aria-pressed={c.handle === creator.handle} onClick={() => pick(c.handle)}>
            {W.creatorChip(c.handle, c.reels.length)}
          </button>
        ))}
      </div>
      <ul className="cs-stats" aria-label={`@${creator.handle}`}>
        {[
          [String(stats.reels), W.creatorStats.reels],
          [formatK(stats.medianViews), W.creatorStats.medianViews],
          [stats.perWeek.toFixed(1), W.creatorStats.perWeek],
          [stats.perWeekRecent.toFixed(1), W.creatorStats.perWeekRecent],
          [String(stats.analysed), W.creatorStats.analysed],
        ].map(([b, s]) => (
          <li key={s} className="cs-stat">
            <b>{b}</b>
            <span>{s}</span>
          </li>
        ))}
      </ul>
      <div className="cs-tools">
        <label className="cs-field cs-inline">
          <span className="cs-label">{W.sortBy}</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as CreatorSort)}>
            {(Object.keys(W.sorts) as CreatorSort[]).map((k) => (
              <option key={k} value={k}>
                {W.sorts[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="cs-field cs-inline">
          <span className="cs-label">{W.year}</span>
          <select value={year} onChange={(e) => setYear(e.target.value)}>
            <option value="">{W.allYears}</option>
            {yearsOf(creator.reels).map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
        <input type="search" className="cs-search" aria-label={W.searchCaptions} placeholder={W.searchCaptions} value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="cs-quiet" role="status">
          {W.shown(reels.length)}
        </span>
      </div>
      <ul className="cs-crgrid" aria-label={W.creatorChip(creator.handle, reels.length)}>
        {reels.slice(0, shown).map((r) => (
          <Tile key={r.code} handle={creator.handle} reel={r} tile={file.tile} onOpen={setOpen} />
        ))}
      </ul>
      {reels.length > shown && (
        <div className="cs-btnrow">
          <button type="button" className="cs-btn" onClick={() => setShown((n) => n + PAGE)}>
            {W.showMore}
          </button>
        </div>
      )}
      {open && <Breakdown handle={creator.handle} reel={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/**
 * Content › Study › Creators (10 Dec 2026, from the claude.ai board): the catalogues of the creators
 * she studies, with their covers: pick a creator, sort, filter by year, search captions; an analysed
 * reel opens its breakdown, any other opens on Instagram. Mac only (the catalogues and covers never
 * sync); anywhere else, the same "Open on your Mac" note as the Library.
 */
export function CreatorsTab() {
  const { state, reload } = useCatalogues();
  if (state.phase === "loading") return null;
  if (state.phase === "ready") {
    return (
      <div className="cs-creators">
        <Catalogue file={state.file} />
      </div>
    );
  }
  if (state.phase === "missing") {
    return (
      <div className="content-note">
        <p>{W.noCatalogues(state.root)}</p>
        <button type="button" className="cs-btn" onClick={() => void chooseReelLabFolder().then(reload)}>
          {W.chooseFolder}
        </button>
      </div>
    );
  }
  return <p className="content-note">{state.phase === "old-mac" ? W.olderMac : W.openOnMac}</p>;
}
