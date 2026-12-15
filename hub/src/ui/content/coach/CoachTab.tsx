import { useState } from "react";
import { CONTENT_WORDS as W } from "../contentWords";
import { useReelLab } from "../useReelLab";
import { ClaudeButton, opensInApp } from "./claudePanel";

/**
 * The coach's quick asks (PROVISIONAL WORDING, from the claude.ai board's, made general: the repo is
 * public). Ones ending in ":" want her idea after them.
 */
export const QUICK_ASKS: readonly { title: string; ask: string }[] = [
  { title: "3 video ideas for this week", ask: "Give me 3 video concepts I could film this week, using my series and what is working right now. Full concept for each." },
  { title: "Fix my lighting", ask: "My videos look dim. Give me a step-by-step lighting setup for filming small gadgets at my desk on my phone, with what to buy (cheap) and camera settings." },
  { title: "Write hooks for an idea", ask: "Write 8 hooks (what we see in second 1 + on-screen text) for this idea: " },
  { title: "Idea → script + shot list", ask: "Turn this idea into a full script and shot list: " },
  { title: "Check my idea", ask: "Here is my video idea. Score it against the playbook (hook, visual interest, shareability, series fit) and tell me how to make it better: " },
  { title: "What's working for me?", ask: "Look at my own results so far. What is working, what isn't, and what should I do more of in the next two weeks?" },
  { title: "Plan my week", ask: "Look at my planner and plan this week: what to post which day, what to film in one batch session, and one Substack post." },
  { title: "Substack post from a video", ask: "Turn this video into a Substack post outline (title, sections, what to show, how to link back to Instagram): " },
];

function CopyLine({ title, text }: { title: string; text: string }) {
  const [done, setDone] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone(W.copiedShort);
    } catch {
      setDone(W.copyFailed);
    }
  }
  return (
    <li className="cs-card cs-quick">
      <b>{title}</b>
      <p className="cs-asktext">{text}</p>
      <span className="cs-btnrow">
        <button type="button" className="cs-btn cs-small" aria-label={W.copyLabel(title)} onClick={() => void copy()}>
          {W.copy}
        </button>
        {done && (
          <span className="cs-quiet" role="status">
            {done}
          </span>
        )}
      </span>
    </li>
  );
}

/**
 * Content › Guide › Coach (10 Dec 2026). The Coach and the idea generator need Claude, and
 * Esmeworld has no way to ask it (no API key, by design): they live on her claude.ai Reel Lab page
 * (its address comes from the Reel Lab import, never the repo). Here: clear buttons to open them (on
 * the Mac in the app's panel, beside this page, so the quick asks can be copied across while it is
 * open; elsewhere claude.ai in the browser, said so), and the quick asks.
 */
export function CoachTab() {
  const { lab, loaded } = useReelLab();
  if (!loaded) return null;
  const url = lab?.boardUrl;
  return (
    <div className="cs-coach">
      <p>{W.coachIntro}</p>
      {url ? (
        <>
          <div className="cs-btnrow">
            <ClaudeButton url={url} className="cs-btn cs-pri" inApp={W.coach} outside={W.coachOutside} />
            <ClaudeButton url={url} className="cs-btn" inApp={W.openGenerator} outside={W.generatorOutside} />
          </div>
          <p className="cs-quiet">{opensInApp(url) ? W.coachWhereMac : W.coachWhereOutside}</p>
        </>
      ) : (
        <p className="cs-note">{W.noBoardUrl}</p>
      )}
      <h2 className="cs-h3 cs-mark">{W.quickAsks}</h2>
      <p className="cs-quiet">{W.quickAsksHelp}</p>
      <ul className="cs-quicklist">
        {QUICK_ASKS.map((q) => (
          <CopyLine key={q.title} title={q.title} text={q.ask} />
        ))}
        <CopyLine title={W.inClaudeCode} text="/creator-coach" />
      </ul>
    </div>
  );
}
