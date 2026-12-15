import { CONTENT_WORDS as W } from "../contentWords";
import { ClaudeButton, opensInApp } from "../coach/claudePanel";

/**
 * The Coach: her claude.ai Reel Lab page (it runs on her Claude plan, with no API key). On the Mac it
 * opens in the app's panel (coach/claudePanel.tsx); elsewhere claude.ai opens in the browser, and the
 * button says so. Its address is never in the repo (it is public): it comes from the last Reel Lab
 * import (`boardUrl`, synced). No import yet, or none in it: no button.
 */
export function CoachButton({ url, className = "cs-btn content-coach-link" }: { url: string | undefined; className?: string }) {
  if (!url) return null;
  return <ClaudeButton url={url} className={className} inApp={W.coach} outside={W.coachOutside} />;
}

/** Where the Coach opens, in a line (in a panel here, or in the browser). */
export const coachWhy = (url: string) => (opensInApp(url) ? W.coachWhyMac : W.coachWhyOutside);

/** The Coach pill with its reason underneath, wrapping (Creator advice). */
export function CoachLink({ url }: { url: string | undefined }) {
  if (!url) return null;
  return (
    <div className="content-coach">
      <CoachButton url={url} />
      <p className="strip-meta content-coach-why">{coachWhy(url)}</p>
    </div>
  );
}
