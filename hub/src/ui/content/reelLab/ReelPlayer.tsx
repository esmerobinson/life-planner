import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isReelCode, reelUrl } from "../../../domain/content";
import { CONTENT_WORDS as W } from "../contentWords";
import { imageUrl, type ImageName, type ShownReel } from "./reels";

/**
 * Instagram's own embed player for a reel (Esme, 15 Dec 2026: watch the reel in the app). It streams
 * from Instagram; nothing is downloaded. Works in the Mac app too: its WKWebView lets a subframe load
 * https (mac/Esmeworld/main.swift navigationChoice: only a link she taps inside it, or a top-level
 * load, goes to the browser). "Open on Instagram" (which leaves the app) shows only as a small
 * fallback when the player doesn't load: Instagram's player says nothing back within
 * EMBED_TIMEOUT_MS, or the frame fails (Esme, 15 Dec: "we don't want to be taken out of the app").
 */
export function embedUrl(code: string, url?: string): string {
  const m = url ? /instagram\.com\/(reel|p|tv)\/([A-Za-z0-9_-]+)/.exec(url) : null;
  const kind = m ? (m[1] === "tv" ? "reel" : m[1]) : "reel";
  return `https://www.instagram.com/${kind}/${m ? m[2] : code}/embed/`;
}

/** The reel code in an Instagram reel/post link (her own posted link), if it is one. */
export function instagramCode(url: string | undefined): string | undefined {
  const m = url ? /^https:\/\/(?:www\.)?instagram\.com\/(?:reel|p|tv)\/([A-Za-z0-9_-]+)/.exec(url) : null;
  return m && isReelCode(m[1]) ? m[1] : undefined;
}

/** How long the player has to say it loaded before the Instagram fallback shows. */
export const EMBED_TIMEOUT_MS = 8000;
const INSTAGRAM = "https://www.instagram.com";

/** The player, inline (a reel's panel). */
export function ReelEmbed({ code, url, title }: { code: string; url?: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [failed, setFailed] = useState(false);
  const src = isReelCode(code) ? embedUrl(code, url) : "";
  // Instagram's player posts messages (its size) to the page once it runs: that is "it loaded".
  useEffect(() => {
    if (!src) return;
    setFailed(false);
    let spoke = false;
    const onMessage = (e: MessageEvent) => {
      if (e.origin === INSTAGRAM && (!frame.current?.contentWindow || e.source === frame.current.contentWindow)) spoke = true;
    };
    window.addEventListener("message", onMessage);
    const t = window.setTimeout(() => !spoke && setFailed(true), EMBED_TIMEOUT_MS);
    return () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(t);
    };
  }, [src]);
  if (!src) return null;
  return (
    <div className="cs-player">
      <iframe
        ref={frame}
        onError={() => setFailed(true)}
        className="cs-player-frame"
        src={src}
        title={W.playerTitle(title)}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
      />
      {failed && (
        <p className="cs-player-help cs-player-fallback" role="status">
          <span className="cs-quiet">{W.playerFailed} </span>
          <a className="cs-link" href={url ?? reelUrl(code)} target="_blank" rel="noopener noreferrer">
            {W.openInstagram} ↗
          </a>
        </p>
      )}
    </div>
  );
}

/** The player in a dialog over the page (Watch on a card, a reel link in Creator advice). */
export function PlayerDialog({ code, url, title, onClose }: { code: string; url?: string; title: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // Once, on open (review: a parent re-render must never move her focus): focus Close; Escape
  // closes; on close, focus goes back where it was, if that is still on the page.
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (back?.isConnected) back.focus();
    };
  }, []);
  // On the page's own layer (never inside a draggable card), and its clicks stop here: a click in the
  // player never also opens the card it was started from.
  return createPortal(
    <div
      className="cs-playerback"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={box} className="cs-playerbox" role="dialog" aria-modal="true" aria-label={W.playerTitle(title)}>
        <div className="cs-playerhead">
          <b className="cs-playername">{title}</b>
          <button type="button" className="cs-btn" onClick={onClose}>
            {W.close}
          </button>
        </div>
        <ReelEmbed code={code} url={url} title={title} />
      </div>
    </div>,
    document.body,
  );
}

/** "▶ Watch": opens the player for a reel, in the app. */
export function WatchButton({ code, url, title, label = W.watchBtn, className = "cs-btn cs-small" }: {
  code: string; url?: string; title: string; label?: string; className?: string;
}) {
  const [open, setOpen] = useState(false);
  if (!isReelCode(code)) return null;
  return (
    <>
      <button type="button" className={className} aria-label={W.watchLabel(title)} onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && <PlayerDialog code={code} url={url} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The picture a small thumbnail uses: the first frame, else the hook picture. */
const thumbOf = (r: ShownReel | undefined): ImageName | null =>
  r?.images.includes("f1") ? "f1" : r?.images.includes("hook") ? "hook" : null;

/** A reel's small 9:16 thumbnail (the Mac's first frame), else a plain film tile. */
export function ReelThumb({ reel, code, pictures }: { reel: ShownReel | undefined; code: string; pictures: boolean }) {
  const pic = pictures ? thumbOf(reel) : null;
  const [broken, setBroken] = useState(false);
  return (
    <span className="cs-thumb" aria-hidden="true">
      {pic && !broken ? <img src={imageUrl(code, pic)} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} /> : <i>▶</i>}
    </span>
  );
}
