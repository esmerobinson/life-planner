// The Coach inside the app (Esme, 15 Dec 2026: "we don't want to be taken out of the app"). On the
// Mac the app (mac/Esmeworld/main.swift, ClaudePanel) opens her claude.ai Reel Lab page in a panel
// beside the page: a separate web view with its own sign-in, none of the app's bridges. The page
// asks through one narrow bridge, "esmeworldOpenPanel", which takes ONLY https://claude.ai/ pages.
// Off the Mac (a browser, the phone) there is no panel: a link opens claude.ai, and says so.

import type { ReactNode } from "react";

export const PANEL_HANDLER = "esmeworldOpenPanel";

interface ReplyHandler {
  postMessage(message: unknown): Promise<unknown>;
}

function panelHandler(): ReplyHandler | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { webkit?: { messageHandlers?: Record<string, ReplyHandler | undefined> } }).webkit?.messageHandlers?.[PANEL_HANDLER];
}

/** An https://claude.ai/ page: exactly that host, no user, password or port (the Mac's own rule). */
export function isClaudeUrl(u: string): boolean {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return false;
  }
  return url.protocol === "https:" && url.hostname === "claude.ai" && !url.username && !url.password && !url.port;
}

/** The Mac app with the panel, and a page it will take. */
export const opensInApp = (url: string | undefined): url is string => !!url && isClaudeUrl(url) && !!panelHandler();

/** Asks the Mac app for the panel. True when it opened. */
export async function openClaudePanel(url: string): Promise<boolean> {
  const h = panelHandler();
  if (!h || !isClaudeUrl(url)) return false;
  try {
    const r = (await h.postMessage({ url })) as { opened?: unknown } | null;
    return r?.opened === true;
  } catch {
    return false;
  }
}

/**
 * A Coach button: on the Mac, a button that opens the page in the app's panel; elsewhere (or for a
 * page that isn't claude.ai), a link that opens it in the browser, with its own clear label.
 */
export function ClaudeButton({ url, inApp, outside, className }: { url: string; inApp: ReactNode; outside: ReactNode; className: string }) {
  if (opensInApp(url)) {
    return (
      <button
        type="button"
        className={className}
        onClick={() =>
          void openClaudePanel(url).then((ok) => {
            // An app that refused it (it shouldn't): the browser, as before.
            if (!ok) window.open(url, "_blank", "noopener,noreferrer");
          })
        }
      >
        {inApp}
      </button>
    );
  }
  return (
    <a className={className} href={url} target="_blank" rel="noopener noreferrer">
      {outside}
      <span aria-hidden="true"> ↗</span>
    </a>
  );
}
