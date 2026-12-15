// The Content area's navigation (Esme, 10 Dec 2026: "the SAME NAVIGATION" as the claude.ai Reel Lab
// board): four spaces, each with its sub-tabs. Today · Make (Planner, Posting schedule, Projects) ·
// Study (Reel library, Creators, Visual inspo) · Guide (Creator advice, Style, Coach). The open sub-tab
// is in the URL (?tab=, so a link or Back lands on it); this device remembers the last sub-tab of
// each space (never synced) and the last tab overall.

export const CONTENT_SPACES = [
  { id: "today", tabs: ["today"] },
  { id: "make", tabs: ["board", "schedule", "projects"] },
  { id: "study", tabs: ["reellab", "creators", "inspo"] },
  { id: "guide", tabs: ["direction", "advice", "style", "coach"] },
] as const;

export type ContentSpace = (typeof CONTENT_SPACES)[number]["id"];
export type ContentTab = (typeof CONTENT_SPACES)[number]["tabs"][number];

export const CONTENT_TABS: readonly ContentTab[] = CONTENT_SPACES.flatMap((s) => s.tabs as readonly ContentTab[]);

/** The URL parameter naming the open tab (`?tab=schedule`). */
export const TAB_PARAM = "tab";
/** Where this device remembers the last tab (never synced). */
export const CONTENT_TAB_KEY = "esmeworld.contentTab";
/** Where this device remembers each space's last sub-tab (never synced). */
export const CONTENT_SPACE_KEY = "esmeworld.contentSpaces";
/** A fresh device opens on Today (the board's first space). */
export const FIRST_TAB: ContentTab = "today";

export const isContentTab = (v: unknown): v is ContentTab => typeof v === "string" && (CONTENT_TABS as readonly string[]).includes(v);

/** A tab from a link or this device's memory; the first build's "todos" is the Planner now. */
export const tabOf = (v: unknown): ContentTab | undefined => (v === "todos" ? "board" : isContentTab(v) ? v : undefined);

export const spaceOf = (tab: ContentTab): ContentSpace => CONTENT_SPACES.find((s) => (s.tabs as readonly string[]).includes(tab))!.id;
export const tabsOf = (space: ContentSpace): readonly ContentTab[] => CONTENT_SPACES.find((s) => s.id === space)!.tabs;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Blocked storage: it just isn't remembered.
  }
}

/** The tab to open with no ?tab=: the last one on this device, else Today. */
export const rememberedTab = (): ContentTab => tabOf(read(CONTENT_TAB_KEY)) ?? FIRST_TAB;

/** Each space's last sub-tab on this device (only real tabs of that space). */
export function rememberedSubTabs(): Partial<Record<ContentSpace, ContentTab>> {
  let raw: unknown;
  try {
    raw = JSON.parse(read(CONTENT_SPACE_KEY) ?? "{}");
  } catch {
    raw = {};
  }
  const out: Partial<Record<ContentSpace, ContentTab>> = {};
  if (typeof raw !== "object" || raw === null) return out;
  for (const s of CONTENT_SPACES) {
    const t = tabOf((raw as Record<string, unknown>)[s.id]);
    if (t && spaceOf(t) === s.id) out[s.id] = t;
  }
  return out;
}

/** Notes a tab as the last one, and as its space's last sub-tab. */
export function rememberTab(tab: ContentTab) {
  write(CONTENT_TAB_KEY, tab);
  write(CONTENT_SPACE_KEY, JSON.stringify({ ...rememberedSubTabs(), [spaceOf(tab)]: tab }));
}

/** The tab a space opens on: its last sub-tab on this device, else its first. */
export const tabForSpace = (space: ContentSpace): ContentTab => rememberedSubTabs()[space] ?? tabsOf(space)[0];
