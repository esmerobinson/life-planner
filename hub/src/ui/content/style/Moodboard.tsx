import { useState } from "react";
import { CONTENT_WORDS as W } from "../contentWords";
import { chooseReelLabFolder } from "../reelLab/bridge";
import { inspoImageUrl, type InspoPin } from "./inspo";
import { useMacInspo, type MacInspoState } from "./useMacInspo";

/** Why there are no pictures here (and, on the Mac, a way to fix it), as the Library says it. */
function PictureNote({ mac, reload }: { mac: MacInspoState; reload: () => void }) {
  if (mac.phase === "ready" || mac.phase === "loading") return null;
  if (mac.phase === "missing") {
    return (
      <div className="content-note">
        <p>{W.noMoodboard(mac.root)}</p>
        <button type="button" className="btn-secondary" onClick={() => void chooseReelLabFolder().then(reload)}>
          {W.chooseFolder}
        </button>
      </div>
    );
  }
  return <p className="content-note">{mac.phase === "old-mac" ? W.olderMac : W.openOnMac}</p>;
}

function Pin({ pin, n }: { pin: InspoPin; n: number }) {
  const [broken, setBroken] = useState(false);
  const picture = broken ? (
    <span className="content-pin-broken" />
  ) : (
    <img src={inspoImageUrl(pin.file)} alt={pin.link ? "" : W.pinPicture(n, pin.board)} loading="lazy" decoding="async" onError={() => setBroken(true)} />
  );
  return (
    <li className="content-pin">
      {pin.link ? (
        <a href={pin.link} target="_blank" rel="noreferrer noopener" aria-label={W.openPin(n, pin.board)}>
          {picture}
        </a>
      ) : (
        picture
      )}
    </li>
  );
}

function Pins({ label, pins, className }: { label: string; pins: InspoPin[]; className: string }) {
  return (
    <ul aria-label={label} className={className}>
      {pins.map((p, i) => (
        <Pin key={p.id} pin={p} n={i + 1} />
      ))}
    </ul>
  );
}

/**
 * The moodboard: on the Mac, a collage of her mood pins (the ones her style was read from), then
 * every pin; each opens its Pinterest page. Anywhere else, "Open on your Mac for pictures" (the
 * pictures never sync).
 */
export function Moodboard({ mac, reload }: { mac: MacInspoState; reload: () => void }) {
  const pins = mac.phase === "ready" ? mac.file.pins : [];
  const mood = pins.filter((p) => p.mood);
  return (
    <section aria-labelledby="content-moodboard-h" className="content-moodboard">
      <h2 id="content-moodboard-h">{W.moodboard}</h2>
      <PictureNote mac={mac} reload={reload} />
      {mac.phase === "ready" &&
        (pins.length === 0 ? (
          <p>{W.noPins}</p>
        ) : (
          <>
            <p className="strip-meta">{W.pinCount(mood.length, pins.length)}</p>
            {mood.length > 0 && <Pins label={W.moodPins} pins={mood} className="content-mood-collage" />}
            <h3>{W.allPins}</h3>
            <Pins label={W.allPins} pins={pins} className="content-mood-all" />
          </>
        ))}
    </section>
  );
}

/** The moodboard with the Mac's inspo.json when there is one (the Style tab loads this lazily). */
export default function MoodboardSection() {
  const { state, reload } = useMacInspo();
  return <Moodboard mac={state} reload={reload} />;
}
