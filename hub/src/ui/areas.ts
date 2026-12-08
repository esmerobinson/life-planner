import { AREA_IDS, type AreaId } from "../domain/types";
import home from "../assets/icons/home.svg";
import today from "../assets/icons/today.svg";
import goals from "../assets/icons/goals.svg";
import writing from "../assets/icons/writing.svg";
import art from "../assets/icons/art.svg";
import content from "../assets/icons/content.svg";
import mind from "../assets/icons/mind.svg";
import body from "../assets/icons/body.svg";
import journal from "../assets/icons/journal.svg";
import vision from "../assets/icons/vision-board.svg";
import tech from "../assets/icons/tech.svg";
import production from "../assets/icons/production.svg";
import admin from "../assets/icons/admin.svg";
import stickersIcon from "../assets/icons/stickers.svg";
import inbox from "../assets/icons/inbox.svg";
import repeating from "../assets/icons/repeating.svg";
import portuguese from "../assets/icons/portuguese.svg";

export type NavEntry = {
  id: string;
  label: string;
  path: string;
  icon: string;
  tile: string;
  group: 1 | 2 | 3;
};

export const NAV: NavEntry[] = [
  { id: "home", label: "Home", path: "/", icon: home, tile: "#9eb4e6", group: 1 },
  { id: "goals", label: "Goals", path: "/goals", icon: goals, tile: "#98c293", group: 1 },
  // Repeating (Esme's pick A, app design queue 2026-11-17): its own row under Goals and an app
  // on the phone grid. Rescue coral #df7e6f is her pick; the repeat-arrows icon is new.
  { id: "repeating", label: "Repeating", path: "/repeating", icon: repeating, tile: "#df7e6f", group: 1 },
  { id: "admin", label: "Admin", path: "/area/admin", icon: admin, tile: "#90825b", group: 1 },
  { id: "mind", label: "Mind", path: "/area/mind", icon: mind, tile: "#a3d5c2", group: 2 },
  // Portuguese (Dom Casmurro, a chapter a day; spec 2026-12-03): its own page, not an area id.
  // Ipê pink #d9a6d9 was chosen by Claude at Esme's request; the icon is a magenta placeholder
  // until she approves the ipê flower drawing.
  { id: "portuguese", label: "Portuguese", path: "/portuguese", icon: portuguese, tile: "#d9a6d9", group: 2 },
  { id: "writing", label: "Writing", path: "/area/writing", icon: writing, tile: "#e6aeaf", group: 2 },
  { id: "art", label: "Art", path: "/area/art", icon: art, tile: "#a6ced6", group: 2 },
  { id: "content", label: "Content", path: "/area/content", icon: content, tile: "#b693ec", group: 2 },
  { id: "body", label: "Body", path: "/area/body", icon: body, tile: "#e39876", group: 2 },
  { id: "tech", label: "Tech projects", path: "/area/tech", icon: tech, tile: "#cedb6e", group: 2 },
  { id: "production", label: "Production", path: "/area/production", icon: production, tile: "#d59770", group: 2 },
  { id: "journal", label: "Journal", path: "/journal", icon: journal, tile: "#9285c5", group: 3 },
  { id: "vision", label: "Dream board", path: "/dreams", icon: vision, tile: "#ecca7d", group: 3 },
  // Stickers (2026-12-03): Esme's Rio is shelved (tag archive/esmes-rio-2026-12-03); its place is
  // the simple sticker page. The Room Sketch yellow tile #e2cd5b stays (her pick for this slot,
  // 2026-11-04); the sticker icon is new, drawn in the area icons' style (not yet seen by her).
  { id: "stickers", label: "Stickers", path: "/stickers", icon: stickersIcon, tile: "#e2cd5b", group: 3 },
];

/**
 * The To-do tile (the sort card's "What is it?" step, VISUAL-LANGUAGE.md "Chosen layout for
 * the sort card"): the old Today page's sidebar tile, Nook Shopping yellow and the today icon.
 * There is no Today page any more (2026-11-04: Home is it), so it is not in NAV.
 */
export const TODO_TILE = { icon: today, tile: "#e8dd6e" };

/**
 * The Inbox's tile where an area tile is shown for it (⌘K search results): Esme's pick
 * 2026-11-05, option A of inbox-tile.html: pale stone #d4d1c3 (--track) with the tray icon.
 * The Inbox is not in NAV (it has no sidebar row).
 */
export const INBOX_TILE = { icon: inbox, tile: "#d4d1c3" };

/** Area choices for forms: every area in AREA_IDS order (the inbox first), labels from NAV. */
export const AREA_CHOICES: { id: AreaId; label: string }[] = AREA_IDS.map((id) => ({
  id,
  label: id === "inbox" ? "Inbox" : NAV.find((n) => n.id === id)!.label,
}));

/** Areas that have a page and can own goals: AREA_CHOICES without the inbox. */
export const GOAL_AREAS = AREA_CHOICES.filter((a) => a.id !== "inbox");

/** GOAL_AREAS in sidebar order (Admin first), for lists a person scans like the sidebar. */
export const GOAL_AREAS_BY_SIDEBAR = NAV.flatMap((n) => GOAL_AREAS.filter((a) => a.id === n.id));

/** Goal areas with Mind first, then sidebar order (goals redesign: "Areas grouped as before (Mind first)"). */
export const GOAL_AREAS_MIND_FIRST = [
  ...GOAL_AREAS_BY_SIDEBAR.filter((a) => a.id === "mind"),
  ...GOAL_AREAS_BY_SIDEBAR.filter((a) => a.id !== "mind"),
];
