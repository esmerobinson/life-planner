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
  createdAt: "2026-12-01",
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
];
