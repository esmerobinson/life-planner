// Triggers' wording (Esme, 14 Nov and 1 Dec 2026). ALL PROVISIONAL: Esme may reword any of it.
// Calm, no judgement: nothing here says "bad", "again", "overdue", or counts a streak.

import { BODY_SENSATIONS, type ChainStep } from "../../journal/triggers";

export const TRIGGER_WORDS = {
  /** The Journal tab, and the region's name. */
  tab: "Triggers",
  intro: "Log any trigger here, whether or not it became a fight. Only the trigger is needed; everything else can wait.",
  /** The one-tap entry point (Home, the Journal's top, the tab). */
  log: "Log a trigger",
  /** The new entry's box. */
  newHeading: "New trigger",
  /** An entry opened with Edit (the box's name for screen readers). */
  editHeading: "Trigger",
  /** The list's name. */
  past: "Logged triggers",
  /** Under an entry with another device's version waiting. */
  othersLine: "Another version of this is saved too. Open it with Edit to choose.",
  when: "When",
  /** Under "When", when the 3am rule puts it on the day before. */
  countsFor: (day: string) => `This goes under ${day} (your day ends at 3am).`,
  whenInvalid: "That time is later than now, so the time before it is kept.",
  trigger: "The trigger",
  triggerHint: "A few words are enough",
  intensity: "How strong was it? (0 to 10, optional)",
  fight: "Did it become a fight?",
  yesNo: { yes: "Yes", no: "No" } as Record<"yes" | "no", string>,
  happened: "What happened",
  chainHeading: "Chain analysis (each part optional)",
  chain: {
    vulnerability: "Vulnerability: what made me more sensitive",
    prompting: "Prompting event",
    thoughts: "Thoughts",
    feelings: "Feelings",
    urges: "Urges",
    actions: "Actions",
    consequences: "Consequences",
  } as Record<ChainStep, string>,
  bodyHeading: "Body sensations and symptoms",
  body: {
    "racing-heart": "Racing heart",
    "tight-chest": "Tight chest",
    "fast-breathing": "Fast breathing",
    "hot-face": "Hot face",
    shaking: "Shaking",
    tears: "Tears",
    stomach: "Knot in my stomach",
    tense: "Tense muscles",
    numb: "Numb",
    restless: "Restless",
  } as Record<(typeof BODY_SENSATIONS)[number], string>,
  bodyNote: "Anything else I felt (optional)",
  skills: "Skills I used (optional)",
  differently: "What I'd do differently (optional)",
  /** Closes the box (everything is already saved as she types). */
  done: "Done",
  savedLine: "Saved as you type.",
  edit: "Edit",
  close: "Close",
  delete: "Delete",
  deleteAsk: "Delete this trigger? It's taken out of Together too.",
  deleteYes: "Delete it",
  deleteNo: "Keep it",
  deletedOthers: "This trigger was deleted. Another device still had a version of it, below: use it to bring the trigger back, or remove it.",
  cantOpen: "Part of this trigger can't be opened on this device.",
  saveProblem: "That didn't save. What you wrote is still here. Try again.",
  /** Weeks. */
  thisWeek: "This week",
  weekOf: (day: string) => `Week of ${day}`,
  empty: "Nothing logged yet.",
  /** A collapsed entry: "Tue 1 Dec · 21:40". */
  line: (day: string, time: string) => `${day} · ${time}`,
  untitled: "Trigger",
  intensityLine: (n: number) => `Intensity ${n} out of 10`,
  fightLine: { yes: "It became a fight", no: "It didn't become a fight" } as Record<"yes" | "no", string>,
  /** The private tick for the entry's day (the same tick as that day's Mental health exercise). */
  privateTick: (day: string) => `Keep the answers for ${day} private`,
  privateTickToday: "Keep today's answers private",
  /** Only where Together is in use. */
  togetherLine:
    "In Together, each trigger goes on its day, under Triggers. If that day, or a day you wrote in it, is ticked private, only how many go. It's the same tick as that day's Mental health exercise.",
  /** The weekly review's read-only line. */
  weekCount: (n: number) => (n === 0 ? "No triggers logged this week." : n === 1 ? "1 trigger logged this week." : `${n} triggers logged this week.`),
  weekLink: "Open Triggers",
} as const;

/** What goes to Together (together/journalNotes.ts). Provisional too. */
export const TRIGGER_TOGETHER = {
  heading: "### Triggers",
  summary: "Triggers",
  untitled: "Trigger",
  title: (time: string, trigger: string) => `**${time} · ${trigger}**`,
  intensity: (n: number) => `Intensity ${n} out of 10`,
  fight: { yes: "It became a fight", no: "It didn't become a fight" } as Record<"yes" | "no", string>,
  happened: (t: string) => `What happened: ${t}`,
  chainHeading: "Chain analysis",
  chain: {
    vulnerability: "Vulnerability",
    prompting: "Prompting event",
    thoughts: "Thoughts",
    feelings: "Feelings",
    urges: "Urges",
    actions: "Actions",
    consequences: "Consequences",
  } as Record<ChainStep, string>,
  body: (t: string) => `Body: ${t}`,
  skills: (t: string) => `Skills used: ${t}`,
  differently: (t: string) => `What I'd do differently: ${t}`,
  /** Titles only (private, partly unreadable, held): how many, never her words. */
  count: (n: number) => (n === 1 ? "1 trigger logged" : `${n} triggers logged`),
  /** After the entries that go, the ones kept private. */
  moreKept: (n: number) => (n === 1 ? "1 more kept private" : `${n} more kept private`),
} as const;
