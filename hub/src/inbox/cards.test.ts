import { db } from "../data/db";
import {
  importExerciseCards, listExerciseEntries, readExerciseCards, readExerciseProgress, recordExerciseShown, submitExerciseEntry, cardRef,
} from "../data/repo";
import { addDays, todayISO } from "../domain/dates";
import type { JournalKey } from "../journal/crypto";
import type { PartAnswer } from "../journal/entries";
import { checkCardFile, planExercise } from "../journal/exercise";
import { FakeSyncServer } from "../sync/fakeServer";
import { getDeviceId, saveSyncSettings, syncOnce } from "../sync/engine";
import { confirmedDevice, keyFor } from "../test/journalKey";
import { checkDrop } from "./drop";
import { FakeInboxServer } from "./fakeInboxServer";
import { runInbox } from "./filer";
import { entryProblems, inboxStatus, sendEntries, type EntryToSend, type SendLedger } from "./sender";

// Workbook cards through the Claude inbox (24 Dec 2026): filed as her answer to that card on the
// missed day, so the workbook moves on. Made-up cards and words only.

const TOKEN = "c1a0".padEnd(64, "1"); // fake
const INBOX_TOKEN = "1b0c".padEnd(64, "8"); // fake
const SERVER = "https://sync.example.test";
const TODAY = todayISO();
const DAY = addDays(TODAY, -9);
const claude = { serverUrl: SERVER, token: INBOX_TOKEN };
let jk: JournalKey;
beforeAll(async () => {
  jk = await keyFor("fake-journal-inbox-cards");
});
beforeEach(async () => {
  await Promise.all([db.journal.clear(), db.files.clear(), db.pending.clear(), db.syncMeta.clear(), db.quarantine.clear()]);
  await saveSyncSettings(db, { serverUrl: SERVER, token: TOKEN });
  await confirmedDevice(db, jk);
});

const card = (n: number) => ({
  id: `pretend-${n}`, day: n, chapter: 1, chapterTitle: "Pretend chapter", optional: false, theme: `Pretend card ${n}`, learn: "Learn", try: "Try",
  book: "", skill: "", session: false, track: "pre",
  parts: [{ prompt: "Pretend question?", kind: "text" }, { prompt: "Pretend pick", kind: "choice", options: ["One", "Two"] }],
});
const set = checkCardFile({
  app: "esmeworld", kind: "exercise-cards", version: 2, source: "Pretend", tracks: [{ id: "pre", title: "Pretend book" }], cards: [card(1), card(2), card(3)],
})!;
const answers = (words = "Pretend words", pick = "Two"): PartAnswer[] => [
  { prompt: "Pretend question?", kind: "text", answer: words }, { prompt: "Pretend pick", kind: "choice", answer: pick },
];
const entry = (over: Partial<EntryToSend> = {}): EntryToSend => ({ date: DAY, title: "Pretend card 1", text: "", cardId: "pretend-1", answer: answers(), ...over });

async function ready(cards = true) {
  const inbox = new FakeInboxServer(new FakeSyncServer(TOKEN), INBOX_TOKEN);
  const run = async () => {
    const o = await runInbox({ fetch: inbox.fetch, today: TODAY, mayMakeKey: true });
    if (o.kind !== "ok") throw new Error(o.kind);
    return o;
  };
  const sync = async () => expect((await syncOnce({ db, fetch: inbox.fetch })).kind).toBe("ok");
  if (cards) await importExerciseCards(jk, set, TODAY);
  for (let i = 0; i < 2; i++) {
    await sync();
    await run();
  }
  return { inbox, run, sync, send: (e: EntryToSend[]) => sendEntries(claude, e, inbox.fetch, { today: TODAY }) };
}
const plan = async () => {
  const c = await readExerciseCards(jk);
  if (c.state !== "ok") throw new Error(c.state);
  const p = await readExerciseProgress(jk);
  return planExercise(c.set.cards, p.marks, p.starred, TODAY, await getDeviceId(db));
};

it("files a card on its missed day as her submitted answer; the workbook moves on; reported once the server has it", async () => {
  const { inbox, run, sync, send } = await ready();
  expect((await plan()).today.card.id).toBe("pretend-1");
  const { sent } = await send([entry()]);
  expect(JSON.stringify([...inbox.drops.values()])).not.toContain("Pretend words");
  expect(await run()).toMatchObject({ filed: 1, reported: 0, invalid: [] });
  const { entries } = await listExerciseEntries(jk, TODAY);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ date: DAY, id: "pretend-1", theme: "Pretend card 1", submitted: true, saved: true, parts: answers() });
  const p = await plan();
  expect([...p.doneThisRound]).toEqual(["pretend-1"]);
  expect(p.today.card.id).toBe("pretend-2");
  await sync();
  expect(await run()).toMatchObject({ filed: 0, reported: 1 });
  expect(inbox.drops.get(sent[0]!.id)!.state).toBe("filed");
  expect((await listExerciseEntries(jk, TODAY)).entries).toHaveLength(1);
});

it("keeps a card already shown that day as it was, and never touches her own answer to the same card", async () => {
  const { run, send } = await ready();
  const device = await getDeviceId(db);
  await recordExerciseShown(jk, DAY, device, "pretend-2");
  await submitExerciseEntry(jk, DAY, device, cardRef(set.cards[0]!), answers("Pretend own words"), "pretend-2");
  await send([entry()]);
  await run();
  const { entries } = await listExerciseEntries(jk, TODAY);
  expect(entries).toHaveLength(1);
  const words = [entries[0]!.parts, ...entries[0]!.others.map((o) => o.parts)].map((x) => x![0]!.answer).sort();
  expect(words).toEqual(["Pretend own words", "Pretend words"]);
  const p = await plan();
  expect([...p.doneThisRound]).toEqual(["pretend-1"]); // the shown card isn't made done
});

it("two cards on one day both count", async () => {
  const { run, send } = await ready();
  await send([entry(), entry({ cardId: "pretend-2" })]);
  expect(await run()).toMatchObject({ filed: 2 });
  expect([...(await plan()).doneThisRound].sort()).toEqual(["pretend-1", "pretend-2"]);
});

it("a card or answers this device's card file doesn't fit wait, never refused; an updated file then files them", async () => {
  const { run, send } = await ready();
  await send([entry({ cardId: "pretend-9" }), entry({ answer: answers("  ") }), entry({ answer: answers("Pretend", "Three") }), entry({ answer: "just text" })]);
  expect(await run()).toMatchObject({ filed: 0, reported: 0, waitingForCards: 4, invalid: [] });
  expect((await listExerciseEntries(jk, TODAY)).entries).toEqual([]);
  const newer = checkCardFile({ app: "esmeworld", kind: "exercise-cards", version: 2, source: "Pretend", tracks: set.tracks, cards: [card(1), card(2), card(3), { ...card(9) }] })!;
  await importExerciseCards(jk, newer, TODAY);
  expect(await run()).toMatchObject({ filed: 1, waitingForCards: 3 });
});

it("a card already filed is reported filed even by a device whose card file has since been reworded", async () => {
  const { inbox, run, sync, send } = await ready();
  const { sent } = await send([entry()]);
  await run();
  await sync();
  const reworded = { ...card(1), parts: [{ prompt: "Reworded?", kind: "text" }] };
  await importExerciseCards(jk, checkCardFile({ app: "esmeworld", kind: "exercise-cards", version: 2, source: "Pretend", tracks: set.tracks, cards: [reworded] })!, TODAY);
  expect(await run()).toMatchObject({ reported: 1, invalid: [] });
  expect(inbox.drops.get(sent[0]!.id)!.state).toBe("filed");
});

it("a card an older build refused goes again as a new drop, once; freeform work and accepted cards never do", async () => {
  const { inbox, run, sync } = await ready();
  const log: { id: string; hash: string; accepted: boolean }[] = [];
  const ledger: SendLedger = {
    find: (hash) => log.findLast((l) => l.hash === hash),
    sending: ({ id, hash }) => void log.push({ id, hash, accepted: false }),
    accepted: (id) => log.forEach((l) => l.id === id && (l.accepted = true)),
  };
  const go = async () => {
    const refused = new Set((await inboxStatus(claude, inbox.fetch)).filter((d) => d.state === "invalid").map((d) => d.id));
    return (await sendEntries(claude, [entry()], inbox.fetch, { today: TODAY, ledger, refused })).sent[0]!;
  };
  const first = await go();
  Object.assign(inbox.drops.get(first.id)!, { state: "invalid", reason: "bad_shape" }); // an older build's answer
  const second = await go();
  expect(second).toMatchObject({ state: "waiting" });
  expect(second.id).not.toBe(first.id);
  expect(await go()).toMatchObject({ id: second.id, state: "sent before" });
  expect(await run()).toMatchObject({ filed: 1 });
  await sync();
  await run();
  expect(await go()).toMatchObject({ id: second.id, state: "sent before" });
  expect((await listExerciseEntries(jk, TODAY)).entries).toHaveLength(1);
});

it("waits while this device has no card file, then files", async () => {
  const { run, send } = await ready(false);
  await send([entry()]);
  expect(await run()).toMatchObject({ filed: 0, waitingForCards: 1, invalid: [] });
  await importExerciseCards(jk, set, TODAY);
  expect(await run()).toMatchObject({ filed: 1, waitingForCards: 0 });
});

it("is refused whole by a build from before it, never filed as Freeform work; bad days are caught before sending", () => {
  expect(checkDrop({ v: 2, date: DAY, title: "x", text: "x", cardId: "pretend-1", answer: "x", sentAt: 1 }, TODAY)).toEqual({ ok: false, reason: "bad_shape" });
  expect(entryProblems([entry({ date: addDays(TODAY, 1) }), entry({ date: addDays(TODAY, -61) }), entry({ cardId: "freeform:abc" })], TODAY)).toEqual([
    "Entry 1: future_date", "Entry 2: too_old", "Entry 3: bad_shape",
  ]);
});
