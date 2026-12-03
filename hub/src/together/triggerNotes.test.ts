import { db } from "../data/db";
import { deleteTrigger, newTriggerId, readTrigger, saveSharePrivate, saveTrigger, type TriggerSession } from "../data/repo";
import { newTrigger, type TriggerFields } from "../journal/triggers";
import { confirmedDevice, keyFor } from "../test/journalKey";
import { readJournalDays } from "./journalNotes";
import { sendToTogether, stopTogether } from "./sender";
import { readSent, saveSent } from "./store";
import { clock, dayRow, dayWrites, DEVICE, emptyDb, guardedFetch, journalDay, liveDays, liveNote, send, signedIn, type Clock } from "./testKit";

// Triggers in the Together note (Esme, 1 Dec 2026: "it goes to Together, through the usual path:
// the 24 h hold, the private tick, Stop, and deletions taken out of Together"): a "### Triggers"
// block in the exercise part of each entry's day. The therapy homework rule: any day carrying an
// entry's words ticked private keeps them out (only how many). Every privacy case is checked with
// the request recorder. Made-up words only.

const H = "## Mental Health Exercise";
const MON = "2026-11-30";
const TUE = "2026-12-01";
const PHONE = "device-pretend-phone-1";
const SECRET = [
  "Pretend Galloway remark", "Pretend Galloway argument", "Pretend Galloway thought", "Pretend Galloway skill", "Pretend Galloway next time",
  "Pretend Galloway ache",
];

beforeEach(emptyDb);

const key = async () => {
  const jk = await keyFor("fake-journal-together");
  await confirmedDevice(db, jk);
  return jk;
};
type Key = Awaited<ReturnType<typeof key>>;
const at = (s: string) => new Date(s).getTime();

/** A fight on Monday evening, with everything filled in. */
const FIGHT = (): TriggerFields => ({
  ...newTrigger(at(`${MON}T21:40:00`)), trigger: SECRET[0]!, intensity: 7, fight: "yes", happened: SECRET[1]!,
  chain: { ...newTrigger(0).chain, prompting: "Pretend prompting", thoughts: SECRET[2]!, urges: " n/a " },
  body: ["racing-heart", "tight-chest"], bodyNote: SECRET[5]!, skills: SECRET[3]!, differently: SECRET[4]!,
});
/** A trigger that didn't become a fight (its fight boxes hold words from an earlier Yes: never sent). */
const CALM = (): TriggerFields => ({
  ...newTrigger(at(`${MON}T09:15:00`)), trigger: "Pretend Pellow email", fight: "no", happened: "Pretend hidden words", intensity: null,
});

async function log(jk: Key, f: TriggerFields, filed = MON, device = DEVICE): Promise<TriggerSession> {
  const s: TriggerSession = { tid: newTriggerId(filed), seen: [], settled: [] };
  await saveTrigger(jk, device, s, f);
  return s;
}
/** A change made in the tab (a new version over the one shown). */
async function edit(jk: Key, s: TriggerSession, change: (f: TriggerFields) => TriggerFields) {
  const v = await readTrigger(jk, s.tid);
  await saveTrigger(jk, DEVICE, { tid: s.tid, seen: [...v.seen], settled: [] }, change(v.fields));
}

const FIGHT_TEXT = [
  `**21:40 · ${SECRET[0]}**`,
  "Intensity 7 out of 10 · It became a fight",
  `What happened: ${SECRET[1]}`,
  "Chain analysis",
  "• Prompting event: Pretend prompting",
  `• Thoughts: ${SECRET[2]}`,
  `Body: Racing heart, Tight chest, ${SECRET[5]}`,
  `Skills used: ${SECRET[3]}`,
  `What I'd do differently: ${SECRET[4]}`,
].join("\n");
const CALM_TEXT = "**09:15 · Pretend Pellow email**\nIt didn't become a fight";
const FULL = `### Triggers\n${CALM_TEXT}\n\n${FIGHT_TEXT}`;
const TITLES = "### Triggers\n2 triggers logged";
const note = (body: string, summary = "Triggers") => `${summary}\n\n${H}\n\n${body}`;

async function monday(): Promise<{ jk: Key; fight: TriggerSession; calm: TriggerSession }> {
  const jk = await key();
  const fight = await log(jk, FIGHT());
  const calm = await log(jk, CALM());
  return { jk, fight, calm };
}

async function hide(fake: { fetch: typeof fetch }, c: Clock) {
  c.advance(60_000);
  await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
}

describe("the day's note", () => {
  it("each entry on its day, in time order: the fight's boxes only when it was one; n/a left out; titles only: how many", async () => {
    clock(`${TUE}T10:00:00`);
    const { jk } = await monday();
    const days = (await readJournalDays(jk, "2026-12-02")).exercise!;
    expect(days.notes.get(MON)).toMatchObject({ full: `${H}\n\n${FULL}`, titles: `${H}\n\n${TITLES}`, summary: "Triggers" });
    expect(days.notes.get(MON)!.full).not.toContain("Pretend hidden words");
    expect(days.notes.get(MON)!.full).not.toContain("Urges");
    expect([...days.notes.keys()]).toEqual([MON]);
    for (const w of SECRET) expect(days.notes.get(MON)!.titles).not.toContain(w);
  });

  it("01:30 belongs to the day before (3am rule); an untitled entry reads 'Trigger'; today's goes too (the sender passes tomorrow)", async () => {
    clock(`${TUE}T10:00:00`);
    const jk = await key();
    await log(jk, { ...newTrigger(at(`${TUE}T01:30:00`)), intensity: 3 }, MON);
    expect((await readJournalDays(jk, MON)).exercise!.notes.size).toBe(0);
    const n = (await readJournalDays(jk, TUE)).exercise!.notes.get(MON)!;
    expect(n.full).toBe(`${H}\n\n### Triggers\n**01:30 · Trigger**\nIntensity 3 out of 10`);
  });

  it("with a card the same day: after the card, and counted in the summary", async () => {
    clock(`${TUE}T10:00:00`);
    const { jk } = await journalDay(MON, { exercise: true });
    await log(jk, CALM());
    const n = (await readJournalDays(jk, TUE)).exercise!.notes.get(MON)!;
    expect(n.summary).toBe("1 exercise · Triggers");
    expect(n.full).toMatch(/Pretend exercise answer\n\n### Triggers\n\*\*09:15 · Pretend Pellow email\*\*\nIt didn't become a fight$/);
  });

  it("a deleted entry is gone from its day", async () => {
    clock(`${TUE}T10:00:00`);
    const { jk, fight, calm } = await monday();
    for (const s of [fight, calm]) await deleteTrigger(jk, DEVICE, s.tid, [...(await readTrigger(jk, s.tid)).seen]);
    expect((await readJournalDays(jk, TUE)).exercise!.notes.size).toBe(0);
  });

  it("a row of an entry that won't open here holds its day to titles only", async () => {
    clock(`${TUE}T10:00:00`);
    const { jk, fight } = await monday();
    const other = await keyFor("fake-journal-someone-else");
    const { sealJson, journalAad } = await import("../journal/crypto");
    const id = `${fight.tid}_${PHONE}_0000beef`;
    await db.journal.put({ id, kind: "trigger", date: MON, fp: other.fp, ...(await sealJson(other.key, { v: 1 }, journalAad(id))) });
    const days = (await readJournalDays(jk, TUE)).exercise!;
    expect(days.partial.has(MON)).toBe(true);
  });
});

describe("Send now and the automatic runs", () => {
  it("Send now: her words go; a replay sends nothing; an automatic run never sends anything new", async () => {
    const c = clock(`${TUE}T10:00:00`);
    const fake = await signedIn(c);
    await monday();
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(dayWrites(fake)).toEqual([]);
    expect(await send(fake, c)).toMatchObject({ kind: "ok", refused: 0 });
    expect(liveNote(fake, MON)).toBe(note(FULL));
    const n = dayWrites(fake).length;
    c.advance(60_000);
    expect(await send(fake, c)).toMatchObject({ kind: "ok", sent: 0 });
    await hide(fake, c);
    expect(dayWrites(fake)).toHaveLength(n);
  });

  it("the entry's day ticked private: only how many go, none of her words in any request", async () => {
    const c = clock(`${TUE}T10:00:00`);
    const fake = await signedIn(c);
    const { jk } = await monday();
    await saveSharePrivate(jk, MON, "exercise", true);
    const rec = guardedFetch(fake.fetch, () => [...SECRET, "Pretend Pellow"], c.now);
    expect(await sendToTogether({ fetch: rec.fetch, now: c.now, batchPauseMs: 0 })).toMatchObject({ kind: "ok", refused: 0 });
    expect(rec.violations).toEqual([]);
    expect(liveNote(fake, MON)).toBe(note(TITLES));
  });

  it("a day she WROTE in ticked private (not the entry's own day): that entry's words go on no day; the other entry still goes", async () => {
    const c = clock(`${MON}T22:00:00`);
    const fake = await signedIn(c);
    const jk = await key();
    await log(jk, CALM());
    // Monday's fight, filled in on Tuesday, and Tuesday ticked private.
    c.set(`${TUE}T10:00:00`);
    await log(jk, FIGHT(), TUE);
    await saveSharePrivate(jk, TUE, "exercise", true);
    const rec = guardedFetch(fake.fetch, () => SECRET, c.now);
    await sendToTogether({ fetch: rec.fetch, now: c.now, batchPauseMs: 0 });
    expect(rec.violations).toEqual([]);
    expect(liveNote(fake, MON)).toBe(note(`### Triggers\n${CALM_TEXT}\n\n1 more kept private`));
    expect(liveNote(fake, TUE)).toBeUndefined(); // a day she only wrote on carries nothing of it
  });

  it("the entry's day ticked private after it went: the next automatic run takes the words out; Send now never puts them back", async () => {
    const c = clock(`${TUE}T10:00:00`);
    const fake = await signedIn(c);
    const { jk } = await monday();
    await send(fake, c);
    expect(liveNote(fake, MON)).toContain(SECRET[1]);
    await saveSharePrivate(jk, MON, "exercise", true);
    await hide(fake, c);
    expect(liveNote(fake, MON)).toBe(note(TITLES));
    c.advance(60_000);
    await send(fake, c);
    expect(liveNote(fake, MON)).toBe(note(TITLES));
    for (const w of SECRET) expect(JSON.stringify(liveDays(fake))).not.toContain(w);
  });

  it("a writing day ticked private after it went: the next automatic run takes the words out", async () => {
    const c = clock(`${TUE}T10:00:00`);
    const fake = await signedIn(c);
    const jk = await key();
    await log(jk, FIGHT(), TUE); // written on Tuesday, about Monday
    await send(fake, c);
    expect(liveNote(fake, MON)).toContain(SECRET[2]);
    await saveSharePrivate(jk, TUE, "exercise", true);
    await hide(fake, c);
    expect(liveNote(fake, MON)).toBe(note("### Triggers\n1 trigger logged"));
  });

  // Privacy review I1: a row of the entry that won't open here never keeps a removal from running.
  it("a version that won't open arrives, then a day she only WROTE in is ticked private: the next automatic run still takes the words out", async () => {
    const c = clock(`${TUE}T10:00:00`);
    const fake = await signedIn(c);
    const jk = await key();
    const s = await log(jk, FIGHT(), TUE); // Monday night's fight, logged on Tuesday
    await send(fake, c);
    expect(liveNote(fake, MON)).toContain(SECRET[1]);
    const other = await keyFor("fake-journal-someone-else");
    const { sealJson, journalAad } = await import("../journal/crypto");
    const id = `${s.tid}_${PHONE}_0000beef`;
    await db.journal.put({ id, kind: "trigger", date: TUE, fp: other.fp, ...(await sealJson(other.key, { v: 1 }, journalAad(id))) });
    await saveSharePrivate(jk, TUE, "exercise", true);
    await hide(fake, c);
    expect(liveNote(fake, MON)).toBe(note("### Triggers\n1 trigger logged"));
    for (const w of SECRET) expect(JSON.stringify(liveDays(fake))).not.toContain(w);
    // Send now never puts them back while the row won't open (or the day is private).
    const rec = guardedFetch(fake.fetch, () => SECRET, c.now);
    c.advance(60_000);
    await sendToTogether({ fetch: rec.fetch, now: c.now, batchPauseMs: 0 });
    expect(rec.violations).toEqual([]);
    expect(liveNote(fake, MON)).toBe(note("### Triggers\n1 trigger logged"));
  });

  it("an entry deleted after it went: the next automatic run takes its words out (a day with nothing left is marked deleted); Send now puts the rest back", async () => {
    const c = clock(`${TUE}T10:00:00`);
    const fake = await signedIn(c);
    const { jk, fight, calm } = await monday();
    await send(fake, c);
    await deleteTrigger(jk, DEVICE, fight.tid, [...(await readTrigger(jk, fight.tid)).seen, fight.version!]);
    await hide(fake, c);
    expect(liveNote(fake, MON)).toBe(note("### Triggers\n1 trigger logged"));
    for (const w of SECRET) expect(JSON.stringify(liveDays(fake))).not.toContain(w);
    c.advance(60_000);
    await send(fake, c);
    expect(liveNote(fake, MON)).toBe(note(`### Triggers\n${CALM_TEXT}`));
    await deleteTrigger(jk, DEVICE, calm.tid, [...(await readTrigger(jk, calm.tid)).seen]);
    await hide(fake, c);
    expect(liveNote(fake, MON)).toBeUndefined();
    expect(dayRow(fake, MON)!.deleted_at).toBeTruthy();
  });

  for (const field of ["happened", "skills", "bodyNote"] as const) {
    it(`"${field}" cleared after it went: those words come out on the next automatic run, and nothing more after`, async () => {
      const c = clock(`${TUE}T10:00:00`);
      const fake = await signedIn(c);
      const { jk, fight } = await monday();
      await send(fake, c);
      const words = { happened: SECRET[1]!, skills: SECRET[3]!, bodyNote: SECRET[5]! }[field];
      expect(liveNote(fake, MON)).toContain(words);
      await edit(jk, fight, (f) => ({ ...f, [field]: "" }));
      await hide(fake, c);
      expect(liveNote(fake, MON)).not.toContain(words);
      const n = dayWrites(fake).length;
      await hide(fake, c);
      expect(dayWrites(fake)).toHaveLength(n);
    });
  }

  it("Yes changed to No after it went: the fight's words come out on the next automatic run", async () => {
    const c = clock(`${TUE}T10:00:00`);
    const fake = await signedIn(c);
    const { jk, fight } = await monday();
    await send(fake, c);
    await edit(jk, fight, (f) => ({ ...f, fight: "no" }));
    await hide(fake, c);
    for (const w of [SECRET[1]!, SECRET[2]!, SECRET[5]!]) expect(liveNote(fake, MON)).not.toContain(w);
  });

  it("its moment moved to another day after it went: the old day's words come out on the next automatic run", async () => {
    const c = clock(`${TUE}T10:00:00`);
    const fake = await signedIn(c);
    const jk = await key();
    const s = await log(jk, FIGHT());
    await send(fake, c);
    await edit(jk, s, (f) => ({ ...f, when: at("2026-11-28T20:00:00") }));
    await hide(fake, c);
    expect(liveNote(fake, MON)).toBeUndefined();
    expect(liveNote(fake, "2026-11-28")).toBeUndefined(); // the new day waits for Send now
    c.advance(60_000);
    await send(fake, c);
    expect(liveNote(fake, "2026-11-28")).toContain(SECRET[1]);
  });

  it("deleted on one device, written on another that hadn't synced: nothing goes back to Together until she chooses", async () => {
    const c = clock(`${TUE}T10:00:00`);
    const fake = await signedIn(c);
    const { jk, fight } = await monday();
    await send(fake, c);
    const before = await readTrigger(jk, fight.tid);
    await deleteTrigger(jk, PHONE, fight.tid, before.seen);
    await saveTrigger(jk, DEVICE, { tid: fight.tid, seen: [...before.seen], settled: [] }, { ...before.fields, skills: `${SECRET[3]} more` });
    await hide(fake, c);
    expect(JSON.stringify(liveDays(fake))).not.toContain(SECRET[1]);
    const rec = guardedFetch(fake.fetch, () => SECRET, c.now);
    c.advance(60_000);
    await sendToTogether({ fetch: rec.fetch, now: c.now, batchPauseMs: 0 });
    expect(rec.violations).toEqual([]);
    expect(liveNote(fake, MON)).toBe(note(`### Triggers\n${CALM_TEXT}`));
  });

  it("with a card the same day: the card's words still go when a trigger comes out", async () => {
    const c = clock(`${TUE}T10:00:00`);
    const fake = await signedIn(c);
    const { jk } = await journalDay(MON, { exercise: true });
    const s = await log(jk, FIGHT());
    await send(fake, c);
    expect(liveNote(fake, MON)).toMatch(/^1 exercise · Triggers\n/);
    await deleteTrigger(jk, DEVICE, s.tid, [...(await readTrigger(jk, s.tid)).seen]);
    await hide(fake, c);
    // Titles only until Send now (the automatic run only takes words out).
    expect(liveNote(fake, MON)).not.toContain(SECRET[1]);
    c.advance(60_000);
    await send(fake, c);
    expect(liveNote(fake, MON)).toContain("Pretend exercise answer");
    expect(liveNote(fake, MON)).not.toContain("Triggers");
  });

  it("Stop with removing: its days marked deleted, and nothing goes after", async () => {
    const c = clock(`${TUE}T10:00:00`);
    const fake = await signedIn(c);
    await monday();
    await send(fake, c);
    expect(await stopTogether({ fetch: fake.fetch, now: c.now }, { markDeleted: true })).toEqual({ kind: "ok" });
    expect(liveDays(fake)).toEqual([]);
    const n = fake.requests.length;
    expect(await send(fake, c)).toEqual({ kind: "off" });
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(fake.requests.length).toBe(n);
  });

  it("Stop without removing: Together left as it is; a trigger logged after never goes", async () => {
    const c = clock(`${TUE}T10:00:00`);
    const fake = await signedIn(c);
    const { jk } = await monday();
    await send(fake, c);
    const n = fake.requests.length;
    expect(await stopTogether({ fetch: fake.fetch, now: c.now }, { markDeleted: false })).toEqual({ kind: "ok" });
    await log(jk, { ...CALM(), trigger: "Pretend after stop" }, TUE);
    expect(await send(fake, c)).toEqual({ kind: "off" });
    expect(fake.requests.length).toBe(n);
    expect(JSON.stringify(fake.requests)).not.toContain("Pretend after stop");
  });

  it("held after a Replace (the 24 h hold with sync off): only how many, then her words once it ends", async () => {
    const c = clock(`${TUE}T10:00:00`);
    const fake = await signedIn(c);
    await monday();
    const sent = (await readSent(db))!;
    sent.restoredAt = c.now();
    await saveSent(db, sent);
    const rec = guardedFetch(fake.fetch, () => SECRET, c.now);
    await sendToTogether({ fetch: rec.fetch, now: c.now, batchPauseMs: 0 });
    expect(rec.violations).toEqual([]);
    expect(liveNote(fake, MON)).toBe(note(TITLES));
    c.advance(25 * 60 * 60 * 1000);
    await send(fake, c);
    expect(liveNote(fake, MON)).toBe(note(FULL));
  });
});
