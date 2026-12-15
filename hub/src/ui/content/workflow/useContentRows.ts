import Dexie from "dexie";
import { useEffect, useState } from "react";
import { getFocus, getInbox, hiddenBriefs } from "../../../data/repo";
import type { FocusNote, InboxMark } from "../../../domain/content";

/** A value read from the database, read again after every write (here, another tab, a sync). */
function useLive<T>(read: () => Promise<T>, deps: unknown[]): { value: T | undefined; loaded: boolean } {
  const [state, setState] = useState<{ value: T | undefined; loaded: boolean }>({ value: undefined, loaded: false });
  useEffect(() => {
    let live = true;
    let seq = 0;
    const go = () => {
      const mine = ++seq;
      read().then((value) => live && mine === seq && setState({ value, loaded: true }), () => live && setState((s) => ({ ...s, loaded: true })));
    };
    go();
    Dexie.on.storagemutated.subscribe(go);
    return () => {
      live = false;
      Dexie.on.storagemutated.unsubscribe(go);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

/** The New saves inbox mark. */
export const useInbox = (): { value: InboxMark | undefined; loaded: boolean } => useLive(getInbox, []);

/** The Reel Lab briefs she deleted (their brief ids): never shown, whatever the import says. */
export const useHiddenBriefs = (): { value: Set<string> | undefined; loaded: boolean } => useLive(hiddenBriefs, []);

/** A month's focus note. */
export const useFocus = (month: string): { value: FocusNote | undefined; loaded: boolean } => useLive(() => getFocus(month), [month]);
