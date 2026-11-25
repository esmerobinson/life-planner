import { useCallback, useEffect, useState } from "react";
import type { ISODate } from "../domain/types";

/** Home's tabs (Esme, 25 Nov 2026), in order. Today is the Home she had before. */
export const HOME_TABS = ["today", "week", "habits"] as const;
export type HomeTab = (typeof HOME_TABS)[number];

/** Where this device keeps the last tab and the day it was chosen (never synced). */
export const HOME_TAB_KEY = "esmeworld.homeTab";

const isTab = (v: unknown): v is HomeTab => typeof v === "string" && (HOME_TABS as readonly string[]).includes(v);

/** The tab Home opens on: the last one chosen today on this device, else Today. */
export function readHomeTab(today: ISODate): HomeTab {
  try {
    const raw = localStorage.getItem(HOME_TAB_KEY);
    if (!raw) return "today";
    const kept = JSON.parse(raw) as { tab?: unknown; day?: unknown };
    return kept.day === today && isTab(kept.tab) ? kept.tab : "today";
  } catch {
    return "today";
  }
}

/** Remembers the tab for the rest of `today` on this device (nothing happens if storage is blocked). */
export function saveHomeTab(tab: HomeTab, today: ISODate): void {
  try {
    localStorage.setItem(HOME_TAB_KEY, JSON.stringify({ tab, day: today }));
  } catch {
    // A private window or blocked storage: the tab just isn't remembered.
  }
}

/** The open tab and a way to switch it; remembered for the day, back to Today when the day turns. */
export function useHomeTab(today: ISODate): [HomeTab, (tab: HomeTab) => void] {
  const [state, setState] = useState(() => ({ tab: readHomeTab(today), day: today }));
  // The day turned (3am) while Home was open: start the new day on Today.
  useEffect(() => {
    if (state.day !== today) setState({ tab: readHomeTab(today), day: today });
  }, [today, state.day]);
  const choose = useCallback(
    (tab: HomeTab) => {
      setState({ tab, day: today });
      saveHomeTab(tab, today);
    },
    [today],
  );
  return [state.day === today ? state.tab : readHomeTab(today), choose];
}
