import Dexie from "dexie";
import { useEffect, useState } from "react";
import { getReelLab } from "../../data/repo";
import type { ReelLabSnapshot } from "../../domain/content";

/** The last import, re-read whenever the database changes (an import here, or one from another device). */
export function useReelLab(): { lab: ReelLabSnapshot | undefined; loaded: boolean; failed: boolean } {
  const [state, setState] = useState<{ lab: ReelLabSnapshot | undefined; loaded: boolean; failed: boolean }>({ lab: undefined, loaded: false, failed: false });
  useEffect(() => {
    let live = true;
    const read = () =>
      getReelLab().then(
        (lab) => live && setState({ lab, loaded: true, failed: false }),
        () => live && setState((s) => ({ ...s, loaded: true, failed: true })),
      );
    void read();
    const on = () => void read();
    Dexie.on.storagemutated.subscribe(on);
    return () => {
      live = false;
      Dexie.on.storagemutated.unsubscribe(on);
    };
  }, []);
  return state;
}

