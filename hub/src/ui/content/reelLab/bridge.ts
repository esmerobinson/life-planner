// The Mac app's Reel Lab bridge (mac/Esmeworld/main.swift, ReelLabBridge, "esmeworldReelLab") and
// the files it serves on the app's own origin (/reel-lab-files/…, ReelLabFiles). Taken by hand from
// reel-lab-spec. In a browser (or on the iPhone) there is no bridge: the Library is text only.

import { parseReelsFile, type ParsedReels } from "./reels";

export const REEL_LAB_HANDLER = "esmeworldReelLab";
/** A handler every Mac build since "What I did" has: its presence without ours = an older Mac build. */
const OLDER_MAC_HANDLER = "esmeworldFiles";
export const REELS_URL = "/reel-lab-files/reels.json";

interface ReplyHandler {
  postMessage(message: unknown): Promise<unknown>;
}

function handlers(): Record<string, ReplyHandler | undefined> | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { webkit?: { messageHandlers?: Record<string, ReplyHandler | undefined> } }).webkit?.messageHandlers;
}

export type ReelLabPlace =
  | { kind: "mac"; root: string | null; found: boolean; exportedAt: string | null }
  /** Not the Mac app (a browser, the phone). */
  | { kind: "not-mac" }
  /** A Mac app from before Reel Lab. */
  | { kind: "old-mac" }
  | { kind: "error" };

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Where Reel Lab's files are: the bridge's status, or why there is none. */
export async function reelLabStatus(): Promise<ReelLabPlace> {
  const all = handlers();
  const h = all?.[REEL_LAB_HANDLER];
  if (!h) return all?.[OLDER_MAC_HANDLER] ? { kind: "old-mac" } : { kind: "not-mac" };
  try {
    const r = obj(await h.postMessage({ action: "status" }));
    if (!r) return { kind: "error" };
    return {
      kind: "mac",
      root: typeof r.root === "string" ? r.root : null,
      found: r.found === true,
      exportedAt: typeof r.exportedAt === "string" ? r.exportedAt : null,
    };
  } catch {
    return { kind: "error" };
  }
}

/** The Mac's folder picker. True when she chose a folder. */
export async function chooseReelLabFolder(): Promise<boolean> {
  const h = handlers()?.[REEL_LAB_HANDLER];
  if (!h) return false;
  try {
    const r = obj(await h.postMessage({ action: "chooseRoot" }));
    return typeof r?.root === "string";
  } catch {
    return false;
  }
}

/** Reads reels.json from the Mac app. Never throws. */
export async function fetchReels(fetcher: typeof fetch = fetch): Promise<ParsedReels> {
  try {
    const res = await fetcher(REELS_URL, { cache: "no-store" });
    if (!res.ok) return { ok: false, reason: `status ${res.status}` };
    return parseReelsFile(await res.text());
  } catch {
    return { ok: false, reason: "could not read" };
  }
}
