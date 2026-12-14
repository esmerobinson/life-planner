import { CONTENT_WORDS as W } from "../contentWords";

/**
 * The Coach: her claude.ai Reel Lab page (it runs on her Claude plan, with no API key), opened
 * outside the app. Its address is never in the repo (it is public): it comes from the last Reel Lab
 * import (`boardUrl`, synced). No import yet, or none in it: no button.
 */
export function CoachButton({ url }: { url: string | undefined }) {
  if (!url) return null;
  return (
    <a className="cs-btn content-coach-link" href={url} target="_blank" rel="noopener noreferrer">
      {W.coach}
    </a>
  );
}

/** The Coach pill with its reason underneath, wrapping (Creator advice). */
export function CoachLink({ url }: { url: string | undefined }) {
  if (!url) return null;
  return (
    <div className="content-coach">
      <CoachButton url={url} />
      <p className="strip-meta content-coach-why">{W.coachWhy}</p>
    </div>
  );
}
