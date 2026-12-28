import { db } from "../data/db";
import { getDeviceId, saveSyncSettings, syncOnce } from "../sync/engine";
import { importExerciseCards, listHighlights, openNoteSession, removeHighlight, saveHighlightNote } from "../data/repo";
import { addDays, todayISO } from "../domain/dates";
import type { JournalKey } from "../journal/crypto";
import { checkCardFile } from "../journal/exercise";
import { cardFieldTexts, describeAnchor, resolveCard } from "../journal/highlights";
import { FakeSyncServer } from "../sync/fakeServer";
import { confirmedDevice, keyFor } from "../test/journalKey";
import { FakeInboxServer } from "./fakeInboxServer";
import { runInbox } from "./filer";
import { entryProblems, sendEntries, type EntryToSend, type SendLedger } from "./sender";

// Highlights through the Claude inbox (28 Dec 2026): words she highlighted in a workbook card on
// the catch-up page, with her note, filed on the missed day. Made-up cards and words only.

const TOKEN = "c1a0".padEnd(64, "1"); // fake
const INBOX_TOKEN = "1b0c".padEnd(64, "8"); // fake
const SERVER = "https://sync.example.test";
const TODAY = todayISO();
const DAY = addDays(TODAY, -9);
let jk: JournalKey;
beforeAll(async () => {
  jk = await keyFor("fake-journal-inbox-highlights");
});
beforeEach(async () => {
  await Promise.all([db.journal.clear(), db.files.clear(), db.pending.clear(), db.syncMeta.clear(), db.quarantine.clear()]);
  await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
  await confirmedDevice(db, jk);
});

const file = (more: string) => checkCardFile({
  app: "esmeworld", kind: "exercise-cards", version: 2, source: "Pretend", tracks: [{ id: "pre", title: "Pretend book" }],
  cards: [{
    id: "pretend-1", day: 1, chapter: 1, chapterTitle: "Pretend chapter", optional: false, theme: "Pretend card", learn: "Pretend learning words here.", try: "Try",
    book: "", skill: "", session: false, track: "pre", more, parts: [{ prompt: "Pretend question?", kind: "text" }],
  }],
})!;
const set = file("First *pretend* paragraph.\n\nSecond pretend paragraph.");
const texts = cardFieldTexts(set.cards[0]!);
const at = (field: "learn" | "more", words: string) => describeAnchor(field, texts[field], texts[field].indexOf(words), texts[field].indexOf(words) + words.length)!;
const entry = (field: "learn" | "more" = "learn", words = "learning words", note = "Pretend note"): EntryToSend =>
  ({ date: DAY, title: "Pretend card", text: "", cardId: "pretend-1", highlight: { anchor: at(field, words), note } });

async function ready(cards = set) {
  const inbox = new FakeInboxServer(new FakeSyncServer(TOKEN), INBOX_TOKEN);
  const run = async () => {
    const o = await runInbox({ fetch: inbox.fetch, today: TODAY, mayMakeKey: true });
    if (o.kind !== "ok") throw new Error(o.kind);
    return o;
  };
  const sync = async () => expect((await syncOnce({ db, fetch: inbox.fetch })).kind).toBe("ok");
  await importExerciseCards(jk, cards, TODAY);
  for (let i = 0; i < 2; i++) {
    await sync();
    await run();
  }
  const send = (e: EntryToSend[], ledger?: SendLedger) => sendEntries({ serverUrl: SERVER, token: INBOX_TOKEN }, e, inbox.fetch, { today: TODAY, ledger });
  return { inbox, run, sync, send };
}

it("files highlights with their notes on the missed day, found on the card, reported once the server has them", async () => {
  const { inbox, run, sync, send } = await ready();
  const { sent } = await send([entry(), entry("more", "pretend paragraph.\n\nSecond", "")]);
  expect(JSON.stringify([...inbox.drops.values()])).not.toContain("Pretend note");
  expect(await run()).toMatchObject({ filed: 2, reported: 0, invalid: [] });
  const { highlights, unreadable } = await listHighlights(jk);
  expect(unreadable).toBe(0);
  expect(highlights.map((h) => [h.date, h.anchor.exact, h.note, h.card.book]).sort()).toEqual([
    [DAY, "learning words", "Pretend note", "Pretend book"], [DAY, "pretend paragraph.\n\nSecond", "", "Pretend book"],
  ]);
  for (const h of highlights) expect(resolveCard(h.card, h.anchor, set.cards).at).toMatchObject({ field: h.anchor.field, start: h.anchor.start });
  await sync();
  expect(await run()).toMatchObject({ filed: 0, reported: 2 });
  expect(sent.map((s) => inbox.drops.get(s.id)!.state)).toEqual(["filed", "filed"]);
  expect((await listHighlights(jk)).highlights).toHaveLength(2);
});

it("is hers from then on: she can change its note and remove it, and running again never brings it back", async () => {
  const { run, sync, send } = await ready();
  await send([entry()]);
  await run();
  const device = await getDeviceId(db);
  const first = (await listHighlights(jk)).highlights[0]!;
  await saveHighlightNote(jk, device, openNoteSession(first), "Pretend new note");
  await run();
  const changed = (await listHighlights(jk)).highlights;
  expect(changed.map((h) => [h.note, h.others])).toEqual([["Pretend new note", []]]);
  await removeHighlight(jk, device, changed[0]!);
  await run();
  await sync();
  await run();
  expect((await listHighlights(jk)).highlights).toEqual([]);
});

it("words this device's card doesn't have wait, never refused; the newer card file then files them", async () => {
  const { run, send } = await ready(file("An older pretend text."));
  await send([entry("more", "Second pretend")]);
  expect(await run()).toMatchObject({ filed: 0, waitingForCards: 1, invalid: [] });
  await importExerciseCards(jk, set, TODAY);
  expect(await run()).toMatchObject({ filed: 1, waitingForCards: 0 });
});

it("never sends a bad one, and the same one is only sent once", async () => {
  const { send } = await ready();
  const bad = [
    { ...entry(), highlight: { anchor: { ...at("learn", "words"), exact: "" }, note: "" } }, { ...entry(), highlight: { anchor: at("learn", "words"), note: "x".repeat(2001) } },
    { ...entry(), answer: "both" }, { ...entry(), date: addDays(TODAY, 1) }, { ...entry(), highlight: null },
  ];
  expect(entryProblems(bad, TODAY).map((p) => p.split(": ")[1])).toEqual(["bad_highlight", "bad_highlight", "bad_shape", "future_date", "bad_highlight"]);
  const log: { id: string; hash: string; accepted: boolean }[] = [];
  const ledger: SendLedger = {
    find: (hash) => log.findLast((l) => l.hash === hash),
    sending: ({ id, hash }) => void log.push({ id, hash, accepted: false }),
    accepted: (id) => log.forEach((l) => l.id === id && (l.accepted = true)),
  };
  await send([entry()], ledger);
  expect((await send([entry(), entry("learn", "Pretend learning")], ledger)).sent.map((s) => s.state)).toEqual(["sent before", "waiting"]);
});
