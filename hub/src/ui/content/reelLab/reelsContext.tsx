import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { LibraryReel } from "../../../domain/content";
import { useReelLab } from "../useReelLab";
import { fromPicks, fromSynced, type ShownReel } from "./reels";
import { useMacReels, type MacReelsState } from "./useMacReels";

/**
 * Every reel the Content area knows, by code, for the views that show a reel beside a card (the
 * Board's thumbnails and Watch, Projects' reference reel, Today's New saves, Creator advice's reel
 * links): the Mac's reels.json (pictures, deep dives) when the app is on the Mac, else the synced
 * library's text. One copy for the whole page (ContentPage provides it), never per card.
 */
export interface Reels {
  reels: ShownReel[];
  byCode: ReadonlyMap<string, ShownReel>;
  /** The Mac serves the pictures. */
  pictures: boolean;
  mac: MacReelsState;
  reload: () => void;
  /** The synced row's library (text only), for New saves and display titles everywhere. */
  synced: readonly LibraryReel[];
}

const ReelsContext = createContext<Reels | null>(null);

function useReelsNow(): Reels {
  const { lab } = useReelLab();
  const { state: mac, reload } = useMacReels();
  const labStamp = `${lab?.updatedAt ?? ""}|${lab?.importedAt ?? ""}|${lab?.exportedAt ?? ""}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const synced = useMemo(() => (lab?.library ? fromSynced(lab.library) : fromPicks(lab?.picks ?? [])), [labStamp]);
  return useMemo(() => {
    const macReels = mac.phase === "ready" && mac.file.reels.length ? mac.file.reels : null;
    // The Mac's reels with any synced field they miss (an export older than the import, say).
    const reels = macReels ?? synced;
    const byCode = new Map(synced.map((r) => [r.code, r]));
    for (const r of reels) byCode.set(r.code, { ...byCode.get(r.code), ...r });
    return { reels, byCode, pictures: macReels !== null, mac, reload, synced };
  }, [mac, synced, reload]);
}

/** Provides one shared copy of the reels to everything under it. */
export function ReelsProvider({ children }: { children: ReactNode }) {
  const value = useReelsNow();
  return <ReelsContext.Provider value={value}>{children}</ReelsContext.Provider>;
}

/** The page's reels (the provider's), or none outside it. */
export function useReels(): Reels | null {
  return useContext(ReelsContext);
}

/** For a view that may sit outside the page (a card's side panel): its own copy. */
export function ReelsOrOwn({ children }: { children: (r: Reels) => ReactNode }) {
  const shared = useReels();
  return shared ? <>{children(shared)}</> : <OwnReels>{children}</OwnReels>;
}

function OwnReels({ children }: { children: (r: Reels) => ReactNode }) {
  const own = useReelsNow();
  return <>{children(own)}</>;
}
