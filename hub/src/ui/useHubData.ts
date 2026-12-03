import Dexie from "dexie";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { ShellContext } from "./shellContext";
import { DATA_ERROR } from "./messages";
import { listCards, listDreams, listGoals, listItems, listMeetings, readGoalsStart, readSetupDone, readSetupOffered, setupReadiness, type SetupReadiness } from "../data/repo";
import type { ContentCard } from "../domain/content";
import type { Dream, Goal, ISODate, Item, Meeting } from "../domain/types";

export function useHubData(_today: ISODate): {
  items: Item[];
  goals: Goal[];
  /** Her meetings, not in the Bin (Meetings Phase 1), soonest first. */
  meetings: Meeting[];
  /** Her content cards, not in the Bin (content planning). */
  cards: ContentCard[];
  /** Her dreams (goals v2; they share the goals table but are never in `goals`). */
  dreams: Dream[];
  /** The first month goals v2 counts the new way (prefs goals-v2:start), once a device has written it. */
  goalsStart: string | undefined;
  /** The day goals v2's setup sheet was finished (prefs goals-v2:setup), on any device. */
  goalsSetupDone: ISODate | undefined;
  /** The setup sheet already opened by itself once (on any device): only the quiet link now. */
  goalsSetupOffered: ISODate | undefined;
  /** Whether setup can run yet: her goals file is in and this session's sync is done (review I3). */
  goalsSetupReady: SetupReadiness;
  refresh: () => Promise<void>;
  loaded: boolean;
  error: string | null;
} {
  const [items, setItems] = useState<Item[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [cards, setCards] = useState<ContentCard[]>([]);
  const [dreams, setDreams] = useState<Dream[]>([]);
  const [goalsStart, setGoalsStart] = useState<string | undefined>(undefined);
  const [goalsSetupDone, setGoalsSetupDone] = useState<ISODate | undefined>(undefined);
  const [goalsSetupOffered, setGoalsSetupOffered] = useState<ISODate | undefined>(undefined);
  const [goalsSetupReady, setGoalsSetupReady] = useState<SetupReadiness>("no-file");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const latest = useRef(0);
  const mounted = useRef(false);

  // Never rejects: a failed read becomes `error` (and `loaded`, so pages can say so).
  const refresh = useCallback(async () => {
    const id = ++latest.current;
    try {
      // Goals v2's extra reads start together but never hold back the lists everything else shows.
      const extra = Promise.all([listDreams(), readGoalsStart(), readSetupDone(), readSetupOffered(), setupReadiness()]);
      const [i, g, m, c] = await Promise.all([listItems(), listGoals(), listMeetings(), listCards()]);
      if (!mounted.current || id !== latest.current) return; // stale or unmounted
      setItems(i);
      setGoals(g);
      setMeetings(m);
      setCards(c);
      const [d, s, u, o, r] = await extra;
      if (!mounted.current || id !== latest.current) return;
      setDreams(d);
      setGoalsStart(s);
      setGoalsSetupDone(u);
      setGoalsSetupOffered(o);
      setGoalsSetupReady(r);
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

  return { items, goals, meetings, cards, dreams, goalsStart, goalsSetupDone, goalsSetupOffered, goalsSetupReady, refresh, loaded, error };
}
