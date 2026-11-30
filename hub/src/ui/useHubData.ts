import Dexie from "dexie";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { ShellContext } from "./shellContext";
import { DATA_ERROR } from "./messages";
import { listGoals, listItems, listMeetings } from "../data/repo";
import type { Goal, ISODate, Item, Meeting } from "../domain/types";

export function useHubData(_today: ISODate): {
  items: Item[];
  goals: Goal[];
  /** Her meetings, not in the Bin (Meetings Phase 1), soonest first. */
  meetings: Meeting[];
  refresh: () => Promise<void>;
  loaded: boolean;
  error: string | null;
} {
  const [items, setItems] = useState<Item[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const latest = useRef(0);
  const mounted = useRef(false);

  // Never rejects: a failed read becomes `error` (and `loaded`, so pages can say so).
  const refresh = useCallback(async () => {
    const id = ++latest.current;
    try {
      const [i, g, m] = await Promise.all([listItems(), listGoals(), listMeetings()]);
      if (!mounted.current || id !== latest.current) return; // stale or unmounted
      setItems(i);
      setGoals(g);
      setMeetings(m);
      setError(null);
    } catch {
      if (!mounted.current || id !== latest.current) return;
      setError(DATA_ERROR);
    }
    setLoaded(true);
  }, []);

  // Re-read when the shell reports a change; 0 (no provider) keeps this standalone.
  const version = useContext(ShellContext)?.version ?? 0;

  useEffect(() => {
    mounted.current = true;
    void refresh();
    // Other tabs (and other connections) announce writes here; reads are
    // funnelled through the request-id guarded refresh, so the last read wins.
    // Reads never write, so this cannot loop.
    const onMutated = () => void refresh();
    Dexie.on.storagemutated.subscribe(onMutated);
    return () => {
      Dexie.on.storagemutated.unsubscribe(onMutated);
      mounted.current = false;
    };
  }, [refresh, version]);

  return { items, goals, meetings, refresh, loaded, error };
}
