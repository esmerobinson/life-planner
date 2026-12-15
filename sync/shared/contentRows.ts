// Content rows both halves must judge the same way: the sync Worker (sync/src/content.ts) and the
// app (hub/src/domain/content.ts) each test their validator against these. Made-up data only (the
// repo is public): no real briefs, reels, accounts or links.

/** A card with every field. */
export const GOOD_CARD: Record<string, unknown> = {
  id: "c-1",
  kind: "card",
  status: "on",
  title: "Pretend lamp build",
  stage: "filmed",
  postDate: "2026-12-08",
  postTime: "18:00",
  notes: "Film the pretend lamp in the window light",
  link: "https://example.com/pretend-reference",
  goalId: "g-1",
  reminderId: "t-1",
  from: { kind: "brief", ref: "I-901" },
  series: "Pretend series",
  format: "Build with me",
  sound: "Pretend trending sound",
  hook: "you won't believe this lamp",
  refs: ["PRETEND01", "PRETEND02"],
  // Content studio (10 Dec 2026): its shot list and, once posted, its results.
  shots: [
    { id: "s1", shot: "Pretend dial close-up", framing: "macro, off-axis", light: "pretend window stripe", action: "a finger turns it", len: "2", ref: "PRETEND01", done: true },
    { id: "s2", shot: "" },
  ],
  views: 12_400,
  likes: 900,
  sends: 31,
  saves: 40,
  skip: 38.5,
  follows: 12,
  learned: "Pretend lesson: the glow shot got comments",
  createdAt: "2026-12-01",
  updatedAt: 1_790_000_000_000,
};

/** A starred reel (Reel Lab's Library): one row per reel, unstarring keeps the row with on: false. */
export const GOOD_STAR: Record<string, unknown> = {
  id: "star-PRETEND01",
  kind: "star",
  code: "PRETEND01",
  on: true,
  createdAt: "2026-12-03",
  updatedAt: 1_790_000_000_000,
};

/** A Reel Lab snapshot with one of each. */
export const GOOD_REELLAB: Record<string, unknown> = {
  id: "reellab",
  kind: "reellab",
  createdAt: "2026-12-01",
  importedAt: "2026-12-01",
  exportedAt: "2026-12-01T10:00:00Z",
  boardUrl: "https://example.com/pretend-board",
  briefs: [
    {
      id: "I-901",
      title: "Pretend lamp build",
      status: "scripted",
      pillar: "Make",
      series: "Pretend series",
      formats: ["Reveal", "Build with me"],
      effort: "M",
      targetPost: "2026-12-08",
      concept: "A pretend lamp, built in 30 seconds.",
      inspiredBy: ["@pretend_maker"],
    },
    { id: "I-902", title: "Only what is needed", status: "idea" },
  ],
  picks: [
    {
      code: "PRETEND01",
      url: "https://example.com/reel/PRETEND01",
      account: "@pretend_maker",
      premise: "Someone builds a pretend lamp.",
      category: "Builds",
      pillar: "Make",
      fit: 4,
      effort: "S",
      take: "Do it with a projector",
      hook: "you won't believe this lamp",
    },
    { code: "PRETEND02" },
  ],
  series: ["Pretend series", "Another pretend series"],
  library: [
    {
      code: "PRETEND01",
      account: "@pretend_maker",
      premise: "Someone builds a pretend lamp.",
      category: "Builds",
      formats: ["Reveal"],
      fit: 4,
      hook: "you won't believe this lamp",
      take: "Do it with a projector",
      collection: "making",
      saved: 0,
      date: "2026-11-01",
    },
    { code: "PRETEND03" },
  ],
  playbook: { updated: "pretend", sections: [{ id: "s1", title: "Pretend section", rules: [{ rule: "Pretend rule" }] }] },
  updatedAt: 1_790_000_000_000,
};

/**
 * Content workflow (15 Dec 2026): her morning triage of a new save (one row per reel, like a star),
 * the New saves inbox's "cleared up to" mark (one row), and a month's focus note (one row a month).
 */
export const GOOD_TRIAGE: Record<string, unknown> = {
  id: "triage-PRETEND01",
  kind: "triage",
  code: "PRETEND01",
  choice: "week",
  createdAt: "2026-12-15",
  updatedAt: 1_790_000_000_000,
};
export const GOOD_INBOX: Record<string, unknown> = {
  id: "inbox",
  kind: "inbox",
  clearedAt: "2026-12-15T08:30:00Z",
  createdAt: "2026-12-15",
  updatedAt: 1_790_000_000_000,
};
export const GOOD_FOCUS: Record<string, unknown> = {
  id: "focus-2026-12",
  kind: "focus",
  month: "2026-12",
  text: "Pretend focus: finish the pretend phone series",
  createdAt: "2026-12-15",
  updatedAt: 1_790_000_000_000,
};

/**
 * A Reel Lab brief she deleted (15 Dec 2026): one row per brief (id brief-<brief id>), so the next
 * import never brings it back. "deleted" = in the Bin (with its title, to show there); "on" =
 * restored; "purged" = the Bin was emptied (a tombstone: still hidden, none of its words).
 */
export const GOOD_BRIEF: Record<string, unknown> = {
  id: "brief-I-901",
  kind: "brief",
  brief: "I-901",
  status: "deleted",
  title: "Pretend lamp build",
  deletedAt: "2026-12-15",
  createdAt: "2026-12-15",
  updatedAt: 1_790_000_000_000,
};

const c = (p: Record<string, unknown>, drop: string[] = []) => {
  const row: Record<string, unknown> = { ...GOOD_CARD, ...p };
  for (const k of drop) delete row[k];
  return row;
};
const r = (p: Record<string, unknown>) => ({ ...GOOD_REELLAB, ...p });
const brief = (p: Record<string, unknown>) => r({ briefs: [{ id: "I-1", title: "t", status: "idea", ...p }] });
const pick = (p: Record<string, unknown>) => r({ picks: [{ code: "X1", ...p }] });
const lib = (p: Record<string, unknown>) => r({ library: [{ code: "X1", ...p }] });
const triage = (p: Record<string, unknown>, drop: string[] = []) => {
  const row: Record<string, unknown> = { ...GOOD_TRIAGE, ...p };
  for (const k of drop) delete row[k];
  return row;
};
const star = (p: Record<string, unknown>, drop: string[] = []) => {
  const row: Record<string, unknown> = { ...GOOD_STAR, ...p };
  for (const k of drop) delete row[k];
  return row;
};

/** Rows both validators accept. */
export const VALID_CONTENT: [string, Record<string, unknown>][] = [
  ["the full card", GOOD_CARD],
  ["a card with only what is needed", { id: "c-1", kind: "card", status: "on", title: "Pretend idea", stage: "idea", createdAt: "2026-12-01" }],
  ["a card at every stage", c({ stage: "posted", postedOn: "2026-12-08", postedUrl: "https://example.com/p/1" })],
  ["a card with a day and no time", c({}, ["postTime"])],
  ["a card from a Reel Lab pick", c({ from: { kind: "pick", ref: "PRETEND01" } })],
  ["a card from the Reel Lab planner", c({ id: "rlp-p000pretend", from: { kind: "planner", ref: "p000pretend" } })],
  ["a card with its post reminder switched off", c({ noReminder: true })],
  ["a card in the Bin", c({ status: "deleted", deletedAt: "2026-12-02" })],
  ["an emptied card (a content-free tombstone)", { id: "c-1", kind: "card", status: "purged", createdAt: "2026-12-01", updatedAt: 5 }],
  ["a field a later version adds", c({ laterField: { any: 1 } })],
  ["a 120-character title and 4000-character notes", c({ title: "t".repeat(120), notes: "n".repeat(4000) })],
  ["empty notes", c({ notes: "" })],
  ["the full Reel Lab snapshot", GOOD_REELLAB],
  ["an empty Reel Lab snapshot", { id: "reellab", kind: "reellab", createdAt: "2026-12-01", importedAt: "2026-12-01", briefs: [], picks: [] }],
  ["a brief with a status a later Reel Lab adds", brief({ status: "re-cut" })],
  ["a pick with fit 0 and fit 5", r({ picks: [{ code: "A", fit: 0 }, { code: "B", fit: 5 }] })],
  ["a card in a series with only a series", c({}, ["format", "sound", "hook", "refs"])],
  ["a card with 20 reels as refs", c({ refs: Array.from({ length: 20 }, (_, i) => `PRETEND${i}`) })],
  ["a starred reel", GOOD_STAR],
  ["an unstarred reel (kept, on: false)", star({ on: false })],
  ["a Reel Lab snapshot without library, playbook or series (an older export)", r({ library: undefined, playbook: undefined, series: undefined })],
  ["2000 library reels", r({ library: Array.from({ length: 2000 }, (_, i) => ({ code: `L${i}` })) })],
  // The style board (10 Dec 2026) is a field the Worker takes as a later one: no Worker change.
  ["a Reel Lab snapshot with a style board", r({ style: { name: "Pretend look", palette: [{ name: "Pretend red", hex: "#aa0000" }] } })],
  // Content studio (10 Dec 2026): shot lists, results and the shot bank (Worker first).
  ["a card with an empty shot list", c({ shots: [] })],
  ["a card with 60 shots", c({ shots: Array.from({ length: 60 }, (_, i) => ({ id: `s${i}`, shot: `Pretend shot ${i}` })) })],
  ["a shot with 600-character fields", c({ shots: [{ id: "s1", shot: "s".repeat(600), framing: "f".repeat(600), light: "l".repeat(600), action: "a".repeat(600) }] })],
  ["a card with results of zero", c({ views: 0, likes: 0, sends: 0, saves: 0, follows: 0, skip: 0 })],
  ["a skip rate of 100", c({ skip: 100 })],
  ["what she learned, 1000 characters", c({ learned: "l".repeat(1000) })],
  ["a Reel Lab snapshot with a shot bank", r({ shotbank: { lead: "Pretend lead", stages: [{ id: "hook", name: "Pretend hook", shots: [{ name: "Pretend shot", how: "Pretend how" }] }] } })],
  ["a library reel from the guidance collection", lib({ collection: "guidance" })],
  // Content workflow (15 Dec 2026): triage, the inbox mark, the focus note, a ready card's words,
  // creator catalogue reels and the day a reel was first fetched (Worker first).
  ["a reel triaged for this week", GOOD_TRIAGE],
  ["a reel triaged someday, inspo and skip", triage({ choice: "someday" })],
  ["a reel triaged as inspo", triage({ choice: "inspo" })],
  ["a skipped reel", triage({ choice: "skip" })],
  ["the New saves inbox mark", GOOD_INBOX],
  ["the inbox mark as a day only", { ...GOOD_INBOX, clearedAt: "2026-12-15" }],
  ["a month's focus note", GOOD_FOCUS],
  ["an empty focus note (she cleared it)", { ...GOOD_FOCUS, text: "" }],
  ["a 2000-character focus note", { ...GOOD_FOCUS, text: "f".repeat(2000) }],
  ["a ready card with My version, why it works and structure", c({ mine: "Pretend: my lamp, my desk", why: "Pretend: the payoff comes first", structure: "0-2 Pretend hook\n2-8 Pretend build" })],
  ["My version at 4000 characters", c({ mine: "m".repeat(4000) })],
  ["a library reel from a creator catalogue", lib({ collection: "creators" })],
  ["a library reel with the moment it was first fetched", lib({ added: "2026-12-14T18:53:34.408Z" })],
  ["a library reel with the day it was first fetched", lib({ added: "2026-12-14" })],
  // Deleted briefs (15 Dec 2026, Worker first)
  ["a brief she deleted (in the Bin)", GOOD_BRIEF],
  ["a brief she restored", { id: "brief-I-901", kind: "brief", brief: "I-901", status: "on", createdAt: "2026-12-15", updatedAt: 5 }],
  ["a deleted brief after the Bin was emptied (a tombstone)", { id: "brief-I-901", kind: "brief", brief: "I-901", status: "purged", createdAt: "2026-12-15", updatedAt: 5 }],
  ["a deleted brief with a 200-character title", { ...GOOD_BRIEF, title: "t".repeat(200) }],
  ["a deleted brief whose id is a file name", { ...GOOD_BRIEF, id: "brief-I-012-pretend-lamp.md", brief: "I-012-pretend-lamp.md" }],
  ["100 briefs and 200 picks", r({ briefs: Array.from({ length: 100 }, (_, i) => ({ id: `I-${i}`, title: "t", status: "idea" })), picks: Array.from({ length: 200 }, (_, i) => ({ code: `P${i}` })) })],
];

/** Rows both validators refuse. */
export const INVALID_CONTENT: [string, Record<string, unknown>][] = [
  ["no kind", c({}, ["kind"])],
  ["an unknown kind", c({ kind: "sticker" })],
  ["no title", c({}, ["title"])],
  ["a blank title", c({ title: "  " })],
  ["a title over 120 characters", c({ title: "t".repeat(121) })],
  ["no stage", c({}, ["stage"])],
  ["an unknown stage", c({ stage: "drafted" })],
  ["no status", c({}, ["status"])],
  ["an unknown status", c({ status: "archived" })],
  ["no createdAt", c({}, ["createdAt"])],
  ["a post date that isn't one", c({ postDate: "2026-02-30" })],
  ["a post time that isn't HH:MM", c({ postTime: "6pm" })],
  ["a post time with no day", c({}, ["postDate"])],
  ["notes over 4000 characters", c({ notes: "n".repeat(4001) })],
  ["a link that isn't https", c({ link: "http://example.com/x" })],
  ["a posted link with a space", c({ postedUrl: "https://example.com/a b" })],
  ["a posted day that isn't one", c({ postedOn: "yesterday" })],
  ["a blank goal id", c({ goalId: "" })],
  ["a reminder id that isn't text", c({ reminderId: 7 })],
  ["a source that isn't Reel Lab's", c({ from: { kind: "tiktok", ref: "x" } })],
  ["a source with no ref", c({ from: { kind: "brief" } })],
  ["a reminder switch that isn't true or false", c({ noReminder: "off" })],
  ["an emptied card that still says its reminder is off", { id: "c-1", kind: "card", status: "purged", createdAt: "2026-12-01", noReminder: true }],
  ["an empty id", c({ id: "" })],
  ["a card called reellab", c({ id: "reellab" })],
  ["a stamp that isn't one", c({ updatedAt: -1 })],
  ["an emptied card that still carries its title", { id: "c-1", kind: "card", status: "purged", createdAt: "2026-12-01", title: "Pretend" }],
  ["an emptied card that still carries its post day", { id: "c-1", kind: "card", status: "purged", createdAt: "2026-12-01", postDate: "2026-12-08" }],
  ["a Reel Lab snapshot under another id", r({ id: "reellab-2" })],
  ["a Reel Lab snapshot with no import day", r({ importedAt: undefined })],
  ["a Reel Lab snapshot with no briefs list", r({ briefs: undefined })],
  ["a Reel Lab snapshot with no picks list", r({ picks: "none" })],
  ["101 briefs", r({ briefs: Array.from({ length: 101 }, (_, i) => ({ id: `I-${i}`, title: "t", status: "idea" })) })],
  ["201 picks", r({ picks: Array.from({ length: 201 }, (_, i) => ({ code: `P${i}` })) })],
  ["a brief with no title", brief({ title: undefined })],
  ["a brief with no status", brief({ status: "" })],
  ["a brief whose target day isn't one", brief({ targetPost: "soon" })],
  ["a brief with 13 formats", brief({ formats: Array(13).fill("Reveal") })],
  ["a brief whose concept is over 1200 characters", brief({ concept: "x".repeat(1201) })],
  ["a pick with no code", pick({ code: undefined })],
  ["a pick whose link isn't https", pick({ url: "http://example.com/reel" })],
  ["a pick with fit 6", pick({ fit: 6 })],
  ["a pick with fit 2.5", pick({ fit: 2.5 })],
  ["a board link that isn't https", r({ boardUrl: "ftp://example.com" })],
  ["a series over 80 characters", c({ series: "s".repeat(81) })],
  ["a series that isn't text", c({ series: 3 })],
  ["a sound over 200 characters", c({ sound: "s".repeat(201) })],
  ["a hook over 300 characters", c({ hook: "h".repeat(301) })],
  ["refs that aren't a list", c({ refs: "PRETEND01" })],
  ["21 refs", c({ refs: Array.from({ length: 21 }, (_, i) => `P${i}`) })],
  ["a blank ref", c({ refs: [""] })],
  ["an emptied card that still carries its series", { id: "c-1", kind: "card", status: "purged", createdAt: "2026-12-01", series: "Pretend series" }],
  ["an emptied card that still carries its refs", { id: "c-1", kind: "card", status: "purged", createdAt: "2026-12-01", refs: ["PRETEND01"] }],
  ["a star whose id isn't star-<code>", star({ id: "star-OTHER" })],
  ["a star with no code", star({}, ["code"])],
  ["a star whose code has a slash", star({ id: "star-a/b", code: "a/b" })],
  ["a star whose on isn't true or false", star({ on: "yes" })],
  ["a star with no on", star({}, ["on"])],
  ["a card called star-something", c({ id: "star-PRETEND01" })],
  ["a Reel Lab snapshot with 2001 library reels", r({ library: Array.from({ length: 2001 }, (_, i) => ({ code: `L${i}` })) })],
  ["a library reel with no code", lib({ code: undefined })],
  ["a library reel with fit 7", lib({ fit: 7 })],
  ["a library reel from an unknown collection", lib({ collection: "other" })],
  ["a library reel whose saved order is negative", lib({ saved: -1 })],
  ["a library reel whose date isn't one", lib({ date: "yesterday" })],
  ["a library reel whose premise is over 600 characters", lib({ premise: "p".repeat(601) })],
  ["a playbook that isn't an object", r({ playbook: "rules" })],
  ["a playbook that is a list", r({ playbook: [] })],
  ["a series list that isn't a list", r({ series: "Pretend" })],
  ["31 series", r({ series: Array.from({ length: 31 }, (_, i) => `S${i}`) })],
  ["a blank series name", r({ series: [""] })],
  // Content studio (10 Dec 2026)
  ["shots that aren't a list", c({ shots: "film it" })],
  ["61 shots", c({ shots: Array.from({ length: 61 }, (_, i) => ({ id: `s${i}`, shot: "x" })) })],
  ["a shot with no id", c({ shots: [{ shot: "x" }] })],
  ["a shot whose id has a space", c({ shots: [{ id: "s 1", shot: "x" }] })],
  ["two shots with one id", c({ shots: [{ id: "s1", shot: "x" }, { id: "s1", shot: "y" }] })],
  ["a shot that isn't an object", c({ shots: ["x"] })],
  ["a shot with no words field", c({ shots: [{ id: "s1" }] })],
  ["a shot over 600 characters", c({ shots: [{ id: "s1", shot: "s".repeat(601) }] })],
  ["a shot's length over 20 characters", c({ shots: [{ id: "s1", shot: "x", len: "l".repeat(21) }] })],
  ["a shot whose done isn't true or false", c({ shots: [{ id: "s1", shot: "x", done: "yes" }] })],
  ["a shot whose reel isn't a code", c({ shots: [{ id: "s1", shot: "x", ref: "a/b" }] })],
  ["views that aren't a number", c({ views: "12K" })],
  ["negative sends", c({ sends: -1 })],
  ["a fraction of a like", c({ likes: 2.5 })],
  ["a skip rate over 100", c({ skip: 100.5 })],
  ["a skip rate that isn't a number", c({ skip: "38%" })],
  ["what she learned over 1000 characters", c({ learned: "l".repeat(1001) })],
  ["an emptied card that still carries its shots", { id: "c-1", kind: "card", status: "purged", createdAt: "2026-12-01", shots: [] }],
  ["an emptied card that still carries its views", { id: "c-1", kind: "card", status: "purged", createdAt: "2026-12-01", views: 3 }],
  ["an emptied card that still carries what she learned", { id: "c-1", kind: "card", status: "purged", createdAt: "2026-12-01", learned: "x" }],
  ["a shot bank that isn't an object", r({ shotbank: ["shots"] })],
  ["a style board that isn't an object", r({ style: "Pretend look" })],
  // Content workflow (15 Dec 2026)
  ["a triage whose id isn't triage-<code>", triage({ id: "triage-OTHER" })],
  ["a triage with no code", triage({}, ["code"])],
  ["a triage whose code has a slash", triage({ id: "triage-a/b", code: "a/b" })],
  ["a triage with an unknown choice", triage({ choice: "maybe" })],
  ["a triage with no choice", triage({}, ["choice"])],
  ["an inbox mark under another id", { ...GOOD_INBOX, id: "inbox-2" }],
  ["an inbox mark with no clearedAt", { ...GOOD_INBOX, clearedAt: undefined }],
  ["an inbox mark whose clearedAt isn't a moment", { ...GOOD_INBOX, clearedAt: "yesterday" }],
  ["a focus note whose id isn't focus-<month>", { ...GOOD_FOCUS, id: "focus-2026-11" }],
  ["a focus note whose month isn't one", { ...GOOD_FOCUS, id: "focus-2026-13", month: "2026-13" }],
  ["a focus note over 2000 characters", { ...GOOD_FOCUS, text: "f".repeat(2001) }],
  ["a focus note with no text field", { ...GOOD_FOCUS, text: undefined }],
  ["a card called inbox", c({ id: "inbox" })],
  ["a card called triage-something", c({ id: "triage-PRETEND01" })],
  ["a card called focus-something", c({ id: "focus-2026-12" })],
  ["My version over 4000 characters", c({ mine: "m".repeat(4001) })],
  ["why it works over 1200 characters", c({ why: "w".repeat(1201) })],
  ["a structure over 1200 characters", c({ structure: "s".repeat(1201) })],
  ["My version that isn't text", c({ mine: 3 })],
  ["an emptied card that still carries My version", { id: "c-1", kind: "card", status: "purged", createdAt: "2026-12-01", mine: "x" }],
  ["an emptied card that still carries why it works", { id: "c-1", kind: "card", status: "purged", createdAt: "2026-12-01", why: "x" }],
  ["an emptied card that still carries its structure", { id: "c-1", kind: "card", status: "purged", createdAt: "2026-12-01", structure: "x" }],
  // Deleted briefs (15 Dec 2026)
  ["a deleted brief whose id isn't brief-<brief id>", { ...GOOD_BRIEF, id: "brief-I-902" }],
  ["a deleted brief with no brief id", { ...GOOD_BRIEF, brief: undefined }],
  ["a deleted brief with a blank brief id", { ...GOOD_BRIEF, id: "brief-", brief: "" }],
  ["a deleted brief whose brief id is over 64 characters", { ...GOOD_BRIEF, id: `brief-${"b".repeat(65)}`, brief: "b".repeat(65) }],
  ["a deleted brief with an unknown status", { ...GOOD_BRIEF, status: "hidden" }],
  ["a deleted brief with no status", { ...GOOD_BRIEF, status: undefined }],
  ["a deleted brief whose title is over 200 characters", { ...GOOD_BRIEF, title: "t".repeat(201) }],
  ["a deleted brief whose deleted day isn't one", { ...GOOD_BRIEF, deletedAt: "today" }],
  ["an emptied brief that still carries its title", { id: "brief-I-901", kind: "brief", brief: "I-901", status: "purged", createdAt: "2026-12-15", title: "Pretend" }],
  ["an emptied brief that still carries its deleted day", { id: "brief-I-901", kind: "brief", brief: "I-901", status: "purged", createdAt: "2026-12-15", deletedAt: "2026-12-15" }],
  ["a card called brief-something", c({ id: "brief-I-901" })],
  ["a library reel whose first-fetched moment isn't one", lib({ added: "soon" })],
  ["a library reel whose first-fetched moment is over 40 characters", lib({ added: "2026-12-14T18:53:34.408Z".padEnd(41, "0") })],
];
