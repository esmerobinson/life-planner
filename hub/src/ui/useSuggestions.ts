import Dexie from "dexie";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { listWaitingSuggestions, type WaitingSuggestion } from "../data/suggestionsRepo";
import type { ISODate } from "../domain/types";
import { ShellContext } from "./shellContext";

/** Invites waiting for her (Meetings Phase 2), kept up to date like useHubData. Never rejects. */
export function useWaitingSuggestions(today: ISODate): { suggestions: WaitingSuggestion[]; refresh: () => Promise<void> } {
  const [suggestions, setSuggestions] = useState<WaitingSuggestion[]>([]);
  const latest = useRef(0);
  const mounted = useRef(false);
  const refresh = useCallback(async () => {
    const id = ++latest.current;
    try {
      const list = await listWaitingSuggestions(today);
      if (mounted.current && id === latest.current) setSuggestions(list);
    } catch {
      // a failed read shows none (they come back on the next change)
    }
  }, [today]);
  const version = useContext(ShellContext)?.version ?? 0;
  useEffect(() => {
    mounted.current = true;
    void refresh();
    const onMutated = () => void refresh();
    Dexie.on.storagemutated.subscribe(onMutated);
    return () => {
      Dexie.on.storagemutated.unsubscribe(onMutated);
      mounted.current = false;
    };
  }, [refresh, version]);
  return { suggestions, refresh };
}
