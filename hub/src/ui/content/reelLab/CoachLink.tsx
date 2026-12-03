import { CONTENT_WORDS as W } from "../contentWords";

/**
 * The Coach: her claude.ai Reel Lab page (it runs on her Claude plan, with no API key), opened
 * outside the app. Its address is never in the repo (it is public): it comes from the last Reel Lab
 * import (`boardUrl`, synced). No import yet, or none in it: no button.
 */
export function CoachLink({ url }: { url: string | undefined }) {
  if (!url) return null;
  return (
    <p className="content-coach">
      <a className="content-coach-link" href={url} target="_blank" rel="noopener noreferrer">
        {W.coach}
      </a>{" "}
      <span className="strip-meta">{W.coachWhy}</span>
    </p>
  );
}
