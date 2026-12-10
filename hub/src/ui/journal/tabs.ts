/**
 * The Journal's tabs (Journal v2), in her order: the mental health exercise first. Each has
 * its own address; `/journal` opens the first.
 */
export const JOURNAL_TABS = [
  { id: "exercise", path: "/journal/exercise", title: "Mental health exercise" },
  // Weekly review v2 (Esme, 17 Nov 2026: "its own tab"): submitted as a Mental health exercise, so
  // next to it (PROVISIONAL place, for Design). Weekly, so no daily tick or streak of its own.
  { id: "weekly-review", path: "/journal/weekly-review", title: "Weekly review" },
  // Monthly review (Esme, 3 Nov 2026: "2B month letter" plus reflections saved in the journal).
  // Next to the weekly review (PROVISIONAL place, for Design). Monthly, so no daily tick or streak.
  { id: "monthly-review", path: "/journal/monthly-review", title: "Monthly review" },
  // Therapy homework (Esme, 1 Dec 2026): its own tab, next to the weekly review (PROVISIONAL place,
  // for Design). Weekly, so no daily tick or streak of its own: a done item ticks the Mental health
  // exercise's.
  { id: "therapy", path: "/journal/therapy", title: "Therapy homework" },
  { id: "morning", path: "/journal/morning", title: "Morning pages" },
  { id: "check-in", path: "/journal/check-in", title: "Daily check-in" },
  { id: "read-back", path: "/journal/read-back", title: "Read back" },
  { id: "notes", path: "/journal/notes", title: "Notes to myself" },
  // Triggers (Esme, 14 Nov and 1 Dec 2026): its own tab, last (PROVISIONAL place, for Design). No
  // tick or streak of its own, and not in Read back (its weeks are its history).
  { id: "triggers", path: "/journal/triggers", title: "Triggers" },
] as const;

export type JournalTabId = (typeof JOURNAL_TABS)[number]["id"];

/**
 * The tabs that tick themselves and show a streak (Read back, Notes to myself and the weekly
 * review never do: a done review ticks the Mental health exercise's).
 */
export type TickingTabId = Exclude<JournalTabId, "read-back" | "notes" | "weekly-review" | "monthly-review" | "therapy" | "triggers">;
export const ticks = (id: JournalTabId): id is TickingTabId =>
  id !== "read-back" && id !== "notes" && id !== "weekly-review" && id !== "monthly-review" && id !== "therapy" && id !== "triggers";

export const tabPath = (id: JournalTabId): string => JOURNAL_TABS.find((t) => t.id === id)!.path;

/** Earlier links to a Journal section (`/journal#morning-pages`, …) and the tab each now is. */
export const TAB_FOR_HASH: Record<string, JournalTabId> = {
  "#morning-pages": "morning",
  "#daily-check-in": "check-in",
  "#mental-health-exercise": "exercise",
};

/**
 * A Journal part Read back shows (every tab but Read back itself, and her highlights). Weekly
 * reviews (both kinds) read back inside the Mental health exercise part, as before.
 */
export type ReadBackPart = Exclude<JournalTabId, "read-back" | "weekly-review" | "monthly-review" | "therapy" | "triggers"> | "highlights";

/**
 * Read back's parts (2026-11-05, option B): every tab with something to read back, in the
 * tabs' order, then Highlights. Each opens at `/journal/read-back?part=<id>`; with no part, the tiles.
 */
export const READ_BACK_PARTS = [
  // The monthly review's reflections read back in its own tab (Past reflections).
  ...(JOURNAL_TABS.filter((t) => t.id !== "read-back" && t.id !== "weekly-review" && t.id !== "monthly-review" && t.id !== "therapy" && t.id !== "triggers") as { id: ReadBackPart; title: string }[]),
  // Highlights (2026-11-06): a fifth part after the tabs' four; its tile's place is Esme's pick 3·4 A (2026-11-17).
  { id: "highlights", title: "Highlights" },
] as { id: ReadBackPart; title: string }[];

/** Read back opened straight on one part ("See all" under Past exercises and Past check-ins). */
export const readBackPath = (part: ReadBackPart): string => `${tabPath("read-back")}?part=${part}`;
