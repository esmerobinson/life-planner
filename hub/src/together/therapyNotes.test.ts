import { db } from "../data/db";
import { readTherapySession, saveSharePrivate, saveTherapySession, type FormSession } from "../data/repo";
import { newItem, type TherapyItem } from "../journal/therapy";
import { confirmedDevice, keyFor } from "../test/journalKey";
import { readJournalDays } from "./journalNotes";
import { stopTogether, sendToTogether } from "./sender";
import { readSent, saveSent } from "./store";
import { clock, dayRow, dayWrites, DEVICE, emptyDb, guardedFetch, journalDay, liveDays, liveNote, send, signedIn } from "./testKit";

// Therapy homework in the Together note (Esme, 1 Dec 2026: "Together gets everything, including
// notes"): a "### Therapy homework" block in the day's exercise part, on the session's day (every
// item with its status) and on each day she ticked items done; titles only (private): counts,
// never her words; a deleted item or session taken out on the next automatic run; Stop and the
// hold after a Replace respected. Made-up homework only.

const H = "## Mental Health Exercise";
const S = "2026-11-24"; // Tuesday's session
const DONE = "2026-11-26"; // the day she ticked one done
const SECRET = ["Pretend Quillon breathing", "Pretend Quillon details", "Pretend Quillon note", "Pretend Quillon list"];

beforeEach(emptyDb);

const key = async () => {
  const jk = await keyFor("fake-journal-together");
  await confirmedDevice(db, jk);
  return jk;
};
const item = (over: Partial<TherapyItem>): TherapyItem => ({ ...newItem(), ...over });
const fresh = (date: string): FormSession => ({ date, seen: [], submittedAt: null });
/** The tab's own Delete: the box saves a deletion that replaces every version shown (a tombstone). */
async function deleteSession(jk: Awaited<ReturnType<typeof key>>, date: string, device = DEVICE) {
  const day = await readTherapySession(jk, date);
  await saveTherapySession(jk, device, { items: [], deleted: true }, { date, seen: [...day.seen], submittedAt: null });
}
/** A change made in the tab (a new version over the one shown). */
async function edit(jk: Awaited<ReturnType<typeof key>>, date: string, change: (items: TherapyItem[]) => TherapyItem[]) {
  const day = await readTherapySession(jk, date);
  await saveTherapySession(jk, DEVICE, { items: change(day.fields.items) }, { date, seen: [...day.seen], submittedAt: null });
}
const noWrites = (fake: { requests: { url: string; method: string }[] }, from: number) =>
  expect(fake.requests.slice(from).filter((r) => r.url.includes("/rest/v1/challenge_days") && r.method !== "GET")).toEqual([]);

/** A session on S: one item done on DONE with details and a note, one not done with its own by day. */
async function homework() {
  const jk = await key();
  const a = item({ title: SECRET[0], details: SECRET[1], note: SECRET[2], done: DONE });
  const b = item({ title: SECRET[3], by: "2026-11-27" });
  await saveTherapySession(jk, DEVICE, { items: [a, b] }, fresh(S));
  return { jk, a, b };
}

const SESSION_FULL = [
  "### Therapy homework",
  "Session · Tue 24 Nov",
  "",
  `**${SECRET[0]}**`,
  SECRET[1],
  "By Tue 1 Dec · Done Thu 26 Nov",
  `How it went: ${SECRET[2]}`,
  "",
  `**${SECRET[3]}**`,
  "By Fri 27 Nov · Not done yet",
].join("\n");
const DONE_FULL = ["### Therapy homework", `**${SECRET[0]}**`, "Done · From the session on Tue 24 Nov", `How it went: ${SECRET[2]}`].join("\n");
const SESSION_TITLES = "### Therapy homework\nSession · Tue 24 Nov · 2 items, 1 done";
const DONE_TITLES = "### Therapy homework\n1 item done";

describe("the day's note", () => {
  it("the session's day: every item with details, by day, status and how it went; the done day: that item; titles only: counts", async () => {
    const { jk } = await homework();
    const days = (await readJournalDays(jk, "2026-11-30")).exercise!;
    expect(days.notes.get(S)).toMatchObject({ full: `${H}\n\n${SESSION_FULL}`, titles: `${H}\n\n${SESSION_TITLES}`, summary: "Therapy homework" });
    expect(days.notes.get(DONE)).toMatchObject({ full: `${H}\n\n${DONE_FULL}`, titles: `${H}\n\n${DONE_TITLES}`, summary: "Therapy homework" });
    expect([...days.notes.keys()].sort()).toEqual([S, DONE]);
    for (const w of SECRET) expect(days.notes.get(S)!.titles + days.notes.get(DONE)!.titles).not.toContain(w);
  });

  it("with cards that day: after the cards, counted in the summary; a note that is just n/a left out; carried over says where", async () => {
    const { jk } = await journalDay(S, { exercise: true });
    const a = item({ title: "Pretend A", note: " N/A " });
    await saveTherapySession(jk, DEVICE, { items: [a] }, fresh(S));
    await saveTherapySession(jk, DEVICE, { items: [item({ title: "Pretend A", from: a.id })] }, fresh("2026-11-28"));
    const n = (await readJournalDays(jk, "2026-11-30")).exercise!.notes.get(S)!;
    expect(n.summary).toBe("1 exercise · Therapy homework");
    expect(n.full).toMatch(/Pretend exercise answer\n\n### Therapy homework\nSession · Tue 24 Nov\n\n\*\*Pretend A\*\*\nBy Sat 28 Nov · Carried over to Sat 28 Nov$/);
  });

  it("today's goes too (the sender passes tomorrow); a deleted session is gone from every day", async () => {
    const { jk } = await homework();
    expect((await readJournalDays(jk, S)).exercise!.notes.size).toBe(0);
    expect((await readJournalDays(jk, "2026-11-25")).exercise!.notes.has(S)).toBe(true);
    await deleteSession(jk, S);
    expect((await readJournalDays(jk, "2026-11-30")).exercise!.notes.size).toBe(0);
  });

  it("a session that won't open here holds its day back (unknown), never sent", async () => {
    await homework();
    const other = await keyFor("fake-journal-someone-else");
    const { sealJson, journalAad } = await import("../journal/crypto");
    const id = `therapy:2026-11-20:device-pretend-phone-1_zz9`;
    await db.journal.put({ id, kind: "therapy", date: "2026-11-20", fp: other.fp, ...(await sealJson(other.key, { v: 1 }, journalAad(id))) });
    const days = (await readJournalDays(await key(), "2026-11-30")).exercise!;
    expect(days.unknown.has("2026-11-20")).toBe(true);
    expect(days.notes.has("2026-11-20")).toBe(false);
    expect(days.notes.has(S)).toBe(true);
  });
});

describe("Send now", () => {
  it("both days go with her words; a replay sends nothing", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    await homework();
    expect(await send(fake, c)).toMatchObject({ kind: "ok", refused: 0 });
    expect(liveNote(fake, S)).toBe(`Therapy homework\n\n${H}\n\n${SESSION_FULL}`);
    expect(liveNote(fake, DONE)).toBe(`Therapy homework\n\n${H}\n\n${DONE_FULL}`);
    const before = fake.requests.length;
    c.advance(60_000);
    expect(await send(fake, c)).toMatchObject({ kind: "ok", sent: 0 });
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(fake.requests.slice(before).filter((r) => r.url.includes("/rest/v1/challenge_days") && r.method !== "GET")).toEqual([]);
  });

  it("the private tick: a day ticked private sends only counts, none of her homework words in any request", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const { jk } = await homework();
    await saveSharePrivate(jk, S, "exercise", true);
    await saveSharePrivate(jk, DONE, "exercise", true);
    const rec = guardedFetch(fake.fetch, () => SECRET, c.now);
    expect(await sendToTogether({ fetch: rec.fetch, now: c.now, batchPauseMs: 0 })).toMatchObject({ kind: "ok", refused: 0 });
    expect(liveNote(fake, S)).toBe(`Therapy homework\n\n${H}\n\n${SESSION_TITLES}`);
    expect(liveNote(fake, DONE)).toBe(`Therapy homework\n\n${H}\n\n${DONE_TITLES}`);
    expect(rec.violations).toEqual([]);
  });

  it("the session's day ticked private after it went: the next automatic run takes the item's words out of BOTH days", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const { jk } = await homework();
    await send(fake, c);
    expect(liveNote(fake, S)).toContain(SECRET[2]);
    expect(liveNote(fake, DONE)).toContain(SECRET[2]);
    await saveSharePrivate(jk, S, "exercise", true);
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(liveNote(fake, S)).toBe(`Therapy homework\n\n${H}\n\n${SESSION_TITLES}`);
    expect(liveNote(fake, DONE)).toBe(`Therapy homework\n\n${H}\n\n${DONE_TITLES}`);
    // Send now never puts them back while the session's day is private.
    c.advance(60_000);
    await send(fake, c);
    expect(liveNote(fake, S)).toBe(`Therapy homework\n\n${H}\n\n${SESSION_TITLES}`);
    for (const w of SECRET.slice(0, 3)) expect(JSON.stringify(liveDays(fake))).not.toContain(w);
  });

  // Privacy review C1 (P1): Tuesday's session, Thursday's tick and note, Thursday ticked private.
  it("only the done day ticked private (before Send now): that item's words go on NEITHER day; the other item still goes", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const { jk } = await homework();
    await saveSharePrivate(jk, DONE, "exercise", true);
    const rec = guardedFetch(fake.fetch, () => SECRET.slice(0, 3), c.now);
    expect(await sendToTogether({ fetch: rec.fetch, now: c.now, batchPauseMs: 0 })).toMatchObject({ kind: "ok", refused: 0 });
    expect(rec.violations).toEqual([]);
    expect(liveNote(fake, DONE)).toBe(`Therapy homework\n\n${H}\n\n${DONE_TITLES}`);
    expect(liveNote(fake, S)).toBe(
      `Therapy homework\n\n${H}\n\n### Therapy homework\nSession · Tue 24 Nov\n\n**${SECRET[3]}**\nBy Fri 27 Nov · Not done yet\n\n1 item kept private, 1 done`,
    );
  });

  // Privacy review C1 (P2).
  it("only the session's day ticked private (before Send now): its items' words never go on a done day", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const { jk } = await homework();
    await saveSharePrivate(jk, S, "exercise", true);
    const rec = guardedFetch(fake.fetch, () => SECRET, c.now);
    await sendToTogether({ fetch: rec.fetch, now: c.now, batchPauseMs: 0 });
    expect(rec.violations).toEqual([]);
    expect(liveNote(fake, S)).toBe(`Therapy homework\n\n${H}\n\n${SESSION_TITLES}`);
    expect(liveNote(fake, DONE)).toBe(`Therapy homework\n\n${H}\n\n${DONE_TITLES}`);
  });

  // Privacy review C1 (P3).
  it("the done day ticked private after the session's day went: the next automatic run takes the note out of the session's day", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const { jk } = await homework();
    await send(fake, c);
    await saveSharePrivate(jk, DONE, "exercise", true);
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    for (const d of [S, DONE]) for (const w of SECRET.slice(0, 3)) expect(liveNote(fake, d) ?? "").not.toContain(w);
    expect(liveNote(fake, DONE)).toBe(`Therapy homework\n\n${H}\n\n${DONE_TITLES}`);
  });

  // Re-review R1 (P10): a note on an item not done, written on a day she ticked private.
  it("a note written on a day ticked private (item not done): its words go on no day; only counts", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const jk = await key();
    const THU = "2026-11-26";
    await saveTherapySession(jk, DEVICE, { items: [item({ title: SECRET[0], note: SECRET[2], noteOn: THU })] }, fresh(S));
    await saveSharePrivate(jk, THU, "exercise", true);
    const rec = guardedFetch(fake.fetch, () => SECRET.slice(0, 3), c.now);
    await sendToTogether({ fetch: rec.fetch, now: c.now, batchPauseMs: 0 });
    expect(rec.violations).toEqual([]);
    expect(liveNote(fake, S)).toBe(`Therapy homework\n\n${H}\n\n### Therapy homework\nSession · Tue 24 Nov\n\n1 item kept private, 0 done`);
    expect(liveNote(fake, THU)).toBeUndefined(); // the note's day carries nothing of it
  });

  it("the note's day ticked private after it went: the next automatic run takes the words out", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const jk = await key();
    const THU = "2026-11-26";
    await saveTherapySession(jk, DEVICE, { items: [item({ title: SECRET[0], note: SECRET[2], noteOn: THU })] }, fresh(S));
    await send(fake, c);
    expect(liveNote(fake, S)).toContain(SECRET[2]);
    await saveSharePrivate(jk, THU, "exercise", true);
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(liveNote(fake, S)).toBe(`Therapy homework\n\n${H}\n\n### Therapy homework\nSession · Tue 24 Nov · 1 item, 0 done`);
  });

  it("with a card the same day: the card's words still go; the homework counts once in the summary", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const { jk } = await journalDay(DONE, { exercise: true });
    await saveTherapySession(jk, DEVICE, { items: [item({ title: SECRET[0], note: SECRET[2], done: DONE })] }, fresh(S));
    await send(fake, c);
    expect(liveNote(fake, DONE)).toMatch(/^1 exercise · Therapy homework\n/);
    expect(liveNote(fake, DONE)).toContain("Pretend exercise answer");
    expect(liveNote(fake, DONE)).toContain(SECRET[2]);
  });

  it("an item deleted after it went: the next automatic run takes the day's words out; Send now puts the rest back", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const { jk, b } = await homework();
    await send(fake, c);
    const shown = await readTherapySession(jk, S);
    await saveTherapySession(jk, DEVICE, { items: [b] }, { date: S, seen: shown.seen, submittedAt: null });
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    // The session's day: titles only (counts), nothing of the deleted item.
    expect(liveNote(fake, S)).toBe(`Therapy homework\n\n${H}\n\n### Therapy homework\nSession · Tue 24 Nov · 1 item, 0 done`);
    // Its done day has nothing left: marked deleted.
    expect(liveNote(fake, DONE)).toBeUndefined();
    expect(dayRow(fake, DONE)!.deleted_at).toBeTruthy();
    expect(JSON.stringify(liveDays(fake))).not.toContain(SECRET[0]);
    c.advance(60_000);
    await send(fake, c);
    expect(liveNote(fake, S)).toBe(`Therapy homework\n\n${H}\n\n### Therapy homework\nSession · Tue 24 Nov\n\n**${SECRET[3]}**\nBy Fri 27 Nov · Not done yet`);
  });

  it("a whole session deleted after it went (the tab's Delete): the next automatic run marks its days deleted", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const { jk } = await homework();
    await send(fake, c);
    await deleteSession(jk, S);
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(liveDays(fake)).toEqual([]);
  });

  // Privacy review I1 (P4): another device's older version never brings a deleted session back.
  it("deleted on one device, ticked on another that hadn't synced: still deleted; nothing goes back to Together until she chooses", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const { jk, a, b } = await homework();
    await send(fake, c);
    const before = await readTherapySession(jk, S);
    await deleteSession(jk, S, "device-pretend-phone-1");
    // The Mac, still on the version before the delete, ticks an item.
    await saveTherapySession(jk, DEVICE, { items: [a, { ...b, done: "2026-11-29" }] }, { date: S, seen: [...before.seen], submittedAt: null });
    const day = await readTherapySession(jk, S);
    expect(day.fields.items).toEqual([]);
    expect(day.others).toHaveLength(1); // listed, for her to use or remove
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(liveDays(fake)).toEqual([]);
    const rec = guardedFetch(fake.fetch, () => SECRET, c.now);
    await sendToTogether({ fetch: rec.fetch, now: c.now, batchPauseMs: 0 });
    expect(rec.violations).toEqual([]);
    expect(liveDays(fake)).toEqual([]);
    // She uses the Mac's version: it is back (and goes with Send now).
    const other = day.others[0]!;
    await saveTherapySession(jk, DEVICE, other.fields, { date: S, seen: [...other.seen], settled: [...day.seen], submittedAt: null });
    expect((await readTherapySession(jk, S)).fields.items.map((i) => i.title)).toEqual([SECRET[0], SECRET[3]]);
    c.advance(60_000);
    await send(fake, c);
    expect(liveNote(fake, S)).toContain(SECRET[3]);
  });

  it("retitled after it went: the old title comes out on the next automatic run", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const { jk } = await homework();
    await send(fake, c);
    await edit(jk, S, (items) => items.map((i) => (i.title === SECRET[3] ? { ...i, title: "Pretend renamed" } : i)));
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(liveNote(fake, S)).toBe(`Therapy homework\n\n${H}\n\n${SESSION_TITLES}`);
    expect(JSON.stringify(liveDays(fake))).not.toContain(SECRET[3]);
  });

  it("unticked after it went: the done day comes out on the next automatic run", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const { jk } = await homework();
    await send(fake, c);
    await edit(jk, S, (items) => items.map((i) => ({ ...i, done: null })));
    c.advance(60_000);
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(liveNote(fake, DONE)).toBeUndefined();
  });

  // Privacy review I4 (P6).
  for (const field of ["note", "details"] as const) {
    it(`a ${field} cleared after it went: those words come out on the next automatic run`, async () => {
      const c = clock("2026-11-30T10:00:00");
      const fake = await signedIn(c);
      const { jk } = await homework();
      await send(fake, c);
      const words = field === "note" ? SECRET[2]! : SECRET[1]!;
      await edit(jk, S, (items) => items.map((i) => ({ ...i, [field]: "" })));
      c.advance(60_000);
      const before = fake.requests.length;
      await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
      expect(fake.requests.length).toBeGreaterThan(before);
      for (const d of [S, DONE]) expect(liveNote(fake, d) ?? "").not.toContain(words);
      // Another automatic run: nothing more.
      const n = fake.requests.length;
      await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
      noWrites(fake, n);
    });
  }

  it("an automatic run never sends homework Together hasn't had", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    await homework();
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(dayWrites(fake)).toEqual([]);
  });

  it("Stop with removing: the homework days are marked deleted, and nothing goes after", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    await homework();
    await send(fake, c);
    expect(liveDays(fake)).toHaveLength(2);
    expect(await stopTogether({ fetch: fake.fetch, now: c.now }, { markDeleted: true })).toEqual({ kind: "ok" });
    expect(liveDays(fake)).toEqual([]);
    const n = fake.requests.length;
    expect(await send(fake, c)).toEqual({ kind: "off" });
    await sendToTogether({ fetch: fake.fetch, now: c.now, mode: "hide" });
    expect(fake.requests.length).toBe(n);
  });

  it("Stop without removing: Together left as it is, and nothing goes after", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    const { jk } = await homework();
    await send(fake, c);
    const n = fake.requests.length;
    expect(await stopTogether({ fetch: fake.fetch, now: c.now }, { markDeleted: false })).toEqual({ kind: "ok" });
    await saveTherapySession(jk, DEVICE, { items: [item({ title: "Pretend new after stop" })] }, fresh("2026-11-29"));
    expect(await send(fake, c)).toEqual({ kind: "off" });
    expect(fake.requests.length).toBe(n);
    expect(JSON.stringify(fake.requests)).not.toContain("Pretend new after stop");
  });

  it("held after a Replace (the 24 h hold with sync off): only counts go, then her words once it ends", async () => {
    const c = clock("2026-11-30T10:00:00");
    const fake = await signedIn(c);
    await homework();
    const sent = (await readSent(db))!;
    sent.restoredAt = c.now();
    await saveSent(db, sent);
    const rec = guardedFetch(fake.fetch, () => SECRET, c.now);
    await sendToTogether({ fetch: rec.fetch, now: c.now, batchPauseMs: 0 });
    expect(rec.violations).toEqual([]);
    expect(liveNote(fake, S)).toBe(`Therapy homework\n\n${H}\n\n${SESSION_TITLES}`);
    c.advance(25 * 60 * 60 * 1000);
    await send(fake, c);
    expect(liveNote(fake, S)).toBe(`Therapy homework\n\n${H}\n\n${SESSION_FULL}`);
  });
});
